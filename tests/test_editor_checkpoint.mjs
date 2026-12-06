import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {spawn,execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {mkdtempSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {createContext,runInContext} from 'node:vm';
import {fileURLToPath} from 'node:url';
import {buildManagedBatch,withBatchJournal,applyBatchCommand} from '../cloud_agent_batch.mjs';
import {unseePieceChecksum} from '../cua/checksum.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
test('editor mailbox commits entire scan windows, resumes after process death and preserves selection', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'unsee-editor-')), config=join(dir,'request.json');
  const request=JSON.parse(readFileSync(join(root,'cua/demo-request.json')));
  const limit=process.env.UNSEE_EDITOR_STRESS==='1'?10000:65;
  Object.assign(request,{maxComments:limit,includeAuthor:true});
  writeFileSync(config,JSON.stringify(request));
  let worker;
  const launch=async()=>{
    worker=spawn(process.execPath,[join(root,'cua/editor-host.mjs'),dir,config],{stdio:['ignore','pipe','inherit']});
    const lines=createInterface({input:worker.stdout});
    const [line]=await once(lines,'line'); lines.close();return JSON.parse(line);
  };
  const stop=async()=>{const done=once(worker,'exit');worker.kill('SIGKILL');await done;};
  t.after(async()=>{if(worker.exitCode===null&&!worker.signalCode)await stop();rmSync(dir,{recursive:true,force:true});});
  const {binding,exchange}=await launch();
  let serial=0, lastPiece, loseCommitAck=true, frozen=false;
  const send=async command=>{
    const id='msg-'+(++serial), data=JSON.stringify(command);
    writeFileSync(join(exchange,'in-'+id+'.json'),JSON.stringify({id,binding,data,sum:unseePieceChecksum(data)}));
    const out=join(exchange,'ack-'+id+'.json');
    for(let i=0;i<500&&!existsSync(out);i++) await delay(10);
    const ack=JSON.parse(readFileSync(out));
    assert.equal(ack.sum,unseePieceChecksum(ack.data));assert.equal(ack.id,id);assert.equal(ack.binding,binding);
    return JSON.parse(ack.data);
  };
  const build=()=>{
    const ctx=createContext({});
    for(let i=1;i<=12;i++)runInContext(execFileSync(process.execPath,[join(root,'cua/build.mjs'),'editor-cell',i],{encoding:'utf8'}),ctx);
    runInContext(readFileSync(join(root,'cua/demo-tabs.js'),'utf8'),ctx);
    runInContext(`demoWork.playwright.evaluate=async(_fn,args)=>{
      const start=args.cursor?.[0]??0, n=Math.min(args.limit,${limit}-start);
      return {source:demoTarget,authors:['https://www.douyin.com/user/fixtureauthor'],
        entries:Array.from({length:n},(_,j)=>({rowId:'r'+(start+j),path:[start+j],parentPath:null,
        sender:'https://www.douyin.com/user/fixturepeer',senderLabel:'示例',body:{kind:'text',text:'文本😀 '+(start+j),truncated:false}})),
        cursor:[start+n],count:${limit},replies:0,busy:false,end:false,gate:false};};`,ctx);
    const executionHost={isStopped:()=>frozen,journal:(id,verb,input)=>withBatchJournal(dir,request.viewerHandle,j=>{
      if(verb==='freeze'){
        j.write(buildManagedBatch(input.request,input.scan),true);
        frozen=true;return;
      }
      assert.equal(verb,'status');
      return applyBatchCommand(j.load(id),'status');
    })};
    return ctx.unseeEditorCapture({workTab:ctx.demoWork,viewerTab:ctx.demoViewer,profileTab:{id:'unused-fixture-profile'}},{send:async cmd=>{
      const ack=await send(cmd);if(cmd.verb==='piece')lastPiece=cmd.piece;
      if(ack.error)throw Error(ack.error);
      if(loseCommitAck && cmd.verb==='piece' && ack.revision===1){
        loseCommitAck=false;throw Error('lost_reply_after_commit');
      }
      return ack;
    }},executionHost,lastPiece && limit===10000 ? 16000 : 3000);
  };
  let capture=build();
  assert.equal((await capture.next()).observedComments,0);
  assert.equal((await capture.next()).status,'staging');
  assert.equal((await send({verb:'status'})).revision,0);
  await stop();await launch();
  await assert.rejects(async()=>{while((await capture.next()).status==='staging') {}},/lost_reply_after_commit/);
  assert.equal((await send({verb:'status'})).rows,32);
  assert.equal((await send({verb:'piece',piece:lastPiece})).revision,1);
  const changed=lastPiece.chunk+'x';
  assert.equal((await send({verb:'piece',piece:{...lastPiece,chunk:changed,checksum:unseePieceChecksum(changed)}})).error,'capture_piece_conflict');
  // Drop browser memory after commit, before using its acknowledgement.
  await stop();await launch();capture=build();
  assert.equal((await capture.next()).observedComments,32);
  let parts=0,ready;
  for(let i=0;i<2*limit;i++){
    const result=await capture.next();
    if(result.status==='restoring_checkpoint')parts++;
    if(result.prompts){ready=result;break;}
  }
  assert.ok(parts>1);assert.equal(ready.observedComments,limit);
  assert.equal(ready.coverage,'requested_comment_limit');assert.equal(typeof ready.execute,'function');
  await assert.rejects(ready.execute([],capture.host,{}),/authorized_durable_selection_required/);
  const decisions=ready.prompts.map((_,i)=>i===0?'["c1"]':'[]');
  const roster=await ready.execute(decisions,capture.host,{runId:request.runId,explicitlyAuthorized:true});
  assert.equal(roster.counts.queued,2);
  const entries=withBatchJournal(dir,request.viewerHandle,j=>j.load(request.runId).entries);
  assert.deepEqual(entries.map(e=>e.role),['commenter','author']);
  const final=await send({verb:'status'});
  assert.equal(final.verified,limit);
  const audit=i=>JSON.parse(execFileSync(process.execPath,[join(root,'cloud_agent_disk_host.mjs'),dir,config,'audit',i]));
  const log=Array.from({length:final.revision},(_,i)=>audit(i+1));
  assert.equal(log.reduce((n,row)=>n+row.added,0),limit);
  t.diagnostic(JSON.stringify({rows:limit,revisions:final.revision,exchanges:serial,restoreParts:parts}));
  assert.equal(log.at(-1).verified,limit);assert.ok(log.some(row=>row.pieces>1));
});
