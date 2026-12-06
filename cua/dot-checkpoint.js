// Run in the managed browser tool; the checkpoint page uses IndexedDB only.
function unseeDotCheckpoint(tab, url, run, binding) {
  if (!/^https:\/\/[a-z0-9.-]+\.chatgpt\.site\/dot$/.test(url)) throw Error("invalid_checkpoint_origin");
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(run) || !binding) throw Error("invalid_checkpoint_binding");
  let revision=null, active=false;
  async function ask(op, extra={}) {
    if(active)throw Error("checkpoint_busy");
    active=true;
    try {
      if(await tab.url()!==url) throw Error("checkpoint_page_changed");
      const nonce=Date.now().toString(36)+"-"+Math.random().toString(36).slice(2);
      const p=tab.playwright;
      await p.getByLabel("任务 ID",{exact:true}).fill(run);
      await p.getByLabel("指令",{exact:true}).fill(JSON.stringify({nonce,binding,op,...extra}));
      await p.getByRole("button",{name:"处理断点",exact:true}).click();
      const output=p.locator("#reply").filter({hasText:'"nonce":"'+nonce+'"'});
      await output.waitFor({state:"visible",timeout:8000});
      const reply=JSON.parse(await output.textContent({timeout:5000}));
      if(reply.nonce!==nonce||await tab.url()!==url)throw Error("checkpoint_reply_mismatch");
      if(reply.error)throw Error(reply.error);
      if(reply.run!==run||!Number.isSafeInteger(reply.revision)||reply.revision<0)throw Error("invalid_checkpoint_reply");
      return reply;
    }finally{active=false;}
  }
  return {
    async load() {
      const reply=await ask("load");
      revision=reply.revision;
      return reply.snapshot===null?null:JSON.parse(reply.snapshot);
    },
    async save(snapshot) {
      if(revision===null)throw Error("load_checkpoint_first");
      const reply=await ask("save",{base:revision,snapshot:JSON.stringify(snapshot)});
      if(reply.revision!==revision+1)throw Error("checkpoint_revision_mismatch");
      revision=reply.revision;
      return {saved:true,revision};
    },
    journal() {
      return async (id,verb,input)=>{
        if(id!==run)throw Error("checkpoint_run_mismatch");
        if(verb==="scan-load"){const snapshot=await this.load();return snapshot?{snapshot}:null;}
        if(verb==="scan-save")return this.save(input.snapshot);
        throw Error("read_only_checkpoint");
      };
    }
  };
}

