// Dot transport for the existing Unsee managed batch; no fallback UI operations.
function unseeDotManagedExecution(tabs, request, checkpointTab, checkpointUrl) {
  const {runId,target,viewerHandle}=request??{};
  if(!/^[A-Za-z0-9_-]{1,80}$/.test(runId??'') ||
     !/^https:\/\/www\.douyin\.com\/(video|note)\/\d+$/.test(target??'') ||
     !/^[\p{L}\p{N}_.-]{1,48}$/u.test(viewerHandle??'') ||
     !tabs?.workTab?.id||!tabs.viewerTab?.id||!tabs.profileTab?.id||!checkpointTab?.id||
     new Set([tabs.workTab.id,tabs.viewerTab.id,tabs.profileTab.id,checkpointTab.id]).size!==4)
    throw Error('invalid_dot_batch_binding');
  const format='unsee-dot-managed-batch-v1';
  const disk=unseeDotCheckpoint(checkpointTab,checkpointUrl,'batch-'+runId,
    JSON.stringify([format,runId,target,viewerHandle]));
  let active=false;
  async function pinned() {
    if(!(await unseeAgentPreflight(tabs.workTab,tabs.viewerTab,{target,viewerHandle})).viewerPinned)
      throw Error('verified_viewer_required');
  }
  function valid(record) {
    const r=record?.batch;
    if(record?.format!==format||!r||r.version!==1||r.runId!==runId||
       r.target!==target||r.viewerHandle!==viewerHandle||
       !Array.isArray(r.entries)||!unseeLiveProfileURL.test(r.author))
      throw Error('dot_batch_record_mismatch');
    return r;
  }
  async function save(batch) {
    const expected={format,batch};
    await disk.save(expected);
    if(JSON.stringify(await disk.load())!==JSON.stringify(expected))
      throw Error('dot_batch_readback_mismatch');
  }
  let diskQueue=Promise.resolve();
  function serial(fn) {
    const pending=diskQueue.then(fn);
    diskQueue=pending.catch(()=>{});
    return pending;
  }
  const host={
    journal(id,verb,input) {return serial(async()=>{
      if(id!==runId)throw Error('dot_batch_run_mismatch');
      const record=await disk.load();
      if(verb==='freeze'){
        if(record!==null)throw Error('dot_batch_already_frozen');
        const req=input?.request;
        if(req?.runId!==runId||req.viewerHandle!==viewerHandle||req.target!==target||
           req.mode!=='selected')throw Error('dot_batch_request_mismatch');
        const batch=buildManagedBatch(req,input.scan);
        await save(batch);
        return applyBatchCommand(batch,'status');
      }
      const batch=valid(record);
      const report=applyBatchCommand(batch,verb,input);
      if(verb!=='status'&&verb!=='next')await save(batch);
      return report;
    });},
    isStopped() {return serial(async()=>valid(await disk.load()).cancelled);}
  };
  async function exclusive(authorization,invoke) {
    if(active||authorization?.explicitlyAuthorized!==true||authorization.runId!==runId)
      throw Error('explicit_dot_batch_authorization_required');
    active=true;
    try{await pinned();return await invoke();}finally{active=false;}
  }
  return Object.freeze({
    status:async()=>{await pinned();return host.journal(runId,'status');},
    async stop(){await pinned();return host.journal(runId,'stop');},
    start:(batchRequest,scan,authorization)=>exclusive(authorization,async()=>{
      await host.journal(runId,'freeze',{request:batchRequest,scan});
      return unseeResumeSelectionBatch(tabs,{runId,target,viewerHandle},host);
    }),
    resume:authorization=>exclusive(authorization,()=>unseeResumeSelectionBatch(tabs,{runId,target,viewerHandle},host))
  });
}
