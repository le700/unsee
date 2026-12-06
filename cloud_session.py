"""Session-owned UI adapter. No browser launch, CDP, service or credential access."""
import json
import re
from urllib.parse import urlsplit

ORIGIN = 'https://www.douyin.com'
POST = re.compile(r'/(?:video|note)/[0-9]+/?')
PROFILE = re.compile(r'/user/[A-Za-z0-9_-]+/?')
SUCCESS = {'blocked', 'already'}


def canonical(raw, pattern):
    if not isinstance(raw, str) or raw != raw.strip() or any(ord(c) < 32 for c in raw):
        return None
    try:
        u = urlsplit(raw)
        if u.scheme == 'https' and u.netloc == 'www.douyin.com' and pattern.fullmatch(u.path) and u.path.rstrip('/') != '/user/self':
            return ORIGIN + u.path.rstrip('/')
    except ValueError:
        pass
    return None


def run_session(driver, request, *, execute=False):
    """One validated request, serial UI actions. execute is host authorization, not a request field."""
    if type(execute) is not bool or not isinstance(request, dict) or not {'target'} <= request.keys() or request.keys() - {'target', 'includeAuthor', 'protectProfiles'}:
        raise ValueError('invalid request')
    target = canonical(request['target'], POST)
    include = request.get('includeAuthor', False)
    protected = request.get('protectProfiles', [])
    if not target or type(include) is not bool or not isinstance(protected, list):
        raise ValueError('invalid target, includeAuthor or protectProfiles')
    protected = {canonical(v, PROFILE) for v in protected}
    if None in protected:
        raise ValueError('invalid protected profile')
    report = {'target': target, 'includeAuthor': include, 'executed': execute, 'results': [],
              'coverage': 'observed only; not guaranteed complete', 'authorStatus': 'not_selected' if not include else 'deferred'}

    def finish(reason):
        report['stopReason'] = reason
        return report

    def scan():
        data = driver.scan_post(target)
        if not isinstance(data, dict) or canonical(data.get('target'), POST) != target:
            raise ValueError('scan target mismatch')
        author = data.get('author')
        rows = data.get('profiles')
        if canonical(author, PROFILE) != author or not author or not isinstance(rows, list):
            raise ValueError('author or rows unknown')
        if any(not v or canonical(v, PROFILE) != v for v in rows):
            raise ValueError('invalid profile row')
        complete = (data.get('scan_status') == 'observed_end' and type(data.get('max_visible_unresolved_rows')) is int
                    and data['max_visible_unresolved_rows'] == 0 and data.get('virtualized_or_removed_rows') is False)
        return author, list(dict.fromkeys(rows)), complete, data.get('end_marker') is True

    try:
        author, rows, complete, end = scan()
    except Exception:
        return finish('scan_failed')
    report['author'] = author
    report['observedUnique'] = len(rows)
    report['scanCompleteForExecution'] = complete
    report['endMarkerObserved'] = end
    report['commentTargets'] = [v for v in rows if v != author and v not in protected]
    if author in protected:
        report['authorStatus'] = 'protected'
    elif include and complete and end:
        report['authorStatus'] = 'planned_last'
    if not complete:
        return finish('scan_incomplete')
    if not execute:
        return finish('preview_only')

    def perform(profile):
        try:
            outcome = driver.block_profile(profile)
            status = outcome.get('status') if isinstance(outcome, dict) else None
            verified = (isinstance(outcome, dict) and outcome.get('profile') == profile
                        and outcome.get('visible_verified') is True and status in SUCCESS)
        except Exception:
            status, verified = 'unknown', False
        report['results'].append({'profile': profile, 'status': status if verified else 'unverified'})
        return verified

    for profile in report['commentTargets']:
        if not perform(profile):
            if include and author not in protected:
                report['authorStatus'] = 'deferred'
            return finish('comment_action_unverified')
    if not include or author in protected:
        return finish(None)
    if not end:
        return finish('author_end_marker_missing')
    # Re-scan before the optional author operation. Do not process newly discovered
    # accounts silently; return to the caller for another explicit request.
    try:
        new_author, fresh_rows, fresh_complete, fresh_end = scan()
    except Exception:
        report['authorStatus'] = 'deferred'
        return finish('author_recheck_failed')
    done = {r['profile'] for r in report['results']}
    if new_author != author or not fresh_complete or not fresh_end or set(fresh_rows) - done - protected - {author}:
        report['authorStatus'] = 'deferred'
        return finish('author_recheck_incomplete_or_new_comments')
    ok = perform(author)
    report['authorStatus'] = report['results'][-1]['status'] if ok else 'unverified'
    return finish(None if ok else 'author_action_unverified')


class PlaywrightSessionDriver:
    """Use a Page supplied by an authorized host; never create or close its session."""
    def __init__(self, page):
        self.page = page

    def scan_post(self, target):
        import unsee as u
        self.page.goto(target, wait_until='domcontentloaded', timeout=30000)
        rows, meta = u.scan(self.page, target)
        end = False
        if u.scan_execution_allowed(meta):
            u.guard(self.page, target, u.VIDEO)
            root = u.root_for(self.page)
            end = bool(u.visible(root.get_by_text('暂时没有更多评论', exact=True))) and not u.reply_controls(root)['count'] and not u.scan_loading(root)
        return {**meta, 'target': self.page.url, 'profiles': rows, 'end_marker': end}

    def block_profile(self, profile):
        import unsee as u
        result = u.block_one(self.page, profile)
        verified = False
        if result.get('status') in SUCCESS:
            u.guard(self.page, profile, u.PROFILE)
            verified = u.blocked_state(self.page)
        return {'profile': self.page.url, 'status': result.get('status'), 'visible_verified': verified}


class FixtureDriver:
    """Entirely synthetic; no browser or network."""
    def __init__(self):
        self.author = ORIGIN + '/user/fixture-author'
        self.a = ORIGIN + '/user/fixture-a'
        self.b = ORIGIN + '/user/fixture-b'
        self.actions = []
        self.scans = []
        self.outcomes = {}

    def scan_post(self, target):
        if target != ORIGIN + '/note/456':
            raise ValueError('fixture target only')
        if self.scans:
            return self.scans.pop(0)
        return {'target': target, 'author': self.author, 'profiles': [self.author, self.a, self.b, self.author],
                'scan_status': 'observed_end', 'max_visible_unresolved_rows': 0,
                'virtualized_or_removed_rows': False, 'end_marker': True}

    def block_profile(self, profile):
        self.actions.append(profile)
        return self.outcomes.get(profile, {'profile': profile, 'status': 'blocked', 'visible_verified': True})


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description='Offline fixture only; never calls a real browser')
    parser.add_argument('--fixture', required=True, action='store_true')
    parser.add_argument('--include-author', action='store_true')
    args = parser.parse_args()
    driver = FixtureDriver()
    report = run_session(driver, {'target': ORIGIN + '/note/456', 'includeAuthor': args.include_author}, execute=True)
    print(json.dumps({'mode': 'fixture', **report}, ensure_ascii=True))
