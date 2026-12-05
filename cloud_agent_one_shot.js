/* Managed browser prototype: one invocation, with explicit authorization and
 * no automatic restart after an unverified submission. Never injected into a page.
 * Load after cloud_native_preview.js and cloud_native_scan.js. */
const unseeShareLink = /^https:\/\/v\.douyin\.com\/[A-Za-z0-9]+\/$/;
const unseePostLink = /^https:\/\/www\.douyin\.com\/(note|video)\/(\d+)$/;
const unseeUserLink = /^https:\/\/www\.douyin\.com\/user\/(?!self$)[A-Za-z0-9_-]+$/;

function unseeNormalizeShareDestination(value) {
  if (unseePostLink.test(value)) return value;
  // Observed official share redirect: no identity-affecting query or arbitrary fragment.
  const suffix = '?previous_page=app_code_link';
  const raw = typeof value === 'string' && value.endsWith(suffix) ? value.slice(0,-suffix.length) : null;
  return raw && unseePostLink.test(raw) ? raw : null;
}

function unseeCreateOneShotStore() {
  const runs = new Map();
  return {
    async load(id) {return runs.has(id) ? structuredClone(runs.get(id)) : null;},
    async create(report) {
      if (runs.has(report.runId)) return false;
      runs.set(report.runId,structuredClone(report)); return true;
    },
    async save(report) {
      if (!runs.has(report.runId)) return false;
      runs.set(report.runId,structuredClone(report)); return true;
    }
  };
}

function unseeVerifiedVisibleRoster(scan,target) {
  if (!scan || scan.target!==target || !unseeUserLink.test(scan.author) ||
      scan.scanStatus!=='observed_end' || scan.stopReason!=='observed_end_marker' ||
      scan.pendingReplyControls!==0 || scan.unresolvedRowsCurrent!==0 ||
      scan.pendingLoadingRowsCurrent!==0 || scan.activeLoadingNow!==false ||
      scan.rowsRemovedObserved!==false || scan.commentEvidence?.capped!==false ||
      !Array.isArray(scan.commentEvidence?.rows) || !Array.isArray(scan.commentCandidates) ||
      scan.commentCandidates.some(x=>!unseeUserLink.test(x))) throw Error('visible_scan_not_complete');
  return {author:scan.author,observed:scan.commentEvidence.rows.length,
    commenters:[...new Set(scan.commentCandidates)].filter(x=>x!==scan.author)};
}

function unseeNativeProfileState(tab) {
  // The browser evaluates only rendered page structure. No private endpoints.
  return tab.playwright.evaluate(()=>{
    const visible=e=>!!e&&e.getClientRects().length>0&&getComputedStyle(e).visibility==='visible'&&!e.closest('[hidden],[aria-hidden="true"]');
    const text=e=>(e.innerText??e.textContent??'').trim();
    const match=[...document.querySelectorAll('[data-e2e="user-info"] span')].filter(e=>visible(e)&&!e.children.length&&/^抖音号\s*[:：]\s*\S+$/u.test(text(e)));
    const positive=[...document.querySelectorAll('p,[data-e2e="user-block-status"]')].filter(e=>visible(e)&&!e.closest('[data-e2e*="comment"],[data-e2e*="signature"],dialog,[role="dialog"]')&&text(e)==='你已经拉黑对方，无法查看其作品');
    const risk=[...document.querySelectorAll('dialog,[role="alert"],[role="dialog"],[role="status"]')].some(e=>visible(e)&&/验证码|安全验证|操作频繁|操作受限|请先登录|访问受限/.test(text(e)));
    return {url:location.href,handle:match.length===1?text(match[0]).match(/[:：]\s*(\S+)$/u)?.[1]:null,blocked:positive.length===1,risk};
  });
}

async function unseeOneShotInspect(tab, url, acceptBlocked=false) {
  let failure;
  for(let i=0;i<3;i++) {
    let result;
    try {result=await unseeNativeProfileState(tab);}
    catch(e) {failure=e;continue;} // type of error here is browser read, not a write
    if (result.url!==url) throw Error('profile_identity_changed');
    if (result.risk) throw Error('site_restriction_visible');
    if (result.handle || acceptBlocked && result.blocked) return result;
    failure=Error('profile_not_ready');
  }
  throw failure ?? Error('profile_readback_unavailable');
}

