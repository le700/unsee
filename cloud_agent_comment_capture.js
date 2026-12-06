/* Browser-session entry point. Only reads rendered Douyin UI and uses its
 * visible expand/scroll controls. Load this file as JS in the Agent's cloud
 * browser tool, not in the page or browser DevTools. */
async function unseeCaptureCloudComments(tab, target, options={}) {
  const W=/^https:\/\/www\.douyin\.com\/(video|note)\/\d+$/;
  const P=/^https:\/\/www\.douyin\.com\/user\/(?!self$)[\w-]+$/;
  if (!W.test(target) || await tab.url()!==target) throw Error('wrong_source_tab');
  const explicit=options.maxComments!==undefined;
  const maxComments=explicit?options.maxComments:1000;
  if(!Number.isSafeInteger(maxComments)||maxComments<1||maxComments>20000)throw Error('invalid_max_comments');
  const checkpointStride=explicit?Math.max(25,Math.ceil(maxComments/30)):25;
  const maxSteps=explicit?Math.max(180,maxComments*4):180;
  const maxTime=explicit?Math.max(240000,Math.min(7200000,maxComments*450)):240000;
  const root='[data-e2e="comment-list"],.comment-mainContent';
  const item='[data-e2e="comment-item"],.comment-item';
  const roots=tab.playwright.locator(root).filter({visible:true});
  if (!await roots.count()) {
    const badge=tab.playwright.getByText(/^评论\s*[(（][\d.]+万?[)）]$/).filter({visible:true});
    if (await badge.count()!==1) throw Error('comment_entry_unavailable');
    await badge.click({timeout:5000});
  }
  await roots.first().waitFor({state:'visible',timeout:9000});
  const saved=options.resume;
  if(saved&&(saved.target!==target||saved.maxComments!==options.maxComments||
      saved.rowsRemovedObserved!==false))throw Error('scan_checkpoint_source_changed');
  const restored=saved?.commentEvidence.rows??[];
  const rows=[], byKey=new Map(), paths=new Map();
  const identity=r=>r.rowId?'id:'+r.rowId:JSON.stringify([r.sender,r.body,r.parentRef]);
  for(const r of restored){
    if(r.ref!=='c'+(rows.length+1)||byKey.has(identity(r))||r.ambiguous)throw Error('invalid_scan_checkpoint');
    byKey.set(identity(r),r); rows.push(r);
  }
  const counts=new Set(saved?.captureState?.counts??[]), started=Date.now();
  const resumable=saved?.stopReason==='browser_interrupted'||saved?.stopReason==='scan_in_progress'?saved.captureState:null;
  const state=resumable?.tabId===tab.id?resumable:null;
  let cursor=state?.cursor??null, documentId=state?.documentId??null;
  let verified=state?.verified??0, auditGoal=state?.auditGoal??null;
  let auditing=!!auditGoal, sawEnd=state?.sawEnd??false, sawBusy=state?.sawBusy??false;
  let anchor=state?.anchor??null;
  for(const [path,ref] of state?.parents??[])paths.set(path,ref);
  let author=saved?.author??null,sample,lastSaved=-25,phase='sample',stable=0,lastSignature='',capped=false,reason='scan_budget_exhausted';
  let timedOut=false;
  if(explicit&&verified===maxComments){rewind();auditing=true;auditGoal='requested_comment_limit';}
  function rewind(){
    cursor=null; anchor=null; verified=0; paths.clear(); stable=0; lastSignature='';
    sawEnd=false; sawBusy=false;
  }
  async function capture() {
    return tab.playwright.evaluate(({root,item,cursor,documentId,anchor,limit})=>{
      const visible=e=>!!e?.getClientRects().length&&!e.closest('[hidden],[aria-hidden="true"]')&&
        getComputedStyle(e).visibility==='visible';
      const all=(e,s)=>{
        const matches=e.querySelectorAll(s);
        if(matches.length>64)throw Error('comment_page_metadata_ambiguous');
        return [...matches].filter(visible);
      };
      const region=all(document,root);
      const leaf=region.filter(r=>!region.some(s=>s!==r&&r.contains(s)));
      if (leaf.length!==1) throw Error('ambiguous_comment_list');
      const r=leaf[0],href=a=>a.origin+a.pathname, epoch=performance.timeOrigin;
      if(documentId!==null&&documentId!==epoch)return {reset:true};
      const at=path=>path.reduce((e,i)=>e?.children[i],r);
      if(anchor){
        const e=at(anchor.path);
        if(!e?.matches(item)||e.getAttribute('data-comment-id')!==anchor.id)
          throw Error('comment_cursor_mismatch');
      }
      const authorSelector='[data-e2e*="video-author"],[data-e2e*="note-author"],[data-e2e="video-detail-author"],[data-e2e="video-info-author"],[data-e2e="user-info"],.user-info';
      const authors=[...new Set(all(document,':is('+authorSelector+'):not(:is('+root+','+item+') *)')
        .flatMap(e=>[e.closest('a[href]'),...all(e,'a[href]')])
        .filter(e=>visible(e)&&e.pathname.startsWith('/user/')).map(href))];
      function readRow(e){
        // Skip nested comment subtrees even when a parent has thousands of replies.
        const owned=[],stack=[[e,0]];
        let nodes=0;
        let chars=0;
        while(stack.length){
          const top=stack.at(-1), n=top[0].childNodes[top[1]++];
          if(!n){stack.pop();continue;}
          if(++nodes>1024)throw Error('comment_row_too_complex');
          if(n.nodeType===3){chars+=n.length;if(chars>32000)throw Error('comment_row_too_large');continue;}
          if(n.nodeType!==1||n.matches(item))continue;
          if(owned.length>=256)throw Error('comment_row_too_complex');
          owned.push(n);stack.push([n,0]);
        }
        const own=s=>owned.filter(a=>a.matches(s)&&visible(a));
        const content=own('.FduGc_lz,[data-e2e="comment-content"],[data-e2e="comment-text"]')[0];
        const links=own('a[href*="/user/"]').filter(a=>!content?.contains(a));
        const labels=links.filter(a=>a.querySelector('[data-click-from="title"]'));
        const avatars=links.filter(a=>a.closest('.comment-item-avatar')&&a.querySelector('img'));
        const ids=[...new Set(links.map(href))];
        const arrow=labels.filter(a=>a.nextElementSibling?.matches('div.ym1IYI4C')&&labels.includes(a.nextElementSibling.nextElementSibling));
        const from=ids.length===1?(labels[0]??links[0]):arrow.length===1&&
          (!avatars.length||avatars.length===1&&href(avatars[0])===href(arrow[0]))?arrow[0]:
          avatars.length===1?labels.find(a=>href(a)===href(avatars[0])):null;
        if(content?.querySelector(item))throw Error('comment_body_ownership_conflict');
        const media=content?own('img,video,audio,canvas').filter(x=>content.contains(x)):[];
        const txt=(content?.innerText??'').trim().replace(/\s*(作者赞过|作者回复过)\s*$/u,'')+
          media.map(x=>(x.getAttribute('alt')??'').slice(0,5001)).join('');
        const rowId=e.getAttribute('data-comment-id')||own('[data-e2e="video-comment-more"] [id^="tooltip_"]')[0]?.id||null;
        if(rowId?.length>256||from&&href(from).length>2048)throw Error('comment_identity_too_long');
        return {rowId,sender:from?href(from):null,senderLabel:labels.find(a=>from&&href(a)===href(from))?.innerText.trim().slice(0,120)??null,
          body:{kind:txt?(media.length?'text_with_media':'text'):(media.length?'media_only':'unavailable'),
            text:txt.slice(0,5000)||null,truncated:txt.length>5000},domId:e.getAttribute('data-comment-id')};
      }
      // A DOM path is local to this document. Each call walks at most 640
      // elements and returns at most 32 evidence records.
      let path=cursor?.slice()??[0],entries=[],button=null,end=false,busy=false,visited=0;
      const selector=p=>':scope > '+p.map(i=>':nth-child('+(i+1)+')').join(' > ');
      while(path.length&&visited<640&&entries.length<limit){
        if(path.length>64)throw Error('comment_dom_too_deep');
        const e=at(path);
        if(!e){path.pop();if(path.length)path[path.length-1]++;continue;}
        visited++;
        if(e.matches(item)&&visible(e)){
          let parent=e.parentElement,depth=path.length-1;
          while(parent!==r&&!parent.matches(item)){parent=parent.parentElement;depth--;}
          entries.push({...readRow(e),path:[...path],parentPath:parent===r?null:path.slice(0,depth)});
        }else if(e.matches('button,[role="button"],.comment-reply-expand-btn')&&e.closest(item)&&
            visible(e)&&/^(展开\s*\d+\s*条回复|查看更多回复|展开更多回复|展开更多)$/.test(e.innerText.trim())){
          button=selector(path);break;
        }else if(!e.children.length&&!e.closest(item)&&visible(e)){
          const label=e.innerText.trim();
          end ||= label==='暂时没有更多评论';busy ||= /^(加载中|正在加载)$/.test(label);
        }
        if(e.firstElementChild)path.push(0);else path[path.length-1]++;
      }
      let panel=r;
      while(panel&&panel!==document.body&&!(panel.scrollHeight>panel.clientHeight+1&&/auto|scroll/.test(getComputedStyle(panel).overflowY)))panel=panel.parentElement;
      const box=panel&&panel!==document.body?panel.getBoundingClientRect():null;
      const point=box?[Math.floor((Math.max(0,box.left)+Math.min(innerWidth,box.right))/2),Math.floor((Math.max(0,box.top)+Math.min(innerHeight,box.bottom))/2)]:null;
      const count=all(document,'[data-e2e="comment-count"]').map(x=>x.innerText.trim()).find(x=>/^\d+$/.test(x));
      return {source:location.href,authors,entries,count:count===undefined?null:Number(count),replies:button?1:0,
        cursor:path,button,documentId:epoch,visited,
        position:point&&panel.contains(document.elementFromPoint(...point))?{point,top:panel.scrollTop,max:panel.scrollHeight-panel.clientHeight}:null,
        gate:all(document,'[role="alert"],[role="dialog"],dialog').some(e=>/安全验证|验证码|操作频繁|请先登录|访问受限/.test(e.innerText)),
        busy,end};
    },{root,item,cursor,documentId,anchor,limit:Math.min(32,Math.max(1,maxComments-verified))});
  }
  const emit=async (label,force=false)=>{
    if(typeof options.checkpoint!=='function'||!author||!sample||
       !force&&rows.length-lastSaved<checkpointStride)return;
    const snapshot=exportScan(label);
    await options.checkpoint(snapshot,{phase,rows:rows.length,visibleRows:sample.entries.length,
      sampledNodes:sample.visited,pendingReplies:sample.replies,elapsedMs:Date.now()-started});
    lastSaved=rows.length;
  };
  try { for(let i=0;i<=maxSteps&&Date.now()-started<maxTime;i++) {
    phase='sample';
    if(await tab.url()!==target) throw Error('comment_source_changed');
    const next=await capture();
    if(next.reset){rewind();documentId=null;continue;}
    sample=next;
    documentId=sample.documentId;
    if(sample.source!==target)throw Error('comment_source_changed');
    if(sample.gate) throw Error('site_restriction_visible');
    if(sample.authors.length!==1||!P.test(sample.authors[0])||
       (author!==null&&author!==sample.authors[0])) throw Error('comment_author_unverified');
    author=sample.authors[0];
    if(sample.count!==null)counts.add(sample.count);
    for(const r of sample.entries){
      if(!P.test(r.sender)||(!r.body?.text?.trim()&&r.body?.kind!=='media_only'))throw Error('comment_row_unverified');
      const parentRef=r.parentPath===null?null:paths.get(JSON.stringify(r.parentPath));
      if(parentRef===undefined)throw Error('comment_parent_unverified');
      const record={ref:'c'+(rows.length+1),rowId:r.rowId,sender:r.sender,senderLabel:r.senderLabel,
        body:r.body,parentRef,relation:parentRef?'thread_parent':'top_level',ambiguous:false};
      const key=identity(record), old=byKey.get(key);
      if(old&&(old.sender!==r.sender||JSON.stringify(old.body)!==JSON.stringify(r.body)||old.parentRef!==parentRef))
        throw Error('comment_evidence_changed');
      if(verified<rows.length){
        if(old===rows[verified])verified++;
        else if(!old||!r.rowId||Number(old.ref.slice(1))>verified)throw Error('comment_prefix_changed');
      }else if(!old){
        if(rows.length>=maxComments){capped=true;break;}
        if(auditing)throw Error('comment_coverage_changed');
        byKey.set(key,record);rows.push(record);verified++;
      }else if(!r.rowId)throw Error('ambiguous_comment_identity');
      paths.set(JSON.stringify(r.path),(old??record).ref);
      anchor={path:r.path,id:r.domId};
    }
    if(capped){reason='evidence_cap';break;}
    cursor=sample.cursor;
    sawEnd ||= sample.end; sawBusy ||= sample.busy;
    await emit('scan_in_progress');
    if(explicit&&verified===maxComments)reason='requested_comment_limit';
    else if(sawEnd&&!sample.replies&&!sawBusy&&!cursor.length){
      if(verified!==rows.length)throw Error('comment_prefix_missing');
      reason='observed_end_marker';
    }
    if(reason==='requested_comment_limit'||reason==='observed_end_marker'){
      if(auditing){if(auditGoal!==reason)throw Error('comment_coverage_changed');capped=explicit&&verified===maxComments;break;}
      auditGoal=reason;auditing=true;reason='scan_budget_exhausted';rewind();continue;
    }
    if(!sample.replies&&cursor.length)continue;
    if(!sample.replies&&!sample.position){reason='comment_scroll_unavailable';break;}
    const signature=JSON.stringify([verified,anchor,sample.position?.top,sample.position?.max,sample.replies,sample.busy]);
    stable=lastSignature===signature?stable+1:0;
    lastSignature=signature;
    if(stable>=(explicit?12:3)){reason='comment_scan_stalled';break;}
    sawEnd=false; sawBusy=false;
    if(sample.replies){
      phase='expand_reply';
      const controls=roots.locator(sample.button)
        .filter({visible:true,hasText:/^\s*(展开\s*\d+\s*条回复|查看更多回复|展开更多回复|展开更多)\s*$/});
      if(await controls.count()!==1)throw Error('reply_control_unavailable');
      await controls.click({timeout:6000});
    }else{
      phase='scroll';
      if(typeof tab.scroll!=='function')throw Error('cloud_tab_scroll_unavailable');
      await tab.scroll(sample.position.point,'down',explicit?6:0.9);
    }
    // Newly revealed replies/rows follow the last observed row. Re-read
    // its descendants, never its body, before advancing to the next sibling.
    cursor=anchor?[...anchor.path,0]:null;
  } } catch(error) {
    if(!/renderer crashed|runtime\.evaluate timed out|page\.enable timed out/i.test(String(error))||!sample||!author)throw error;
    timedOut=/runtime\.evaluate timed out/i.test(String(error));
    reason='browser_interrupted';
  }
  if(!sample||!author)throw Error('comment_scan_unavailable');
  await emit(reason,true);
  return exportScan(reason);
  function exportScan(reason){
  const out=rows.slice();
  return {target,author,...(explicit?{maxComments}:{}),scanStatus:reason==='observed_end_marker'?'observed_end':'bounded',
    stopReason:reason,displayedCommentTotal:counts.size===1?[...counts][0]:null,displayedCommentTotalChanged:counts.size>1,
    pendingReplyControls:sample.replies,pendingLoadingRowsCurrent:sawBusy?1:0,activeLoadingNow:sawBusy,
    unresolvedRowsCurrent:sample.entries.filter(r=>!P.test(r.sender)).length,rowsRemovedObserved:false,
    captureState:{tabId:tab.id,timedOut,documentId,cursor,anchor,verified,auditGoal,sawEnd,sawBusy,parents:[...paths],counts:[...counts]},
    commentCandidates:[...new Set(out.map(r=>r.sender).filter(u=>u!==author))],
    commentEvidence:{format:'unsee-comment-evidence-v1',coverage:'observed_only',capped,accountWrites:0,rows:out}};
  }
}

/* The tool exposes scroll on the CUA tab and locators on its Playwright
 * handle. Bind both to the same tab, never to a different browser session. */
function unseeCloudWorkTab(playwrightTab,cuaTab) {
  if(!playwrightTab?.id || playwrightTab.id!==cuaTab?.id ||
     !playwrightTab.playwright || typeof cuaTab.scroll!=='function') throw Error('cloud_tab_binding_mismatch');
  return {id:playwrightTab.id,url:()=>playwrightTab.url(),goto:url=>playwrightTab.goto(url),reload:()=>playwrightTab.reload(),
    playwright:playwrightTab.playwright,scroll:(...args)=>cuaTab.scroll(...args)};
}
