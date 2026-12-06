// Use the existing capture unchanged; only an acknowledged save advances resume.
export async function runCaptureSlices({
  capture, tab, target, resume = null, save, recover,
  maxComments = 10000, maxSliceActions = 4, maxSliceSamples = 8, sliceMs = 3000,
  budgetMs, tailReserveMs, recoveryReserveMs = tailReserveMs,
  maxSlices = 128, maxIdleSlices = 8, maxRecoveries = 2,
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
  ]) {
    if (!Number.isSafeInteger(v)||v<min||v>max) throw Error('invalid_scheduler_options');
  }
  if(typeof capture!=='function'||typeof save!=='function'||!tab?.id) throw Error('invalid_scheduler_dependencies');

  const start=now(),deadline=start+budgetMs;
  let saved=copy(resume),slices=0,idle=0,recoveries=0,metrics=null,error=null;
  let rowsHigh=0,captureHigh=0,auditHigh=0,auditSeen=false;

  function validate(s) {
    const rows=s?.commentEvidence?.rows, state=s?.captureState;
    if(!s||s.target!==target||s.maxComments!==maxComments||!s.author||(saved&&s.author!==saved.author)||
       s.rowsRemovedObserved!==false||s.commentEvidence?.accountWrites!==0||!Array.isArray(rows)||
       rows.length>maxComments||rows.length<(saved?.commentEvidence?.rows?.length??0)||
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
  const result=status=>({status,snapshot:copy(saved),metrics:copy(metrics),slices,recoveries,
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

  while(slices<maxSlices){
    // Cooperative admission control. Do not race or abandon an in-flight save.
    if(deadline-now()<sliceMs+tailReserveMs) return result('budget_exhausted');
    let acknowledged=false,checkpointCalled=false,checkpointError=null,returned,failure;
    slices++;
    try{
      returned=await capture(tab,target,{maxComments,maxSliceActions,maxSliceSamples,sliceMs,
        resume:copy(saved),reuseCompletedScan:false,
        checkpoint:async(snapshot,m)=>{
          try{
            if(checkpointCalled) throw Error('duplicate_checkpoint');
            checkpointCalled=true;
            validate(snapshot);
            const candidate=copy(snapshot),candidateMetrics=copy(m);
            const ack=await save(copy(candidate),copy(candidateMetrics));
            if(ack!==true&&ack?.saved!==true) throw Error('checkpoint_not_acknowledged');
            saved=candidate;metrics=candidateMetrics;acknowledged=true;
          }catch(e){checkpointError=e;throw e;}
        }});
    }catch(e){failure=e;}
    if(checkpointError){error=String(checkpointError);return result('checkpoint_failed');}
    idle=acknowledged&&progress(saved)?0:idle+1;
    if(failure){
      error=String(failure);
      if(restriction(failure)||!transport(failure)) return result('capture_failed');
      if(acknowledged&&final.has(saved.stopReason)) return result('completed_checkpoint_requires_preflight');
    }else{
      if(!acknowledged||!returned||returned.stopReason!==saved.stopReason||
        returned.captureState?.verified!==saved.captureState.verified||
        returned.commentEvidence?.rows?.length!==saved.commentEvidence.rows.length) return result('checkpoint_protocol_error');
      if(final.has(saved.stopReason)) return result('complete');
      if(!next.has(saved.stopReason)) return result('capture_stopped');
    }
    if(idle>=maxIdleSlices) return result('no_progress');
    if(failure||saved?.stopReason==='browser_interrupted'){
      const stop=await retry();
      if(stop) return result(stop);
    }
    error=null;
  }
  return result('slice_limit');
}
