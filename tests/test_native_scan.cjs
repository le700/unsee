'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'..','cloud_native_scan.js'),'utf8');
const O='https://www.douyin.com',P=O+'/note/456',A=O+'/user/author',B=O+'/user/b',C=O+'/user/c',D=O+'/user/d';
const row=(p,k=p)=>({urls:[p],key:k});
const base={href:P,authorUrls:[A],rootValid:true,risk:false,rows:[row(A),row(B)],busy:false,pendingReplies:0,replySelector:null,endMarker:false,scroll:null};
const snap=(change={})=>({...base,replyOwnerKey:change.replySelector?A:null,replySpec:change.replySelector?{selector:change.replySelector,scope:'html > *:nth-child(2)',ownerCss:'html > *:nth-child(2) > *:nth-child(1)',ownerKey:change.replyOwnerKey??A,label:'展开更多',x:20,y:30,verified:true}:null,...change});
const child=(p,k=p,owner=A)=>({...row(p,k),branchOwnerKey:owner});
const reply='html > *:nth-child(2)';
const scroll=(top=0,max=200)=>({selector:'html > *:nth-child(2)',top,max,deltaY:70,x:20,y:30,usable:true});
function fake(stages,{include=false,protect=[],canScroll=true,previewChange={},clockStep=0,failClick=false,failScroll=false,cua=false}={}){
  let stage=0, reads=0, clock=0;const calls=[];
  const initial={target:P,includeAuthor:include,scanStatus:'observed_loaded',stopReason:'loaded_sample_only',author:A,authorCandidate:include?A:null,authorStatus:include?'deferred_coverage_unknown':'excluded',commentCandidates:protect.includes(B)?[]:[B],observedUnique:2,uiClicks:0,unresolvedRowsMax:0,endMarkerObserved:false,...previewChange};
  const ctx=vm.createContext({URL,Date:{now:()=>{clock+=clockStep;return clock;}},setTimeout:fn=>fn(),unseePreview:async()=>initial});vm.runInContext(source,ctx);
  const tab={playwright:{evaluate:async fn=>{assert.equal(typeof fn,'function');reads++;const batch=stages[Math.min(stage,stages.length-1)];return batch[Math.min(reads-1,batch.length-1)];},locator:sel=>({click:async()=>{calls.push(['reply',sel]);if(failClick)throw Error('click');stage++;reads=0;}})}};
  const host=canScroll?{scrollList:async spec=>{calls.push(['scroll',spec.top,spec.deltaY]);if(failScroll)throw Error('scroll');stage++;reads=0;}}:{};
  if(cua&&canScroll)tab.scroll=async function(point,direction,fraction){assert.equal(this,tab);calls.push(['cua',Array.from(point),direction,fraction]);if(failScroll)throw Error('scroll');stage++;reads=0;};
  const request={target:P,includeAuthor:include,protectProfiles:protect};
  return {calls,run:async()=>JSON.parse(JSON.stringify(await (cua?ctx.unseeCuaScan(tab,request):ctx.unseeBoundedScan(tab,request,host))))};
}
test('replies then bounded scroll collect deduped candidates, author separate',async()=>{
  const f=fake([[snap({replySelector:reply,pendingReplies:1,scroll:scroll()})],[snap({rows:[row(A),row(B),child(B,'new reply'),child(C)],scroll:scroll()})],[snap({rows:[row(A),row(B),child(B,'new reply'),child(C),row(D)],scroll:scroll(200),endMarker:true})]],{include:true});
  const r=await f.run();assert.deepEqual(f.calls,[['reply',reply],['scroll',0,70]]);assert.deepEqual(r.commentCandidates,[B,C,D]);assert.equal(r.authorCandidate,A);assert.equal(r.addedRowObservations,3);assert.equal(r.stopReason,'observed_end_marker');assert.equal(r.complete,false);assert.equal(r.executionAvailable,false);assert.equal(r.accountWrites,0);
});
test('same account new row is progress even without new candidate',async()=>{const f=fake([[snap({replySelector:reply,pendingReplies:1})],[snap({rows:[row(A),row(B),child(B,'second')],endMarker:true})]]);const r=await f.run();assert.equal(r.events[0].newCandidates,0);assert.equal(r.events[0].addedRows,1);assert.equal(r.stopReason,'observed_end_marker');});
test('no reply progress stops after one click',async()=>{const s=snap({replySelector:reply,pendingReplies:1});const f=fake([[s],[s]]);const r=await f.run();assert.equal(r.stopReason,'reply_no_progress');assert.equal(f.calls.length,1);});
test('scroll movement without new rows counts, stalled scroll stops',async()=>{const f=fake([[snap({scroll:scroll()})],[snap({scroll:scroll(70)})],[snap({scroll:scroll(70)})]]);const r=await f.run();assert.equal(r.stopReason,'scroll_no_progress');assert.equal(r.scrolls,2);});
test('unavailable scroll host stops without guessed fallback',async()=>{const f=fake([[snap({scroll:scroll()})]],{canScroll:false});const r=await f.run();assert.equal(r.stopReason,'scroll_capability_unavailable');assert.deepEqual(f.calls,[]);});
test('virtualized removal retained as observations, never complete',async()=>{const f=fake([[snap({scroll:scroll()})],[snap({rows:[row(C),row(D)],scroll:scroll(200),endMarker:true})]]);const r=await f.run();assert.deepEqual(r.commentCandidates,[B,C,D]);assert.equal(r.removedRowObservations,2);assert.equal(r.rowsRemovedObserved,true);assert.equal(r.complete,false);});
test('risk and target or author conflict stop with no further actions',async()=>{for(const [change,reason,clear] of [[{risk:true},'platform_or_login_guard',false],[{href:O+'/note/999'},'target_changed',true],[{authorUrls:[A,C]},'author_conflict',true]]){const f=fake([[snap({replySelector:reply,pendingReplies:1})],[snap(change)]]);const r=await f.run();assert.equal(r.stopReason,reason);assert.equal(f.calls.length,1);if(clear)assert.deepEqual(r.commentCandidates,[]);}});
test('unresolved row and ambiguous list stop before clicking',async()=>{for(const [change,reason] of [[{rows:[row(A),{urls:[B,C],key:'ambiguous'}]},'unresolved_comment_rows'],[{rootValid:false},'comment_list_unavailable_or_ambiguous']]){const f=fake([[snap({...change,replySelector:reply,pendingReplies:1})]]);const r=await f.run();assert.equal(r.stopReason,reason);assert.deepEqual(f.calls,[]);}});
test('real busy after reply waits until settled',async()=>{const f=fake([[snap({replySelector:reply,pendingReplies:1})],[snap({busy:true}),snap({rows:[row(A),row(B),child(C)],busy:true}),snap({rows:[row(A),row(B),child(C)],endMarker:true})]]);const r=await f.run();assert.equal(r.stopReason,'observed_end_marker');assert.deepEqual(r.commentCandidates,[B,C]);});
test('unsettled loading, time budget and action failures stop',async()=>{const s=snap({replySelector:reply,pendingReplies:1});for(const [stages,options,reason] of [[[ [s],[snap({busy:true})] ],{},'loading_unsettled'],[[[s]],{clockStep:16000},'scan_budget_exhausted'],[[[s]],{failClick:true},'reply_click_failed'],[[[snap({scroll:scroll()})]],{failScroll:true},'scroll_action_failed']]){const f=fake(stages,options);assert.equal((await f.run()).stopReason,reason);}});
test('bottom marker not proof of coverage and pending offscreen replies stop',async()=>{for(const [s,reason] of [[snap({endMarker:true}),'observed_end_marker'],[snap(),'bottom_without_end_marker'],[snap({endMarker:true,pendingReplies:2}),'pending_replies_outside_view']]){const f=fake([[s]]);const r=await f.run();assert.equal(r.stopReason,reason);assert.equal(r.complete,false);assert.deepEqual(f.calls,[]);}});
test('protected accounts excluded, default author excluded, incomplete preview stops',async()=>{const f=fake([[snap({rows:[row(A),row(B),row(C)],endMarker:true})]],{protect:[B]});const r=await f.run();assert.deepEqual(r.commentCandidates,[C]);assert.equal(r.authorCandidate,null);const g=fake([[snap()]],{previewChange:{scanStatus:'incomplete',stopReason:'no_loaded_rows'}});assert.equal((await g.run()).stopReason,'no_loaded_rows');assert.deepEqual(g.calls,[]);});
test('bounds number of UI actions',async()=>{const stages=Array.from({length:14},(_,i)=>[snap({rows:[row(A),row(B),...Array.from({length:i},(_,j)=>child(B,'reply'+j))],replySelector:reply,pendingReplies:1})]);const f=fake(stages);const r=await f.run();assert.equal(r.stopReason,'scan_budget_exhausted');assert.equal(r.replyClicks,12);});
test('same explicit comment ID with changed account stops and clears candidates',async()=>{const f=fake([[snap({rows:[{...row(B),id:'1'}],replySelector:reply,replyOwnerKey:B,pendingReplies:1})],[snap({rows:[{...row(C),id:'1'}]})]]);const r=await f.run();assert.equal(r.stopReason,'comment_identity_conflict');assert.deepEqual(r.commentCandidates,[]);assert.equal(f.calls.length,1);});


