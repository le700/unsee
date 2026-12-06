"""Unsee: local, sequential native-UI automation. No private APIs."""
import argparse, json, os, re, shutil, sys, time
from contextlib import ExitStack
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, TimeoutError as PWTimeout, Error as PWError

ORIGIN = 'https://www.douyin.com'
ITEM = '[data-e2e="comment-item"], .comment-item'
ROOT = '[data-e2e="comment-list"], .comment-mainContent'
SITE_BLOCK_PANEL = '.modal-pannel'
CONTROLS = 'button, [role="button"], [role="menuitem"], li'
RISK = re.compile('验证码|安全验证|操作频繁|操作受限|黑名单已满|达到上限|请先登录|登录后操作')
PROFILE = re.compile(r'/user/[A-Za-z0-9_-]+/?$')
VIDEO = re.compile(r'/(?:video|note)/\d+/?$')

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
    for el in visible(page.locator('[role="alert"], [role="dialog"], dialog, [role="status"], '+SITE_BLOCK_PANEL)):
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
# Row signatures omit descendant replies and controls. They are used only in
# memory to detect new rows, including multiple replies from the same account.
ROW_KEYS = '''(root,item) => Array.from(root.querySelectorAll(item)).map(row=>{
 const id=row.getAttribute('data-comment-id')||row.getAttribute('data-cid');
 if(id)return 'id:'+id;
 const copy=row.cloneNode(true);
 copy.querySelectorAll(item+', .replyContainer, button, [role="button"], [role="status"], [role="progressbar"]').forEach(e=>e.remove());
 return JSON.stringify([Array.from(copy.querySelectorAll('a[href*="/user/"]')).map(a=>a.getAttribute('href')),copy.textContent.replace(/\\s+/g,' ').trim()]);
})'''
SCROLL = '''(root,reset) => {
 const ancestors=[root]; for(let e=root.parentElement;e&&e!==document.body;e=e.parentElement)ancestors.push(e);
 const rows=Array.from(root.querySelectorAll('[data-e2e="comment-item"], .comment-item'));
 const candidates=[...ancestors,...Array.from(root.querySelectorAll('*')).filter(e=>rows.every(r=>e.contains(r)))];
 const e=candidates.find(e=>e.clientHeight>0&&e.scrollHeight>e.clientHeight+8&&/auto|scroll/.test(getComputedStyle(e).overflowY));
 if(!e)return {bottom:true,moved:false};
 const before=e.scrollTop;
 e.scrollTop=reset?0:before+Math.max(1,Math.floor(e.clientHeight*.7));
 return {bottom:e.scrollTop+e.clientHeight>=e.scrollHeight-8,moved:Math.abs(e.scrollTop-before)>0};
}'''
LOADING = re.compile(r'^(?:加载中|正在加载|加载更多中)[…\.。\s]*$')


# Read labels, ownership and loading state from one DOM generation. A locator
# indexed before a reply arrives can point at a different button afterwards.
REPLY_BUTTON = r'''(button, item) => {
    const row = button.closest(item);
    const list = button.closest('[data-e2e="comment-list"], .comment-mainContent');
    if (!row || !list?.contains(row)) return false;
    if (button.closest('a, [data-e2e="video-item"], [data-e2e="note-item"], [data-e2e="recommend-list"]')) return false;
    const label = button.innerText.trim();
    if (label === '展开更多') {
        return button.tagName === 'BUTTON' && button.closest('.replyContainer')?.closest(item) === row;
    }
    return /^(?:展开\s*(?:\d+\s*条)?\s*(?:回复|评论)|查看更多回复|查看\s*\d+\s*条回复|展开更多回复)$/.test(label);
}'''
REPLY_STATE = '''(buttons, item) => {
    const qualifies = ''' + REPLY_BUTTON + ''';
    let first = null, count = 0, disabled = false;
    for (const [index, button] of buttons.entries()) {
        if (!qualifies(button, item)) continue;
        first ??= index;
        count++;
        disabled ||= button.matches(':disabled') ||
            button.closest('[aria-disabled]')?.getAttribute('aria-disabled')?.toLowerCase() === 'true';
    }
    return {first, count, disabled};
}'''


