import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';
import {buildManagedBatch,applyBatchCommand,withBatchJournal} from '../cloud_agent_batch.mjs';

const sources=['cloud_agent_intent.js','cloud_agent_batch_ui.js','cloud_agent_workflow.js']
  .map(name=>readFileSync(new URL('../'+name,import.meta.url),'utf8')).join('\n');
const target='https://www.douyin.com/video/1', user=id=>'https://www.douyin.com/user/'+id;
const author=user('author'), peer=user('peer'), other=user('other');
const row=(i,sender,senderLabel,text,parentRef=null)=>({ref:'c'+i,rowId:'r'+i,sender,senderLabel,ambiguous:false,
  relation:parentRef?'thread_parent':'top_level',parentRef,body:{kind:'text',text,truncated:false}});
const scan={target,author,scanStatus:'observed_end',stopReason:'observed_end_marker',
  pendingReplyControls:0,unresolvedRowsCurrent:0,pendingLoadingRowsCurrent:0,activeLoadingNow:false,
  rowsRemovedObserved:false,commentCandidates:[author,peer,other],commentEvidence:{format:'unsee-comment-evidence-v1',
  coverage:'observed_only',capped:false,accountWrites:0,rows:[
    row(1,peer,'Peer','match'),row(2,other,'Other','unrelated','c1'),row(3,peer,'Peer','also match')]}};
const request={runId:'flow',target,viewerHandle:'viewer',criteria:'Choose matching comments',
  includeAuthor:true,protectProfiles:[]};
function harness({fails=false,coverage=scan}={}) {
  const folder=mkdtempSync(join(tmpdir(),'unsee-workflow-'));
  const seen=[], approvals=[], tabs={workTab:{id:'work',url:()=>target},viewerTab:{id:'self'},profileTab:{id:'profile'}};
  const start=runInNewContext(sources+`
    unseeBatchOpen=async (_tabs,s)=>({runId:s.runId,profile:s.profile,tabId:'profile',status:'confirm_ready'});
    unseeBatchCommit=async (_tabs,p,permit)=>commit(p,permit);
    unseeBatchReadback=async()=>{throw Error('unverified')};
    unseePrepareSelection;
  `,{
    unseeAgentPreflight:async()=>({viewerPinned:true}),
    unseeCaptureCloudComments:async(tab,url)=>{assert.equal(tab.id,'work');assert.equal(url,target);return coverage;},
    commit:(p,permit)=>{assert.equal(permit.status,'confirm_intent_recorded');seen.push(p.profile);
      if(fails)throw Error('lost receipt');return {...p,status:'blocked_verified'};}
  });
  const journal=(id,action,input)=>withBatchJournal(folder,request.viewerHandle,j=>{
    approvals.push(action);const existing=j.load(id);
    if(action==='freeze'){assert.equal(existing,null);j.write(buildManagedBatch(input.request,input.scan),true);return;}
    const result=applyBatchCommand(existing,action,input);
    if(!['status','next'].includes(action))j.write(existing,false);
    return result;
  });
  return {prepare:r=>start(tabs,r),host:{journal,isStopped:()=>false},seen,approvals,
    cleanup:()=>rmSync(folder,{recursive:true,force:true})};
}

test('one entry scans read-only, exports speaker and reply context, and executes selected accounts then author',async()=>{
  const h=harness();
  try{
    const ready=await h.prepare(request);
    assert.equal(ready.comments[0].senderLabel,'Peer');
    assert.equal(ready.comments[1].replyTo,'c1');
    assert.equal(ready.observedComments,3);
    assert.deepEqual(h.approvals,[]);
    await assert.rejects(()=>ready.execute('["c1"]',h.host,{runId:'flow'}),/authorized/);
    await assert.rejects(()=>ready.execute('["https://www.douyin.com/user/other"]',h.host,{runId:'flow',explicitlyAuthorized:true}),/invalid_intent_model_output/);
    const result=await ready.execute('["c3","c1"]',h.host,{runId:'flow',explicitlyAuthorized:true});
    assert.deepEqual(h.seen,[peer,author]);
    assert.equal(result.counts.blocked_verified,2);
    await assert.rejects(()=>ready.execute('["c1"]',h.host,{runId:'flow',explicitlyAuthorized:true}),/authorized/);
  }finally{h.cleanup();}
});

test('uncertain first result leaves the author queued; incomplete scan cannot enter selection',async()=>{
  const h=harness({fails:true});
  const incomplete=harness({coverage:{...scan,pendingReplyControls:1}});
  try{
    await assert.rejects(()=>incomplete.prepare(request),/intent_scan_incomplete/);
    const prepared=await h.prepare(request);
    const s=await prepared.execute('["c1"]',h.host,{runId:'flow',explicitlyAuthorized:true});
    assert.deepEqual(h.seen,[peer]);
    assert.equal(s.counts.unknown,1);
    assert.equal(s.counts.queued,1);
  }finally{h.cleanup();incomplete.cleanup();}
});

