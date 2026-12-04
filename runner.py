"""Local-only, read-only Unsee Runner. One fixed JSON request per stdio process."""
import argparse
import contextlib
import io
import json
import os
import re
import shutil
import sys
import uuid
from pathlib import Path

# Importing the scan backend does not start Playwright. Keep doctor usable even
# when the backend dependency is absent or cannot be imported.
try:
    import unsee as u
except ImportError:
    u = None

from runner_doctor import probe

class _UnavailableGuard(Exception):
    pass

GuardStop = u.Stop if u is not None else _UnavailableGuard

VERSION = '0.1'
MAX_REQUEST = 16384
REPORT_ID = re.compile(r'[0-9a-f]{32}')
OPS = {'doctor', 'fixture-scan', 'scan', 'report'}
FIXTURE_POST = 'https://www.douyin.com/note/456'
FIXTURE_AUTHOR = 'https://www.douyin.com/user/fixture-author'
FIXTURE_PROTECTED = 'https://www.douyin.com/user/fixture-protected'
FIXTURE_HTML = '''<div data-e2e="user-info"><a href="/user/fixture-author">Author</a></div>
<button data-e2e="feed-comment-icon" onclick="document.getElementById('list').hidden=false">评论</button>
<div data-e2e="comment-list" id="list" hidden>
<div data-e2e="comment-item"><a href="/user/fixture-author">Author</a><div class="replyContainer">
<button onclick="this.insertAdjacentHTML('beforebegin',document.getElementById('reply').innerHTML);this.remove()">展开更多</button></div></div>
<div data-e2e="comment-item"><a href="/user/fixture-protected">Protected</a></div>
<div data-e2e="comment-item"><a href="/user/fixture-a">A</a></div>
<p>暂时没有更多评论</p></div>
<template id="reply"><div data-e2e="comment-item"><a href="/user/fixture-b">B</a></div></template>'''

class RequestError(Exception):
    pass


def data_dir():
    if os.name == 'nt':
        return Path(os.environ.get('LOCALAPPDATA') or Path.home() / 'AppData' / 'Local') / 'UnseeRunner'
    return Path.home() / '.unsee-runner'


def browser_path():
    return None if os.name == 'nt' else shutil.which('chromium') or shutil.which('chromium-browser')


def valid_url(raw, pattern):
    if not isinstance(raw, str) or len(raw) > 2048 or raw != raw.strip() or any(ord(c) < 32 or ord(c) == 127 for c in raw):
        raise RequestError('invalid_url')
    result = u.canonical(raw, pattern)
    if result is None:
        raise RequestError('invalid_url')
    return result


def validate(request):
    if not isinstance(request, dict) or set(request) != {'op', 'args'}:
        raise RequestError('invalid_request')
    op, args = request['op'], request['args']
    if not isinstance(op, str) or op not in OPS or not isinstance(args, dict):
        raise RequestError('unsupported_operation')
    if op in {'doctor', 'fixture-scan'}:
        if args: raise RequestError('unexpected_arguments')
        return op, {}
    if op == 'report':
        if set(args) != {'id'} or not isinstance(args['id'], str) or not REPORT_ID.fullmatch(args['id']):
            raise RequestError('invalid_report_id')
        return op, {'id': args['id']}
    if u is None: raise RequestError('playwright_dependency_unavailable')
    if not {'url', 'expected_author'} <= set(args) or set(args) - {'url', 'expected_author', 'protect_profiles', 'timeout_s'}:
        raise RequestError('invalid_scan_arguments')
    profiles = args.get('protect_profiles', [])
    timeout = args.get('timeout_s', 120)
    if not isinstance(profiles, list) or len(profiles) > 100 or type(timeout) is not int or not 10 <= timeout <= 300:
        raise RequestError('invalid_scan_arguments')
    return op, {'url': valid_url(args['url'], u.VIDEO), 'expected_author': valid_url(args['expected_author'], u.PROFILE),
                'protect_profiles': sorted({valid_url(p, u.PROFILE) for p in profiles}), 'timeout_s': timeout}


def doctor():
    return probe(browser_path(), backend_importable=u is not None, protocol_version=VERSION)


def collect_fixture():
    with u.sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, executable_path=browser_path())
        try:
            ctx = browser.new_context(offline=True)
            try:
                ctx.route('**/*', lambda route: route.abort())
                inner = ctx.new_page()
                inner.set_content('<base href="'+FIXTURE_POST+'">'+FIXTURE_HTML)
                class FixturePage:
                    url = FIXTURE_POST
                    def __getattr__(self, name): return getattr(inner, name)
                return u.scan(FixturePage(), FIXTURE_POST, 50, 15, progress_timeout=4)
            finally: ctx.close()
        finally: browser.close()


