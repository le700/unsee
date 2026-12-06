/* Agent cloud-browser entry point. Load alongside the cloud comment capture, intent,
 * bridge, live-canary and batch-UI helpers. No code is injected into Douyin. */
function unseePrepareSelection(inputTabs, request, recovery={}) {
  return unseePrepareCommentView(inputTabs,request,recovery,unseeAttachSelectionExecution);
}

async function unseePrepareCommentView(inputTabs, request, recovery={}, finish) {
  const tabs={...inputTabs};
  const post = /^https:\/\/www\.douyin\.com\/(note|video)\/\d+$/;
  const profile = /^https:\/\/www\.douyin\.com\/user\/(?!self$)[A-Za-z0-9_-]+$/;
  if (!tabs?.workTab || !tabs.viewerTab ||
      !/^[A-Za-z0-9_-]{1,80}$/.test(request?.runId ?? '') ||
      !/^[\p{L}\p{N}_.-]{1,48}$/u.test(request?.viewerHandle ?? '') ||
      typeof request.criteria !== 'string' || !request.criteria.trim() || request.criteria.length > 4000 ||
      typeof request.includeAuthor !== 'boolean' ||
      !Array.isArray(request.protectProfiles) || request.protectProfiles.some(u=>!profile.test(u))) {
    throw Error('invalid_selection_workflow_request');
  }
  const {maxComments}=request;
  if(maxComments!==undefined&&(!Number.isSafeInteger(maxComments)||maxComments<1||maxComments>20000))
    throw Error('invalid_max_comments');
  const raw=await tabs.workTab.url();
  const suffix='?previous_page=app_code_link';
  const target=typeof raw==='string'&&raw.endsWith(suffix)?raw.slice(0,-suffix.length):raw;
  if (!post.test(target ?? '') || (request.target!==undefined && request.target!==target)) {
    throw Error('wrong_selection_source');
  }
  // The known share query does not affect identity; the bridge pins the exact
  // canonical URL for scanning and subsequent writes.
  if (raw!==target) await tabs.workTab.goto(target);
  const {runId,viewerHandle,criteria,includeAuthor}=request;
  const protectProfiles=[...request.protectProfiles];
  const check=await unseeAgentPreflight(tabs.workTab,tabs.viewerTab,{target,viewerHandle});
  if (!check.viewerPinned) throw Error('verified_viewer_required');
  const durable=typeof recovery.journal==='function';
  const saved=durable?await recovery.journal(runId,'scan-load'):recovery.resume?{snapshot:recovery.resume}:null;
  if(saved&&(saved.snapshot?.target!==target||saved.snapshot?.maxComments!==maxComments))throw Error('scan_checkpoint_source_changed');
  let author=saved?.snapshot.author;
  const pin=snapshot=>{
    if(snapshot.target!==target||snapshot.maxComments!==maxComments||(author&&snapshot.author!==author))throw Error('scan_checkpoint_source_changed');
    author=snapshot.author;
  };
  const scanOptions={maxComments,sliceMs:recovery.sliceMs,maxSliceActions:recovery.maxSliceActions,
    maxSliceSamples:recovery.maxSliceSamples,reuseCompletedScan:durable&&recovery.reuseCompletedScan===true,
    resume:saved?.snapshot,checkpoint:async(snapshot,metrics)=>{
    pin(snapshot);
    scanOptions.resume=snapshot;
    if(durable){
      const result=await recovery.journal(runId,'scan-save',{snapshot,metrics});
      if(snapshot.stopReason==='slice_paused'&&(result===false||result?.saved===false))
        throw Error('capture_slice_not_saved');
    }
    else if(recovery.checkpoint)await recovery.checkpoint(snapshot,metrics);
  }};
  const capture=()=>unseeCaptureCloudComments(tabs.workTab,target,scanOptions);
  let scan;
  try {
    scan=await capture();
    if(scan.stopReason==='browser_interrupted'&&scan.captureState?.timedOut&&recovery.replaceWorkTab){
      scan=await capture();
    }
  }
  catch(error){
    if(!unseeIsBrowserTransportError(error)||typeof recovery.replaceWorkTab!=='function')throw error;
  }
  if ((!scan||scan.stopReason==='browser_interrupted')&&typeof recovery.replaceWorkTab==='function') {
    if(scan)pin(scan);
    const previous=tabs.workTab, next=await recovery.replaceWorkTab(target,previous);
    if(!next?.id||next.id===previous.id||[tabs.viewerTab.id,tabs.profileTab?.id].includes(next.id))throw Error('invalid_replacement_work_tab');
    tabs.workTab=next;
    const check=await unseeAgentPreflight(next,tabs.viewerTab,{target,viewerHandle});
    if(!check.viewerPinned)throw Error('verified_viewer_required');
    scan=await capture();
  }
  pin(scan);
  if(scan.stopReason==='slice_paused'){
    return Object.freeze({status:'slice_paused',target,observedComments:scan.commentEvidence.rows.length,
      verifiedComments:scan.captureState.verified,phase:scan.captureState.auditGoal?'audit':'capture',
      ...(durable?{}:{resume:scan})});
  }
  if (scan.rowsRemovedObserved!==false) throw Error('comment_scan_not_ready');
  const view=unseeBuildIntentPrompt(scan,{target,criteria,protectProfiles,maxComments});
  const prepared={target,observedComments:view.comments.length,authorIncluded:includeAuthor,
    comments:view.comments,prompt:view.prompt,prompts:view.prompts,coverage:view.coverage};
  if(!finish)return Object.freeze(prepared);
  return finish(prepared,{tabs,view,scan,durable,recovery,runId,target,viewerHandle,includeAuthor,protectProfiles,maxComments});
}

