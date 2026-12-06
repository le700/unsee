// Managed browser-tool session, outside the platform page. The journal tab is
// a separate ordinary HTML form served by cloud_agent_disk_host.mjs.
function unseeOpenDiskCapture(tabs,journalTab,url,executionHost={}) {
  if(!/^http:\/\/127\.0\.0\.1:\d+\/capture\/[0-9a-f]{48}$/.test(url)||!journalTab?.id||
     [tabs.workTab?.id,tabs.viewerTab?.id,tabs.profileTab?.id].includes(journalTab.id))
    throw Error('distinct_cloud_journal_tab_required');
  let cache=null, revision=-1, loading=null, meta=null, active=false;
  async function page(address){
    await journalTab.goto(address);
    if(await journalTab.url()!==address)throw Error('disk_journal_location_changed');
    return JSON.parse(await journalTab.playwright.locator('#receipt').innerText({timeout:5000}));
  }
  async function restore(){
    const latest=await page(url);
    if(meta&&(latest.binding!==meta.binding||latest.revision<meta.revision))throw Error('disk_revision_conflict');
    meta=latest;
    if(revision===meta.revision)return true;
    if(!meta.revision){cache=null;revision=0;loading=null;return true;}
    if(loading?.revision!==meta.revision)loading={revision:meta.revision,chunks:[]};
    const started=Date.now();
    for(let i=0;i<8;i++){
      const n=loading.chunks.length,part=await page(url+'?rev='+meta.revision+'&part='+n);
      if(part.revision!==meta.revision||part.binding!==meta.binding)throw Error('disk_restore_conflict');
      loading.chunks.push(JSON.parse(await journalTab.playwright.locator('#chunk').innerText({timeout:5000})));
      if(loading.chunks.length===part.parts){
        cache=JSON.parse(loading.chunks.join(''));revision=meta.revision;loading=null;return true;
      }
      if(Date.now()-started>=5000)break;
    }
    return false;
  }
  async function save(snapshot,metrics){
    const packet=unseeDiskPacket(cache,snapshot,metrics,revision,meta.binding);
    // Only this local journal tab receives captured evidence. Check the
    // exact location again after any restore navigation.
    const before=await page(url);
    if(before.revision!==revision||before.binding!==meta.binding)throw Error('disk_revision_conflict');
    const form=journalTab.playwright.locator('form');
    await form.locator('textarea').fill(JSON.stringify(packet),{timeout:8000});
    await form.locator('button').click({timeout:8000});
    const expected=url+'?saved='+(revision+1);
    await journalTab.playwright.waitForURL(expected,{timeout:8000,waitUntil:'domcontentloaded'});
    if(await journalTab.url()!==expected)throw Error('disk_commit_unconfirmed');
    const ack=JSON.parse(await journalTab.playwright.locator('#receipt').innerText({timeout:5000}));
    if(ack.requestId!==packet.requestId||ack.revision!==revision+1||ack.binding!==meta.binding||ack.rows!==snapshot.commentEvidence.rows.length||
       ack.stopReason!==snapshot.stopReason||ack.verified!==snapshot.captureState.verified)throw Error('disk_commit_unconfirmed');
    revision=ack.revision;meta=ack;cache=snapshot;return {saved:true};
  }
  const host={...executionHost,maxSliceSamples:1,maxSliceActions:1,reuseCompletedScan:true,
    async journal(id,verb,input){
      if(id!==meta?.request.runId)throw Error('disk_run_mismatch');
      if(verb==='scan-load')return cache?{snapshot:cache}:null;
      if(verb==='scan-save')return save(input.snapshot,input.metrics);
      if(!executionHost.journal)throw Error('authorized_execution_host_required');
      return executionHost.journal(id,verb,input);
    }};
  return {host,async next(){
    if(active)throw Error('capture_call_active');
    active=true;
    try{
      if(!await restore())return {status:'restoring_checkpoint',revision:meta.revision,observedComments:meta.rows};
      const prepared=await unseePrepareSelection(tabs,meta.request,host);
      return {...prepared,revision,observedComments:meta.rows};
    }finally{active=false;}
  }};
}

function unseeDiskPacket(cache,snapshot,metrics,revision,binding){
  const {commentCandidates,captureState,commentEvidence,...header}=snapshot;
  const {parents,...state}=captureState,{rows,...evidence}=commentEvidence;
  const previous=new Map(cache?.captureState?.parents),current=new Map(parents);
  const resetParents=[...previous.keys()].some(k=>!current.has(k));
  const start=cache?.commentEvidence.rows.length??0;
  const requestId=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
  return {base:revision,binding,requestId,start,rows:rows.slice(start),metrics,resetParents,
    parents:resetParents?parents:parents.filter(([k,v])=>previous.get(k)!==v),
    header:{...header,captureState:state,commentEvidence:evidence}};
}

// For managed browsers on a different computer from the cloud terminal.
// The controller passes ordinary tool results to the host CLI over stdin.
// A pending packet has no execution method and cannot advance the scanner.
function unseeOpenDiskRelay(tabs,executionHost={}){
  return unseeCreateDiskRelay(tabs,executionHost,unseePrepareSelection);
}

function unseeCreateDiskRelay(tabs,executionHost,prepare){
  let meta=null,cache=null,rev=-1,parts=[],pending=null,active=false;
  function accept(receipt){
    if(active||!pending||receipt.requestId!==pending.packet.requestId||receipt.binding!==meta.binding||receipt.revision!==rev+1||
       receipt.rows!==pending.snapshot.commentEvidence.rows.length||receipt.verified!==pending.snapshot.captureState.verified||
       receipt.stopReason!==pending.snapshot.stopReason)throw Error('disk_commit_unconfirmed');
    cache=pending.snapshot;pending=null;meta=receipt;rev=receipt.revision;
  }
  const host={...executionHost,maxSliceSamples:1,maxSliceActions:1,reuseCompletedScan:true,
    async journal(id,verb,input){
      if(id!==meta.request.runId)throw Error('disk_run_mismatch');
      if(verb==='scan-load')return cache?{snapshot:cache}:null;
      if(verb==='scan-save'){
        pending={snapshot:input.snapshot,packet:unseeDiskPacket(cache,input.snapshot,input.metrics,rev,meta.binding)};
        throw Error('disk_commit_pending');
      }
      if(!executionHost.journal)throw Error('authorized_execution_host_required');
      return executionHost.journal(id,verb,input);
    }};
  return {accept,host,async next(receipt){
    if(active)throw Error('capture_call_active');
    active=true;
    try{
      if(meta&&(receipt.binding!==meta.binding||receipt.revision<meta.revision))throw Error('disk_request_mismatch');
      if(meta?.revision!==receipt.revision){parts=[];pending=null;}
      meta=receipt;
      if(rev!==receipt.revision){
        if(receipt.revision===0){cache=null;rev=0;}
        else{
          if(receipt.part!==undefined){
            if(receipt.part!==parts.length||typeof receipt.chunk!=='string')throw Error('disk_restore_offset');
            parts.push(receipt.chunk);
            if(parts.length===receipt.parts){cache=JSON.parse(parts.join(''));rev=receipt.revision;parts=[];}
          }
          if(rev!==receipt.revision)return {status:'needs_disk_part',part:parts.length,revision:receipt.revision};
        }
      }
      if(!pending){
        try{return await prepare(tabs,receipt.request,host);}
        catch(e){if(!pending||e.message!=='disk_commit_pending')throw e;}
      }
      return {status:'needs_disk_commit',packet:pending.packet};
    }finally{active=false;}
  }};
}
