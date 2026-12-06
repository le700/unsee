import test from 'node:test';
import assert from 'node:assert/strict';
import { runCaptureSlices } from '../cloud_agent_capture_scheduler.mjs';

const target='https://www.douyin.com/video/123',goal='requested_comment_limit';
const snap=(n,verified=n,auditGoal=null,stopReason='slice_paused')=>({
  target,author:'author',maxComments:4,rowsRemovedObserved:false,stopReason,
  captureState:{verified,auditGoal},commentEvidence:{accountWrites:0,
    rows:Array.from({length:n},(_,i)=>({ref:'c'+(i+1),parentRef:i===1?'c1':null}))},
});
function fixture(seq,extra={}){
  let time=0;
  const writes=[],inputs=[];
  return {writes,inputs,options:{
    tab:{id:'work'},target,maxComments:4,budgetMs:1000,sliceMs:10,tailReserveMs:20,now:()=>time,
    save:async s=>{writes.push(s);return {saved:true};},
    recover:async({tab})=>tab,
    capture:async(_tab,_target,o)=>{
      inputs.push(o.resume);time+=10;
      const snap=seq.shift();
      if(snap instanceof Error)throw snap;
      await o.checkpoint(snap,{actions:1});
      return snap;
    },...extra,
  }};
}
test('automates several slices, survives audit rewind, and preserves parent refs',async()=>{
  const f=fixture([snap(2),snap(4,0,goal),snap(4,2,goal),snap(4,4,goal,goal)],{maxIdleSlices:1});
  const r=await runCaptureSlices(f.options);
  assert.equal(r.status,'complete');
  assert.equal(f.writes.length,4);
  assert.deepEqual(f.inputs,[null,...f.writes.slice(0,3)]);
  assert.equal(r.snapshot.commentEvidence.rows[1].parentRef,'c1');
});
test('a negative save acknowledgement cannot advance resume, even at completion',async()=>{
  for(const next of [snap(3),snap(4,4,goal,goal)]){
    const resume=snap(2),f=fixture([next],{resume,save:async()=>({saved:false})});
    const r=await runCaptureSlices(f.options);
    assert.equal(r.status,'checkpoint_failed');
    assert.deepEqual(r.snapshot,resume);
    assert.equal(r.slices,1);
  }
});
test('an exception from storage is not retried as a browser transport problem',async()=>{
  const f=fixture([snap(2)],{save:async()=>{throw Error('Runtime.evaluate timed out');}});
  const r=await runCaptureSlices(f.options);
  assert.equal(r.status,'checkpoint_failed');
  assert.equal(r.recoveries,0);
});
test('does not start a third slice when it no longer fits the budget',async()=>{
  const f=fixture([snap(1),snap(2),snap(3)],{budgetMs:45});
  const r=await runCaptureSlices(f.options);
  assert.equal(r.status,'budget_exhausted');
  assert.equal(r.slices,2);
  assert.equal(r.observedComments,2);
});
test('audit oscillation hits the no-progress limit',async()=>{
  const f=fixture([snap(4,0,goal),snap(4,2,goal),snap(4,0,goal),snap(4,2,goal)],{maxIdleSlices:2});
  const r=await runCaptureSlices(f.options);
  assert.equal(r.status,'no_progress');
  assert.equal(r.slices,4);
});
test('bounded, revalidated recovery resumes from the latest acknowledgement',async()=>{
  const f=fixture([snap(2),Error('Runtime.evaluate timed out'),snap(3,3,null,'browser_interrupted'),
    snap(4,0,goal),snap(4,4,goal,goal)]);
  const r=await runCaptureSlices(f.options);
  assert.equal(r.status,'complete');
  assert.equal(r.recoveries,2);
  assert.deepEqual(f.inputs[2],f.writes[0]);
  assert.deepEqual(f.inputs[3],f.writes[1]);
});
test('a gate stops without trying recovery',async()=>{
  const r=await runCaptureSlices(fixture([snap(2),Error('site_restriction_visible')]).options);
  assert.equal(r.status,'capture_failed');
  assert.equal(r.recoveries,0);
  assert.equal(r.observedComments,2);
});
test('a result without an acknowledged checkpoint cannot complete',async()=>{
  const f=fixture([],{capture:async()=>snap(4,4,goal,goal)});
  assert.equal((await runCaptureSlices(f.options)).status,'checkpoint_protocol_error');
});
test('transient retries are capped and require a verified recovery callback',async()=>{
  const seq=()=>[Error('renderer crashed'),Error('renderer crashed')];
  for(const [extra,slices] of [[{maxRecoveries:1},2],[{recover:undefined},1]]){
    const r=await runCaptureSlices(fixture(seq(),extra).options);
    assert.equal(r.status,'interruption_limit');
    assert.equal(r.slices,slices);
  }
});

