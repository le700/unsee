/* Explicit UI execution. Load after the frozen preview and scan modules. */
async function unseeRun(tab, request, host = {}) {
  const O='https://www.douyin.com', positive='你已经拉黑对方，无法查看其作品';
  const clone=x=>JSON.parse(JSON.stringify(x));
  const profile=x=>{try{const u=new URL(x);return typeof x==='string'&&u.origin===O&&!u.username&&!u.password&&/^\/user\/[A-Za-z0-9_-]+$/.test(u.pathname)&&!u.search&&!u.hash&&x===O+u.pathname&&u.pathname!=='/user/self'?x:null;}catch(_){return null;}};
  const post=x=>typeof x==='string'&&/^https:\/\/www\.douyin\.com\/(?:note|video)\/\d+$/.test(x);
  const done=s=>s==='blocked'||s==='already';
  let r=null, scan=null, reason=null, checkpointError=false;
  const report=()=>{const entries=(Array.isArray(r?.entries)?r.entries:[]).filter(e=>e&&['unprocessed','intent','unknown','blocked','already'].includes(e.status)).map(e=>({...e,status:e.status==='intent'?'unknown':e.status}));const counts={blocked:0,already:0,unknown:0,unprocessed:0};for(const e of entries)counts[e.status]++;return {runId:request?.runId??null,target:request?.target??null,mode:request?.mode??null,coverage:'observed_only_not_guaranteed_complete',complete:false,scan:scan??r?.scan??null,author:r?.author??null,authorDeferred:r?.authorDeferred??false,entries,counts,stopReason:reason,checkpointError,positiveReadbackRequired:positive};};
  const stop=x=>{reason=x;return report();};
  if(!request||!['execute','resume'].includes(request.mode)||!post(request.target)||!(/^[A-Za-z0-9_-]{1,80}$/.test(request.runId||''))||('includeAuthor' in request&&typeof request.includeAuthor!=='boolean')||('protectProfiles' in request&&!Array.isArray(request.protectProfiles)))return stop('explicit_valid_request_required');
  const include=request.includeAuthor===true, protectedSet=new Set(request.protectProfiles||[]);
  if([...protectedSet].some(x=>!profile(x)))return stop('invalid_protection');
  let selection=null;
  if(Object.prototype.hasOwnProperty.call(request,'selection')){
    if(!Array.isArray(request.selection)||request.selection.length>1000)return stop('invalid_selection_plan');
    const unique=new Set();
    selection=[];
    for(const e of request.selection){
      if(!e||!profile(e.sender)||typeof e.text!=='string'||!e.text.trim()||e.text.length>5000||
        (e.rowId!==null&&e.rowId!==undefined&&(typeof e.rowId!=='string'||!e.rowId||e.rowId.length>256))||
        unique.has(e.sender)||protectedSet.has(e.sender))return stop('invalid_selection_plan');
      unique.add(e.sender);
      selection.push({sender:e.sender,text:e.text,rowId:e.rowId??null});
    }
    if(!selection.length)return stop('empty_selection_plan');
    selection.sort((a,b)=>a.sender<b.sender?-1:a.sender>b.sender?1:0);
  }
  const chosen=selection?new Set(selection.map(e=>e.sender)):null;
  const verifiedSelection=(s,sel)=>!sel||sel.every(e=>{
    if(e.sender===s.author||!s.commentCandidates.includes(e.sender)||!Array.isArray(s.commentEvidence?.rows)||s.commentEvidence.capped)return false;
    return s.commentEvidence.rows.filter(r=>r.sender===e.sender&&!r.ambiguous&&!r.body?.truncated&&
      r.body?.text===e.text&&(e.rowId===null||r.rowId===e.rowId)).length===1;
  });
  const protection=[...protectedSet].sort(), j=host.journal;
  if(!tab?.playwright||typeof host.navigateProfile!=='function'||!j||!['load','create','save'].every(k=>typeof j[k]==='function'))return stop('host_navigation_or_durable_journal_unavailable');
  const persist=async(kind)=>{try{if(await j[kind](clone(r))!==true)throw Error();return true;}catch(_){checkpointError=true;return false;}};
  try{r=await j.load(request.runId);}catch(_){return stop('checkpoint_load_failed');}
  if(request.mode==='execute'){
    if(r!==null)return stop('run_id_exists_use_resume');
    try{scan=await unseeCuaScan(tab,{target:request.target,includeAuthor:include,protectProfiles:protection},host.cuaTab??tab,host.clickReply,{collectComments:selection!==null});}catch(_){return stop('scan_failed');}
    if(scan?.target!==request.target||scan.scanStatus!=='observed_end'||scan.stopReason!=='observed_end_marker'||!profile(scan.author)||scan.unresolvedRowsCurrent!==0||scan.pendingLoadingRowsCurrent!==0||scan.pendingReplyControls!==0||scan.activeLoadingNow!==false||!Array.isArray(scan.commentCandidates)||scan.commentCandidates.some(x=>!profile(x)))return stop('scan_not_safely_settled');
    if(!verifiedSelection(scan,selection))return stop('selection_evidence_unverified');
    const entries=[...new Set(scan.commentCandidates)].filter(x=>x!==scan.author&&!protectedSet.has(x)&&(!chosen||chosen.has(x))).map(url=>({url,role:'commenter',status:'unprocessed'}));
    const authorAllowed=include&&!protectedSet.has(scan.author)&&scan.rowsRemovedObserved===false;
    if(authorAllowed)entries.push({url:scan.author,role:'author',status:'unprocessed'});
    const frozen=clone(scan);
    if(selection){frozen.commentEvidence.rows=frozen.commentEvidence.rows.filter(e=>chosen.has(e.sender));scan=frozen;}
    r={version:1,runId:request.runId,target:request.target,includeAuthor:include,protection,selection,author:scan.author,authorDeferred:include&&!authorAllowed,scan:frozen,entries};
    if(!await persist('create'))return stop('checkpoint_create_failed');
  }else{
    // The host must return its own trusted, exclusive, persisted record, not page input.
    if(!r||r.version!==1||r.runId!==request.runId||r.target!==request.target||r.includeAuthor!==include||JSON.stringify(r.protection)!==JSON.stringify(protection)||JSON.stringify(r.selection??null)!==JSON.stringify(selection)||!profile(r.author)||!Array.isArray(r.entries))return stop('checkpoint_mismatch');
    const s=r.scan, valid=s?.target===r.target&&s.author===r.author&&s.scanStatus==='observed_end'&&s.stopReason==='observed_end_marker'&&s.unresolvedRowsCurrent===0&&s.pendingLoadingRowsCurrent===0&&s.pendingReplyControls===0&&s.activeLoadingNow===false&&Array.isArray(s.commentCandidates)&&s.commentCandidates.every(profile);
    if(!valid||!verifiedSelection(s,selection))return stop('checkpoint_scan_mismatch');
    const expected=[...new Set(s.commentCandidates)].filter(x=>x!==r.author&&!protectedSet.has(x)&&(!chosen||chosen.has(x))).map(url=>({url,role:'commenter'}));
    const authorAllowed=include&&!protectedSet.has(r.author)&&s.rowsRemovedObserved===false;
    if(authorAllowed)expected.push({url:r.author,role:'author'});
    if(r.authorDeferred!==(include&&!authorAllowed)||r.entries.length!==expected.length||r.entries.some((e,i)=>!e||e.url!==expected[i].url||e.role!==expected[i].role||!['unprocessed','intent','unknown','blocked','already'].includes(e.status)))return stop('checkpoint_roster_mismatch');
    let pending=false;for(const e of r.entries){if(pending&&e.status!=='unprocessed')return stop('checkpoint_order_mismatch');if(!done(e.status))pending=true;}
  }
  // Snapshot all selectors in one read; no DOM mutations or private API calls.
  async function read(url){
    const s=await tab.playwright.evaluate(()=>{
      const vis=e=>!!e&&e.getClientRects().length>0&&!e.closest('[hidden],[aria-hidden="true"]')&&getComputedStyle(e).visibility==='visible';
      const all=(root,q)=>[...root.querySelectorAll(q)].filter(vis), text=e=>(e.innerText||'').trim();
      const excluded='a,nav,aside,footer,[role="navigation"],[contenteditable],[data-e2e*="comment"],[data-e2e*="bio"],[data-e2e*="signature"],[data-e2e="video-item"],[data-e2e="note-item"],.bio,.signature';
      const header='[data-e2e="user-header"],[data-e2e="user-info"],[data-e2e="profile-header"],[data-e2e="user-profile-header"],.user-header,.profile-header';
      const raw=[...document.querySelectorAll('#user_detail_element')], heads=all(document,header).filter(e=>!e.closest(excluded));
      const outer=heads.filter(e=>!heads.some(other=>other!==e&&other.contains(e)));
      const root=raw.length?raw.length===1&&vis(raw[0])?raw[0]:null:outer.length===1?outer[0]:null;
      const panels=all(document,'[role="dialog"],dialog,.modal-pannel');
      const risk=/验证码|安全验证|操作频繁|操作受限|请先登录|登录后操作|登录失效|黑名单已满|达到上限|访问受限|请求过于频繁/.test(all(document,'[role="alert"],[role="status"],[role="dialog"],dialog,.modal-pannel').map(text).join('\n'));
      const riskPage=all(document,'button,[role="button"]').some(e=>/^(登录|立即登录|请先登录|安全验证)$/.test(text(e))&&!e.closest(excluded));
      const path=e=>{const p=[];for(let n=e;n&&n!==document.documentElement;n=n.parentElement)p.unshift('*:nth-child('+([...n.parentElement.children].indexOf(n)+1)+')');return 'html > '+p.join(' > ');};
      const ctl='button,[role="button"],[role="menuitem"],li';
      const spec=(nodes,scope,label)=>{const unique=[...new Set(nodes)];if(unique.length!==1)return null;const e=unique[0];if(e.disabled||e.getAttribute('aria-disabled')==='true')return null;const b=e.getBoundingClientRect(),x=Math.floor((Math.max(0,b.left)+Math.min(innerWidth,b.right))/2),y=Math.floor((Math.max(0,b.top)+Math.min(innerHeight,b.bottom))/2),hit=document.elementFromPoint(x,y),css=path(e);return hit&&e.contains(hit)&&document.querySelectorAll(css).length===1?{css,scope:path(scope),label,x,y}:null;};
      const exact=(scope,label)=>all(scope,ctl).filter(e=>text(e)===label&&!e.closest(excluded));
      const dot=e=>{const c=[...e.querySelectorAll('svg circle')];if(c.length!==3)return false;const d=c.map(x=>({x:Number(x.getAttribute('cx')),y:Number(x.getAttribute('cy')),r:Number(x.getAttribute('r'))}));if(d.some(x=>!Number.isFinite(x.x+x.y+x.r)||x.r<=0)||Math.max(...d.map(x=>x.r))>1.3*Math.min(...d.map(x=>x.r)))return false;const align=(a,b)=>{const v=d.slice().sort((x,y)=>x[a]-y[a]);const g=[v[1][a]-v[0][a],v[2][a]-v[1][a]],r=Math.max(...d.map(x=>x.r));return Math.max(...v.map(x=>x[b]))-Math.min(...v.map(x=>x[b]))<r&&Math.min(...g)>2*r&&Math.max(...g)<1.4*Math.min(...g);};return align('x','y')||align('y','x');};
      let more=null,block=null,confirm=null,blocked=false,identity=[];
      if(root){
        identity=all(root,'a[data-e2e="user-profile-link"][href],a[data-e2e="profile-self-link"][href]').map(e=>e.href);
        // Do not interpret a nickname, biography or arbitrary user text as success.
        const status=all(document,'[data-e2e="user-block-status"],[data-e2e="block-status"],[role="status"],[role="alert"]').filter(e=>!e.closest(excluded)&&!e.closest('[role="dialog"],dialog,.modal-pannel')&&(root.contains(e)||e.matches('[data-e2e="user-block-status"],[data-e2e="block-status"]')));
        blocked=status.some(e=>/^你已经拉黑对方[，,]\s*无法查看其作品[！!。]?$/.test(text(e)));
        const buttons=all(root,ctl).filter(e=>!e.closest(excluded)&&!e.closest('[role="dialog"],dialog,.modal-pannel'));
        let m=buttons.filter(e=>/^(更多|更多操作|更多设置|…|⋯|\.\.\.)$/.test(text(e))||/^(更多|更多操作|更多设置)$/.test(e.getAttribute('aria-label')||e.getAttribute('title')||'')||e.matches('[data-e2e="user-more"],[data-e2e="profile-more"],[data-e2e="user-more-button"],[data-e2e="user-action-more"]'));
        if(!m.length)m=buttons.filter(e=>{
          if(dot(e))return true;
          // Profile UI variant observed in the authorized web client: a compact
          // unlabeled horizontal-ellipsis SVG, not three separate SVG circles.
          if(!e.matches('button.VDBpHQxP')||text(e)||e.getAttribute('aria-label'))return false;
          const icons=[...e.querySelectorAll('svg')].filter(s=>vis(s));
          return icons.length===1&&icons[0].getAttribute('viewBox')?.trim().split(/[ ,]+/).join(' ')==='0 0 12 4'&&icons[0].querySelectorAll('path').length===1;
        });
        more=spec(m,root,'更多');
        const menus=all(document,'[role="menu"],.semi-dropdown-menu').filter(e=>!e.closest(excluded)&&!e.closest('[role="dialog"],dialog,.modal-pannel'));
        const options=[...new Set([...exact(root,'拉黑'),...menus.flatMap(e=>exact(e,'拉黑'))])];
        block=spec(options,options[0]?.closest('[role="menu"],.semi-dropdown-menu')||root,'拉黑');
        if(panels.length===1&&/拉黑后[，,]/.test(text(panels[0]))&&exact(panels[0],'取消').length===1)confirm=spec(exact(panels[0],'确认拉黑'),panels[0],'确认拉黑');
      }
      return {href:location.href,root:!!root,identity,risk:risk||riskPage,panels:panels.length,more,block,confirm,blocked};
    });
    if(!s||s.href!==url)throw Error('profile_url_mismatch');
    if(s.risk)throw Error('platform_or_login_guard');
    if(!s.root||!Array.isArray(s.identity)||s.identity.some(x=>x!==url))throw Error('profile_identity_unconfirmed');
    return s;
  }
  const wait=()=>new Promise(resolve=>setTimeout(resolve,250));
  async function until(url,stage){for(let i=0;i<16;i++){const s=await read(url);if(stage==='positive'){if(s.panels>1||s.panels===1&&!s.confirm)throw Error('confirmation_mismatch');if(s.panels===0&&s.blocked)return s;}else if(stage==='confirm'){if(s.panels>1||s.panels===1&&!s.confirm)throw Error('confirmation_mismatch');if(s.confirm)return s;}else{if(s.panels)throw Error('unexpected_panel');if(s.blocked||s[stage])return s;}await wait();}throw Error(stage==='positive'?'positive_readback_missing':stage==='confirm'?'confirmation_missing':stage+'_unconfirmed');}
  async function click(url,key,s){const fresh=await read(url);if((key==='confirm'?fresh.panels!==1:fresh.panels!==0)||fresh.blocked||!fresh[key]||JSON.stringify(fresh[key])!==JSON.stringify(s[key]))throw Error('control_changed_before_'+key);await tab.playwright.locator(fresh[key].css).click();}
  const allowedReasons=new Set(['profile_url_mismatch','platform_or_login_guard','profile_identity_unconfirmed','confirmation_mismatch','unexpected_panel','positive_readback_missing','confirmation_missing','more_unconfirmed','block_unconfirmed','control_changed_before_more','control_changed_before_block','control_changed_before_confirm']);
  for(const e of r.entries){
    if(done(e.status))continue;
    if(e.role==='author'&&!r.entries.filter(x=>x.role==='commenter').every(x=>done(x.status)))return stop('author_waiting_for_commenters');
    try{
      await host.navigateProfile(e.url);
      if(e.status==='intent'||e.status==='unknown'){
        await until(e.url,'positive');e.status='blocked';e.reason='recovered_positive_readback';
      }else{
        const start=await until(e.url,'more');
        if(start.blocked){e.status='already';e.reason='initial_positive_readback';}
        else{
          await click(e.url,'more',start);
          const menu=await until(e.url,'block');
          if(menu.blocked)throw Error('control_changed_before_block');
          e.status='intent';e.reason='block_action_pending';
          if(!await persist('save'))return stop('checkpoint_before_block_failed');
          await click(e.url,'block',menu);
          const confirmation=await until(e.url,'confirm');
          await click(e.url,'confirm',confirmation);
          await until(e.url,'positive');e.status='blocked';e.reason='confirmed_positive_readback';
        }
      }
      if(!await persist('save')){e.status='unknown';e.reason='result_checkpoint_failed';return stop('result_checkpoint_failed');}
    }catch(err){
      const why=allowedReasons.has(err?.message)?err.message:'host_action_failed';
      if(e.status==='intent'||e.status==='unknown')e.status='unknown';
      e.reason=why;if(!await persist('save'))checkpointError=true;
      return stop(why);
    }
  }
  return stop(r.authorDeferred?'author_deferred_coverage_uncertain':'frozen_roster_finished');
}