def collect_live(url, timeout_s):
    if os.environ.get('CI') or os.environ.get('GITHUB_ACTIONS'):
        raise RequestError('live_scan_disabled_in_ci')
    profile = data_dir() / 'browser'
    if not profile.is_dir():
        raise RequestError('native_login_required')
    with u.sync_playwright() as pw:
        ctx = pw.chromium.launch_persistent_context(str(profile), headless=False, executable_path=browser_path(), locale='zh-CN')
        try:
            page = ctx.pages[0] if ctx.pages else ctx.new_page()
            page.goto(url, wait_until='domcontentloaded', timeout=30000)
            return u.scan(page, url, 1000, timeout_s)
        finally: ctx.close()


def make_report(mode, url, expected_author, protected, observed, meta):
    observed = list(dict.fromkeys(v for v in observed if u.canonical(v, u.PROFILE) == v))
    author = meta.get('author')
    verified = author == expected_author
    guarded = set(protected) | {expected_author}
    if author: guarded.add(author)
    complete = verified and u.scan_execution_allowed(meta)
    eligible = [v for v in observed if v not in guarded] if verified else []
    summary = {'mode': mode, 'scan_status': 'observed_end' if complete else 'incomplete',
               'scan_stop_reason': 'author_mismatch_or_missing' if not verified else meta.get('scan_stop_reason'),
               'author_verified': verified, 'observed_unique': len(observed),
               'protected_skipped': len(set(observed) & guarded), 'observed_eligible': len(eligible),
               'max_visible_unresolved_rows': meta.get('max_visible_unresolved_rows', 0),
               'virtualized_or_removed_rows': bool(meta.get('virtualized_or_removed_rows')),
               'reply_clicks': meta.get('reply_clicks', 0), 'coverage': 'observed only; not guaranteed complete',
               'read_only': True, 'execution_available': False}
    return {'summary': summary, 'post': url, 'expected_author': expected_author, 'observed_author': author,
            'protected_profiles': sorted(guarded), 'observed_eligible_profiles': eligible}


def save_report(report):
    folder = data_dir() / 'reports'
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    rid = uuid.uuid4().hex
    path = folder / (rid + '.json')
    with path.open('x', encoding='utf-8') as f:
        json.dump(report, f, ensure_ascii=True, indent=2)
        f.write('\n')
        f.flush()
        os.fsync(f.fileno())
    return {'report_id': rid, **report['summary']}


def load_report(rid):
    path = data_dir() / 'reports' / (rid + '.json')
    if path.is_symlink() or not path.is_file(): raise RequestError('report_not_found')
    with path.open(encoding='utf-8') as f:
        return {'report_id': rid, **json.load(f)['summary']}


def dispatch(request):
    try:
        op, args = validate(request)
        if op == 'doctor': result = doctor()
        elif op == 'report': result = load_report(args['id'])
        else:
            if u is None: raise RequestError('playwright_dependency_unavailable')
            # Discard scanner progress; stdout is a single protocol response.
            with contextlib.redirect_stdout(io.StringIO()):
                if op == 'fixture-scan':
                    observed, meta = collect_fixture()
                    report = make_report('fixture', FIXTURE_POST, FIXTURE_AUTHOR, [FIXTURE_PROTECTED], observed, meta)
                else:
                    observed, meta = collect_live(args['url'], args['timeout_s'])
                    report = make_report('live', args['url'], args['expected_author'], args['protect_profiles'], observed, meta)
            result = save_report(report)
        return {'ok': True, 'result': result}
    except RequestError as exc:
        return {'ok': False, 'error': str(exc)}
    except GuardStop:
        return {'ok': False, 'error': 'platform_or_page_guard_stopped'}
    except Exception:
        # Never echo exceptions containing local paths, URLs or browser internals.
        return {'ok': False, 'error': 'operation_failed'}


def unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result: raise RequestError('duplicate_key')
        result[key] = value
    return result


def stdio_request(stream):
    raw = stream.readline(MAX_REQUEST + 1)
    if not raw or len(raw) > MAX_REQUEST or not raw.endswith(b'\n'):
        return {'ok': False, 'error': 'invalid_request_size_or_framing'}
    try:
        return dispatch(json.loads(raw.decode('utf-8'), object_pairs_hook=unique_pairs))
    except (UnicodeError, ValueError, RequestError, RecursionError):
        return {'ok': False, 'error': 'invalid_json'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='op', required=True)
    for name in ('doctor', 'fixture-scan', 'stdio'): sub.add_parser(name)
    report = sub.add_parser('report'); report.add_argument('id')
    scan = sub.add_parser('scan'); scan.add_argument('url'); scan.add_argument('--expected-author', required=True)
    scan.add_argument('--protect-profile', action='append', default=[]); scan.add_argument('--timeout-s', type=int, default=120)
    a = parser.parse_args()
    if a.op == 'stdio': response = stdio_request(sys.stdin.buffer)
    else:
        args = vars(a).copy(); op = args.pop('op')
        if op == 'scan': args['protect_profiles'] = args.pop('protect_profile')
        response = dispatch({'op': op, 'args': args})
    print(json.dumps(response, ensure_ascii=True), flush=True)
    return 0 if response['ok'] and response['result'].get('scan_status') != 'incomplete' else 2


if __name__ == '__main__': sys.exit(main())
