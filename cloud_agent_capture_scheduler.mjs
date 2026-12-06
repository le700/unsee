// Coalesce checkpoints within one invocation. Only an acknowledged save becomes durable.
export async function runCaptureSlices({
  capture, tab, target, resume = null, save, recover,
  maxComments = 10000, maxSliceActions = 4, maxSliceSamples = 8, sliceMs = 3000,
  budgetMs, tailReserveMs, recoveryReserveMs = tailReserveMs,
  maxSlices = 128, maxIdleSlices = 8, maxRecoveries = 2,
  checkpointStride = 1, checkpointIntervalMs = 0,
  now = () => performance.now(),
}) {
  const final = new Set(['requested_comment_limit','observed_end_marker']);
  const next = new Set(['slice_paused','browser_interrupted']);
  const transport = e => /renderer crashed|runtime\.evaluate timed out|page\.enable timed out/i.test(String(e));
  const restriction = e => /session|gate|restriction|login|captcha|viewer|wrong_source|source_changed/i.test(String(e));
  const copy = x => x == null ? x : JSON.parse(JSON.stringify(x));
  for (const [v,min,max] of [
    [maxComments,1,20000],[maxSliceActions,1,8],[maxSliceSamples,1,32],[sliceMs,1,15000],
    [budgetMs,1,Number.MAX_SAFE_INTEGER],[tailReserveMs,1,Number.MAX_SAFE_INTEGER],
    [recoveryReserveMs,1,Number.MAX_SAFE_INTEGER],[maxSlices,1,10000],
    [maxIdleSlices,1,10000],[maxRecoveries,0,100],
    [checkpointStride,1,20000],[checkpointIntervalMs,0,30000],
  ]) {
    if (!Number.isSafeInteger(v)||v<min||v>max) throw Error('invalid_scheduler_options');
  }
  if(typeof capture!=='function'||typeof save!=='function'||!tab?.id) throw Error('invalid_scheduler_dependencies');

  const start=now(),deadline=start+budgetMs;
  let saved=copy(resume),working=saved,slices=0,idle=0,recoveries=0,metrics=null,error=null;
  let pendingMetrics=null,lastSavedAt=start,checkpointWrites=0;
  let rowsHigh=0,captureHigh=0,auditHigh=0,auditSeen=false;

  function validate(s) {
    const rows=s?.commentEvidence?.rows, state=s?.captureState;
    if(!s||s.target!==target||s.maxComments!==maxComments||!s.author||(working&&s.author!==working.author)||
       s.rowsRemovedObserved!==false||s.commentEvidence?.accountWrites!==0||!Array.isArray(rows)||
       rows.length>maxComments||rows.length<(working?.commentEvidence?.rows?.length??0)||
       !Number.isSafeInteger(state?.verified)||state.verified<0||state.verified>rows.length||
       (state.auditGoal!=null&&!final.has(state.auditGoal))) throw Error('invalid_scheduler_snapshot');
    if(final.has(s.stopReason)&&(state.auditGoal!==s.stopReason||state.verified!==rows.length||
       (s.stopReason==='requested_comment_limit'&&rows.length!==maxComments))) throw Error('invalid_final_snapshot');
  }
  function progress(s) {
    const n=s.commentEvidence.rows.length,{verified,auditGoal}=s.captureState;
    const advanced=n>rowsHigh||(auditGoal?!auditSeen||verified>auditHigh:verified>captureHigh);
    rowsHigh=Math.max(rowsHigh,n);
    if(auditGoal){auditSeen=true;auditHigh=Math.max(auditHigh,verified);}
    else captureHigh=Math.max(captureHigh,verified);
    return advanced;
  }
  const result=status=>({status,snapshot:copy(saved),metrics:copy(metrics),slices,recoveries,checkpointWrites,
    elapsedMs:now()-start,observedComments:saved?.commentEvidence.rows.length??0,
    verifiedComments:saved?.captureState.verified??0,error});
  if(saved){
    validate(saved);
    progress(saved);
    if(final.has(saved.stopReason)) return result('completed_checkpoint_requires_preflight');
    if(!next.has(saved.stopReason)&&saved.stopReason!=='scan_in_progress') return result('capture_stopped');
  }

  async function retry() {
    if(recoveries>=maxRecoveries||typeof recover!=='function') return 'interruption_limit';
    if(deadline-now()<sliceMs+tailReserveMs+recoveryReserveMs) return 'budget_exhausted';
    recoveries++;
    try{
      // The host revalidates source and viewer before attempting recovery.
      const replacement=await recover({tab,target,resume:copy(saved)});
      if(!replacement?.id) throw Error('invalid_recovery_tab');
      tab=replacement;
    }catch(e){error=String(e);return 'recovery_failed';}
    return null;
  }

  async function flush() {
    if(working===saved) return true;
    try{
      const ack=await save(copy(working),copy(pendingMetrics));
      if(ack!==true&&ack?.saved!==true) throw Error('checkpoint_not_acknowledged');
      saved=working;metrics=pendingMetrics;lastSavedAt=now();checkpointWrites++;
      return true;
    }catch(e){error=String(e);return false;}
  }
  async function stop(status) {
    return result(await flush()?status:'checkpoint_failed');
  }

  while(slices<maxSlices){
    // Cooperative admission control. Leave enough time for a final checkpoint.
    if(deadline-now()<sliceMs+tailReserveMs) return stop('budget_exhausted');
    let candidate,candidateMetrics,checkpointCalled=false,checkpointError=null,returned,failure;
    slices++;
    try{
      returned=await capture(tab,target,{maxComments,maxSliceActions,maxSliceSamples,sliceMs,
        resume:copy(working),reuseCompletedScan:false,
        checkpoint:async(snapshot,m)=>{
          try{
            if(checkpointCalled) throw Error('duplicate_checkpoint');
            checkpointCalled=true;
            validate(snapshot);
            candidate=copy(snapshot);
            candidateMetrics=copy(m);
          }catch(e){checkpointError=e;throw e;}
        }});
    }catch(e){failure=e;}
    if(checkpointError){error=String(checkpointError);return stop('checkpoint_failed');}
    if(failure){
      error=String(failure);
      // Only completed, verified slices are eligible for a final save.
      if(restriction(failure)||!transport(failure)) return stop('capture_failed');
      if(!await flush())return result('checkpoint_failed');
      idle++;
    }else{
      if(!candidate||!returned||returned.stopReason!==candidate.stopReason||
        returned.captureState?.verified!==candidate.captureState.verified||
        returned.commentEvidence?.rows?.length!==candidate.commentEvidence.rows.length) return stop('checkpoint_protocol_error');
      working=candidate;pendingMetrics=candidateMetrics;
      const reason=working.stopReason;
      if(final.has(reason))return stop('complete');
      if(!next.has(reason))return stop('capture_stopped');
      idle=progress(working)?0:idle+1;
      const rowDelta=working.commentEvidence.rows.length-(saved?.commentEvidence.rows.length??0);
      const enteredAudit=working.captureState.auditGoal&&!saved?.captureState.auditGoal;
      if(reason==='browser_interrupted'||enteredAudit||rowDelta>=checkpointStride||
         now()-lastSavedAt>=checkpointIntervalMs){
        if(!await flush()) return result('checkpoint_failed');
      }
    }
    if(idle>=maxIdleSlices) return stop('no_progress');
    if(failure||working?.stopReason==='browser_interrupted'){
      const status=await retry();
      if(status)return stop(status);
    }
    error=null;
  }
  return stop('slice_limit');
}
