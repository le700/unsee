/* Requires cloud_native_preview.js in the same hosted JS invocation.
 * Read-only bounded scan. The host may supply its documented list-scroll callback.
 */
async function unseeBoundedScan(tab, request, host = {}) {
  const origin = 'https://www.douyin.com';
  const profile = raw => {
    try {
      if (typeof raw !== 'string' || raw !== raw.trim() || /[\x00-\x20\x7f]/.test(raw)) return null;
      const u = new URL(raw);
      return u.origin === origin && !u.username && !u.password && /^\/user\/[A-Za-z0-9_-]+\/?$/.test(u.pathname) && u.pathname.replace(/\/$/, '') !== '/user/self' ? origin + u.pathname.replace(/\/$/, '') : null;
    } catch (_) { return null; }
  };
  const started = Date.now(), budgetMs = 30000, maxActions = 12, maxSamples = 80, pollsPerAction = 12;
  // Existing preview validates the request, opens the list if necessary, and checks identity.
  const initial = await unseePreview(tab, request);
  const seen = new Set(initial.commentCandidates || []), seenAll = new Set(), rowIdentities = new Map();
  const author = initial.author;
  const protectedSet = new Set((request.protectProfiles || []).map(profile));
  let samples = 0, replyClicks = 0, scrolls = 0, removed = 0, additions = 0;
  let unresolved = initial.unresolvedRowsMax || 0, endObserved = initial.endMarkerObserved, last = null;
  let identityValid = !!author, baselineRows = 0, previousKeys = null;
  const events = [];
  const finish = (reason, status = 'incomplete') => ({...initial, mode:'bounded_read_only_scan', scanStatus:status, stopReason:reason,
    coverage:'unknown_bounded_observation', complete:false, executionAvailable:false, accountWrites:0,
    automaticPagination:replyClicks > 0, automaticScrolling:scrolls > 0, uiClicks:initial.uiClicks+replyClicks, replyClicks, scrolls, scanSamples:samples,
    author:identityValid ? author : null, authorCandidate:identityValid ? initial.authorCandidate : null,
    authorStatus:identityValid ? initial.authorStatus : 'unknown', commentCandidates:identityValid ? [...seen] : [],
    initialObservedUnique:initial.observedUnique, observedUnique:samples ? seenAll.size : initial.observedUnique, observedCommentCandidates:seen.size, unresolvedRowsMax:unresolved, rowsRemovedObserved:initial.rowsRemovedObserved || removed > 0,
    baselineRows, addedRowObservations:additions, removedRowObservations:removed, endMarkerObserved:endObserved,
    pendingReplyControls:last ? last.pendingReplies : initial.pendingReplyControls, activeLoadingNow:last ? !!last.busy : initial.activeLoadingNow, lastScrollTop:last?.scroll?.top ?? null,
    events, limits:{budgetMs,maxActions,maxSamples,pollsPerAction}});
  if (initial.scanStatus !== 'observed_loaded' || !author) return finish(initial.stopReason || 'initial_preview_incomplete');
  const pw = tab.playwright;
  // No DOM mutation in evaluate. Layout, text and links only.
  const read = () => pw.evaluate(() => {
    const ITEM='[data-e2e="comment-item"], .comment-item', ROOT='[data-e2e="comment-list"], .comment-mainContent';
    const AUTHOR='[data-e2e="video-author"], [data-e2e="video-author-name"], [data-e2e="feed-video-author"], [data-e2e="video-detail-author"], [data-e2e="video-info-author"], [data-e2e="note-author"], [data-e2e="note-author-name"], [data-e2e="user-info"], .user-info';
    const REC='[data-e2e="recommend-list"], [data-e2e="recommend-item"]';
    const visible=e=>!!e && !e.closest('[hidden], [aria-hidden="true"]') && e.getClientRects().length>0 && getComputedStyle(e).visibility==='visible';
    const all=(scope,sel)=>Array.from(scope.querySelectorAll(sel)).filter(visible);
    const text=e=>(e.innerText||'').trim();
    const rowsOf=r=>all(r,ITEM).filter(e=>!e.closest(REC));
    const roots=all(document,ROOT).filter(e=>!e.closest(REC));
    const inner=roots.filter(e=>!roots.some(other=>other!==e && e.contains(other)));
    const same=roots.length && roots.every(e=>rowsOf(e).length===rowsOf(roots[0]).length && rowsOf(e).every(r=>rowsOf(roots[0]).includes(r)));
    const root=same && inner.length===1 ? inner[0] : null;
    const selector=e=>{const parts=[];for(let n=e;n&&n!==document.documentElement;n=n.parentElement)parts.unshift('*:nth-child('+(Array.from(n.parentElement.children).indexOf(n)+1)+')');return 'html > '+parts.join(' > ');};
    const authors=new Set();
    for(const e of all(document,AUTHOR)) if(!e.closest(ROOT+', '+ITEM+', '+REC)) for(const a of [e.closest('a[href]'),...all(e,'a[href]')]) if(visible(a)&&a.pathname.startsWith('/user/')) authors.add(a.href);
    const risk=all(document,'[role="alert"], [role="dialog"], [role="status"], dialog, .modal-pannel').some(e=>/验证码|安全验证|操作频繁|操作受限|请先登录|登录后操作/.test(text(e)));
    if(!root)return {href:location.href,authorUrls:[...authors],risk,rootValid:false};
    const rows=rowsOf(root).map(row=>{
      const links=all(row,'a[href]').filter(a=>a.closest(ITEM)===row&&a.pathname.startsWith('/user/'));
      const names=all(row,'[data-e2e="comment-username"], [data-e2e="comment-user-name"], .comment-username').filter(e=>e.closest(ITEM)===row);
      const named=links.filter(a=>names.some(n=>a.contains(n)||n.contains(a)));
      const urls=[...new Set((named.length?named:links).map(a=>a.href))];
      // Key is a heuristic only; preserve multiplicities for repeated replies.
      const own=all(row,'*').filter(e=>!e.children.length&&e.closest(ITEM)===row&&!e.closest('button, [role="button"], .replyContainer')).map(text).join(' ');
      const id=row.getAttribute('data-comment-id')||row.getAttribute('data-cid');
      return {urls,id,key:id||JSON.stringify([urls,own])};
    });
    let scroller=null;
    for(let e=root;e&&e!==document.body&&e!==document.documentElement;e=e.parentElement){
      if(roots.includes(e) && e.clientHeight>0 && e.scrollHeight>e.clientHeight+1 && /^(auto|scroll|overlay)$/.test(getComputedStyle(e).overflowY)){scroller=e;break;}
    }
    const clip=e=>{const b=e.getBoundingClientRect();let l=Math.max(0,b.left),r=Math.min(innerWidth,b.right),t=Math.max(0,b.top),d=Math.min(innerHeight,b.bottom);for(let p=e.parentElement;p&&p!==document.body;p=p.parentElement){const style=getComputedStyle(p),q=p.getBoundingClientRect();if(/^(auto|scroll|overlay|hidden|clip)$/.test(style.overflowY)){t=Math.max(t,q.top+p.clientTop);d=Math.min(d,q.top+p.clientTop+p.clientHeight);}if(/^(auto|scroll|overlay|hidden|clip)$/.test(style.overflowX)){l=Math.max(l,q.left+p.clientLeft);r=Math.min(r,q.left+p.clientLeft+p.clientWidth);}}return {l,r,t,d};};
    const inView=e=>{const b=clip(e);return b.r>b.l&&b.d>b.t;};
    const controls=all(root,'button, [role="button"]').filter(e=>{
      const label=text(e),row=e.closest(ITEM),container=e.closest('.replyContainer');
      if(!row||!root.contains(row)||e.closest(REC+', a[href]')||e.disabled||e.getAttribute('aria-disabled')==='true')return false;
      if(label==='展开更多')return e.tagName==='BUTTON'&&!!container&&container.closest(ITEM)===row;
      return /^(?:展开\s*(?:\d+\s*条)?\s*(?:回复|评论)|查看更多回复|查看\s*\d+\s*条回复|展开更多回复)$/.test(label);
    });
    const reply=controls.find(inView);
    const leaves=all(root,'*').filter(e=>!e.children.length&&!e.closest(REC));
    const busy=roots.some(e=>e.getAttribute('aria-busy')==='true')||all(root,'[aria-busy="true"], [role="progressbar"]').length>0||leaves.some(e=>/^(?:加载中|正在加载|加载更多中)[…。\.\s]*$/.test(text(e))&&(e.closest(ITEM+', .replyContainer')||inView(e)));
    let scroll=null;
    if(scroller){const b=clip(scroller);const x=Math.floor((b.l+b.r)/2),y=Math.floor((b.t+b.d)/2);const hit=document.elementFromPoint(x,y);scroll={selector:selector(scroller),top:scroller.scrollTop,max:Math.max(0,scroller.scrollHeight-scroller.clientHeight),deltaY:Math.max(1,Math.floor(scroller.clientHeight*.7)),x,y,usable:b.r>b.l&&b.d>b.t&&!!hit&&scroller.contains(hit)};}
    return {href:location.href,authorUrls:[...authors],risk,rootValid:true,rows,busy,pendingReplies:controls.length,
      replySelector:reply?selector(reply)+':text-is('+JSON.stringify(text(reply))+'):visible':null,
      endMarker:leaves.some(e=>text(e)==='暂时没有更多评论'),scroll};
  });
  const canonicalPost = raw => {try{const u=new URL(raw);return u.origin===origin&&!u.username&&!u.password?origin+u.pathname.replace(/\/$/,''):null;}catch(_){return null;}};
  const counts=keys=>{const m=new Map();for(const k of keys)m.set(k,(m.get(k)||0)+1);return m;};
  const diff=(a,b)=>{let n=0;for(const [k,v] of a)n+=Math.max(0,v-(b.get(k)||0));return n;};
  const remaining=()=>Date.now()-started<budgetMs&&samples<maxSamples;
  async function sample(){
    if(!remaining())return 'scan_budget_exhausted';
    let s;try{s=await read();}catch(_){return 'host_dom_query_failed';} samples++;
    if(!s||canonicalPost(s.href)!==initial.target){identityValid=false;return 'target_changed';}
    if(s.risk)return 'platform_or_login_guard';
    if(!Array.isArray(s.authorUrls)){identityValid=false;return 'invalid_author_snapshot';}
    const ids=new Set(s.authorUrls.map(profile));
    if(ids.size!==1||!ids.has(author)){identityValid=false;return 'author_conflict';}
    if(!s.rootValid||!Array.isArray(s.rows))return 'comment_list_unavailable_or_ambiguous';
    const keys=[];let bad=0;
    for(const row of s.rows){const ids=new Set(Array.isArray(row?.urls)?row.urls.map(profile):[]);if(ids.size!==1||ids.has(null)){bad++;continue;}const p=[...ids][0];if(row.id){if(rowIdentities.has(row.id)&&rowIdentities.get(row.id)!==p){identityValid=false;return 'comment_identity_conflict';}rowIdentities.set(row.id,p);}seenAll.add(p);keys.push(JSON.stringify([p,row.key]));if(p!==author&&!protectedSet.has(p))seen.add(p);}
    unresolved=Math.max(unresolved,bad);endObserved ||= s.endMarker===true;
    const current=counts(keys);
    if(previousKeys){additions+=diff(current,previousKeys);removed+=diff(previousKeys,current);}else baselineRows=keys.length;
    previousKeys=current;last={...s,keys:current};
    if(bad)return 'unresolved_comment_rows';
    return null;
  }
  const wait=()=>new Promise(resolve=>setTimeout(resolve,200));
  async function settle(before,action){
    let stable=0,signature=null,progress=false;
    for(let i=0;i<pollsPerAction;i++){
      if(!remaining())return 'scan_budget_exhausted';
      await wait();const stop=await sample();if(stop)return stop;
      const rowProgress=diff(last.keys,before.keys)>0;
      const moved=action==='scroll'&&last.scroll&&before.scroll&&last.scroll.selector===before.scroll.selector&&last.scroll.top>before.scroll.top+0.5;
      progress ||= rowProgress||!!moved;
      const sig=JSON.stringify([[...last.keys],last.busy,last.pendingReplies,last.endMarker,last.scroll?.top,last.scroll?.max]);
      stable=!last.busy&&sig===signature?stable+1:0;signature=sig;
      if(stable>=2&&(action==='initial'||progress))return null;
    }
    return last?.busy?'loading_unsettled':action==='initial'?'initial_sample_unsettled':action+'_no_progress';
  }
  let stop=await sample();if(stop)return finish(stop);
  stop=await settle(last,'initial');if(stop)return finish(stop);
  while(remaining()&&replyClicks+scrolls<maxActions){
    // Revalidate after every wait and before deciding a UI action.
    if(last.busy)return finish('loading_unsettled');
    const before=last, beforeSeen=seen.size, beforeAdded=additions,beforeRemoved=removed;
    let action;
    if(last.replySelector){action='reply';try{await pw.locator(last.replySelector).click();replyClicks++;}catch(_){return finish('reply_click_failed');}}
    else if(last.scroll&&last.scroll.top<last.scroll.max-1){
      if(typeof host.scrollList!=='function')return finish('scroll_capability_unavailable');
      if(!last.scroll.usable)return finish('scroll_target_not_visible');
      action='scroll';try{await host.scrollList({...last.scroll});scrolls++;}catch(_){return finish('scroll_action_failed');}
    }else{
      if(last.pendingReplies)return finish('pending_replies_outside_view');
      return finish(last.endMarker?'observed_end_marker':'bottom_without_end_marker',last.endMarker?'observed_end':'incomplete');
    }
    stop=await settle(before,action);
    events.push({action,newCandidates:seen.size-beforeSeen,addedRows:additions-beforeAdded,removedRows:removed-beforeRemoved,scrollTopBefore:before.scroll?.top??null,scrollTopAfter:last?.scroll?.top??null,stopReason:stop});
    if(stop)return finish(stop);
  }
  return finish('scan_budget_exhausted');
}