def visible_buttons(root):
    return root.locator('button:visible, [role="button"]:visible')


def reply_controls(root):
    return visible_buttons(root).evaluate_all(REPLY_STATE, ITEM)


def scan_loading(root, disabled=False):
    return (disabled or root.get_attribute('aria-busy')=='true' or
            bool(visible(root.locator('[aria-busy="true"], [role="progressbar"]'))) or
            bool(visible(root.get_by_text(LOADING,exact=True))))


def scan_execution_allowed(meta):
    return meta.get('scan_status')=='observed_end' and not meta.get('max_visible_unresolved_rows')


def scan(page, target, delay=1000, scan_timeout=1800, *, progress_timeout=8):
    from collections import Counter
    guard(page,target,VIDEO)
    deadline=time.monotonic()+scan_timeout
    seen={}; unresolved=0; stable=0; virtualized=False; clicks=0; reason=None
    poll=max(20,min(delay,250))

    def snapshot():
        nonlocal unresolved
        guard(page,target,VIDEO)
        root=root_for(page)
        rows=root.evaluate(COLLECT,ITEM)
        unresolved=max(unresolved,sum(canonical(x,PROFILE) is None for x in rows))
        for x in rows:
            url=canonical(x,PROFILE)
            if url:seen[url]=None
        keys=Counter(root.evaluate(ROW_KEYS,ITEM))
        controls=reply_controls(root)
        return root,keys,controls,scan_loading(root,controls['disabled'])

    def pause(until):
        remaining=min(until,deadline)-time.monotonic()
        if remaining>0:wait(page,min(poll,max(1,int(remaining*1000))))

    def settle(before, until, owner=None):
        """Observe during loading; never click again until new rows settle."""
        last=None; quiet_since=None; progress=False
        while time.monotonic()<min(until,deadline):
            pause(until)
            try:
                state=snapshot()
                _,keys,controls,busy=state
                current=Counter(owner.evaluate(ROW_KEYS,ITEM)) if owner is not None else keys
            except (Stop, PWTimeout):
                # A missing list can be transient; a changed target or platform
                # verification must still abort immediately.
                guard(page,target,VIDEO)
                last=None; quiet_since=None
                continue
            if owner is not None and not owner.evaluate('e=>e.isConnected'):
                return None, 'reply_owner_detached'
            progress=progress or bool(current-before)
            signature=(current,controls['count'],busy)
            if signature!=last:quiet_since=time.monotonic();last=signature
            if not busy and quiet_since is not None and time.monotonic()-quiet_since>=max(.04,delay/1000):
                if owner is None or progress:return state,None
        return None, 'scan_timeout' if time.monotonic()>=deadline else ('reply_no_progress' if owner is not None and not progress else 'loading_unsettled')

    try:
        if not visible(page.locator(ROOT)):
            icons=visible(page.locator('[data-e2e="feed-comment-icon"]'))
            if len(icons)==1:icons[0].click(timeout=max(1,min(5000,int((deadline-time.monotonic())*1000))))
        page.locator(ROOT).first.wait_for(state='visible',timeout=max(1,min(15000,int((deadline-time.monotonic())*1000))))
        initial_until=min(deadline,time.monotonic()+progress_timeout)
        while True:
            try:
                root,keys,controls,busy=snapshot();break
            except Stop:
                guard(page,target,VIDEO)
                if time.monotonic()>=initial_until:raise
                pause(initial_until)
        reset=root.evaluate(SCROLL,True)
        if reset['moved'] or busy:
            state,reason=settle(keys,min(deadline,time.monotonic()+progress_timeout))
            if state:
                root,new,controls,busy=state;virtualized|=bool(keys-new);keys=new
        stuck=0
        while reason is None and stable<3:
            if time.monotonic()>=deadline:reason='scan_timeout';break
            root,now,controls,busy=snapshot();virtualized|=bool(keys-now);keys=now
            if busy:
                state,reason=settle(keys,min(deadline,time.monotonic()+progress_timeout))
                if state:
                    root,new,controls,busy=state;virtualized|=bool(keys-new);keys=new
                continue
            if controls['count']:
                # Pin the verified node. Never let Playwright retarget the click
                # by index when the list changes during actionability checks.
                with ExitStack() as handles:
                    candidates = visible_buttons(root).nth(controls['first']).element_handles()
                    if not candidates:
                        continue
                    button = candidates[0]
                    handles.callback(button.dispose)
                    if not button.evaluate(REPLY_BUTTON, ITEM) or not button.is_enabled():
                        continue
                    owner_handle=button.evaluate_handle('(e,item)=>e.closest(item)',ITEM)
                    handles.callback(owner_handle.dispose)
                    owner=owner_handle.as_element()
                    if owner is None:reason='reply_owner_missing';break
                    before=Counter(owner.evaluate(ROW_KEYS,ITEM))
                    try:
                        button.click(timeout=max(1,min(5000,int((deadline-time.monotonic())*1000))))
                    except PWError:
                        if button.evaluate('e=>e.isConnected'):raise
                        reason='reply_control_detached'
                        break
                    clicks+=1
                    state,reason=settle(before,min(deadline,time.monotonic()+progress_timeout),owner)
                if state:
                    root,new,controls,busy=state;virtualized|=bool(keys-new);keys=new
                stable=0;stuck=0
                continue
            scroll=root.evaluate(SCROLL,False)
            state,reason=settle(keys,min(deadline,time.monotonic()+progress_timeout))
            if state:
                root,new,controls,busy=state
                changed=new!=keys;virtualized|=bool(keys-new);keys=new
                stable=stable+1 if scroll['bottom'] and not changed and not controls['count'] else 0
                stuck=stuck+1 if not scroll['bottom'] and not scroll['moved'] and not changed else 0
                if stuck>=3:reason='scroll_no_progress'
            print(json.dumps({'event':'scan','unique':len(seen),'stable':stable},ensure_ascii=False),flush=True)
    except (Stop,PWTimeout):
        guard(page,target,VIDEO)
        reason='comment_list_unavailable' if time.monotonic()<deadline else 'scan_timeout'
    # Even reaching a stable observed end does not prove that every comment was loaded.
    if reason is None and virtualized:reason='virtualized_coverage_unverified'
    if reason is None and unresolved:reason='unresolved_comment_rows'
    status='incomplete' if reason else 'observed_end'
    return list(seen), {'max_visible_unresolved_rows':unresolved,'coverage':'observed only; not guaranteed complete',
                        'author':find_author(page),'scan_status':status,'scan_stop_reason':reason,
                        'virtualized_or_removed_rows':virtualized,'reply_clicks':clicks}