test('CUA scroll binding uses exact verified point, direction and fraction',async()=>{
  const f=fake([[snap({scroll:scroll()})],[snap({scroll:scroll(200),endMarker:true})]],{cua:true});
  const r=await f.run();assert.deepEqual(f.calls,[['cua',[20,30],'down',0.65]]);assert.equal(r.scrolls,1);assert.equal(r.complete,false);
});
test('scroll reset with settled new rows is progress; continue from reset',async()=>{
  const f=fake([[snap({scroll:scroll(120,200)})],[snap({scroll:scroll(0,300),busy:true}),snap({scroll:scroll(0,300),rows:[row(A),row(B),row(C)]})],[snap({scroll:scroll(300,300),rows:[row(A),row(B),row(C)],endMarker:true})]],{cua:true});
  const r=await f.run();assert.equal(r.stopReason,'observed_end_marker');assert.equal(r.scrolls,2);assert.equal(r.scrollResetsObserved,1);assert.equal(r.events[0].scrollResets,1);assert.equal(r.events[0].scrollTopAfter,0);assert.deepEqual(r.commentCandidates,[B,C]);assert.equal(r.complete,false);
});
test('reset alone, or transient progress that vanishes, is not confirmation',async()=>{
  for(const next of [[snap({scroll:scroll(0,200)})],[snap({scroll:scroll(150,200),busy:true}),snap({scroll:scroll(0,200)})]]){
    const f=fake([[snap({scroll:scroll(120,200)})],next],{cua:true});const r=await f.run();
    assert.equal(r.stopReason,'scroll_reset_without_confirmed_progress');assert.equal(r.scrolls,1);assert.equal(r.scrollResetsObserved,1);assert.equal(r.complete,false);
  }
});
test('new scoped reply branch member proves expansion with unchanged total rows and accounts',async()=>{
  const before=snap({rows:[row(A),row(B),row(C)],replySelector:reply,pendingReplies:1});
  const after=snap({rows:[row(A),row(B),child(C)],endMarker:true});
  const f=fake([[before],[after]],{include:true});const r=await f.run();
  assert.equal(r.stopReason,'observed_end_marker');assert.equal(r.replyClicks,1);assert.equal(r.events[0].newCandidates,0);assert.equal(r.events[0].addedRows,0);assert.equal(r.events[0].branchAddedRows,1);assert.equal(r.authorStatus,'deferred_coverage_unknown');assert.equal(r.complete,false);
});
test('unrelated new row or other branch does not verify clicked branch',async()=>{
  for(const newRow of [row(C),child(C,C,B)]){
    const f=fake([[snap({replySelector:reply,pendingReplies:1})],[snap({rows:[row(A),row(B),newRow],endMarker:true})]]);
    const r=await f.run();assert.equal(r.stopReason,'reply_no_progress');assert.equal(r.events[0].branchAddedRows,0);assert.equal(r.replyClicks,1);
  }
});
test('ambiguous or disappeared reply owner stops conservatively',async()=>{
  const f=fake([[snap({rows:[row(A),row(A),row(B)],replySelector:reply,pendingReplies:1})]]);assert.equal((await f.run()).stopReason,'reply_owner_unconfirmed');assert.deepEqual(f.calls,[]);
  const g=fake([[snap({replySelector:reply,pendingReplies:1})],[snap({rows:[row(B),child(C)]})]]);assert.equal((await g.run()).stopReason,'reply_owner_unconfirmed');assert.equal(g.calls.length,1);
});