test('generated Dot entry resumes real scanner over multiple confirmed checkpoint writes',async()=>{
  const {execFileSync}=await import('node:child_process');
  const {readFileSync}=await import('node:fs');
  const {runInNewContext}=await import('node:vm');
  const dir=new URL('../',import.meta.url);
  const src=['cloud_agent_bridge.js','cloud_agent_comment_capture.js','cloud_agent_intent.js']
    .map(p=>readFileSync(new URL(p,dir),'utf8')).join('\n');
  const dot=execFileSync(process.execPath,['cua/build.mjs','dot-capture-cell'],{cwd:dir,encoding:'utf8'});
  const make=runInNewContext(src+'\n'+dot+'\nunseeDotCapture;');
  const author='https://www.douyin.com/user/author';
  const self='https://www.douyin.com/user/self';
  const journalUrl='https://fixture.chatgpt.site/dot';
  const request={runId:'fixture',target,viewerHandle:'fixture',maxComments:4,criteria:'fixture',
    includeAuthor:false,protectProfiles:[]};
  let input,output,revision=1,saves=0;
  const comment=(i)=>({rowId:'row'+i,path:[i-1],parentPath:null,sender:'https://www.douyin.com/user/p'+i,
    senderLabel:'speaker'+i,body:{kind:'text',text:'comment '+i,truncated:false}});
  const storedRow=(i)=>({ref:'c'+i,rowId:'row'+i,sender:'https://www.douyin.com/user/p'+i,senderLabel:'speaker'+i,
    body:{kind:'text',text:'comment '+i,truncated:false},parentRef:null,relation:'top_level',ambiguous:false});
  const prior={target,author,maxComments:4,stopReason:'slice_paused',rowsRemovedObserved:false,
    captureState:{version:2,tabId:'work',verified:1,cursor:[1],anchor:{id:'row1',path:[0]},
      witnesses:[{ref:'c1',path:[0],parentPath:null}],parents:[['[0]','c1']]},
    commentEvidence:{accountWrites:0,rows:[storedRow(1)]}};
  let stored=JSON.stringify(prior),firstStart=null,firstLimit=null;
  const loc={filter(){return this;},first(){return this;},count:async()=>1,waitFor:async()=>{}};
  const data=(start,limit)=>({
    source:target,authors:[author],gate:false,
    entries:Array.from({length:Math.min(limit,4-start)},(_,j)=>comment(start+j+1)),
    cursor:[Math.min(4,start+limit)],count:4,busy:false,end:false,replies:0,visited:1,
  });
  const workTab={id:'work',url:async()=>target,playwright:{locator:()=>loc,
    evaluate:async(_f,a)=>{
      const start=a.cursor?.[0]??0;
      firstStart??=start;firstLimit??=a.limit;
      return data(start,Math.min(a.limit,1));
    },
  }};
  const viewerTab={id:'viewer',playwright:{evaluate:async()=>({path:self,handles:['fixture']})}};
  const checkpoint={id:'checkpoint',url:async()=>journalUrl,playwright:{
    getByLabel:n=>({fill:async v=>{if(n==='指令')input=JSON.parse(v);}}),
    getByRole:()=>({click:async()=>{
      if(input.op==='save'){
        assert.equal(input.base,revision);
        stored=input.snapshot;
        revision++;saves++;
      }
      output=JSON.stringify({nonce:input.nonce,run:'fixture',revision,snapshot:stored});
    }}),
    locator:()=>({filter:()=>({waitFor:async()=>{},textContent:async()=>output})}),
  }};
  const r=await make({workTab,viewerTab},request,checkpoint,journalUrl).run({maxSliceSamples:1});
  assert.equal(firstStart,1);
  assert.equal(firstLimit,3);
  assert.ok(saves>1);
  assert.equal(r.status,'complete');
  assert.equal(r.coverage,goal);
  assert.equal(r.observedComments,4);
  assert.deepEqual(JSON.parse(stored).commentEvidence.rows.map(r=>r.rowId),['row1','row2','row3','row4']);
  assert.equal(JSON.parse(stored).captureState.verified,4);
});

test('coalesces twenty short captures into two durable writes and flushes before returning',async()=>{
  let time=0;
  let rows=0;
  const writes=[],starts=[];
  const snapshot=n=>({...snap(n),maxComments:200});
  const r=await runCaptureSlices({
    tab:{id:'work'},target,maxComments:200,budgetMs:5000,sliceMs:10,tailReserveMs:20,now:()=>time,
    maxSlices:20,checkpointStride:120,checkpointIntervalMs:1000,
    save:async s=>{writes.push(s.commentEvidence.rows.length);return {saved:true};},
    capture:async(_tab,_url,o)=>{
      starts.push(o.resume?.commentEvidence.rows.length??0);
      rows+=11;time+=8;
      const s=snapshot(Math.min(rows,200));
      await o.checkpoint(s,{actions:1});
      return s;
    },
  });
  assert.equal(r.status,'slice_limit');
  assert.equal(r.observedComments,200);
  assert.deepEqual(writes,[121,200]);
  assert.equal(starts.at(-1),200);
  assert.equal(r.checkpointWrites,2);
});
test('time-triggered coalescing works even on slow pages; failure of trailing flush keeps last good checkpoint',async()=>{
  const writes=[],f=fixture([snap(1),snap(2),snap(3)],{
    maxSlices:3,checkpointStride:120,checkpointIntervalMs:20,
    save:async s=>{const n=s.commentEvidence.rows.length;writes.push(n);return {saved:n!==3};},
  });
  const r=await runCaptureSlices(f.options);
  assert.deepEqual(writes,[2,3]);
  assert.equal(r.status,'checkpoint_failed');
  assert.equal(r.observedComments,2);
  assert.equal(r.checkpointWrites,1);
});
test('flushes verified pending work before recovery but never commits unreturned evidence',async()=>{
  let hits=0;
  const saves=[],recoverFrom=[];
  const f=fixture([],{
    maxSlices:3,checkpointStride:120,checkpointIntervalMs:1000,
    save:async s=>{saves.push(s.commentEvidence.rows.length);return true;},
    recover:async({tab,resume})=>{recoverFrom.push(resume.commentEvidence.rows.length);return tab;},
    capture:async(_tab,_url,o)=>{
      hits++;
      const s=snap(hits);
      await o.checkpoint(s);
      if(hits===2)throw Error('Runtime.evaluate timed out');
      return s;
    },
  });
  const r=await runCaptureSlices(f.options);
  assert.equal(r.status,'slice_limit');
  assert.deepEqual(saves,[1,3]);
  assert.deepEqual(recoverFrom,[1]);
});
