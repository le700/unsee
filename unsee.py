"""Unsee: local, sequential native-UI automation. No private APIs."""
import argparse, json, os, re, shutil, sys, time
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, TimeoutError as PWTimeout

ORIGIN = 'https://www.douyin.com'
ITEM = '[data-e2e="comment-item"], .comment-item'
ROOT = '[data-e2e="comment-list"], .comment-mainContent'
CONTROLS = 'button, [role="button"], [role="menuitem"], li'
RISK = re.compile('验证码|安全验证|操作频繁|操作受限|黑名单已满|达到上限|请先登录|登录后操作')
PROFILE = re.compile(r'/user/[A-Za-z0-9_-]+/?$')
VIDEO = re.compile(r'/video/\d+/?$')

class Stop(Exception): pass

def canonical(url, pattern):
    try:
        u = urlsplit(url)
        expected=urlsplit(ORIGIN)
        if u.scheme != expected.scheme or u.netloc != expected.netloc or not pattern.fullmatch(u.path): return None
        if u.path.rstrip('/') == '/user/self': return None
        return ORIGIN + u.path.rstrip('/')
    except (ValueError, TypeError): return None

def visible(loc): return [x for x in loc.all() if x.is_visible()]
def one(loc, description):
    options = visible(loc)
    if len(options) != 1: raise Stop(f'{description}: expected one, found {len(options)}')
    return options[0]

def exact(scope, labels):
    return [x for x in visible(scope.locator(CONTROLS)) if x.inner_text().strip() in labels]

def guard(page, target, pattern):
    if canonical(page.url, pattern) != target: raise Stop('Page target changed; login or navigation required')
    for el in visible(page.locator('[role="alert"], [role="dialog"], dialog, [role="status"]')):
        if RISK.search(el.inner_text()): raise Stop('Platform refused action or requested verification')

def wait(page, ms): page.wait_for_timeout(ms)

def root_for(page):
    roots = [r for r in visible(page.locator(ROOT)) if r.locator(ITEM).count()]
    # Nested candidates refer to the same list; retain the innermost one only.
    if len(roots)>1:
        roots = [r for r in roots if not r.locator(ROOT).count()]
    if len(roots)!=1: raise Stop(f'Cannot identify a unique comment list ({len(roots)} candidates)')
    return roots[0]

COLLECT = '''(root, item) => Array.from(root.querySelectorAll(item)).map(row => {
 const links=Array.from(row.querySelectorAll('a[href*="/user/"]')).filter(a=>a.closest(item)===row);
 const names=Array.from(row.querySelectorAll('[data-e2e="comment-username"], .comment-username, [data-e2e="comment-user-name"]')).filter(n=>n.closest(item)===row);
 const named=links.filter(a=>names.some(n=>a.contains(n)||n.contains(a)));
 const picked=named.length?named:links;
 const urls=[...new Set(picked.map(a=>a.href))];
 return urls.length===1?urls[0]:null;
})'''
SCROLL = '''root => { const candidates=[root,...root.querySelectorAll('*')];
 for(let e=root.parentElement;e&&e!==document.body;e=e.parentElement)candidates.push(e);
 const e=candidates.find(e=>e.clientHeight>0&&e.scrollHeight>e.clientHeight+8&&/auto|scroll/.test(getComputedStyle(e).overflowY));
 if(!e)return {bottom:true,scrollable:false};
 e.scrollTop+=Math.max(240,e.clientHeight*.85);
 return {bottom:e.scrollTop+e.clientHeight>=e.scrollHeight-8,scrollable:true}; }'''
REPLIES = re.compile(r'^(?:展开\s*(?:\d+\s*条)?\s*(?:回复|评论)|查看更多回复|查看\s*\d+\s*条回复|展开更多回复)$')

