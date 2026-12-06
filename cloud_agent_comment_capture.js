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
  const rows=new Map(), counts=new Set(), started=Date.now();
  let author=null, sample, previous=null, lastSaved=-25, phase='sample', stable=0, lastSignature='', capped=false, removed=false, reason='scan_budget_exhausted';
  async function capture() {
    return tab.playwright.evaluate(({root,item})=>{
      const visible=e=>!!e?.getClientRects().length&&!e.closest('[hidden],[aria-hidden="true"]')&&
        getComputedStyle(e).visibility==='visible';
      const all=(e,s)=>[...e.querySelectorAll(s)].filter(visible);
      const region=all(document,root);
      const leaf=region.filter(r=>!region.some(s=>s!==r&&r.contains(s)));
      if (leaf.length!==1) throw Error('ambiguous_comment_list');
      const r=leaf[0], els=all(r,item), href=a=>a.origin+a.pathname;
      const authors=[...new Set(all(document,'[data-e2e*="video-author"],[data-e2e*="note-author"],[data-e2e="video-detail-author"],[data-e2e="video-info-author"],[data-e2e="user-info"],.user-info')
        .filter(e=>!e.closest(item+','+root))
        .flatMap(e=>[e.closest('a[href]'),...all(e,'a[href]')])
        .filter(e=>visible(e)&&e.pathname.startsWith('/user/')).map(href))];
      const indices=new Map(els.map((e,i)=>[e,i]));
      const entries=els.map(e=>{
        const own=s=>all(e,s).filter(a=>a.closest(item)===e);
        const content=own('.FduGc_lz,[data-e2e="comment-content"],[data-e2e="comment-text"]')[0];
        const links=own('a[href*="/user/"]').filter(a=>!content?.contains(a));
        const labels=links.filter(a=>a.querySelector('[data-click-from="title"]'));
        const avatars=links.filter(a=>a.closest('.comment-item-avatar')&&a.querySelector('img'));
        const ids=[...new Set(links.map(href))];
        const arrow=labels.filter(a=>a.nextElementSibling?.matches('div.ym1IYI4C')&&labels.includes(a.nextElementSibling.nextElementSibling));
        const from=ids.length===1?(labels[0]??links[0]):arrow.length===1&&
          (!avatars.length||avatars.length===1&&href(avatars[0])===href(arrow[0]))?arrow[0]:
          avatars.length===1?labels.find(a=>href(a)===href(avatars[0])):null;
        const media=content?all(content,'img,video,audio,canvas'):[];
        const txt=(content?.innerText??'').trim().replace(/\s*(作者赞过|作者回复过)\s*$/u,'')+
          media.map(x=>x.getAttribute('alt')??'').join('');
        const rowId=e.getAttribute('data-comment-id')||own('[data-e2e="video-comment-more"] [id^="tooltip_"]')[0]?.id||null;
        return {rowId,sender:from?href(from):null,senderLabel:labels.find(a=>from&&href(a)===href(from))?.innerText.trim()??null,
          body:{kind:txt?(media.length?'text_with_media':'text'):(media.length?'media_only':'unavailable'),
            text:txt.slice(0,5000)||null,truncated:txt.length>5000},parent:indices.get(e.parentElement.closest(item))??-1};
      });
      const buttons=all(r,'button,[role="button"],.comment-reply-expand-btn').filter(e=>e.closest(item)&&
        /^(展开\s*\d+\s*条回复|查看更多回复|展开更多回复|展开更多)$/.test(e.innerText.trim()));
      let panel=r;
      while(panel&&panel!==document.body&&!(panel.scrollHeight>panel.clientHeight+1&&/auto|scroll/.test(getComputedStyle(panel).overflowY)))panel=panel.parentElement;
      const box=panel&&panel!==document.body?panel.getBoundingClientRect():null;
      const point=box?[Math.floor((Math.max(0,box.left)+Math.min(innerWidth,box.right))/2),Math.floor((Math.max(0,box.top)+Math.min(innerHeight,box.bottom))/2)]:null;
      const count=all(document,'[data-e2e="comment-count"]').map(x=>x.innerText.trim()).find(x=>/^\d+$/.test(x));
      const leaves=all(r,'div,span,p').filter(e=>!e.children.length&&!e.closest(item)).map(e=>e.innerText.trim());
      return {source:location.href,authors,entries,count:count===undefined?null:Number(count),replies:buttons.length,
        position:point&&panel.contains(document.elementFromPoint(...point))?{point,top:panel.scrollTop,max:panel.scrollHeight-panel.clientHeight}:null,
        gate:all(document,'[role="alert"],[role="dialog"],dialog').some(e=>/安全验证|验证码|操作频繁|请先登录|访问受限/.test(e.innerText)),
        busy:leaves.some(x=>/^(加载中|正在加载)$/.test(x)),end:leaves.includes('暂时没有更多评论')};
    },{root,item});
  }
  const emit=async (label,force=false)=>{
    if(typeof options.checkpoint!=='function'||!author||!sample||
       !force&&rows.size-lastSaved<checkpointStride)return;
    const snapshot=exportScan(label);
    await options.checkpoint(snapshot,{phase,rows:rows.size,visibleRows:sample.entries.length,
      pendingReplies:sample.replies,elapsedMs:Date.now()-started});
    lastSaved=rows.size;
  };
  try { for(let i=0;i<=maxSteps&&Date.now()-started<maxTime;i++) {
    phase='sample';
    if(await tab.url()!==target) throw Error('comment_source_changed');
    sample=await capture();
    if(sample.source!==target)throw Error('comment_source_changed');
    if(sample.gate) throw Error('site_restriction_visible');
    if(sample.authors.length!==1||!P.test(sample.authors[0])||
       (author!==null&&author!==sample.authors[0])) throw Error('comment_author_unverified');
    author=sample.authors[0];
    if(sample.count!==null)counts.add(sample.count);
    const keys=sample.entries.map((r,k)=>r.rowId?'id:'+r.rowId:
      JSON.stringify([r.sender,r.body,sample.entries[r.parent]?.sender,sample.entries[r.parent]?.body]));
    const unique=new Set(keys), valid=sample.entries.every(r=>P.test(r.sender)&&r.parent>=-1);
    if(previous&&[...previous].some(k=>!unique.has(k)))removed=true;
    previous=unique;
    for(const [j,r] of sample.entries.entries()){
      if (!P.test(r.sender)) continue;
      const key=keys[j], parentKey=r.parent<0?null:keys[r.parent];
      const old=rows.get(key);
      if(old&&(old.sender!==r.sender||JSON.stringify(old.body)!==JSON.stringify(r.body)||old.parentKey!==parentKey))old.ambiguous=true;
      if(rows.has(key))continue;
      if(rows.size>=maxComments){capped=true;break;}
      rows.set(key,{ref:'c'+(rows.size+1),rowId:r.rowId,sender:r.sender,senderLabel:r.senderLabel,
        ambiguous:false,body:r.body,parentKey});
    }
    if(unique.size!==keys.length)throw Error('ambiguous_comment_identity');
    await emit('scan_in_progress');
    if(explicit&&rows.size===maxComments){
      reason='requested_comment_limit'; capped=true; break;
    }
    if(capped){reason='evidence_cap';break;}
    if(sample.end&&!sample.replies&&!sample.busy&&valid){reason='observed_end_marker';break;}
    if(!sample.replies&&!sample.position){reason='comment_scroll_unavailable';break;}
    const signature=JSON.stringify([keys.length,sample.position?.top,sample.position?.max,sample.replies,sample.busy]);
    stable=lastSignature===signature?stable+1:0;
    lastSignature=signature;
    if(stable>=(explicit?12:3)){reason='comment_scan_stalled';break;}
    if(sample.replies){
      phase='expand_reply';
      const controls=roots.first().locator('button,[role="button"],.comment-reply-expand-btn').filter({visible:true,hasText:/^\s*(展开\s*\d+\s*条回复|查看更多回复|展开更多回复|展开更多)\s*$/});
      if(!await controls.count())throw Error('reply_control_unavailable');
      await controls.first().click({timeout:6000});
    }else{
      phase='scroll';
      if(typeof tab.scroll!=='function')throw Error('cloud_tab_scroll_unavailable');
      await tab.scroll(sample.position.point,'down',explicit?6:0.9);
    }
  } } catch(error) {
    if(!/renderer crashed|runtime\.evaluate timed out|page\.enable timed out/i.test(String(error))||!sample||!author)throw error;
    reason='browser_interrupted';
  }
  if(!sample||!author)throw Error('comment_scan_unavailable');
  await emit(reason,true);
  return exportScan(reason);
  function exportScan(reason){
  const out=[...rows.values()].map(({parentKey,...r})=>{
    const parentRef=parentKey===null?null:rows.get(parentKey)?.ref??null;
    return {...r,parentRef,relation:parentRef?'thread_parent':parentKey===null?'top_level':'unresolved_reply_parent'};
  });
  return {target,author,...(explicit?{maxComments}:{}),scanStatus:reason==='observed_end_marker'?'observed_end':'bounded',
    stopReason:reason,displayedCommentTotal:counts.size===1?[...counts][0]:null,displayedCommentTotalChanged:counts.size>1,
    pendingReplyControls:sample.replies,pendingLoadingRowsCurrent:sample.busy?1:0,activeLoadingNow:sample.busy,
    unresolvedRowsCurrent:sample.entries.filter(r=>!P.test(r.sender)).length,rowsRemovedObserved:removed,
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
