import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import {withBatchJournal,buildManagedBatch} from '../cloud_agent_batch.mjs';
import {chromium} from 'playwright';

const directory=fileURLToPath(new URL('../',import.meta.url)),target='https://www.douyin.com/video/123',
  viewer='https://www.douyin.com/user/self',author='https://www.douyin.com/user/author';
const request={runId:'offline',target,viewerHandle:'fixture',criteria:'test',maxComments:10000,includeAuthor:true,protectProfiles:[]};
async function worker(url,phase){
  const b=await chromium.launch({executablePath:process.env.UNSEE_TEST_CHROMIUM||undefined});
  try{
    const context=await b.newContext();
    await context.route('**/*',r=>{
      const u=r.request().url();
      if(u.startsWith(url))return r.continue();
      if(u===viewer)return r.fulfill({contentType:'text/html; charset=utf-8',body:'<div data-e2e="user-info"><span>抖音号：fixture</span></div>'});
      if(u!==target)return r.abort();
      const comment=i=>'<article class="comment-item" data-comment-id="r'+i+'"><a href="/user/p'+(i%5)+'">speaker</a><span data-e2e="comment-text">text '+i+'</span>';
      return r.fulfill({contentType:'text/html',body:'<a data-e2e="video-author" href="/user/author">author</a><div class="comment-mainContent">'+
        comment(1)+comment(2)+'</article></article>'+Array.from({length:9998},(_,i)=>comment(i+3)+'</article>').join('')+'</div>'});
    });
    const [work,self,journal]=await Promise.all([context.newPage(),context.newPage(),context.newPage()]);
    await Promise.all([work.goto(target),self.goto(viewer),journal.goto(url)]);
    const tab=(page,id)=>({id,url:()=>page.url(),goto:u=>page.goto(u),playwright:page});
    const tabs={workTab:tab(work,'work'),viewerTab:tab(self,'viewer')},jt=tab(journal,'journal');
    const source=['cloud_agent_bridge.js','cloud_agent_comment_capture.js','cloud_agent_workflow.js','cloud_agent_batch_ui.js','cloud_agent_intent.js','cloud_agent_disk_bridge.js']
      .map(f=>readFileSync(join(directory,f),'utf8')).join('\n');
    const bridge=runInNewContext(source+'\nunseeOpenDiskCapture;')(tabs,jt,url);
    const load=()=>withBatchJournal(process.argv[5],request.viewerHandle,j=>j.loadScan(request.runId));
    let last=load()?.snapshot.commentEvidence.rows.length??0;
    for(let i=0;i<1000;i++){
      if(phase==='interrupt'&&last>=455){
        // A transport failure after DOM evaluation discards all worker memory.
        const evaluate=work.evaluate.bind(work);
        work.evaluate=async(...args)=>{await evaluate(...args);throw Error('Runtime.evaluate timed out');};
        await assert.rejects(()=>bridge.next(),/Runtime.evaluate timed out/);
        assert.equal(load().snapshot.commentEvidence.rows.length,last);
        console.log(JSON.stringify({interrupted:last}));return;
      }
      if(phase==='lost-ack'&&last>=455){
        // Lose the browser return after the host committed but before the client received it.
        journal.waitForURL=async()=>{throw Error('lost disk acknowledgement');};
        await assert.rejects(()=>bridge.next(),/lost disk acknowledgement/);
        const rows=load().snapshot.commentEvidence.rows.length;
        assert.ok(rows>last&&rows<=last+32);
        console.log(JSON.stringify({committed:rows}));return;
      }
      const result=await bridge.next();
      if(result.status==='restoring_checkpoint')continue;
      assert.ok(result.observedComments>=last&&result.observedComments-last<=32);
      last=result.observedComments;
      if(result.status==='slice_paused'){assert.equal(result.execute,undefined);continue;}
      assert.equal(result.coverage,'requested_comment_limit');
      assert.equal(last,10000);assert.ok(result.prompts.length>1);
      const scan=load().snapshot;
      assert.equal(new Set(scan.commentEvidence.rows.map(r=>r.rowId)).size,10000);
      assert.deepEqual(scan.commentEvidence.rows.map(r=>r.rowId),Array.from({length:10000},(_,i)=>'r'+(i+1)));
      assert.equal(scan.commentEvidence.rows[1].parentRef,'c1');
      const first=scan.commentEvidence.rows[0],selection=[{sender:first.sender,text:first.body.text,rowId:first.rowId}];
      assert.deepEqual(buildManagedBatch({...request,mode:'selected',selection},scan).entries.map(e=>e.profile),[first.sender,author]);
      console.log(JSON.stringify({complete:last}));return;
    }
    throw Error('capture did not finish');
  }finally{await b.close();}
}