AUTHOR = '[data-e2e="video-author"], [data-e2e="video-author-name"], [data-e2e="feed-video-author"], [data-e2e="video-detail-author"], [data-e2e="video-info-author"], [data-e2e="note-author"], [data-e2e="note-author-name"], [data-e2e="user-info"], .user-info'
HEADER = '[data-e2e="user-header"], [data-e2e="user-info"], [data-e2e="profile-header"], [data-e2e="user-profile-header"], .user-header, .profile-header'
MORE = '[data-e2e="user-more"], [data-e2e="profile-more"], [data-e2e="user-more-button"], [data-e2e="user-action-more"]'
BLOCKED_TEXT = re.compile(r'^(已拉黑|拉黑成功|你(?:已经|已)拉黑对方(?:[，,]\s*无法查看其作品)?)[！!。]?$')
FULL_BLOCKED_TEXT = re.compile(r'^你(?:已经|已)拉黑对方[，,]\s*无法查看其作品[！!。]?$')

def find_author(page):
    urls=page.locator(AUTHOR).evaluate_all("""els => els.flatMap(e=>{
        if(e.closest('[data-e2e=comment-list],.comment-mainContent,[data-e2e=comment-item],.comment-item'))return [];
        return [e,...e.querySelectorAll('a[href]'),e.closest('a[href]')].filter(a=>a&&a.matches('a[href]')).map(a=>a.href);
    })""")
    ids={v for url in urls if (v:=canonical(url,PROFILE))}
    return next(iter(ids)) if len(ids)==1 else None

def order_targets(targets,author,exclude_author=False):
    if not author or canonical(author,PROFILE)!=author: raise Stop('Video author not uniquely identified; no blocks executed')
    return [v for v in dict.fromkeys(targets) if v!=author]+([] if exclude_author else [author])

