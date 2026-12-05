/* Agent cloud-browser entry point. Load alongside the cloud comment capture, intent,
 * bridge, live-canary and batch-UI helpers. No code is injected into Douyin. */
async function unseePrepareSelection(inputTabs, request, recovery={}) {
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
  const scanOptions={checkpoint:recovery.checkpoint};
  let scan=await unseeCaptureCloudComments(tabs.workTab,target,scanOptions);
  if (scan.stopReason==='browser_interrupted'&&typeof recovery.replaceWorkTab==='function') {
    const previous=tabs.workTab, next=await recovery.replaceWorkTab(target,previous);
    if(!next?.id||next.id===previous.id||[tabs.viewerTab.id,tabs.profileTab?.id].includes(next.id))throw Error('invalid_replacement_work_tab');
    tabs.workTab=next;
    await unseeAgentPreflight(tabs.workTab,tabs.viewerTab,{target,viewerHandle});
    scan=await unseeCaptureCloudComments(tabs.workTab,target,scanOptions);
  }
  if (scan.rowsRemovedObserved!==false) throw Error('comment_scan_not_ready');
  const view=unseeBuildIntentPrompt(scan,{target,criteria,protectProfiles});
  let launched=false;
  return Object.freeze({
    target, observedComments:view.comments.length, authorIncluded:includeAuthor,
    comments:view.comments, prompt:view.prompt,
    async execute(selectionJson, host, authorization) {
      if (launched || authorization?.explicitlyAuthorized!==true || authorization.runId!==runId ||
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
        includeAuthor,protectProfiles,selection},scan});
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
