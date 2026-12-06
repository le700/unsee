import {unseePieceChecksum} from '../cua/checksum.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createContext,runInContext} from 'node:vm';
import {execFileSync} from 'node:child_process';
import {readFileSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const bundle=readFileSync(join(root,'cua/relay.js'),'utf8');
const fixture=readFileSync(join(root,'cua/demo-tabs.js'),'utf8');
function load(){
  const ctx=createContext({},{codeGeneration:{strings:false,wasm:false}});
  assert.equal(runInContext('typeof require + typeof process + typeof fetch',ctx),'undefinedundefinedundefined');
  assert.throws(()=>runInContext('Function("return 1")()',ctx),/disallowed/);
  runInContext(bundle,ctx);runInContext(fixture,ctx);
  return ctx;
}
function cli(t,limit=1){
  const dir=mkdtempSync(join(tmpdir(),'unsee-static-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const request=join(dir,'request.json');
  const config=JSON.parse(readFileSync(join(root,'cua/demo-request.json'),'utf8'));
  writeFileSync(request,JSON.stringify({...config,maxComments:limit}));
  return (verb,args=[],value)=>JSON.parse(execFileSync(process.execPath,[join(root,'cloud_agent_disk_host.mjs'),dir,request,verb,...args.map(String)],{
    encoding:'utf8',stdio:['pipe','pipe','pipe'],input:value&&JSON.stringify(value)}));
}
test('literal bundle and seven static inputs match the deployed sources',()=>{
  const build=join(root,'cua/build.mjs');
  execFileSync(process.execPath,[build,'--check']);
  const ctx=createContext({},{codeGeneration:{strings:false,wasm:false}});
  for(let i=1;i<=7;i++)runInContext(execFileSync(process.execPath,[build,'cell',String(i)],{encoding:'utf8'}),ctx);
  runInContext(fixture,ctx);
  assert.equal(typeof ctx.session.step,'function');
  assert.doesNotMatch(bundle,/\b(?:import|require|fetch|eval|Function)\s*\(|\.goto\(.*127\.0\.0\.1/);
  assert.equal(typeof ctx.session.execute,'undefined');
});
test('two CUA capture steps, two host transactions, one final CUA step',async t=>{
  const ctx=load(),host=cli(t);
  let receipt=host('status');
  for(let i=0;i<2;i++){
    const wire=await ctx.session.step(receipt);
    assert.equal(wire.total,1);
    receipt=host('piece',[],wire);
    assert.equal(receipt.revision,i+1);
  }
  const ready=await ctx.session.step(receipt);
  assert.deepEqual(JSON.parse(JSON.stringify(ready)),{status:'ready',observedComments:1,coverage:'requested_comment_limit',prompts:1,revision:2});
  assert.match(ctx.session.prompt(0),/synthetic/);
  t.diagnostic('3 CUA steps + 3 host calls including initial status');
});
test('multipart retry, conflict, lost receipt and bounded restore with literal Unicode',async t=>{
  let ctx=load();
  runInContext(`const original=demoWork.playwright.evaluate;
  demoWork.playwright.evaluate=async(...args)=>{const s=await original(...args);
    s.entries[0].body.text='测试😀\u2028'.repeat(300);return s;};`,ctx);
  const host=cli(t),initial=host('status'),first=await ctx.session.step(initial);
  assert.ok(first.total>2);
  assert.equal(host('piece',[],first).status,'piece_saved');
  assert.equal(host('piece',[],first).status,'piece_saved');
  assert.throws(()=>host('piece',[],{...first,chunk:'different'}),/capture_piece_checksum/);
  assert.throws(()=>host('piece',[],{...first,chunk:'different',checksum:unseePieceChecksum('different')}),/capture_piece_conflict/);
  assert.equal(host('status').revision,0);
  let ack;
  for(let i=first.total-1;i>=1;i--)ack=host('piece',[],ctx.session.piece(i));
  assert.equal(ack.revision,1);
  assert.equal(host('piece',[],first).revision,1);
  ctx=load();
  runInContext(`const original=demoWork.playwright.evaluate;
  demoWork.playwright.evaluate=async(...args)=>{const s=await original(...args);
    s.entries[0].body.text='测试😀\u2028'.repeat(300);return s;};`,ctx);
  let result=await ctx.session.step(host('status')),parts=0;
  while(result.status==='needs_disk_part'){
    const next=host('part-wire',[result.part,result.revision]);assert.ok(next.chunk.length<=1000);
    result=await ctx.session.step(next);parts++;
  }
  assert.ok(parts>1);
  for(let i=0;i<result.total;i++)ack=host('piece',[],ctx.session.piece(i));
  assert.equal((await ctx.session.step(ack)).status,'ready');
  assert.equal(host('status').rows,1);
  t.diagnostic('first capture packet used '+first.total+' pieces; restore used '+parts+' parts');
});
test('10000 short fixture rows through the static bundle and separate SQLite CLI invocations',async t=>{
  const size=10000,ctx=load(),host=cli(t,size);
  runInContext(`demoWork.playwright.evaluate=async(_fn,args)=>{
    const from=args.cursor?.[0]??0,n=Math.min(args.limit,10000-from);
    return {source:demoTarget,authors:['https://www.douyin.com/user/fixtureauthor'],
      entries:Array.from({length:n},(_,j)=>({rowId:'r'+(from+j),parentPath:null,path:[from+j],
        sender:'https://www.douyin.com/user/fixturepeer',senderLabel:'Fixture',
        body:{kind:'text',text:'synthetic '+(from+j),truncated:false}})),
      cursor:[from+n],count:10000,replies:0,gate:false,busy:false,end:false};};`,ctx);
  let receipt=host('status'),pieces=0;
  for(let batches=0;batches<900;batches++){
    const answer=await ctx.session.step(receipt);
    if(answer.status==='ready'){
      assert.equal(answer.observedComments,size);assert.equal(answer.coverage,'requested_comment_limit');
      assert.equal(receipt.verified,size);assert.ok(answer.prompts>1);
      t.diagnostic(JSON.stringify({batches,pieces,cuaCalls:pieces+1,hostCalls:pieces+1}));
      return;
    }
    assert.equal(answer.base,receipt.revision);
    for(let i=0;i<answer.total;i++){
      const wire=i===0?answer:ctx.session.piece(i);
      receipt=host('piece',[],wire);pieces++;
      if(i+1<answer.total)assert.equal(receipt.status,'piece_saved');
    }
    assert.equal(receipt.revision,batches+1);
  }
  assert.fail('fixture did not finish');
});
test('terminal handoff emits directly submittable CUA calls and treats receipt content as data',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'unsee-static-handoff-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const config=JSON.parse(readFileSync(join(root,'cua/demo-request.json'),'utf8'));
  config.criteria='literal ` ${sample} "</script>" \u2028 marker';
  const request=join(dir,'request.json');writeFileSync(request,JSON.stringify(config));
  const ctx=load();let output;
  ctx.nodeRepl={write:value=>{output=JSON.parse(value);}};
  for(let i=0;i<8;i++){
    const code=execFileSync(process.execPath,[join(root,'cua/handoff.mjs'),dir,request,...(i?[]:['--start'])],{
      encoding:'utf8',input:i?JSON.stringify(output):undefined});
    await runInContext('(async()=>{'+code+'})()',ctx);
    if(output.status==='ready'){
      assert.equal(i+1,3);assert.equal(output.observedComments,1);
      assert.equal(JSON.parse(ctx.session.prompt(0).split('\n').at(-1)).criterion,config.criteria);return;
    }
  }
  assert.fail('terminal handoff did not reach ready');
});
test('static relay reads an offline Chromium thread using only managed tab operations',async t=>{
  const {chromium}=await import('playwright');
  const browser=await chromium.launch({executablePath:process.env.UNSEE_TEST_CHROMIUM||undefined});
  t.after(()=>browser.close());
  const context=await browser.newContext();
  const target='https://www.douyin.com/video/1',self='https://www.douyin.com/user/self';
  const row=i=>'<article class="comment-item"><a href="/user/p'+i+'">Speaker</a>'+
    '<span data-e2e="comment-text">synthetic '+i+'</span><span data-e2e="video-comment-more"><i id="tooltip_'+i+'">menu</i></span>';
  await context.route('**/*',r=>{
    const url=r.request().url();
    if(url===target)return r.fulfill({contentType:'text/html; charset=utf-8',body:
      '<a data-e2e="video-author" href="/user/fixtureauthor">Author</a><div class="comment-mainContent">'+
      row(1)+row(2)+'</article></article><p>暂时没有更多评论</p></div>'});
    if(url===self)return r.fulfill({contentType:'text/html; charset=utf-8',body:'<div data-e2e="user-info"><span>抖音号：fixture</span></div>'});
    return r.abort();
  });
  await context.addInitScript(()=>Object.defineProperty(window,'performance',{value:undefined}));
  const work=await context.newPage(),viewer=await context.newPage();
  await Promise.all([work.goto(target),viewer.goto(self)]);
  const managed=(page,id)=>Object.freeze({id,url:()=>page.url(),playwright:Object.freeze({
    locator:s=>page.locator(s),
    async evaluate(fn,input){
      const before=await page.content();
      const result=await page.evaluate(fn,input);
      assert.equal(await page.content(),before);
      return result;
    }
  })});
  const ctx=createContext({},{codeGeneration:{strings:false,wasm:false}});
  runInContext(bundle,ctx);
  const session=ctx.unseeCuaSession(managed(work,'work'),managed(viewer,'viewer'));
  const host=cli(t,2);let receipt=host('status');
  for(let n=0;n<8;n++){
    const answer=await session.step(receipt);
    if(answer.status==='ready'){
      assert.equal(answer.observedComments,2);
      const data=JSON.parse(session.prompt(0).split('\n').at(-1));
      assert.equal(data.comments[1].replyTo,'c1');
      assert.equal(answer.revision,2);
      assert.equal(typeof session.execute,'undefined');return;
    }
    for(let i=0;i<answer.total;i++)receipt=host('piece',[],session.piece(i));
  }
  assert.fail('Chromium fixture did not finish');
});