def scan(page, target, delay=1000, scan_timeout=1800):
    guard(page,target,VIDEO)
    if not visible(page.locator(ROOT)):
        icons=visible(page.locator('[data-e2e="feed-comment-icon"]'))
        if len(icons)==1: icons[0].click()
    try: page.locator(ROOT).first.wait_for(state='visible',timeout=15000)
    except PWTimeout: raise Stop('Comment list not found; video/login/UI adapter needs inspection')
    start=time.monotonic(); seen={}; stable=0; unresolved=0
    while stable<3:
        if time.monotonic()-start>scan_timeout: raise Stop('Scan timed out; coverage not established; no blocks executed')
        guard(page,target,VIDEO); root=root_for(page); before=len(seen)
        def capture():
            nonlocal unresolved
            rows=root.evaluate(COLLECT,ITEM); unresolved=max(unresolved, sum(x is None or canonical(x,PROFILE) is None for x in rows))
            for x in rows:
                url=canonical(x,PROFILE)
                if url: seen[url]=None
        capture()
        # Only exact visible expand-replies controls within the identified comment list.
        replies=visible(root.get_by_text(REPLIES,exact=True)); expanded=False
        if replies:
            replies[0].click(timeout=5000); wait(page,delay); expanded=True; capture()
        scroll=root.evaluate(SCROLL); wait(page,delay); capture()
        stable=stable+1 if not expanded and len(seen)==before and scroll['bottom'] else 0
        print(json.dumps({'event':'scan','unique':len(seen),'stable':stable},ensure_ascii=False),flush=True)
    author=find_author(page)
    return list(seen), {'max_visible_unresolved_rows':unresolved,'coverage':'observed only; not guaranteed complete','author':author}