if(process.argv[2]==='worker'){
  await worker(process.argv[3],process.argv[4]);
}else test('cloud disk entry survives worker and host restart and loss on either side of commit at 10000',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'unsee-cloud-disk-'));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const conf=join(folder,'request.json');
  writeFileSync(conf,JSON.stringify(request));
  for(const phase of ['interrupt','lost-ack','finish']){
    const server=spawn(process.execPath,[join(directory,'cloud_agent_disk_host.mjs'),folder,conf],{stdio:['ignore','pipe','inherit']});
    const finished=once(server,'exit');
    try{
      const lines=createInterface({input:server.stdout});
      const [line]=await once(lines,'line');lines.close();
      const {url}=JSON.parse(line);
      const child=spawn(process.execPath,[fileURLToPath(import.meta.url),'worker',url,phase,folder],{stdio:['ignore','pipe','pipe']});
      let out='',err='';
      child.stdout.on('data',buf=>out+=buf);child.stderr.on('data',buf=>err+=buf);
      const [code]=await once(child,'exit');assert.equal(code,0,err);
      const result=JSON.parse(out.trim());
      if(phase==='interrupt')assert.ok(result.interrupted>=455);
      if(phase==='lost-ack')assert.ok(result.committed>455);
      if(phase==='finish')assert.equal(result.complete,10000);
      t.diagnostic(JSON.stringify(result));
    }finally{server.kill();await finished;}
  }
});

if(process.argv[2]!=='worker')test('separate tool relay requires disk acknowledgement, restores parts, and stops at a gate',t=>{
  const folder=mkdtempSync(join(tmpdir(),'unsee-relay-'));t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const config=join(folder,'request.json'),limit=65;
  writeFileSync(config,JSON.stringify({...request,maxComments:limit}));
  const cli=(verb,args=[],input)=>JSON.parse(execFileSync(process.execPath,[join(directory,'cloud_agent_disk_host.mjs'),folder,config,verb,...args],{
    encoding:'utf8',stdio:['pipe','pipe','pipe'],input:input&&JSON.stringify(input),maxBuffer:2_000_000}));
  let gate=false;
  const handles={count:async()=>1,filter(){return this;},first(){return this;},waitFor:async()=>{}};
  const tabs={workTab:{id:'work',url:async()=>target,playwright:{locator:()=>handles,evaluate:async(_fn,args)=>{
    const start=args.cursor?.[0]??0,n=Math.min(args.limit,limit-start);
    return {source:target,authors:[author],gate,entries:Array.from({length:n},(_,j)=>{
      const i=start+j+1;return {rowId:'r'+i,path:[i-1],parentPath:null,sender:'https://www.douyin.com/user/p1',senderLabel:'p1',
        body:{kind:'text',text:'测'.repeat(2200)+i,truncated:false}};
    }),cursor:[start+n],count:limit,busy:false,end:false,replies:0};
  }}},viewerTab:{id:'self',playwright:{evaluate:async()=>({path:viewer,handles:['fixture']})}}};
  const newRelay=()=>runInNewContext(['cloud_agent_bridge.js','cloud_agent_comment_capture.js','cloud_agent_workflow.js','cloud_agent_intent.js','cloud_agent_batch_ui.js','cloud_agent_disk_bridge.js']
    .map(f=>readFileSync(join(directory,f),'utf8')).join('\n')+'\nunseeOpenDiskRelay;')(tabs);
  return (async()=>{
    let relay=newRelay(),receipt=cli('status'),result;
    for(let i=0;i<40;i++){
      result=await relay.next(receipt);
      if(result.status==='needs_disk_part'){receipt=cli('part',[String(result.part),String(result.revision)]);continue;}
      if(result.status!=='needs_disk_commit')break;
      assert.equal(result.execute,undefined);
      const {packet}=result;
      if(!receipt.revision){
        assert.equal((await relay.next(receipt)).packet.requestId,packet.requestId);
        assert.equal(cli('status').rows,0);
        receipt=cli('commit',[],packet);
        assert.equal(cli('commit',[],packet).revision,receipt.revision);
        assert.throws(()=>cli('commit',[],{...packet,requestId:'competing'}),/disk_revision_conflict/);
        assert.throws(()=>relay.accept({...receipt,requestId:'wrong'}),/unconfirmed/);
        relay=newRelay();continue;
      }
      receipt=cli('commit',[],packet);relay.accept(receipt);
    }
    assert.equal(result.coverage,'requested_comment_limit');
    assert.equal(cli('status').rows,limit);
    gate=true;await assert.rejects(()=>relay.next(receipt),/site_restriction_visible/);
  })();
});