function unseeAttachSelectionExecution(prepared,{tabs,view,scan,durable,recovery,runId,target,viewerHandle,includeAuthor,protectProfiles,maxComments}){
  let launched=false;
  return Object.freeze({...prepared,
    async execute(selectionJson, host, authorization) {
      if (!durable || host!==recovery || launched || authorization?.explicitlyAuthorized!==true || authorization.runId!==runId ||
          !tabs.profileTab || new Set([tabs.workTab.id,tabs.viewerTab.id,tabs.profileTab.id]).size!==3 ||
          typeof host?.journal!=='function'||typeof host.isStopped!=='function') {
        throw Error('authorized_durable_selection_required');
      }
      const selection=view.resolve(selectionJson);
      if (await host.isStopped()) throw Error('run_stopped');
      const verified=await unseeAgentPreflight(tabs.workTab,tabs.viewerTab,{target,viewerHandle});
      if (!verified.viewerPinned) throw Error('verified_viewer_required');
      if (launched) throw Error('authorized_durable_selection_required');
      launched=true;
      await host.journal(runId,'freeze',{request:{runId,target,viewerHandle,mode:'selected',
        includeAuthor,protectProfiles,selection,...(maxComments===undefined?{}:{maxComments})},scan});
      if(typeof tabs.workTab.reload==='function'){
        await tabs.workTab.reload();
        await tabs.workTab.playwright.waitForURL(target,{timeout:10000,waitUntil:'domcontentloaded'});
      }
      return unseeResumeSelectionBatch(tabs,{runId,target,viewerHandle},host);
    }
  });
}

/* Re-enter using the journal's frozen run; never reconstruct a queue from
 * live comments after a write has already started. */
async function unseeResumeSelectionBatch(inputTabs, request, host) {
  const tabs={...inputTabs};
  const {runId,target,viewerHandle}=request;
  if(!host?.journal||typeof host.isStopped!=='function'||!viewerHandle||
     !tabs.profileTab||new Set([tabs.workTab?.id,tabs.viewerTab?.id,tabs.profileTab.id]).size!==3)
    throw Error('durable_selection_host_required');
  const check=await unseeAgentPreflight(tabs.workTab,tabs.viewerTab,{target,viewerHandle});
  if(!check.viewerPinned)throw Error('verified_viewer_required');
  const status=await host.journal(runId,'status');
  if(status?.target!==target)throw Error('checkpoint_source_mismatch');
  return unseeRunManagedBatch(runId,{
    journal:async (...args)=>host.journal(...args),isStopped:()=>host.isStopped(),
    open:step=>unseeBatchOpen(tabs,step),
    send:(prepared,permit)=>unseeBatchCommit(tabs,prepared,permit),
    recover:step=>unseeBatchReadback(tabs,step),
    ...(typeof host.createProfileTab==='function'?{async rotateProfile({phase,entry}){
      const previous=tabs.profileTab;
      const next=await host.createProfileTab({phase,profile:entry.profile});
      if(!next?.id||[previous.id,tabs.workTab.id,tabs.viewerTab.id].includes(next.id))
        throw Error('invalid_replacement_profile_tab');
      tabs.profileTab=next;
      try{await previous.close?.();}catch{}
      return true;
    }}:{})
  });
}