AUTHOR = '[data-e2e="video-author"], [data-e2e="video-author-name"], [data-e2e="feed-video-author"], [data-e2e="video-detail-author"], [data-e2e="video-info-author"]'
HEADER = '[data-e2e="user-header"], [data-e2e="user-info"], [data-e2e="profile-header"], [data-e2e="user-profile-header"], .user-header, .profile-header'
MORE = '[data-e2e="user-more"], [data-e2e="profile-more"], [data-e2e="user-more-button"], [data-e2e="user-action-more"]'
BLOCKED_TEXT = re.compile(r'^(已拉黑|拉黑成功|你已经拉黑对方|你已拉黑对方)[！!。]?
    def result(status, reason=None): return dict(status=status,**({'reason':reason} if reason else {}))
    attempted=False
    try:
        page.goto(target,wait_until='domcontentloaded',timeout=30000); wait(page,delay); guard(page,target,PROFILE)
        if blocked_state(page): return result('already')
        menu=find_more(page)
        menu.click(); wait(page,delay); guard(page,target,PROFILE)
        if blocked_state(page): return result('already')
        blocks=exact(page,{'拉黑'})
        if len(blocks)!=1: raise Stop('Cannot identify unique block option')
        attempted=True; blocks[0].click(); wait(page,delay); guard(page,target,PROFILE)
        dialogs=[d for d in visible(page.locator('[role="dialog"],dialog')) if '拉黑' in d.inner_text()]
        if dialogs:
            if len(dialogs)!=1: raise Stop('Ambiguous confirmation dialog')
            buttons=exact(dialogs[0],{'确认拉黑','确定拉黑','确认','确定','拉黑'})
            if len(buttons)!=1: raise Stop('Cannot identify unique confirmation')
            buttons[0].click(); wait(page,delay); guard(page,target,PROFILE)
        if blocked_state(page): return result('blocked')
        # Reload and check persisted state; a blocked profile may no longer have a menu.
        page.reload(wait_until='domcontentloaded'); wait(page,delay); guard(page,target,PROFILE)
        if blocked_state(page): return result('blocked')
        find_more(page).click(); wait(page,delay); guard(page,target,PROFILE)
        if blocked_state(page): return result('blocked')
        return result('unknown','No positive block status observed')
    except Stop as e: return result('halt',str(e))
    except Exception as e: return result('unknown' if attempted else 'halt',str(e).splitlines()[0])

def run_queue(page, targets, report, delay):
    counts={}; halted=False
    for i,target in enumerate(dict.fromkeys(targets),1):
        if canonical(target,PROFILE)!=target: raise Stop('Invalid profile target')
        r=block_one(page,target,delay); row={'event':'result','index':i,'url':target,**r}
        report.write(json.dumps(row,ensure_ascii=False)+'\n'); report.flush(); os.fsync(report.fileno())
        print(json.dumps(row,ensure_ascii=False),flush=True); counts[r['status']]=counts.get(r['status'],0)+1
        if r['status'] in {'unknown','halt'}: halted=True; break
    return counts,halted

def main():
    ap=argparse.ArgumentParser(description='Unsee: no-extension Douyin UI automation')
    ap.add_argument('--profile',default=str(Path.home()/'.unsee'/'browser')); ap.add_argument('--browser',default=None,help='Path to Chromium executable (optional)'); ap.add_argument('--headless',action='store_true'); ap.add_argument('--delay-ms',type=int,default=1000)
    sub=ap.add_subparsers(dest='command',required=True); sub.add_parser('login');
    for name in ['scan','block']:
        p=sub.add_parser(name); p.add_argument('video'); p.add_argument('--report',default=None); p.add_argument('--scan-timeout',type=int,default=1800)
    a=ap.parse_args(); target=None
    if a.command!='login':
        target=canonical(a.video,VIDEO)
        if not target: ap.error('Use a full https://www.douyin.com/video/<id> URL, not a short link')
    if a.delay_ms<500: ap.error('delay-ms must be >=500')
    if a.command=='login' and a.headless: ap.error('Login requires a visible browser')
    profile=Path(a.profile).expanduser().resolve(); profile.mkdir(parents=True,exist_ok=True,mode=0o700)
    executable=a.browser or shutil.which('chromium') or shutil.which('chromium-browser')
    try:
        with sync_playwright() as pw:
            ctx=pw.chromium.launch_persistent_context(str(profile),headless=a.headless,executable_path=executable,locale='zh-CN')
            try:
                page=ctx.pages[0] if ctx.pages else ctx.new_page()
                page.goto(target or ORIGIN,wait_until='domcontentloaded',timeout=30000)
                if a.command=='login':
                    input('Complete login in the browser, then press Enter here. Session remains local. '); return 0
                urls,meta=scan(page,target,a.delay_ms,a.scan_timeout)
                if a.command=='block': urls=order_targets(urls,meta['author'])
                path=Path(a.report or f'unsee-{time.time_ns()}.jsonl'); path.parent.mkdir(parents=True,exist_ok=True)
                with path.open('x',encoding='utf-8') as f:
                    f.write(json.dumps({'event':'scan_complete','video':target,'targets':urls,**meta},ensure_ascii=False)+'\n'); f.flush(); os.fsync(f.fileno())
                    if a.command=='scan': print(json.dumps({'event':'summary','found':len(urls),'report':str(path),**meta},ensure_ascii=False)); return 0
                    p=ctx.new_page(); counts,halted=run_queue(p,urls,f,a.delay_ms)
                    summary={'event':'summary','found':len(urls),'counts':counts,'unprocessed':len(urls)-sum(counts.values()),'halted':halted,'report':str(path),**meta}; f.write(json.dumps(summary,ensure_ascii=False)+'\n'); print(json.dumps(summary,ensure_ascii=False)); return 2 if halted else 0
            finally: ctx.close()
    except KeyboardInterrupt: print('Stopped by user; previous recorded results are retained.',file=sys.stderr); return 130
    except Exception as e: print(f'Stopped: {e}',file=sys.stderr); return 2

if __name__=='__main__': sys.exit(main())
)

