import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {runInNewContext} from 'node:vm';
const cell=n=>execFileSync(process.execPath,['cua/build.mjs','dot-batch-cell',String(n)],{encoding:'utf8'});
const source=[5,6,7].map(cell).join('\n');
const work='https://www.douyin.com/video/123', author='https://www.douyin.com/user/author',
  other='https://www.douyin.com/user/other', checkpointUrl='https://example.chatgpt.site/dot';
const req={target:work,runId:'live-test',viewerHandle:'own',mode:'selected',includeAuthor:false,
  maxComments:1,protectProfiles:[],selection:[{sender:other,text:'matched text',rowId:'r1'}]};
const scan={target:work,author,maxComments:1,scanStatus:'bounded',stopReason:'requested_comment_limit',
  rowsRemovedObserved:false,commentCandidates:[other],commentEvidence:{format:'unsee-comment-evidence-v1',
    coverage:'observed_only',accountWrites:0,capped:true,rows:[
      {sender:other,rowId:'r1',ambiguous:false,body:{text:'matched text',truncated:false}}]}};
const auth={explicitlyAuthorized:true,runId:req.runId};
function fixture({actual=false}={}){
  let current=null, revision=0, cmd, task, reply, writes=0, sendFail=false, blocked=false, tamper=false;
  const file={
    id:'checkpoint',url:async()=>checkpointUrl,playwright:{
      getByLabel(name){return {fill:async text=>{if(name==='指令')cmd=JSON.parse(text);else task=text}};},
      getByRole(){return {click:async()=>{
        const {nonce,op,base,snapshot}=cmd;
        const baseReply={run:task,nonce};
        if(op==='load')reply={...baseReply,revision,snapshot:current};
        else if(base!==revision)reply={...baseReply,error:'conflict'};
        else {revision++; current=tamper?'{}':snapshot; reply={...baseReply,revision};}
      }};},
      locator(){return {filter(){return this},waitFor:async()=>{},textContent:async()=>JSON.stringify(reply)};}
    }
  };
  async function flow(driver){
    const host=driver.at(-1), id=req.runId;
    let entry=await host.journal(id,'next');
    if(entry.status==='done'||await host.isStopped())return host.journal(id,'status');
    if(entry.operation==='readback_only'){
      if(blocked)await host.journal(id,'recover',{...entry,status:'blocked_verified'});
      return host.journal(id,'status');
    }
    const permit=await host.journal(id,'arm',{...entry,tabId:'profile',status:'confirm_ready'});
    assert.equal(JSON.parse(current).batch.entries[0].state,'confirm_intent_recorded');
    writes++;
    if(sendFail){
      await host.journal(id,'finish',{...permit,status:'unknown'});
    }else{
      blocked=true;
      await host.journal(id,'finish',{...permit,status:'blocked_verified'});
    }
    return host.journal(id,'status');
  }
  let page='',menu=false,dialog=false;
  const profileTab={id:'profile',url:async()=>page,goto:async url=>{page=url;menu=false;dialog=false;},playwright:{
    waitForURL:async url=>assert.equal(page,url),
    locator(sel){
      if(sel.startsWith('button.'))return control(()=>!!page,async()=>{menu=true});
      return {...control(()=>!!page),filter(){return this},first(){return this},innerText:async()=>'抖音号: other'};
    },
    getByText(){return control(()=>blocked);},
    getByRole(role,opts){
      if(opts.name==='拉黑')return control(()=>menu,async()=>{dialog=true;menu=false});
      if(opts.name==='确认拉黑')return control(()=>dialog,async()=>{
        assert.equal(JSON.parse(current).batch.entries[0].state,'confirm_intent_recorded');
        dialog=false;blocked=true;writes++;
      });
      throw new Error('unexpected control: '+role);
    }
  }};
  function control(ready,click){return {count:async()=>Number(ready()),isVisible:async()=>ready(),
    waitFor:async()=>{if(!ready())throw Error('not_visible');},
    click:async()=>{assert(ready());await click();}};}
  const tabs={workTab:{id:'work',url:async()=>work},viewerTab:{id:'viewer',playwright:{
    evaluate:async()=>({path:'https://www.douyin.com/user/self',handles:['own']})
  }},profileTab};
  const instantiate=()=>runInNewContext((actual?[1,2,3,4].map(cell).join('\n')+'\n':'')+source+'\nunseeDotManagedExecution(tabs,req,file,checkpointUrl)',{
    req,file,tabs,checkpointUrl,...(actual?{}:{unseeAgentPreflight:async()=>({viewerPinned:true}),
    unseeLiveProfileURL:/^https:\/\/www\.douyin\.com\/user\/[A-Za-z0-9_-]+$/,
    unseeResumeSelectionBatch:(...a)=>flow(a)})
  });
  return {instantiate,writes:()=>writes,setFail:()=>{sendFail=true},setBlocked:()=>{blocked=true},tamper:()=>{tamper=true}};
}
test('existing managed executor receives a confirmed durable permit; restart is idempotent',async()=>{
  const f=fixture();
  const result=await f.instantiate().start(req,scan,auth);
  assert.equal(result.counts.blocked_verified,1);
  assert.equal((await f.instantiate().resume(auth)).done,true);
  assert.equal(f.writes(),1);
});
test('preview and unapproved invocation never enter execution',async()=>{
  const f=fixture();
  await assert.rejects(f.instantiate().start(req,scan,{}),/authorization_required/);
  await assert.rejects(f.instantiate().start(req,{...scan,stopReason:'slice_paused'},auth),/comment_scan_not_ready/);
  await assert.rejects(f.instantiate().start(req,{target:work,coverage:'partial_preview',readyForExecution:false},auth),/comment_scan_not_ready/);
  assert.equal(f.writes(),0);
});
test('unconfirmed write is read back, never repeated',async()=>{
  const f=fixture(); f.setFail();
  assert.equal((await f.instantiate().start(req,scan,auth)).counts.unknown,1);
  assert.equal((await f.instantiate().resume(auth)).counts.unknown,1);
  f.setBlocked(); assert.equal((await f.instantiate().resume(auth)).counts.blocked_verified,1);
  assert.equal(f.writes(),1);
});
test('bad journal acknowledgement fails closed before execution',async()=>{
  const f=fixture(); f.tamper();
  await assert.rejects(f.instantiate().start(req,scan,auth),/readback_mismatch/);
  assert.equal(f.writes(),0);
});

test('all shipped browser cells hand a frozen selection to the native Unsee controls',async()=>{
  const f=fixture({actual:true});
  const result=await f.instantiate().start(req,scan,auth);
  assert.equal(result.counts.blocked_verified,1);
  assert.equal((await f.instantiate().resume(auth)).done,true);
  assert.equal(f.writes(),1);
});
