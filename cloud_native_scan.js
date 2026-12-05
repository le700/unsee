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
  // Managed cloud-browser calls are slower than local Playwright calls.
  // Presets stay finite, and an exhausted traversal never claims completeness.
  const thorough = request?.scanDepth === 'thorough';
  const started = Date.now(), budgetMs = thorough ? 240000 : 30000,
    maxActions = thorough ? 160 : 12, maxSamples = thorough ? 640 : 80,
    pollsPerAction = thorough ? 8 : 12;
  // Existing preview validates the request, opens the list if necessary, and checks identity.
  const initial = await unseePreview(tab, request);
  const seen = new Set(initial.commentCandidates || []), seenAll = new Set(), rowIdentities = new Map();
  const author = initial.author;
  const collect = host.collectComments === true, observedComments = new Map();
  let commentsCapped=false;
  const displayedTotals=new Set();
  const commentExport=()=>{
    const rows=identityValid?[...observedComments.values()].map(({body,ref,sender,rowId,parentRef,ambiguous,link,senderLabel})=>({body,ref,sender,rowId,parentRef,ambiguous,senderLabel,relation:link?(parentRef?"thread_parent":"unresolved_reply_parent"):"top_level"})):[];
    return {format:'unsee-comment-evidence-v1',rows,coverage:'observed_only',capped:commentsCapped,
      missingBody:rows.filter(r=>r.body.kind==='unavailable').length,
      ambiguousRows:rows.filter(r=>r.ambiguous).length, accountWrites:0};
  };
  const protectedSet = new Set((request.protectProfiles || []).map(profile));
  let samples = 0, replyClicks = 0, scrolls = 0, removed = 0, additions = 0, scrollResets = 0;
  let unresolved = initial.unresolvedRowsMax || 0, transientEmptyRowsMax = 0, endObserved = initial.endMarkerObserved, last = null;
  let identityValid = !!author, baselineRows = 0, previousKeys = null;
  const events = [];
  const finish = (reason, status = 'incomplete') => ({...initial, mode:'bounded_read_only_scan', scanStatus:status, stopReason:reason,
    coverage:'unknown_bounded_observation', complete:false, executionAvailable:false, accountWrites:0,
    automaticPagination:replyClicks > 0, automaticScrolling:scrolls > 0, uiClicks:initial.uiClicks+replyClicks, replyClicks, scrolls, scanSamples:samples,
    author:identityValid ? author : null, authorCandidate:identityValid ? initial.authorCandidate : null,
    authorStatus:identityValid ? initial.authorStatus : 'unknown', commentCandidates:identityValid ? [...seen] : [],
    ...(collect ? {commentEvidence:commentExport()} : {}),
    initialObservedUnique:initial.observedUnique, observedUnique:samples ? seenAll.size : initial.observedUnique, observedCommentCandidates:seen.size, unresolvedRowsMax:unresolved, transientEmptyRowsMax, unresolvedRowsCurrent:last?.bad??initial.unresolvedRowsMax??0, pendingLoadingRowsCurrent:last?.pending??0, rowsRemovedObserved:initial.rowsRemovedObserved || removed > 0,
    baselineRows, addedRowObservations:additions, removedRowObservations:removed, scrollResetsObserved:scrollResets, endMarkerObserved:endObserved,
    pendingReplyControls:last ? last.pendingReplies : initial.pendingReplyControls, activeLoadingNow:last ? !!last.busy : initial.activeLoadingNow, lastScrollTop:last?.scroll?.top ?? null,
    displayedCommentTotal:displayedTotals.size===1?[...displayedTotals][0]:null,
    displayedCommentTotalChanged:displayedTotals.size>1,
    events, limits:{budgetMs,maxActions,maxSamples,pollsPerAction}});
  if (initial.scanStatus !== 'observed_loaded' || !author) return finish(initial.stopReason || 'initial_preview_incomplete');
  const pw = tab.playwright;
  // No DOM mutation in evaluate. Layout, text and links only.
  const read = () => pw.evaluate(({collect=false}={}) => {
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
    const loadingText=e=>/^(?:加载中|正在加载|加载更多中)[…。\.\s]*$/.test(text(e));
    const rootExplicitBusy=roots.some(e=>e.getAttribute('aria-busy')==='true');
    const scopedLoading=(scope,owner)=>scope.getAttribute('aria-busy')==='true'||all(scope,'[aria-busy="true"], [role="progressbar"]').some(e=>!e.closest(REC)&&e.closest(ITEM)===owner)||all(scope,'*').some(e=>!e.children.length&&!e.closest(REC)&&e.closest(ITEM)===owner&&loadingText(e));
    // Resolve only links owned by this row; never borrow a nested reply's avatar.
    const resolveRowAccount = row => {
      const owned = e => e.closest(ITEM) === row && !e.closest(REC);
      const links = all(row, 'a[href]').filter(a => owned(a) && a.pathname.startsWith('/user/'));
      const account = a => {
        try {
          const u = new URL(a.href);
          return u.origin === 'https://www.douyin.com' && !u.username && !u.password && /^\/user\/[A-Za-z0-9_-]+\/?$/.test(u.pathname) && u.pathname.replace(/\/$/, '') !== '/user/self' ? u.origin + u.pathname.replace(/\/$/, '') : null;
        } catch (_) { return null; }
      };
      const identities = list => new Set(list.map(account));
      const one = ids => ids.size === 1 && !ids.has(null) ? [...ids][0] : null;
      const names = all(row, '[data-e2e="comment-username"], [data-e2e="comment-user-name"], .comment-username').filter(owned);
      const named = links.filter(a => names.some(n => a.contains(n) || n.contains(a)));
      const inAvatar = a => { const box = a.closest('.comment-item-avatar'); return !!box && owned(box); };
      const avatars = links.filter(a => inAvatar(a) && all(a, 'img').some(img => owned(img) && img.closest('a[href]') === a));
      const avatar = avatars.length === 1 ? account(avatars[0]) : null;
      const result = value => ({urls: value ? [value] : [], hasLinks: links.length > 0});
      if (avatars.length > 1 || (avatars.length === 1 && !avatar)) return result(null);
      if (named.length) {
        const known = one(identities(named));
        return result(known && (!avatar || avatar === known) ? known : null);
      }
      const single = one(identities(links));
      if (single) return result(single);
      // This native nested-reply layout uses two title links separated by
      // a right-pointing reply icon. A visible avatar, if present, must agree.
      if (row.parentElement?.closest(ITEM)) {
        const titleLinks = links.filter(a => all(a, '[data-click-from="title"]').some(owned));
        const senders = titleLinks.filter(a => {
          const arrow = a.nextElementSibling, recipient = arrow?.nextElementSibling;
          return visible(arrow) && arrow.matches('div.ym1IYI4C') &&
            getComputedStyle(arrow).borderLeftStyle === 'solid' &&
            titleLinks.includes(recipient) && account(recipient) && account(a) !== account(recipient);
        });
        if (titleLinks.length === 2 && senders.length === 1) {
          const sender = account(senders[0]);
          return result(sender && (!avatar || avatar === sender) ? sender : null);
        }
      }
      // Multiple accounts: a distinct visible text link must corroborate the sole avatar.
      // Neither the DOM order nor a mentioned/replied-to account proves authorship.
      if (avatar && links.some(a => a !== avatars[0] && !inAvatar(a) && text(a) && account(a) === avatar)) return result(avatar);
      return result(null);
    };
    const bodyOf = row => {
      const scope='[data-e2e="comment-content"], [data-e2e="comment-text"], .comment-content, .FduGc_lz';
      const candidates=all(row,scope).filter(el=>el.closest(ITEM)===row&&!el.closest(REC));
      const top=candidates.filter(el=>!candidates.some(p=>p!==el&&p.contains(el)));
      if(top.length!==1)return {kind:'unavailable',text:null};
      let hasMedia=false;
      const walk=n=>{
        if(n.nodeType===3)return n.nodeValue??'';
        if(n.nodeType!==1||!visible(n)||n.closest(ITEM)!==row||n.matches('button, [role="button"], svg, script, style, .replyContainer'))return '';
        if(n.tagName==='BR')return '\n';
        if(['IMG','VIDEO','AUDIO','CANVAS'].includes(n.tagName)){
          hasMedia=true;
          const alt=n.tagName==='IMG'?n.getAttribute('alt'):null;
          return alt ? '['+alt.replace(/^\[|\]$/g,'')+']' : '';
        }
        return Array.from(n.childNodes).map(walk).join('');
      };
      const content=walk(top[0]).trim(),truncated=content.length>5000;
      return {kind:content?(hasMedia?'text_with_media':'text'):(hasMedia?'media_only':'unavailable'),
        text:content?content.slice(0,5000):null,truncated};
    };
    const labelOf=(row,url)=>{
      if(!url)return null;
      const names=all(row,'[data-click-from="title"], [data-e2e="comment-username"], [data-e2e="comment-user-name"], .comment-username').filter(el=>{
        const a=el.closest('a[href]')||el.querySelector('a[href]');
        if(!a||el.closest(ITEM)!==row||a.closest(ITEM)!==row||a.closest(REC))return false;
        try{const u=new URL(a.href);return u.origin+u.pathname.replace(/\/$/,'')===url;}catch(_){return false;}
      });
      const values=[...new Set(names.map(text).filter(Boolean))];
      return values.length===1?values[0].slice(0,200):null;
    };
    const rowElements=rowsOf(root);
    const rows=rowElements.map(row=>{
      const {urls,hasLinks} = resolveRowAccount(row);
      // Key is a heuristic only; preserve multiplicities for repeated replies.
      const own=all(row,'*').filter(e=>{const control=e.closest('button, [role="button"], .replyContainer');return !e.children.length&&e.closest(ITEM)===row&&(!control||!row.contains(control));}).map(text).join(' ');
      const id=row.getAttribute('data-comment-id')||row.getAttribute('data-cid');
      const container=row.parentElement?.closest('.replyContainer');
      // Only a truly empty account row with explicit local/ancestor loading evidence may wait.
      const loading=!hasLinks && urls.length===0 && (rootExplicitBusy||scopedLoading(row,row)||!!(container&&root.contains(container)&&scopedLoading(container,container.closest(ITEM))));
      return {urls,id,key:id||JSON.stringify([urls,own]),loading,...(collect?{body:bodyOf(row),senderLabel:labelOf(row,urls[0])}:{})};
    });
    // Relate reply rows to the nearest replyContainer's owning comment.
    // The owner is matched by row key, never by the position of a different row.
    const byElement=new Map(rowElements.map((el,i)=>[el,rows[i]]));
    for(let i=0;i<rowElements.length;i++){
      const el=rowElements[i], container=el.parentElement?.closest('.replyContainer');
      const owner=container?.closest(ITEM);
      if(owner&&owner!==el&&byElement.has(owner))rows[i].branchOwnerKey=byElement.get(owner).key;
    }
    let scroller=null;
    for(let e=root;e&&e!==document.body&&e!==document.documentElement;e=e.parentElement){
      if(roots.includes(e) && e.clientHeight>0 && e.scrollHeight>e.clientHeight+1 && /^(auto|scroll|overlay)$/.test(getComputedStyle(e).overflowY)){scroller=e;break;}
    }
    const clip=e=>{const b=e.getBoundingClientRect();let l=Math.max(0,b.left),r=Math.min(innerWidth,b.right),t=Math.max(0,b.top),d=Math.min(innerHeight,b.bottom);for(let p=e.parentElement;p&&p!==document.body;p=p.parentElement){const style=getComputedStyle(p),q=p.getBoundingClientRect();if(/^(auto|scroll|overlay|hidden|clip)$/.test(style.overflowY)){t=Math.max(t,q.top+p.clientTop);d=Math.min(d,q.top+p.clientTop+p.clientHeight);}if(/^(auto|scroll|overlay|hidden|clip)$/.test(style.overflowX)){l=Math.max(l,q.left+p.clientLeft);r=Math.min(r,q.left+p.clientLeft+p.clientWidth);}}return {l,r,t,d};};
    const inView=e=>{const b=clip(e);return b.r>b.l&&b.d>b.t;};
    const controls=all(root,'button, [role="button"], div.TWUYHHdV').filter(e=>{
      const label=text(e),row=e.closest(ITEM),container=e.closest('.replyContainer');
      if(!row||!root.contains(row)||e.closest(REC+', a[href]')||e.disabled||e.getAttribute('aria-disabled')==='true')return false;
      if(label==='展开更多')return (e.tagName==='BUTTON'||e.matches('div.TWUYHHdV'))&&!!container&&container.closest(ITEM)===row;
       if(e.matches('div.TWUYHHdV'))return false;
      return /^(?:展开\s*(?:\d+\s*条)?\s*(?:回复|评论)|查看更多回复|查看\s*\d+\s*条回复|展开更多回复)$/.test(label);
    });
    const reply=controls.find(inView);
    const replyOwnerKey=reply?byElement.get(reply.closest(ITEM))?.key??null:null;
    let replySpec=null;
    if(reply){
      const css=selector(reply), scope=selector(root), owner=reply.closest(ITEM), ownerCss=selector(owner), b=clip(reply);
      const x=Math.floor((b.l+b.r)/2),y=Math.floor((b.t+b.d)/2),hit=document.elementFromPoint(x,y);
      const matches=document.querySelectorAll(css), scopes=document.querySelectorAll(scope), owners=document.querySelectorAll(ownerCss);
      replySpec={selector:css,scope,ownerCss,label:text(reply),ownerKey:replyOwnerKey,x,y,
        verified:matches.length===1&&matches[0]===reply&&scopes.length===1&&scopes[0]===root&&owners.length===1&&owners[0]===owner&&root.contains(owner)&&owner.contains(reply)&&b.r>b.l&&b.d>b.t&&!!hit&&reply.contains(hit)};
    }
    const leaves=all(root,'*').filter(e=>!e.children.length&&!e.closest(REC));
    const busy=roots.some(e=>e.getAttribute('aria-busy')==='true')||all(root,'[aria-busy="true"], [role="progressbar"]').length>0||leaves.some(e=>/^(?:加载中|正在加载|加载更多中)[…。.\s]*$/.test(text(e))&&(e.closest(ITEM+', .replyContainer')||inView(e)));
    let scroll=null;
    if(scroller){const b=clip(scroller);const x=Math.floor((b.l+b.r)/2),y=Math.floor((b.t+b.d)/2);const hit=document.elementFromPoint(x,y);scroll={selector:selector(scroller),top:scroller.scrollTop,max:Math.max(0,scroller.scrollHeight-scroller.clientHeight),deltaY:Math.max(1,Math.floor(scroller.clientHeight*.7)),x,y,usable:b.r>b.l&&b.d>b.t&&!!hit&&scroller.contains(hit)};}
    const countsShown=[...new Set(all(document,'span,div,button').filter(
      e=>!e.children.length&&!e.closest(ITEM+', '+REC+', '+ROOT)
    ).map(e=>text(e).match(/^评论\s*[(（]\s*(\d+)\s*[)）]$/u)?.[1]).filter(Boolean).map(Number))];
    return {href:location.href,authorUrls:[...authors],risk,rootValid:true,rows,busy,pendingReplies:controls.length,countsShown,
      replySelector:replySpec?.selector??null,replyOwnerKey,replySpec,
      endMarker:leaves.some(e=>!e.closest(ITEM+', .replyContainer')&&inView(e)&&text(e)==='暂时没有更多评论'),scroll};
  }, {collect});
  const canonicalPost = raw => {try{const u=new URL(raw);return u.origin===origin&&!u.username&&!u.password?origin+u.pathname.replace(/\/$/,''):null;}catch(_){return null;}};
  const modalMatches = (raw, expected) => {
    try {
      const ids = new URL(raw).searchParams.getAll('modal_id');
      return ids.length === 0 || (ids.length === 1 && ids[0] === expected.split('/').pop());
    } catch (_) { return false; }
  };
  const counts=keys=>{const m=new Map();for(const k of keys)m.set(k,(m.get(k)||0)+1);return m;};
  const diff=(a,b)=>{let n=0;for(const [k,v] of a)n+=Math.max(0,v-(b.get(k)||0));return n;};
  const remaining=()=>Date.now()-started<budgetMs&&samples<maxSamples;
  async function sample(){
    if(!remaining())return 'scan_budget_exhausted';
    let s;try{s=await read();}catch(_){return 'host_dom_query_failed';} samples++;
    if(!s||canonicalPost(s.href)!==initial.target){identityValid=false;return 'target_changed';}
    if(!modalMatches(s.href,initial.target)){identityValid=false;return 'modal_id_mismatch';}
    if(s.risk)return 'platform_or_login_guard';
    if(!Array.isArray(s.authorUrls)){identityValid=false;return 'invalid_author_snapshot';}
    const ids=new Set(s.authorUrls.map(profile));
    if(ids.size!==1||!ids.has(author)){identityValid=false;return 'author_conflict';}
    if(!s.rootValid||!Array.isArray(s.rows))return 'comment_list_unavailable_or_ambiguous';
    for(const total of s.countsShown??[]) if(Number.isSafeInteger(total)&&total>=0) displayedTotals.add(total);
    const keys=[], owners=[], branches=new Map(), capture=[];let bad=0,pending=0;
    for(const row of s.rows){const ids=new Set(Array.isArray(row?.urls)?row.urls.map(profile):[]);if(ids.size!==1||ids.has(null)){if(Array.isArray(row?.urls)&&row.urls.length===0&&row.loading===true)pending++;else bad++;continue;}const p=[...ids][0];if(row.id){if(rowIdentities.has(row.id)&&rowIdentities.get(row.id)!==p){identityValid=false;return 'comment_identity_conflict';}rowIdentities.set(row.id,p);}seenAll.add(p);const k=JSON.stringify([p,row.key]);keys.push(k);owners.push(row.key);
      if(typeof row.branchOwnerKey==='string'){
        if(!branches.has(row.branchOwnerKey))branches.set(row.branchOwnerKey,[]);
        branches.get(row.branchOwnerKey).push(k);
      }
      if(collect && row.body)capture.push({p,row,k});
      if(p!==author&&!protectedSet.has(p))seen.add(p);}
    if(collect){
      const refs=new Map();
      const keysInSample=new Map();
      for(const {p,row,k} of capture){
        const typed=JSON.stringify(row.id?['id',row.id]:['observed',p,row.branchOwnerKey??null,row.body]);
        keysInSample.set(typed,(keysInSample.get(typed)??0)+1);
        let item=observedComments.get(typed);
        if(!item){
          if(observedComments.size>=1000){commentsCapped=true;continue;}
          item={ref:'c'+(observedComments.size+1),rowId:row.id||null,sender:p,senderLabel:row.senderLabel??null,body:row.body,parentRef:null,ambiguous:false,link:row.branchOwnerKey??null};
          observedComments.set(typed,item);
        }
        if(item.sender!==p||JSON.stringify(item.body)!==JSON.stringify(row.body)||item.link!==(row.branchOwnerKey??null)||keysInSample.get(typed)>1)item.ambiguous=true;
        const refList=refs.get(row.key)??[];
        refList.push(item.ref);
        refs.set(row.key,refList);
      }
      for(const item of observedComments.values()){
        if(!item.link)continue;
        const options=refs.get(item.link);
        if(options?.length===1 && options[0]!==item.ref){
          if(item.parentRef&&item.parentRef!==options[0])item.ambiguous=true;
          else item.parentRef=options[0];
        } else if(options?.length>1) item.ambiguous=true;
      }
    }
    unresolved=Math.max(unresolved,bad+pending);transientEmptyRowsMax=Math.max(transientEmptyRowsMax,pending);endObserved ||= s.endMarker===true;
    const current=counts(keys);
    if(previousKeys){additions+=diff(current,previousKeys);removed+=diff(previousKeys,current);}else baselineRows=keys.length;
    if(last?.scroll&&s.scroll&&last.scroll.selector===s.scroll.selector&&s.scroll.top<last.scroll.top-0.5)scrollResets++;
    previousKeys=current;last={...s,bad:bad+pending,pending,keys:current,owners:counts(owners),branches:new Map([...branches].map(([k,v])=>[k,counts(v)]))};
    if(bad)return 'unresolved_comment_rows';
    return null;
  }
  const wait=()=>new Promise(resolve=>setTimeout(resolve,200));
  const branchAdded=(before,after,owner)=>diff(after.branches.get(owner)||new Map(),before.branches.get(owner)||new Map());
  async function settle(before,action){
    let stable=0,signature=null,ownerUnconfirmed=false;
    const resetsBefore=scrollResets, owner=before.replyOwnerKey;
    for(let i=0;i<pollsPerAction;i++){
      if(!remaining())return 'scan_budget_exhausted';
      await wait();const stop=await sample();if(stop)return stop;
      const rowProgress=diff(last.keys,before.keys)>0;
      const sameScroll=last.scroll&&before.scroll&&last.scroll.selector===before.scroll.selector;
      const moved=sameScroll&&last.scroll.top>before.scroll.top+0.5;
      ownerUnconfirmed=action==='reply'&&last.owners.get(owner)!==1;
      // A reset is not itself success or failure. Require settled independent
      // evidence (new rows or forward motion). Reply success must be local to
      // the clicked owner's branch, even when the total row count is unchanged.
      const progress=action==='initial'||(action==='reply'&&!ownerUnconfirmed&&branchAdded(before,last,owner)>0)||
        (action==='scroll'&&(rowProgress||moved));
      const sig=JSON.stringify([[...last.keys],[...last.branches].map(([k,v])=>[k,[...v]]),last.busy,last.pending,last.pendingReplies,last.endMarker,last.scroll?.top,last.scroll?.max]);
      stable=!last.busy&&!last.pending&&sig===signature?stable+1:0;signature=sig;
      if(stable>=2&&progress)return null;
    }
    if(last?.pending)return 'unresolved_comment_rows';
    if(last?.busy)return 'loading_unsettled';
    if(action==='reply'&&ownerUnconfirmed)return 'reply_owner_unconfirmed';
    if(action==='scroll'&&scrollResets>resetsBefore)return 'scroll_reset_without_confirmed_progress';
    return action==='initial'?'initial_sample_unsettled':action+'_no_progress';
  }
  let stop=await sample();if(stop)return finish(stop);
  stop=await settle(last,'initial');if(stop)return finish(stop);
  while(remaining()&&replyClicks+scrolls<maxActions){
    // Revalidate after every wait and before deciding a UI action.
    if(last.pending)return finish('unresolved_comment_rows');
    if(last.busy)return finish('loading_unsettled');
    let before=last, beforeSeen=seen.size, beforeAdded=additions,beforeRemoved=removed,beforeResets=scrollResets;
    let action;
    if(last.replySelector){
      if(typeof last.replyOwnerKey!=='string'||last.owners.get(last.replyOwnerKey)!==1)return finish('reply_owner_unconfirmed');
      const planned=last.replySpec;
      if(!planned?.verified)return finish('reply_target_unverified');
      // Re-read immediately before clicking. Guard URL/modal, author, unique list, owner and hit point.
      stop=await sample();if(stop)return finish(stop);
      const live=last.replySpec;
      if(last.busy||last.pending||!live?.verified||last.owners.get(last.replyOwnerKey)!==1||
        live.selector!==planned.selector||live.scope!==planned.scope||live.ownerCss!==planned.ownerCss||live.ownerKey!==planned.ownerKey||live.label!==planned.label)return finish('reply_target_changed_or_unverified');
      before=last;beforeSeen=seen.size;beforeAdded=additions;beforeRemoved=removed;beforeResets=scrollResets;
      action='reply';
      try{
        if(typeof host.clickReply==='function')await host.clickReply({...live});
        else await pw.locator(live.selector).click();
        replyClicks++;
      }catch(_){return finish('reply_click_failed');}
    }
    else if(last.scroll&&last.scroll.top<last.scroll.max-1){
      if(typeof host.scrollList!=='function')return finish('scroll_capability_unavailable');
      if(!last.scroll.usable)return finish('scroll_target_not_visible');
      action='scroll';try{await host.scrollList({...last.scroll});scrolls++;}catch(_){return finish('scroll_action_failed');}
    }else{
      if(last.pendingReplies)return finish('pending_replies_outside_view');
      return finish(last.endMarker?'observed_end_marker':'bottom_without_end_marker',last.endMarker?'observed_end':'incomplete');
    }
    stop=await settle(before,action);
    events.push({action,newCandidates:seen.size-beforeSeen,addedRows:additions-beforeAdded,removedRows:removed-beforeRemoved,branchAddedRows:action==='reply'&&last?.owners.get(before.replyOwnerKey)===1?branchAdded(before,last,before.replyOwnerKey):null,scrollResets:scrollResets-beforeResets,scrollTopBefore:before.scroll?.top??null,scrollTopAfter:last?.scroll?.top??null,stopReason:stop});
    if(stop)return finish(stop);
  }
  return finish('scan_budget_exhausted');
}

/* Bind only the CUA Tab object supplied by the host, using its confirmed
 * scroll([x,y], "down", 0.65) method. The default is the same Tab object;
 * pass a separately exposed CUA handle explicitly if the host uses one.
 */
async function unseeCuaScan(tab, request, cuaTab = tab, clickReply, options = {}) {
  const scrollList = typeof cuaTab?.scroll === 'function' ? async spec => {
    if (!spec.usable || !Number.isInteger(spec.x) || !Number.isInteger(spec.y)) throw new Error('invalid_scroll_point');
    await cuaTab.scroll([spec.x, spec.y], 'down', 0.65);
  } : undefined;
  return unseeBoundedScan(tab, request, {scrollList,clickReply,collectComments:options.collectComments===true});
}

/** Read-only comment evidence for an explicitly requested review. */
async function unseeCollectComments(tab, request, cuaTab = tab, clickReply) {
  return unseeCuaScan(tab, request, cuaTab, clickReply, {collectComments:true});
}
