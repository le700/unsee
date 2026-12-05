/* Cloud-browser session runner. A lost browser session cannot resume writes.
 * The managed workflow and its durable SQLite journal are preferable when
 * the host supports that bridge. This runner never automatically retries an
 * uncertain confirmation. */
function unseeFreezeCloudSession(scan, refs, request) {
  const P=/^https:\/\/www\.douyin\.com\/user\/(?!self$)[\w-]+$/;
  if(request?.explicitlyAuthorized!==true||typeof request.includeAuthor!=='boolean'||
     !/^[\p{L}\p{N}_.-]{1,48}$/u.test(request.viewerHandle??'')||
     !/^https:\/\/www\.douyin\.com\/(note|video)\/\d+$/.test(request.target??'')||
     scan?.target!==request.target||!P.test(scan.author)||
     scan.scanStatus!=='observed_end'||scan.stopReason!=='observed_end_marker'||scan.rowsRemovedObserved!==false||
     scan.pendingReplyControls!==0||scan.unresolvedRowsCurrent!==0||scan.pendingLoadingRowsCurrent!==0||scan.activeLoadingNow!==false||
     scan.commentEvidence?.capped!==false||scan.commentEvidence.accountWrites!==0||
     !Array.isArray(scan.commentEvidence?.rows)||scan.commentEvidence.rows.length>1000||
     !Array.isArray(refs)||new Set(refs).size!==refs.length) throw Error('unverified_selection');
  const index=new Map(scan.commentEvidence.rows.map(r=>[r.ref,r]));
  if(index.size!==scan.commentEvidence.rows.length)throw Error('duplicate_comment_ref');
  function reliable(r,seen=new Set()){
    return !!r&&P.test(r.sender)&&!r.ambiguous&&!r.body?.truncated&&!!r.body?.text?.trim()&&
      !seen.has(r.ref)&&(r.relation==='top_level'&&r.parentRef===null||
      r.relation==='thread_parent'&&reliable(index.get(r.parentRef),new Set([...seen,r.ref])));
  }
  const picked=new Set();
  for(const ref of refs){
    const r=index.get(ref);
    if(!reliable(r)||r.sender===scan.author||!scan.commentCandidates.includes(r.sender))
      throw Error('selection_evidence_mismatch');
    picked.add(r.sender);
  }
  const queue=[...picked];if(request.includeAuthor)queue.push(scan.author);
  return {target:request.target,viewer:request.viewerHandle,queue:Object.freeze(queue),entries:queue.map(()=>({state:'queued'}))};
}
async function unseeRunCloudSession(tabs, run, limit=6) {
  const {work,viewer,profile}=tabs;
  if(new Set([work?.id,viewer?.id,profile?.id]).size!==3||
     !Number.isSafeInteger(limit)||limit<1||limit>10)throw Error('invalid_session_tabs');
  async function check(){
    if(await work.url()!==run.target||await viewer.url()!=='https://www.douyin.com/user/self')throw Error('source_or_viewer_changed');
    const handle=viewer.playwright.getByText('抖音号：'+run.viewer,{exact:true}).or(
      viewer.playwright.getByText(new RegExp('^抖音号\\s*[:：]\\s*'+run.viewer.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$'))).filter({visible:true});
    if(!await handle.count())throw Error('viewer_changed');
  }
  const state=()=>({planned:run.queue.length,
    done:run.entries.filter(e=>['verified','already'].includes(e.state)).length,
    unknown:run.entries.findIndex(e=>e.state==='submitted')});
  await check();
  let pending=run.entries.findIndex(e=>e.state==='submitted');
  if(pending>=0){
    const url=run.queue[pending];
    if(await profile.url()!==url)await profile.goto(url);
    await profile.playwright.waitForURL(url,{timeout:10000,waitUntil:'domcontentloaded'});
    const read=profile.playwright.getByText('你已经拉黑对方，无法查看其作品',{exact:true});
    if(await read.count()===1&&await read.isVisible())run.entries[pending].state='verified';
    else return {...state(),reason:'pending_readback_only'};
  }
  let proceeded=0;
  for(const [i,url] of run.queue.entries()){
    if(run.entries[i].state!=='queued')continue;
    if(proceeded++>=limit)break;
    let stage='open';
    try{
      if(await profile.url()!==url)await profile.goto(url);
      await profile.playwright.waitForURL(url,{timeout:10000,waitUntil:'domcontentloaded'});
      const proof=profile.playwright.getByText('你已经拉黑对方，无法查看其作品',{exact:true});
      if(await proof.count()===1&&await proof.isVisible()){run.entries[i].state='already';continue;}
      const p=profile.playwright;
      await p.getByRole('heading',{level:1}).first().waitFor({state:'visible',timeout:9000});
      const more=p.locator('button.VDBpHQxP.GqJpX7wg').filter({visible:true});
      stage='menu';
      await more.waitFor({state:'visible',timeout:6500});
      if(await more.count()!==1||await profile.url()!==url)throw Error('profile_menu_mismatch');
      await more.click({timeout:5000});
      const act=p.getByRole('menuitem',{name:'拉黑',exact:true});
      await act.waitFor({state:'visible',timeout:6500});
      if(await act.count()!==1||await profile.url()!==url)throw Error('profile_action_mismatch');
      await act.click({timeout:5000});
      stage='dialog';
      const confirm=p.getByRole('button',{name:'确认拉黑',exact:true});
      await confirm.waitFor({state:'visible',timeout:6500});
      await check();
      if(await confirm.count()!==1||await profile.url()!==url)throw Error('profile_confirmation_mismatch');
      stage='submitted';
      run.entries[i].state='submitted';
      await confirm.click({timeout:5000});
      await proof.waitFor({state:'visible',timeout:9500});
      if(await proof.count()!==1||await profile.url()!==url)throw Error('readback_mismatch');
      run.entries[i].state='verified';
    }catch(e){return {...state(),i,stage,reason:String(e?.message??e).split('\n')[0].slice(0,140)};}
  }
  return state();
}
