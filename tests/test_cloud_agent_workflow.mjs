import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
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
function harness({fails=false,coverage=scan,workTab,capture}={}) {
  const folder=mkdtempSync(join(tmpdir(),'unsee-workflow-'));
  const seen=[], approvals=[], tabs={workTab:workTab??{id:'work',url:()=>target},viewerTab:{id:'self'},profileTab:{id:'profile'}};
  const start=runInNewContext(sources+`
    unseeBatchOpen=async (_tabs,s)=>({runId:s.runId,profile:s.profile,tabId:'profile',status:'confirm_ready'});
    unseeBatchCommit=async (_tabs,p,permit)=>commit(p,permit);
    unseeBatchReadback=async()=>{throw Error('unverified')};
    unseePrepareSelection;
  `,{
    unseeAgentPreflight:async()=>({viewerPinned:true}),
    unseeCaptureCloudComments:capture??(async(tab,url)=>{assert.equal(tab.id,'work');assert.equal(url,target);return coverage;}),
    commit:(p,permit)=>{assert.equal(permit.status,'confirm_intent_recorded');seen.push(p.profile);
      if(fails)throw Error('lost receipt');return {...p,status:'blocked_verified'};}
  });
  const journal=(id,action,input)=>withBatchJournal(folder,request.viewerHandle,j=>{
    if(action==='scan-load')return j.loadScan(id);
    if(action==='scan-save')return j.saveScan(id,input.snapshot,input.metrics);
    approvals.push(action);const existing=j.load(id);
    if(action==='freeze'){assert.equal(existing,null);j.write(buildManagedBatch(input.request,input.scan),true);return;}
    const result=applyBatchCommand(existing,action,input);
    if(!['status','next'].includes(action))j.write(existing,false);
    return result;
  });
  const host={journal,isStopped:()=>false};
  return {prepare:r=>start(tabs,r,host),host,seen,approvals,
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
    const rechecking={...partial,stopReason:'slice_paused',captureState:{version:2}};
    assert.equal(withBatchJournal(folder,request.viewerHandle,j=>j.saveScan('flow',rechecking,{})),true);
    assert.equal(withBatchJournal(folder,request.viewerHandle,j=>j.loadScan('flow')).snapshot.stopReason,'slice_paused');
  }finally{rmSync(folder,{recursive:true,force:true});}
});