def protected_profiles(values):
    result = set()
    for raw in values:
        url = canonical(raw, PROFILE)
        if not url:
            raise Stop('Invalid protected profile; use a full Douyin profile URL')
        result.add(url)
    return result


def prepare_targets(targets, author, *, must_order=False, exclude_author=False, protected=()):
    protected = set(protected)
    if must_order or exclude_author:
        targets = order_targets(targets, author, exclude_author)
    if exclude_author:
        protected.add(author)
    return [v for v in targets if v not in protected], protected


def select_only_profile(targets, observed, protected, raw=None):
    """Restrict a fresh scan to one explicitly approved, unprotected account."""
    if raw is None:
        return list(targets)
    url = canonical(raw, PROFILE)
    if not url or url in protected or url not in observed or url not in targets:
        raise Stop('Selected profile is invalid, protected or absent from this scan; no blocks executed')
    return [url]


# Recognize three disconnected, similarly sized, aligned filled dots in a single SVG path.
# Sample the actual geometry, not the arbitrary path command syntax.
DOT_PATH = r"""button => {
    const paths=button.querySelectorAll('svg path');
    if(paths.length!==1)return false;
    const p=paths[0]; if(getComputedStyle(p).fill==='none')return false;
    const b=p.getBBox(); if(!b.width||!b.height)return false;
    const N=60, grid=new Uint8Array(N*N), components=[];
    for(let y=0;y<N;y++)for(let x=0;x<N;x++){
        if(p.isPointInFill(new DOMPoint(b.x+(x+.5)*b.width/N,b.y+(y+.5)*b.height/N)))grid[y*N+x]=1;
    }
    for(let i=0;i<grid.length;i++)if(grid[i]){
        let q=[i], x0=N,y0=N,x1=0,y1=0;grid[i]=0;
        for(let j=0;j<q.length;j++){
            const k=q[j],x=k%N,y=Math.floor(k/N);
            x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
            for(const n of [x>0?k-1:-1,x<N-1?k+1:-1,y>0?k-N:-1,y<N-1?k+N:-1])if(n>=0&&grid[n]){grid[n]=0;q.push(n);}
        }
        components.push({x:(x0+x1+1)*b.width/(2*N),y:(y0+y1+1)*b.height/(2*N),w:(x1-x0+1)*b.width/N,h:(y1-y0+1)*b.height/N});
    }
    if(components.length!==3)return false;
    const d=components.flatMap(c=>[c.w,c.h]); if(Math.max(...d)>1.65*Math.min(...d))return false;
    const size=Math.max(...d);
    const aligned=(axis,cross)=>{
        const v=components.slice().sort((a,b)=>a[axis]-b[axis]);
        const gaps=[v[1][axis]-v[0][axis],v[2][axis]-v[1][axis]];
        return Math.max(...v.map(c=>c[cross]))-Math.min(...v.map(c=>c[cross]))<size*.5&&Math.min(...gaps)>size*.9&&Math.max(...gaps)<1.4*Math.min(...gaps);
    };
    return aligned('x','y')||aligned('y','x');
}"""

def find_more(page):
    # Prefer the actual profile action container when present. Never fall back
    # to another page region when the recognized container is ambiguous.
    detail=page.locator('#user_detail_element')
    if detail.count():
        if detail.count()!=1 or not detail.is_visible():
            raise Stop('Profile action container hidden or ambiguous')
        scope=detail
    else:
        scope=page.locator('body')
    named=scope.get_by_role('button',name=re.compile(r'^(更多|更多操作|更多设置|…|⋯|\.\.\.)$')).or_(scope.locator('[aria-label="更多"], [aria-label="更多操作"], [title="更多"], [title="更多操作"]')).or_(scope.locator(MORE))
    candidates=visible(named)
    if candidates:return one(named,'profile more menu')
    # Fallback for older fixtures/layouts when the action container is absent.
    icons=[]
    for button in visible(scope.locator('button, [role="button"]').filter(has=page.locator('svg'))):
        if button.evaluate("e => !!e.closest('a, nav, aside, footer, [role=navigation], [role=dialog], [data-e2e=comment-list], [data-e2e=comment-item], [data-e2e=video-item], [data-e2e=note-item], .comment-item, .comment-mainContent')"):continue
        if button.locator('svg:has(circle:nth-of-type(3)):not(:has(circle:nth-of-type(4)))').count() or button.evaluate(DOT_PATH):icons.append(button)
    if len(icons)!=1:raise Stop(f'profile more icon: expected one, found {len(icons)}')
    return icons[0]