def find_author(page):
    urls=page.locator(AUTHOR).evaluate_all("""els => els.flatMap(e=>{
        if(e.closest('[data-e2e=comment-list],.comment-mainContent,[data-e2e=comment-item],.comment-item'))return [];
        return [e,...e.querySelectorAll('a[href]'),e.closest('a[href]')].filter(a=>a&&a.matches('a[href]')).map(a=>a.href);
    })""")
    ids={v for url in urls if (v:=canonical(url,PROFILE))}
    return next(iter(ids)) if len(ids)==1 else None

def order_targets(targets,author):
    if not author or canonical(author,PROFILE)!=author: raise Stop('Video author not uniquely identified; no blocks executed')
    return [v for v in dict.fromkeys(targets) if v!=author]+[author]

def find_more(page):
    named=page.get_by_role('button',name=re.compile(r'^(更多|更多操作|更多设置|…|⋯|\.\.\.)
    def result(status, reason=None): return dict(status=status,**({'reason':reason} if reason else {}))
    attempted=False
    try:
        page.goto(target,wait_until='domcontentloaded',timeout=30000); wait(page,delay); guard(page,target,PROFILE)
        menu=one(page.locator('button, [role="button"]').filter(has_not_text=re.compile(r'\S')).and_(page.locator('[aria-label="更多"], [aria-label="更多操作"], [title="更多"], [title="更多操作"]')).or_(page.get_by_role('button',name=re.compile(r'^(更多|更多操作|更多设置|…|\.\.\.)$'))),'profile more menu')
        menu.click(); wait(page,delay); guard(page,target,PROFILE)
        if len(exact(page,{'解除拉黑','取消拉黑'}))==1: return result('already')
        blocks=exact(page,{'拉黑'})
        if len(blocks)!=1: raise Stop('Cannot identify unique block option')
        attempted=True; blocks[0].click(); wait(page,delay); guard(page,target,PROFILE)
        dialogs=[d for d in visible(page.locator('[role="dialog"],dialog')) if '拉黑' in d.inner_text()]
        if dialogs:
            if len(dialogs)!=1: raise Stop('Ambiguous confirmation dialog')
            buttons=exact(dialogs[0],{'确认拉黑','确定拉黑','确认','确定','拉黑'})
            if len(buttons)!=1: raise Stop('Cannot identify unique confirmation')
            buttons[0].click(); wait(page,delay); guard(page,target,PROFILE)
        def verified():
            return len(exact(page,{'解除拉黑','取消拉黑'}))==1 or any(re.fullmatch(r'(已拉黑|拉黑成功)[！!。]?',e.inner_text().strip()) for e in visible(page.locator('[role="alert"],[role="status"]')))
        if verified(): return result('blocked')
        # A fresh reload verifies persisted state instead of trusting an optimistic UI.
        page.reload(wait_until='domcontentloaded'); wait(page,delay); guard(page,target,PROFILE)
        menu.click(); wait(page,delay); guard(page,target,PROFILE)
        if verified(): return result('blocked')
        return result('unknown','No positive block status observed')
    except Stop as e: return result('halt',str(e))
    except Exception as e: return result('unknown' if attempted else 'halt',str(e).splitlines()[0])

def run_queue(page, targets, report, delay):
    counts={}; halted=False
    for i,target in enumerate(dict.fromkeys(targets),1):
        if canonical(target,PROFILE)!=target: raise Stop('Invalid profile target')
        r=block_one(page,target,delay); row={'event':'result','index':i,'url':target,**r}
        report.write(json.dumps(row,ensure_ascii=False)+'\n'); report.flush(); os.fsync(report.fileno())
        print(json.dumps(row,ensure_ascii=False),flush=True); counts[r['status']]=counts.get(r['status'],0)+1
        if r['status'] in {'unknown','halt'}: halted=True; break
    return counts,halted

def main():
    ap=argparse.ArgumentParser(description='Unsee: no-extension Douyin UI automation')
    ap.add_argument('--profile',default=str(Path.home()/'.unsee'/'browser')); ap.add_argument('--browser',default=None,help='Path to Chromium executable (optional)'); ap.add_argument('--headless',action='store_true'); ap.add_argument('--delay-ms',type=int,default=1000)
    sub=ap.add_subparsers(dest='command',required=True); sub.add_parser('login');
    for name in ['scan','block']:
        p=sub.add_parser(name); p.add_argument('video'); p.add_argument('--report',default=None); p.add_argument('--scan-timeout',type=int,default=1800)
    a=ap.parse_args(); target=None
    if a.command!='login':
        target=canonical(a.video,VIDEO)
        if not target: ap.error('Use a full https://www.douyin.com/video/<id> URL, not a short link')
    if a.delay_ms<500: ap.error('delay-ms must be >=500')
    if a.command=='login' and a.headless: ap.error('Login requires a visible browser')
    profile=Path(a.profile).expanduser().resolve(); profile.mkdir(parents=True,exist_ok=True,mode=0o700)
    executable=a.browser or shutil.which('chromium') or shutil.which('chromium-browser')
    try:
        with sync_playwright() as pw:
            ctx=pw.chromium.launch_persistent_context(str(profile),headless=a.headless,executable_path=executable,locale='zh-CN')
            try:
                page=ctx.pages[0] if ctx.pages else ctx.new_page()
                page.goto(target or ORIGIN,wait_until='domcontentloaded',timeout=30000)
                if a.command=='login':
                    input('Complete login in the browser, then press Enter here. Session remains local. '); return 0
                urls,meta=scan(page,target,a.delay_ms,a.scan_timeout)
                path=Path(a.report or f'unsee-{time.time_ns()}.jsonl'); path.parent.mkdir(parents=True,exist_ok=True)
                with path.open('x',encoding='utf-8') as f:
                    f.write(json.dumps({'event':'scan_complete','video':target,'targets':urls,**meta},ensure_ascii=False)+'\n'); f.flush(); os.fsync(f.fileno())
                    if a.command=='scan': print(json.dumps({'event':'summary','found':len(urls),'report':str(path),**meta},ensure_ascii=False)); return 0
                    p=ctx.new_page(); counts,halted=run_queue(p,urls,f,a.delay_ms)
                    summary={'event':'summary','found':len(urls),'counts':counts,'unprocessed':len(urls)-sum(counts.values()),'halted':halted,'report':str(path),**meta}; f.write(json.dumps(summary,ensure_ascii=False)+'\n'); print(json.dumps(summary,ensure_ascii=False)); return 2 if halted else 0
            finally: ctx.close()
    except KeyboardInterrupt: print('Stopped by user; previous recorded results are retained.',file=sys.stderr); return 130
    except Exception as e: print(f'Stopped: {e}',file=sys.stderr); return 2

if __name__=='__main__': sys.exit(main())
)).or_(page.locator('[aria-label="更多"], [aria-label="更多操作"], [title="更多"], [title="更多操作"]')).or_(page.locator(MORE))
    # Unlabelled icon fallback only within the profile header: inline SVG with three aligned circles.
    icon=page.locator(HEADER).locator('button, [role="button"]').filter(has=page.locator('svg:has(circle:nth-of-type(3)):not(:has(circle:nth-of-type(4)))'))
    candidates=named.or_(icon)
    return one(candidates,'profile more menu')