test('bounded scan rejects a foreign modal at first or subsequent sample before actions',async()=>{
  for(const samples of [[snap({href:P+'?modal_id=999',replySelector:reply,pendingReplies:1})],[snap({replySelector:reply,pendingReplies:1}),snap({href:P+'?modal_id=999'})]]){
    const f=fake([samples],{include:true,cua:true});const r=await f.run();
    assert.equal(r.stopReason,'modal_id_mismatch');assert.deepEqual(f.calls,[]);
    assert.equal(r.author,null);assert.equal(r.authorCandidate,null);assert.deepEqual(r.commentCandidates,[]);
    assert.equal(r.complete,false);assert.equal(r.executionAvailable,false);assert.equal(r.accountWrites,0);
  }
});
test('foreign modal after reply or scroll stops further actions and clears candidates',async()=>{
  for(const first of [snap({replySelector:reply,pendingReplies:1}),snap({scroll:scroll()})]){
    const f=fake([[first],[snap({href:P+'?modal_id=999',replySelector:reply,pendingReplies:1})]],{include:true,cua:true});const r=await f.run();
    assert.equal(r.stopReason,'modal_id_mismatch');assert.equal(f.calls.length,1);
    assert.equal(r.author,null);assert.equal(r.authorCandidate,null);assert.deepEqual(r.commentCandidates,[]);assert.equal(r.accountWrites,0);
  }
});
test('matching modal and tracking query remain valid, duplicate or empty modal rejected',async()=>{
  for(const query of ['?modal_id=456','?from=share']){
    const f=fake([[snap({href:P+query,endMarker:true})]]);const r=await f.run();assert.equal(r.stopReason,'observed_end_marker');assert.equal(r.complete,false);
  }
  for(const query of ['?modal_id=','?modal_id=456&modal_id=999','?modal_id=456&modal_id=456']){
    const f=fake([[snap({href:P+query})]]);assert.equal((await f.run()).stopReason,'modal_id_mismatch');assert.deepEqual(f.calls,[]);
  }
});