test('live capture preserves its last sample and checkpoint when the renderer crashes',async()=>{
  const captureSrc=readFileSync(new URL('../cloud_agent_comment_capture.js',import.meta.url),'utf8');
  const capture=runInNewContext(captureSrc+'\nunseeCaptureCloudComments;');
  const handles={count:async()=>1,filter(){return this;},first(){return this;},waitFor:async()=>{}};
  const snap={source:target,authors:[author],entries:[{rowId:'c',sender:peer,senderLabel:'Peer',path:[0],domId:'c',parentPath:null,
    body:{kind:'text',text:'match',truncated:false}}],
    documentId:1,cursor:[],count:2,replies:0,position:{point:[1,1],top:0,max:500},gate:false,busy:false,end:false};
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

test('durable preparation survives an early crash and pins the author across restarts',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'unsee-prepare-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const cli=fileURLToPath(new URL('../cloud_agent_batch.mjs',import.meta.url));
  const journal=(id,cmd,payload)=>JSON.parse(execFileSync(process.execPath,
    [cli,dir,request.viewerHandle,cmd,id],{input:payload&&JSON.stringify(payload),encoding:'utf8'}));
  const work=id=>({id,url:async()=>target});
  const tabs={workTab:work('old'),viewerTab:{id:'viewer'},profileTab:{id:'profile'}};
  let current=scan, replaced=0;
  const prepare=runInNewContext(sources+'\nunseePrepareSelection;',{
    unseeAgentPreflight:async()=>({viewerPinned:true}),
    unseeCaptureCloudComments:async(tab,url,options)=>{
      if(tab.id==='old')throw Error("The tab's renderer crashed");
      await options.checkpoint(current,{phase:'sample'});
      return current;
    }
  });
  const host={journal,replaceWorkTab:async()=>{replaced++;return work('replacement');}};
  assert.equal((await prepare(tabs,request,host)).observedComments,3);
  assert.equal(replaced,1);
  assert.equal(journal(request.runId,'scan-load').snapshot.author,author);
  current={...scan,author:other};
  await assert.rejects(()=>prepare({...tabs,workTab:work('fresh')},request,host),/scan_checkpoint_source_changed/);
  assert.equal(journal(request.runId,'scan-load').snapshot.author,author);
});

test('a changed target handle stops before the confirmation click',async()=>{
  let clicks=0;
  const commit=runInNewContext(sources+'\nunseeBatchCommit;',{
    unseeLiveProfileURL:/^https:\/\/www\.douyin\.com\/user\/[\w-]+$/,
    unseeAgentPreflight:async()=>({viewerPinned:true}),
    unseeReadVisibleHandle:async()=>'different',
    unseeCanarySubmit:async()=>{clicks++;}
  });
  const tabs={workTab:{id:'w'},viewerTab:{id:'v'},profileTab:{id:'p'}};
  await assert.rejects(()=>commit(tabs,{handle:'expected'},{...request,profile:peer,author,
    role:'commenter',status:'confirm_intent_recorded'}),/profile_identity_changed/);
  assert.equal(clicks,0);
});

// Each iteration represents a separate managed browser tool invocation.
async function prepareSlices(h,req,receipts=[]){
  for(let i=0;i<200;i++){
    const result=await h.prepare(req);
    if(result.status!=='slice_paused')return result;
    assert.equal(result.execute,undefined);
    const saved=await h.host.journal(req.runId,'scan-load');
    assert.equal(saved.snapshot.stopReason,'slice_paused');
    assert.equal(saved.snapshot.captureState.verified,result.verifiedComments);
    assert.ok(saved.metrics.actions<=(h.host.maxSliceActions??4));
    assert.ok(saved.metrics.samples<=32);
    receipts.push(result);
  }
  assert.fail('capture made no bounded progress');
}

test('custom 10000 runs through scanner, prompt batches, durable freeze and author-last',async t=>{
  const size=10000, rows=Array.from({length:size},(_,i)=>row(i+1,
    i===0||i===size-2?peer:i===size-1?other:user('test'+i),'Test','text '+(i+1),
    i===size-1?'c1':null));
  const captureSrc=readFileSync(new URL('../cloud_agent_comment_capture.js',import.meta.url),'utf8');
  const capture=runInNewContext(captureSrc+'\nunseeCaptureCloudComments;');
  const handles={count:async()=>1,filter(){return this;},first(){return this;},waitFor:async()=>{}};
  const samples=[...rows,row(size+1,user('outside'),'Outside','outside')];
  let interrupted=false;
  const starts=[];
  const tab={id:'work',url:async()=>target,playwright:{locator:()=>handles,evaluate:async(_fn,args)=>{
    const start=args.cursor?.[0]??0;
    starts.push(start);
    if(start===1093&&!interrupted){interrupted=true;throw Error('Runtime.evaluate timed out');}
    const batch=samples.slice(start,Math.min(start+args.limit,start<1093?1093:Infinity));
    assert.ok(batch.length<=32);
    return {source:target,authors:[author],documentId:1,cursor:[start+batch.length],
      entries:batch.map((r,i)=>({...r,path:[start+i],domId:r.rowId,parentPath:r.parentRef?[0]:null})),
      count:81000,replies:0,position:null,gate:false,busy:false,end:false};
  }},scroll:async()=>{throw Error('should stop before scrolling');}};
  await assert.rejects(()=>capture(tab,target,{maxComments:20001}),/invalid_max_comments/);
  await assert.rejects(()=>capture(tab,target,{maxComments:null}),/invalid_max_comments/);
  const h=harness({workTab:tab,capture});
  t.after(h.cleanup);
  await assert.rejects(()=>prepareSlices(h,{...request,maxComments:size}),/intent_scan_incomplete/);
  const interruptedScan=(await h.host.journal(request.runId,'scan-load')).snapshot;
  assert.equal(interruptedScan.commentEvidence.rows.length,1093);
  assert.deepEqual(h.approvals,[]);
  starts.length=0;

  const receipts=[];
  const ready=await prepareSlices(h,{...request,maxComments:size},receipts);
  assert.ok(receipts.some(r=>r.phase==='audit'&&r.verifiedComments<size));
  assert.equal(starts[0],1093);
  assert.equal(ready.coverage,'requested_comment_limit');
  assert.equal(ready.observedComments,size);
  assert.ok(ready.prompts.length>1);
  assert.equal(ready.prompt,null);
  const last=JSON.parse(ready.prompts.at(-1).split('\n').at(-1)).comments;
  assert.equal(last.find(c=>c.ref==='c1').selectable,false);
  assert.equal(last.find(c=>c.ref==='c10000').replyTo,'c1');
  const auth={runId:request.runId,explicitlyAuthorized:true};
  await assert.rejects(()=>ready.execute('[]',h.host,auth),/invalid_intent_model_output/);
  const replies=Array(ready.prompts.length).fill('[]');
  replies[0]='["c1"]';
  replies[replies.length-1]='["c9999","c10000"]';
  await assert.rejects(()=>ready.execute([...replies.slice(0,-1),'["c1"]'],h.host,auth),/invalid_intent_model_output/);

  assert.equal((await h.host.journal(request.runId,'scan-load')).snapshot.commentEvidence.rows.length,size);
  const result=await ready.execute(replies,h.host,auth);
  assert.deepEqual(h.seen,[peer,other,author]);
  assert.equal(result.coverage.observedRows,size);
  assert.equal(result.counts.blocked_verified,3);
});

test('custom count refuses stalled scans and fewer rows falsely labelled limit reached',async t=>{
  const maxComments=10000;
  for(const stopReason of ['browser_interrupted','requested_comment_limit']){
    const coverage={...scan,maxComments,scanStatus:'bounded',stopReason,commentEvidence:{...scan.commentEvidence,capped:true}};
    const h=harness({coverage});t.after(h.cleanup);
    await assert.rejects(()=>h.prepare({...request,maxComments}),/intent_scan_incomplete/);
    assert.throws(()=>buildManagedBatch({...request,maxComments,mode:'selected',selection:[]},coverage),/comment_scan_not_ready/);
  }
});

test('managed reload replays bounded DOM samples through normal controls and detects drift',async t=>{
  const {chromium}=await import('playwright');
  const browser=await chromium.launch({executablePath:process.env.UNSEE_TEST_CHROMIUM||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  const captureSrc=readFileSync(new URL('../cloud_agent_comment_capture.js',import.meta.url),'utf8');
  const capture=runInNewContext(captureSrc+'\nunseeCaptureCloudComments;');
  const html=`<meta charset="utf-8"><style>article{min-height:24px} article:first-child{min-height:170px}</style><a data-e2e="video-author" href="/user/author">Author</a>
    <div data-e2e="comment-list" style="height:160px;overflow:auto"></div><script>
    const list=document.querySelector('div');let count=0;
    function row(i) {
      const e=document.createElement('article');e.dataset.e2e='comment-item';
      e.innerHTML='<a href="/user/p'+i+'">speaker</a><span data-e2e="comment-text">body '+i+'</span><span data-e2e="video-comment-more"><i id="tooltip_'+i+'">menu</i></span>';
      return e;
    }
    const first=row(1);list.append(first);count=1;
    const button=document.createElement('button');button.innerText='展开 2 条回复';first.append(button);
    button.onclick=()=>{
      const reply=row(2),deep=document.createElement('button');deep.innerText='查看更多回复';
      deep.onclick=()=>{deep.replaceWith(row(3));count++;};
      reply.append(deep);button.replaceWith(reply,row(2));count++;
    };
    function advance(){let stop=Math.min(10000,count<1093?Math.min(1093,count+256):count+512);
      while(count<stop)list.append(row(++count));}
    list.addEventListener('wheel',()=>{
      const initial=count===3;advance();
      if(initial){
        const third=list.children[1], fourth=list.children[2];
        if(window.drift==='text')third.querySelector('[data-e2e="comment-text"]').textContent='changed';
        if(window.drift==='parent')first.append(third);
        if(window.drift==='order')list.insertBefore(fourth,third);
        if(window.drift==='missing')third.remove();
      }
    });
    </script>`;
  await page.route('**/*',r=>r.request().url()===target?r.fulfill({contentType:'text/html',body:html}):r.abort());
  await page.addInitScript(()=>Object.defineProperty(window,'performance',{value:undefined}));
  await page.goto(target);
  assert.equal(await page.evaluate(()=>typeof performance),'undefined');
  let maxRows=0,maxNodes=0,wheels=0,interrupt=true,changed=null;
  const workTab={id:'work',url:async()=>page.url(),playwright:{
    locator:s=>page.locator(s),
    evaluate:async(fn,args)=>{
      const s=await page.evaluate(fn,args);
      if(s.reset)return s;
      maxRows=Math.max(maxRows,s.entries.length);maxNodes=Math.max(maxNodes,s.visited);
      assert.ok(s.entries.reduce((n,r)=>n+(r.body.text?.length??0),0)<=32*5000);
      return s;
    }
  },scroll:async(point)=>{
    if(interrupt&&await page.locator('article').count()===1094)throw Error('Runtime.evaluate timed out');
    wheels++;await page.mouse.move(...point);await page.mouse.wheel(0,150);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  }};
  const h=harness({workTab,capture});t.after(h.cleanup);
  const req={...request,maxComments:10000};
  h.host.maxSliceActions=1;
  const receipts=[];
  await assert.rejects(()=>prepareSlices(h,req,receipts),/intent_scan_incomplete/);
  assert.equal(receipts[0].observedComments,1);
  assert.equal(receipts[1].observedComments,2);
  const saved=(await h.host.journal(req.runId,'scan-load')).snapshot;
  assert.equal(saved.commentEvidence.rows.length,1093);
  assert.equal(saved.commentEvidence.rows[1].parentRef,'c1');
  assert.equal(saved.commentEvidence.rows[1].rowId,'tooltip_2');
  assert.equal(saved.commentEvidence.rows[2].parentRef,'c2');
  await page.locator('article').last().locator('i').evaluate(e=>e.id='tooltip_changed');
  await assert.rejects(()=>h.prepare(req),/comment_cursor_mismatch/);
  interrupt=false;
  for(changed of ['text','parent','order','missing']){
    await page.reload();
    await page.evaluate(mode=>window.drift=mode,changed);
    await assert.rejects(()=>prepareSlices(h,req),/comment_(evidence_changed|prefix_changed|cursor_mismatch)/);
    assert.deepEqual(h.approvals,[]);
  }
  await page.reload();
  await page.evaluate(()=>{const gate=document.createElement('div');gate.setAttribute('role','alert');
    gate.textContent='访问受限';document.body.append(gate);});
  await assert.rejects(()=>h.prepare(req),/site_restriction_visible/);
  changed=null;await page.reload();wheels=0;
  const ready=await prepareSlices(h,req);
  assert.equal(ready.observedComments,10000);
  assert.ok(wheels>4);assert.ok(maxRows<=32);assert.ok(maxNodes<=640);
  assert.deepEqual(h.approvals,[]);
});

test('default budget accepts the verified end at exactly 1000 and rejects overflow',async()=>{
  const src=readFileSync(new URL('../cloud_agent_comment_capture.js',import.meta.url),'utf8');
  const capture=runInNewContext(src+'\nunseeCaptureCloudComments;');
  const handles={count:async()=>1,filter(){return this;},first(){return this;},waitFor:async()=>{}};
  for(const size of [1000,1001]){
    const tab={url:async()=>target,playwright:{locator:()=>handles,evaluate:async(_fn,args)=>{
      const start=args.cursor?.[0]??0,n=Math.min(args.limit,size-start);
      return {source:target,authors:[author],documentId:1,cursor:n?[start+n]:[],entries:Array.from({length:n},(_,j)=>{
        const i=start+j;return {...row(i+1,peer,'Peer','text '+i),path:[i],parentPath:null,domId:'r'+(i+1)};
      }),count:size,replies:0,position:null,gate:false,busy:false,end:!n};
    }}};
    let scan;
    do{scan=await capture(tab,target,{resume:scan});}while(scan.stopReason==='slice_paused');
    assert.equal(scan.stopReason,size===1000?'observed_end_marker':'evidence_cap');
    assert.equal(scan.commentEvidence.rows.length,1000);
  }
});

test('short slices return a checkpoint on elapsed host time before the first UI action',async()=>{
  let now=0,actions=0,saves=0;
  const src=readFileSync(new URL('../cloud_agent_comment_capture.js',import.meta.url),'utf8');
  const capture=runInNewContext(src+'\nunseeCaptureCloudComments;',{Date:{now:()=>now}});
  const handles={count:async()=>1,filter(){return this;},first(){return this;},waitFor:async()=>{}};
  const tab={id:'work',url:async()=>target,playwright:{locator:()=>handles,evaluate:async()=>{
    now+=2000;
    return {source:target,authors:[author],entries:[{...row(1,peer,'Peer','text'),path:[0],parentPath:null}],
      cursor:[],count:8000,replies:1,button:'button',position:null,gate:false,busy:false,end:false};
  }},scroll:async()=>{actions++;}};
  const snapshot=await capture(tab,target,{maxComments:10000,sliceMs:2000,
    checkpoint:async(s,m)=>{
      saves++;assert.equal(m.elapsedMs,2000);assert.equal(m.actions,0);
      assert.equal(s.captureState.verified,1);
    }});
  assert.equal(snapshot.stopReason,'slice_paused');assert.equal(saves,1);assert.equal(actions,0);
  assert.throws(()=>buildManagedBatch({...request,mode:'all'},snapshot),/comment_scan_not_ready/);
});