// Read-only by construction: leave real account actions to a separate verified host.
function unseeDotCapture(tabs, request, checkpointTab, checkpointUrl) {
  if (!checkpointTab?.id || [tabs.workTab?.id,tabs.viewerTab?.id,tabs.profileTab?.id].includes(checkpointTab.id)) {
    throw Error("distinct_dot_checkpoint_tab_required");
  }
  if (!/^https:\/\/www\.douyin\.com\/(note|video)\/\d+$/.test(request?.target||"")) {
    throw Error("dot_capture_requires_pinned_target");
  }
  const pinned=Object.freeze({...request,protectProfiles:Object.freeze([...(request.protectProfiles||[])])});
  const binding=JSON.stringify([pinned.target,pinned.viewerHandle,pinned.maxComments??null,
    pinned.includeAuthor,pinned.criteria,pinned.protectProfiles]);
  const checkpoint=unseeDotCheckpoint(checkpointTab,checkpointUrl,pinned.runId,binding);
  const recovery={journal:checkpoint.journal(),maxSliceActions:1,maxSliceSamples:1,reuseCompletedScan:true};
  let active=false;
  async function exclusive(fn){
    if(active)throw Error('dot_capture_already_running');
    active=true;
    try{return await fn();}finally{active=false;}
  }
  const next=()=>exclusive(()=>unseePrepareCommentView(tabs,pinned,recovery));
  async function run({
    budgetMs=90000,tailReserveMs=18000,maxSliceActions=6,maxSliceSamples=12,
    sliceMs=6000,maxIdleSlices=8,maxRecoveries=2,checkpointStride=120,checkpointIntervalMs=12000,
  }={}){
    return exclusive(async()=>{
      const started=Date.now();
      const {target,viewerHandle,maxComments,criteria,protectProfiles,includeAuthor}=pinned;
      if(!Number.isSafeInteger(maxComments)||maxComments<1||maxComments>20000||
         !/^[\p{L}\p{N}_.-]{1,48}$/u.test(viewerHandle??'')||
         typeof criteria!=='string'||!criteria.trim()||criteria.length>4000||
         typeof includeAuthor!=='boolean'||
         protectProfiles.some(u=>!/^https:\/\/www\.douyin\.com\/user\/(?!self$)[A-Za-z0-9_-]+$/.test(u)))
        throw Error('invalid_dot_capture_request');
      const assertPinned=async tab=>{
        const check=await unseeAgentPreflight(tab,tabs.viewerTab,{target,viewerHandle});
        if(!check.viewerPinned)throw Error('verified_viewer_required');
        return tab;
      };
      const tab=await assertPinned(tabs.workTab);
      const resume=await checkpoint.load();
      const adjusted=budgetMs-(Date.now()-started);
      if(adjusted<sliceMs+tailReserveMs && !['requested_comment_limit','observed_end_marker'].includes(resume?.stopReason))
        return {status:'budget_exhausted',observedComments:resume?.commentEvidence.rows.length??0,
          verifiedComments:resume?.captureState.verified??0,slices:0};
      const {snapshot,...report}=await runCaptureSlices({
        capture:unseeCaptureCloudComments,tab,target,resume,maxComments,maxSliceActions,maxSliceSamples,
        budgetMs:Math.max(1,adjusted),tailReserveMs,sliceMs,maxIdleSlices,maxRecoveries,checkpointStride,checkpointIntervalMs,
        now:()=>Date.now(),save:async s=>checkpoint.save(s),recover:async({tab})=>assertPinned(tab),
      });
      if(report.status==='completed_checkpoint_requires_preflight'){
        // Retain the existing completed-scan preflight (including visible gate/author checks).
        return unseePrepareCommentView(tabs,pinned,recovery);
      }
      if(report.status!=='complete')return report;
      const view=unseeBuildIntentPrompt(snapshot,{target,criteria,protectProfiles,maxComments});
      return {...report,target,authorIncluded:includeAuthor,comments:view.comments,
        prompt:view.prompt,prompts:view.prompts,coverage:view.coverage};
    });
  }
  return {next,run};
}

// Separate, explicitly preview-only persistence; never reads or overwrites strict capture journals.
function unseeDotBreadthRun(tabs, request, checkpointTab, checkpointUrl) {
  const {target, viewerHandle, runId}=request??{};
  const work=tabs?.workTab, viewer=tabs?.viewerTab;
  if(!work?.id||!viewer?.id||!checkpointTab?.id||
     new Set([work.id,viewer.id,checkpointTab.id]).size!==3||
     !/^https:\/\/www\.douyin\.com\/(note|video)\/\d+$/.test(target??'')||
     !/^[\p{L}\p{N}_.-]{1,48}$/u.test(viewerHandle??'')||
     !/^[A-Za-z0-9_-]{1,100}$/.test(runId??''))throw Error('invalid_breadth_dot_request');
  const topLimit=request.topLimit??1000;
  const journal=unseeDotCheckpoint(checkpointTab,checkpointUrl,'breadth-'+runId,
    JSON.stringify([target,viewerHandle,topLimit,'unsee-breadth-preview-v1']));
  let active=false;
  return {async run({budgetMs,topBudgetMs,replyActions}={}){
    if(active)throw Error('breadth_dot_already_running');
    active=true;
    try{
      const preflight=async()=> (await unseeAgentPreflight(work,viewer,{target,viewerHandle})).viewerPinned===true;
      if(!await preflight())throw Error('breadth_preflight_failed');
      const resume=await journal.load();
      return await unseeBreadthPreview({tab:work,target,topLimit,resume,preflight,budgetMs,topBudgetMs,
        replyActions,save:s=>journal.save(s)});
    }finally{active=false;}
  }};
}