def blocked_state(page):
    if len(exact(page,{'解除拉黑','取消拉黑'}))==1:return True
    status=page.locator('[role="alert"], [role="status"], [data-e2e="user-block-status"], [data-e2e="block-status"]')
    if any(BLOCKED_TEXT.fullmatch(e.inner_text().strip()) for e in visible(status)):return True
    # Plain text status in a recognized profile header; never inspect arbitrary biography/comment text.
    plain=page.locator(HEADER).get_by_text(re.compile(r'^(你已经拉黑对方|你已拉黑对方)[！!。]?
    def result(status, reason=None): return dict(status=status,**({'reason':reason} if reason else {}))
    attempted=False
    try:
        page.goto(target,wait_until='domcontentloaded',timeout=30000); wait(page,delay); guard(page,target,PROFILE)
        menu=one(page.locator('button, [role="button"]').filter(has_not_text=re.compile(r'\S')).and_(page.locator('[aria-label="更多"], [aria-label="更多操作"], [title="更多"], [title="更多操作"]')).or_(page.get_by_role('button',name=re.compile(r'^(更多|更多操作|更多设置|…|\.\.\.)$'))),'profile more menu')
        menu.click(); wait(page,delay); guard(page,target,PROFILE)
        if len(exact(page,{'解除拉黑','取消拉黑'}))==1: return result('already')
        blocks=exact(page,{'拉黑'})
        if len(blocks)!=1: raise Stop('Cannot identify unique block option')
        attempted=True; blocks[0].click(); wait(page,delay); guard(page,target,PROFILE)
        dialogs=[d for d in visible(page.locator('[role="dialog"],dialog')) if '拉黑' in d.inner_text()]
        if dialogs:
            if len(dialogs)!=1: raise Stop('Ambiguous confirmation dialog')
            buttons=exact(dialogs[0],{'确认拉黑','确定拉黑','确认','确定','拉黑'})
            if len(buttons)!=1: raise Stop('Cannot identify unique confirmation')
            buttons[0].click(); wait(page,delay); guard(page,target,PROFILE)
        def verified():
            return len(exact(page,{'解除拉黑','取消拉黑'}))==1 or any(re.fullmatch(r'(已拉黑|拉黑成功)[！!。]?',e.inner_text().strip()) for e in visible(page.locator('[role="alert"],[role="status"]')))
        if verified(): return result('blocked')
        # A fresh reload verifies persisted state instead of trusting an optimistic UI.
        page.reload(wait_until='domcontentloaded'); wait(page,delay); guard(page,target,PROFILE)
        menu.click(); wait(page,delay); guard(page,target,PROFILE)
        if verified(): return result('blocked')
        return result('unknown','No positive block status observed')
    except Stop as e: return result('halt',str(e))
    except Exception as e: return result('unknown' if attempted else 'halt',str(e).splitlines()[0])

def run_queue(page, targets, report, delay):
    counts={}; halted=False
    for i,target in enumerate(dict.fromkeys(targets),1):
        if canonical(target,PROFILE)!=target: raise Stop('Invalid profile target')
        r=block_one(page,target,delay); row={'event':'result','index':i,'url':target,**r}
        report.write(json.dumps(row,ensure_ascii=False)+'\n'); report.flush(); os.fsync(report.fileno())
        print(json.dumps(row,ensure_ascii=False),flush=True); counts[r['status']]=counts.get(r['status'],0)+1
        if r['status'] in {'unknown','halt'}: halted=True; break
    return counts,halted

def main():
    ap=argparse.ArgumentParser(description='Unsee: no-extension Douyin UI automation')
    ap.add_argument('--profile',default=str(Path.home()/'.unsee'/'browser')); ap.add_argument('--browser',default=None,help='Path to Chromium executable (optional)'); ap.add_argument('--headless',action='store_true'); ap.add_argument('--delay-ms',type=int,default=1000)
    sub=ap.add_subparsers(dest='command',required=True); sub.add_parser('login');
    for name in ['scan','block']:
        p=sub.add_parser(name); p.add_argument('video'); p.add_argument('--report',default=None); p.add_argument('--scan-timeout',type=int,default=1800)
    a=ap.parse_args(); target=None
    if a.command!='login':
        target=canonical(a.video,VIDEO)
        if not target: ap.error('Use a full https://www.douyin.com/video/<id> URL, not a short link')
    if a.delay_ms<500: ap.error('delay-ms must be >=500')
    if a.command=='login' and a.headless: ap.error('Login requires a visible browser')
    profile=Path(a.profile).expanduser().resolve(); profile.mkdir(parents=True,exist_ok=True,mode=0o700)
    executable=a.browser or shutil.which('chromium') or shutil.which('chromium-browser')
    try:
        with sync_playwright() as pw:
            ctx=pw.chromium.launch_persistent_context(str(profile),headless=a.headless,executable_path=executable,locale='zh-CN')
            try:
                page=ctx.pages[0] if ctx.pages else ctx.new_page()
                page.goto(target or ORIGIN,wait_until='domcontentloaded',timeout=30000)
                if a.command=='login':
                    input('Complete login in the browser, then press Enter here. Session remains local. '); return 0
                urls,meta=scan(page,target,a.delay_ms,a.scan_timeout)
                path=Path(a.report or f'unsee-{time.time_ns()}.jsonl'); path.parent.mkdir(parents=True,exist_ok=True)
                with path.open('x',encoding='utf-8') as f:
                    f.write(json.dumps({'event':'scan_complete','video':target,'targets':urls,**meta},ensure_ascii=False)+'\n'); f.flush(); os.fsync(f.fileno())
                    if a.command=='scan': print(json.dumps({'event':'summary','found':len(urls),'report':str(path),**meta},ensure_ascii=False)); return 0
                    p=ctx.new_page(); counts,halted=run_queue(p,urls,f,a.delay_ms)
                    summary={'event':'summary','found':len(urls),'counts':counts,'unprocessed':len(urls)-sum(counts.values()),'halted':halted,'report':str(path),**meta}; f.write(json.dumps(summary,ensure_ascii=False)+'\n'); print(json.dumps(summary,ensure_ascii=False)); return 2 if halted else 0
            finally: ctx.close()
    except KeyboardInterrupt: print('Stopped by user; previous recorded results are retained.',file=sys.stderr); return 130
    except Exception as e: print(f'Stopped: {e}',file=sys.stderr); return 2

if __name__=='__main__': sys.exit(main())
),exact=True)
    return bool(visible(plain))