def blocked_state(page):
    if len(exact(page,{'解除拉黑','取消拉黑'}))==1:return True
    status=page.locator('[role="alert"], [role="status"], [data-e2e="user-block-status"], [data-e2e="block-status"]')
    if any(BLOCKED_TEXT.fullmatch(e.inner_text().strip()) for e in visible(status)):return True
    plain=page.locator(HEADER).get_by_text(re.compile(r'^(你已经拉黑对方|你已拉黑对方)[！!。]?$'),exact=True)
    if visible(plain):return True
    for e in visible(page.get_by_text(FULL_BLOCKED_TEXT,exact=True)):
        if not e.evaluate("e => !!e.closest('a, [contenteditable], [data-e2e*=comment], [data-e2e*=bio], [data-e2e*=signature], [data-e2e=video-item], [data-e2e=note-item], .bio, .signature')"):
            return True
    return False

def find_block_confirmation(page):
    # The real profile uses a roleless panel. Require the block-specific
    # explanation and both exact buttons in the same visible panel.
    panels = page.locator('[role="dialog"], dialog').or_(page.locator(SITE_BLOCK_PANEL))
    dialogs = [d for d in visible(panels) if '拉黑' in d.inner_text()]
    if not dialogs: return None
    if len(dialogs) != 1: raise Stop('Ambiguous confirmation dialog')
    d = dialogs[0]
    buttons = exact(d, {'确认拉黑', '确定拉黑', '确认', '确定', '拉黑'})
    if len(buttons) != 1: raise Stop('Cannot identify unique confirmation')
    if not d.evaluate("""e => e.matches('[role="dialog"], dialog')"""):
        if (not re.search(r'拉黑后[，,]', d.inner_text()) or
                buttons[0].inner_text().strip() != '确认拉黑' or len(exact(d, {'取消'})) != 1):
            raise Stop('Cannot verify the roleless block confirmation')
    return buttons[0]


def block_one(page,target,delay=1000):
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
        confirm=find_block_confirmation(page)
        if confirm is not None:
            confirm.click(); wait(page,delay); guard(page,target,PROFILE)
        if blocked_state(page): return result('blocked')
        # Reload and check persisted state; a blocked profile may no longer have a menu.
        page.reload(wait_until='domcontentloaded'); wait(page,delay); guard(page,target,PROFILE)
        if blocked_state(page): return result('blocked')
        find_more(page).click(); wait(page,delay); guard(page,target,PROFILE)
        if blocked_state(page): return result('blocked')
        return result('unknown','No positive block status observed')
    except Stop as e: return result('halt',str(e))
    except Exception as e: return result('unknown' if attempted else 'halt',str(e).splitlines()[0])

def run_queue(page, targets, report, delay, protected=()):
    targets = tuple(dict.fromkeys(targets))
    if set(targets).intersection(protected):
        raise Stop('Protected profile in execution queue; no blocks executed')
    if any(canonical(target, PROFILE) != target for target in targets):
        raise Stop('Invalid profile target; no blocks executed')
    counts={}; halted=False
    for i,target in enumerate(targets,1):
        r=block_one(page,target,delay); row={'event':'result','index':i,'url':target,**r}
        report.write(json.dumps(row,ensure_ascii=False)+'\n'); report.flush(); os.fsync(report.fileno())
        print(json.dumps(row,ensure_ascii=False),flush=True); counts[r['status']]=counts.get(r['status'],0)+1
        if r['status'] not in {'blocked','already'}: halted=True; break
    return counts,halted