async function unseeOneShotOpenWork(browser, url) {
  const tab=await browser.tabs.new();
  await tab.goto(url);
  const target=unseeNormalizeShareDestination(await tab.url());
  if(!target) throw Error('unrecognized_share_destination');
  const rows=tab.playwright.locator('[data-e2e="comment-item"],.comment-item').filter({visible:true});
  if(!await rows.count()) {
    const badge=tab.playwright.getByText(/^评论\s*[(（][\d.]+万?[)）]$/).filter({visible:true});
    await badge.first().waitFor({state:'visible',timeout:12000});
    if(await badge.count()!==1) throw Error('comment_entry_ambiguous');
    await badge.click({timeout:5000});
    await rows.first().or(tab.playwright.getByText(/^(暂无评论|还没有评论|暂时没有更多评论)$/, {exact:true}).filter({visible:true})).first().waitFor({state:'visible',timeout:12000});
  }
  return {tab,target};
}

async function unseeOneShotProcess(browser, store, report) {
  const accountPage='https://www.douyin.com/user/self';
  const verify=async tab=>{
    if((await unseeOneShotInspect(tab,accountPage)).handle!==report.viewerHandle) throw Error('viewer_changed');
  };
  const save=async()=>{if(await store.save(report)!==true)throw Error('checkpoint_not_saved');};
  const started=Date.now();
  let own,tab;
  try {
    own=await browser.tabs.new(); await own.goto(accountPage);await verify(own);
    for(const entry of report.entries) {
      if(entry.state!=='queued')continue;
      if(Date.now()-started>160000)throw Error('slice_time_budget');
      await verify(own);
      if(tab)await tab.close();
      tab=await browser.tabs.new();await tab.goto(entry.profile);
      const s=await unseeOneShotInspect(tab,entry.profile,true);
      if(s.blocked){entry.state='already';await save();continue;}
      if(s.handle===report.viewerHandle){entry.state='self_skipped';await save();continue;}
      const more=tab.playwright.locator('button.VDBpHQxP').filter({visible:true});
      if(await more.count()!==1)throw Error('profile_menu_ambiguous');
      await more.click({timeout:6000});
      const block=tab.playwright.getByRole('menuitem',{name:'拉黑',exact:true});
      await block.waitFor({state:'visible',timeout:8500});
      if(await block.count()!==1||await tab.url()!==entry.profile)throw Error('block_menu_changed');
      await block.click({timeout:5500});
      const confirm=tab.playwright.getByRole('button',{name:'确认拉黑',exact:true});
      await confirm.waitFor({state:'visible',timeout:12000});
      await verify(own);
      if(await confirm.count()!==1||await tab.url()!==entry.profile)throw Error('confirmation_changed');
      entry.state='submitted_unverified';await save(); // resume is read-only for this account
      await confirm.click({timeout:5500});
      const found=tab.playwright.getByText('你已经拉黑对方，无法查看其作品',{exact:true});
      try {
        await found.waitFor({state:'visible',timeout:12000});
        if(await found.count()!==1||await tab.url()!==entry.profile)throw Error('positive_readback_missing');
      } catch(e) { if(!(await unseeOneShotInspect(tab,entry.profile,true)).blocked)throw e; }
      entry.state='blocked_verified';await save();
    }
    report.status='done';delete report.reason;await save();
  } catch(e) {
    report.status='stopped';report.reason=String(e?.message??e).split('\n')[0].slice(0,180);
    await save();
  } finally {
    if(tab) {
      try {if(report.status==='done') await tab.markDeliverable();else await tab.markHandoff();}catch{}
    }
    if(own){try{await own.close();}catch{}}
  }
  return unseeOneShotSummary(report);
}

function unseeOneShotSummary(report) {
  const counts={queued:0,already:0,self_skipped:0,submitted_unverified:0,blocked_verified:0};
  for(const r of report.entries) counts[r.state]++;
  return {runId:report.runId,target:report.target,status:report.status,reason:report.reason,
    observedComments:report.observedComments,planned:report.entries.length,counts};
}