def block_one(page,target,delay=1000):
    def result(status, reason=None): return dict(status=status,**({'reason':reason} if reason else {}))
    attempted=False
    try:
        page.goto(target,wait_until='domcontentloaded',timeout=30000); wait(page,delay); guard(page,target,PROFILE)
        menu=one(page.locator('button, [role="button"]').filter(has_not_text=re.compile(r'\S')).and_(page.locator('[aria-label="更多"], [aria-label="更多操作"], [title="更多"], [title="更多操作"]')).or_(page.get_by_role('button',name=re.compile(r'^(更多|更多操作|更多设置|…|\.\.\.)$'))),'profile more menu')
        menu.click(); wait(page,delay); guard(page,target,PROFILE)
        if len(exact(page,{'解除拉黑','取消拉黑'}))==1: return result('already')
        blocks=exact(page,{'拉黑'})
        if len(blocks)!=1: raise Stop('Cannot identify unique block option')
        attempted=True; blocks[0].click(); wait(page,delay); guard(page,target,PROFILE)
        dialogs=[d for d in visible(page.locator('[role="dialog"],dialog')) if '拉黑' in d.inner_text()]
        if dialogs:
            if len(dialogs)!=1: raise Stop('Ambiguous confirmation dialog')
            buttons=exact(dialogs[0],{'确认拉黑','确定拉黑','确认','确定','拉黑'})
            if len(buttons)!=1: raise Stop('Cannot identify unique confirmation')
            buttons[0].click(); wait(page,delay); guard(page,target,PROFILE)
        def verified():
            return len(exact(page,{'解除拉黑','取消拉黑'}))==1 or any(re.fullmatch(r'(已拉黑|拉黑成功)[！!。]?',e.inner_text().strip()) for e in visible(page.locator('[role="alert"],[role="status"]')))
        if verified(): return result('blocked')
        # A fresh reload verifies persisted state instead of trusting an optimistic UI.
        page.reload(wait_until='domcontentloaded'); wait(page,delay); guard(page,target,PROFILE)
        menu.click(); wait(page,delay); guard(page,target,PROFILE)
        if verified(): return result('blocked')
        return result('unknown','No positive block status observed')
    except Stop as e: return result('halt',str(e))
    except Exception as e: return result('unknown' if attempted else 'halt',str(e).splitlines()[0])