test('the classifier cannot add an author that the user did not request',async()=>{
  const h=harness();
  try{
    const prepared=await h.prepare({...request,includeAuthor:false});
    await prepared.execute('["c1"]',h.host,{runId:'flow',explicitlyAuthorized:true});
    assert.deepEqual(h.seen,[peer]);
  }finally{h.cleanup();}
});

test('renderer crash before submit rotates the tab; after submit it only reads back',async()=>{
  const folder=mkdtempSync(join(tmpdir(),'unsee-crash-'));
  try{
    const run=buildManagedBatch({...request,mode:'selected',selection:[{sender:peer,text:'match',rowId:'r1'}]},scan);
    withBatchJournal(folder,request.viewerHandle,j=>j.write(run,true));
    const phases=[], sent=[];
    const batch=runInNewContext(sources+'\nunseeRunManagedBatch;');
    const status=await batch(request.runId,{
      isStopped:async()=>false,
      rotateProfile:async({phase})=>{phases.push(phase);return true;},
      journal:async(id,action,payload)=>withBatchJournal(folder,request.viewerHandle,j=>{
        const r=j.load(id), result=applyBatchCommand(r,action,payload);
        if(!['status','next'].includes(action))j.write(r,false);
        return result;
      }),
      open:async step=>{
        if(step.profile===peer&&!phases.includes('open'))throw Error("The tab's renderer crashed");
        return {runId:step.runId,profile:step.profile,status:'confirm_ready',tabId:'in-use'};
      },
      send:async(prepared,permit)=>{
        assert.equal(permit.status,'confirm_intent_recorded');
        sent.push(prepared.profile);
        if(prepared.profile===peer)throw Error('Runtime.evaluate timed out');
        return {...prepared,status:'blocked_verified'};
      },
      recover:async step=>({...step,status:'blocked_verified',tabId:'replacement'})
    });
    assert.deepEqual(phases,['before_profile','open','readback','before_profile']);
    assert.deepEqual(sent,[peer,author]);
    assert.equal(status.counts.blocked_verified,2);
  }finally{rmSync(folder,{recursive:true,force:true});}
});

test('keeps largest partial scan across restart and protects it by viewer',()=>{
  const folder=mkdtempSync(join(tmpdir(),'unsee-scan-'));
  try{
    const partial={...scan,scanStatus:'bounded',stopReason:'browser_interrupted'};
    assert.equal(withBatchJournal(folder,request.viewerHandle,j=>j.saveScan('flow',partial,{phase:'expand_reply'})),true);
    const smaller={...partial,commentEvidence:{...partial.commentEvidence,rows:[]}};
    assert.equal(withBatchJournal(folder,request.viewerHandle,j=>j.saveScan('flow',smaller,{})),false);
    assert.equal(withBatchJournal(folder,request.viewerHandle,j=>j.loadScan('flow')).snapshot.commentEvidence.rows.length,3);
    assert.throws(()=>withBatchJournal(folder,'different',j=>j.loadScan('flow')),/viewer_mismatch/);
    assert.equal(withBatchJournal(folder,request.viewerHandle,j=>j.saveScan('flow',scan,{})),true);
    assert.equal(withBatchJournal(folder,request.viewerHandle,j=>j.saveScan('flow',partial,{})),false);
  }finally{rmSync(folder,{recursive:true,force:true});}
});

test('live capture preserves its last sample and checkpoint when the renderer crashes',async()=>{
  const captureSrc=readFileSync(new URL('../cloud_agent_comment_capture.js',import.meta.url),'utf8');
  const capture=runInNewContext(captureSrc+'\nunseeCaptureCloudComments;');
  const handles={count:async()=>1,filter(){return this;},first(){return this;},waitFor:async()=>{}};
  const snap={authors:[author],entries:[{rowId:'c',sender:peer,senderLabel:'Peer',parent:-1,
    body:{kind:'text',text:'match',truncated:false}}],
    count:2,replies:0,position:{point:[1,1],top:0,max:500},gate:false,busy:false,end:false};
  const snapshots=[];
  const tab={url:async()=>target,playwright:{locator:()=>handles,evaluate:async()=>snap},
    scroll:async()=>{throw Error("The tab's renderer crashed");}};
  const result=await capture(tab,target,{checkpoint:async(data,metrics)=>snapshots.push([data,metrics])});
  assert.equal(result.stopReason,'browser_interrupted');
  assert.equal(result.commentEvidence.rows.length,1);
  assert.equal(result.commentEvidence.accountWrites,0);
  assert.equal(snapshots.at(-1)[1].phase,'scroll');
  assert.throws(()=>buildManagedBatch({...request,mode:'all'},result),/comment_scan_not_ready/);
});