async function unseeRunFromLink(browser, request, store) {
  if(!browser?.tabs || !store || !['load','create','save'].every(k=>typeof store[k]==='function') ||
      !/^[A-Za-z0-9_-]{1,80}$/.test(request?.runId??'') ||
      !/^[\p{L}\p{N}_.-]{1,48}$/u.test(request?.viewerHandle??'') ||
      request?.mode!=='all-visible-commenters' || request.authorExcluded!==true ||
      request.explicitlyAuthorized!==true ||
      !(unseeShareLink.test(request.url)||unseePostLink.test(request.url))) throw Error('invalid_explicit_run');
  if(await store.load(request.runId)!==null)throw Error('run_id_already_used');
  const report={runId:request.runId,target:null,viewerHandle:request.viewerHandle,
    status:'scanning',observedComments:0,entries:[],resumeAtCount:null};
  if(await store.create(report)!==true)throw Error('launch_intent_missing');
  let work;
  try {
    const result=await unseeOneShotOpenWork(browser,request.url);
    work=result.tab;report.target=result.target;
    const scan=await unseeCollectComments(work,{target:report.target,includeAuthor:false,
      protectProfiles:[],scanDepth:'thorough'});
    const plan=unseeVerifiedVisibleRoster(scan,report.target);
    report.author=plan.author;report.observedComments=plan.observed;
    report.entries=plan.commenters.map(profile=>({profile,state:'queued'}));
    report.status='queued';
    if(await store.save(report)!==true)throw Error('roster_not_saved');
  }catch(e){
    report.status='stopped';report.reason=String(e?.message??e).split('\n')[0].slice(0,180);
    if(await store.save(report)!==true)throw Error('checkpoint_not_saved');
    if(work){try{await work.markHandoff();}catch{}}
    return unseeOneShotSummary(report);
  }
  try {await work.markHandoff();}catch{}
  return unseeOneShotProcess(browser,store,report);
}

/* Restore only the frozen roster. Never reissue an uncertain confirmation.
 * A second continuation requires actual progress since the previous attempt.
 * If the host only kept a process-local store, a lost session cannot resume. */
async function unseeResumeFromCheckpoint(browser,runId,store) {
  const r=await store.load(runId);
  if(!r||r.status!=='stopped'||!r.entries.length||r.entries.some(x=>x.state==='submitted_unverified')) throw Error('no_safe_resume');
  if (!unseePostLink.test(r.target)||!unseeUserLink.test(r.author)||
      r.entries.some(x=>!unseeUserLink.test(x.profile)||x.profile===r.author)) throw Error('checkpoint_roster_invalid');
  const count=r.entries.filter(x=>['already','self_skipped','blocked_verified'].includes(x.state)).length;
  if(r.resumeAtCount!==null&&count<=r.resumeAtCount)throw Error('no_progress_since_previous_resume');
  r.resumeAtCount=count;
  if(await store.save(r)!==true)throw Error('checkpoint_not_saved');
  return unseeOneShotProcess(browser,store,r);
}

async function unseeReadUncertain(browser,runId,store) {
  const report=await store.load(runId);
  const unsettled=report?.entries?.filter(e=>e.state==='submitted_unverified')??[];
  if(!report||report.status!=='stopped'||unsettled.length!==1||!unseePostLink.test(report.target)||
     !unseeUserLink.test(unsettled[0].profile)||unsettled[0].profile===report.author) throw Error('no_uncertain_confirmation');
  const own=await browser.tabs.new();
  let tab;
  try {
    const self='https://www.douyin.com/user/self';
    await own.goto(self);
    if((await unseeOneShotInspect(own,self)).handle!==report.viewerHandle)throw Error('viewer_changed');
    tab=await browser.tabs.new();await tab.goto(unsettled[0].profile);
    if((await unseeOneShotInspect(tab,unsettled[0].profile,true)).blocked) {
      unsettled[0].state='blocked_verified';delete report.reason;
      if(!report.entries.some(e=>e.state==='queued'))report.status='done';
      if(await store.save(report)!==true)throw Error('checkpoint_not_saved');
    }
    return unseeOneShotSummary(report);
  } finally {if(tab){try{await tab.markHandoff();}catch{}}try{await own.close();}catch{}}
}