def run_queue(page, targets, report, delay):
    counts={}; halted=False
    for i,target in enumerate(dict.fromkeys(targets),1):
        if canonical(target,PROFILE)!=target: raise Stop('Invalid profile target')
        r=block_one(page,target,delay); row={'event':'result','index':i,'url':target,**r}
        report.write(json.dumps(row,ensure_ascii=False)+'\n'); report.flush(); os.fsync(report.fileno())
        print(json.dumps(row,ensure_ascii=False),flush=True); counts[r['status']]=counts.get(r['status'],0)+1
        if r['status'] in {'unknown','halt'}: halted=True; break
    return counts,halted

def main():
    ap=argparse.ArgumentParser(description='Unsee: no-extension Douyin UI automation')
    ap.add_argument('--profile',default=str(Path.home()/'.unsee'/'browser')); ap.add_argument('--browser',default=None,help='Path to Chromium executable (optional)'); ap.add_argument('--headless',action='store_true'); ap.add_argument('--delay-ms',type=int,default=1000)
    sub=ap.add_subparsers(dest='command',required=True); sub.add_parser('login');
    for name in ['scan','block']:
        p=sub.add_parser(name); p.add_argument('video'); p.add_argument('--report',default=None); p.add_argument('--scan-timeout',type=int,default=1800)
    a=ap.parse_args(); target=None
    if a.command!='login':
        target=canonical(a.video,VIDEO)
        if not target: ap.error('Use a full https://www.douyin.com/video/<id> URL, not a short link')
    if a.delay_ms<500: ap.error('delay-ms must be >=500')
    if a.command=='login' and a.headless: ap.error('Login requires a visible browser')
    profile=Path(a.profile).expanduser().resolve(); profile.mkdir(parents=True,exist_ok=True,mode=0o700)
    executable=a.browser or shutil.which('chromium') or shutil.which('chromium-browser')
    try:
        with sync_playwright() as pw:
            ctx=pw.chromium.launch_persistent_context(str(profile),headless=a.headless,executable_path=executable,locale='zh-CN')
            try:
                page=ctx.pages[0] if ctx.pages else ctx.new_page()
                page.goto(target or ORIGIN,wait_until='domcontentloaded',timeout=30000)
                if a.command=='login':
                    input('Complete login in the browser, then press Enter here. Session remains local. '); return 0
                urls,meta=scan(page,target,a.delay_ms,a.scan_timeout)
                path=Path(a.report or f'unsee-{time.time_ns()}.jsonl'); path.parent.mkdir(parents=True,exist_ok=True)
                with path.open('x',encoding='utf-8') as f:
                    f.write(json.dumps({'event':'scan_complete','video':target,'targets':urls,**meta},ensure_ascii=False)+'\n'); f.flush(); os.fsync(f.fileno())
                    if a.command=='scan': print(json.dumps({'event':'summary','found':len(urls),'report':str(path),**meta},ensure_ascii=False)); return 0
                    p=ctx.new_page(); counts,halted=run_queue(p,urls,f,a.delay_ms)
                    summary={'event':'summary','found':len(urls),'counts':counts,'unprocessed':len(urls)-sum(counts.values()),'halted':halted,'report':str(path),**meta}; f.write(json.dumps(summary,ensure_ascii=False)+'\n'); print(json.dumps(summary,ensure_ascii=False)); return 2 if halted else 0
            finally: ctx.close()
    except KeyboardInterrupt: print('Stopped by user; previous recorded results are retained.',file=sys.stderr); return 130
    except Exception as e: print(f'Stopped: {e}',file=sys.stderr); return 2

if __name__=='__main__': sys.exit(main())