def main():
    ap=argparse.ArgumentParser(description='Unsee: no-extension Douyin UI automation')
    ap.add_argument('--profile',default=str(Path.home()/'.unsee'/'browser')); ap.add_argument('--browser',default=None,help='Path to Chromium executable (optional)'); ap.add_argument('--headless',action='store_true'); ap.add_argument('--delay-ms',type=int,default=1000)
    sub=ap.add_subparsers(dest='command',required=True); sub.add_parser('login');
    for name in ['scan','block']:
        p=sub.add_parser(name); p.add_argument('video'); p.add_argument('--report',default=None); p.add_argument('--scan-timeout',type=int,default=1800); author_mode=p.add_mutually_exclusive_group(); author_mode.add_argument('--exclude-author',dest='exclude_author',action='store_true',default=True,help='Exclude the post author (default)'); author_mode.add_argument('--include-author',dest='exclude_author',action='store_false',help='Include the author only after eligible commenters'); p.add_argument('--protect-profile', action='append', default=[], metavar='URL', help='Never block this Douyin profile; repeat as needed'); p.add_argument('--only-profile', metavar='URL', help='Restrict a fresh scan to one explicitly approved profile; incompatible with --include-author')
    a=ap.parse_args(); target=None
    if a.command!='login':
        target=canonical(a.video,VIDEO)
        if not target: ap.error('Use a full https://www.douyin.com/video/<id> or /note/<id> URL, not a short link')
    if getattr(a, 'only_profile', None) is not None and not a.exclude_author:
        ap.error('--only-profile is incompatible with --include-author')
    if a.delay_ms<500: ap.error('delay-ms must be >=500')
    if a.command=='login' and a.headless: ap.error('Login requires a visible browser')
    try:
        protected=protected_profiles(getattr(a, 'protect_profile', ()))
    except Stop as e:
        ap.error(str(e))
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
                observed = set(urls)
                meta['only_profile']=canonical(a.only_profile, PROFILE) if a.only_profile else None
                meta['observed_unique']=len(observed)
                meta['exclude_author']=a.exclude_author
                guarded=set(protected)
                if a.exclude_author and meta['author']:guarded.add(meta['author'])
                try:
                    urls, guarded = prepare_targets(urls, meta['author'], must_order=a.command=='block',
                                                    exclude_author=a.exclude_author, protected=protected)
                    urls=select_only_profile(urls, observed, guarded, a.only_profile)
                except Stop as e:
                    meta['scan_status']='incomplete'
                    meta['scan_stop_reason']=meta['scan_stop_reason'] or 'target_plan_rejected'
                    meta['target_plan_error']=str(e)
                    urls=[]
                meta['protected_skipped']=len(observed.intersection(guarded))
                meta['observed_eligible']=len(urls)
                if not scan_execution_allowed(meta):urls=[]
                path=Path(a.report or f'unsee-{time.time_ns()}.jsonl'); path.parent.mkdir(parents=True,exist_ok=True)
                with path.open('x',encoding='utf-8') as f:
                    f.write(json.dumps({'event':'scan_complete' if scan_execution_allowed(meta) else 'scan_incomplete','video':target,'targets':urls,**meta},ensure_ascii=False)+'\n'); f.flush(); os.fsync(f.fileno())
                    if not scan_execution_allowed(meta):
                        summary={'event':'summary','found':len(urls),'report':str(path),'halted':True,**meta}
                        f.write(json.dumps(summary,ensure_ascii=False)+'\n');f.flush();os.fsync(f.fileno())
                        print(json.dumps(summary,ensure_ascii=False)); return 2
                    if a.command=='scan': print(json.dumps({'event':'summary','found':len(urls),'report':str(path),**meta},ensure_ascii=False)); return 0
                    p=ctx.new_page(); counts,halted=run_queue(p,urls,f,a.delay_ms,guarded)
                    summary={'event':'summary','found':len(urls),'counts':counts,'unprocessed':len(urls)-sum(counts.values()),'halted':halted,'report':str(path),**meta}; f.write(json.dumps(summary,ensure_ascii=False)+'\n'); print(json.dumps(summary,ensure_ascii=False)); return 2 if halted else 0
            finally: ctx.close()
    except KeyboardInterrupt: print('Stopped by user; previous recorded results are retained.',file=sys.stderr); return 130
    except Exception as e: print(f'Stopped: {e}',file=sys.stderr); return 2

if __name__=='__main__': sys.exit(main())
