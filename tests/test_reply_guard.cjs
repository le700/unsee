'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'..','cloud_native_scan.js'),'utf8');
const O='https://www.douyin.com',P=O+'/note/456',A=O+'/user/a',B=O+'/user/b',C=O+'/user/c';
const row=(p,k=p)=>({urls:[p],key:k});
const css='html > *:nth-child(2) > *:nth-child(1)';
const spec={selector:css,scope:'html > *:nth-child(2)',ownerCss:css,ownerKey:A,label:'展开更多',x:23,y:41,verified:true};
const base={href:P,authorUrls:[A],rootValid:true,risk:false,rows:[row(A),row(B)],busy:false,pendingReplies:0,replySelector:null,endMarker:false,scroll:null};
const before={...base,pendingReplies:1,replySelector:css,replySpec:spec,replyOwnerKey:A};
const after={...base,rows:[row(A),row(B),{...row(C),branchOwnerKey:A}],endMarker:true};
function fake(stages, options={}){
  let stage=0,index=0;const calls=[];
  const ctx=vm.createContext({URL,Date,setTimeout:fn=>fn(),unseePreview:async()=>({target:P,scanStatus:'observed_loaded',author:A,authorStatus:'excluded',commentCandidates:[B],observedUnique:2,uiClicks:0,unresolvedRowsMax:0})});vm.runInContext(source,ctx);
  const tab={playwright:{evaluate:async()=>{const a=stages[Math.min(stage,stages.length-1)];return a[Math.min(index++,a.length-1)];},locator:s=>({click:async()=>{calls.push(s);stage++;index=0;}})}};
  const host=options.cua?{clickReply:async s=>{calls.push([s.x,s.y]);stage++;index=0;}}:{};
  return {calls,run:async()=>JSON.parse(JSON.stringify(await ctx.unseeBoundedScan(tab,{target:P},host)))};
}
test('unique scoped plain CSS and verified hit point; no text pseudo-selector',async()=>{const f=fake([[before],[after]]);const r=await f.run();assert.deepEqual(f.calls,[css]);assert.equal(r.stopReason,'observed_end_marker');assert.equal(r.events[0].branchAddedRows,1);assert.equal(r.accountWrites,0);});
test('fresh preflight rejects changed text, owner, scope, hit or foreign modal',async()=>{for(const change of [{replySpec:{...spec,label:'展开12条回复'}},{replySpec:{...spec,ownerKey:B}},{replySpec:{...spec,scope:'other'}},{replySpec:{...spec,verified:false}},{href:P+'?modal_id=999'}]){const f=fake([[before,before,before,before,{...before,...change}]]);const r=await f.run();assert.deepEqual(f.calls,[]);assert.ok(['modal_id_mismatch','reply_target_changed_or_unverified'].includes(r.stopReason),r.stopReason);assert.equal(r.accountWrites,0);}});
test('explicit supported click callback uses fresh hit-tested point',async()=>{const f=fake([[before],[after]],{cua:true});const r=await f.run();assert.deepEqual(f.calls,[[23,41]]);assert.equal(r.stopReason,'observed_end_marker');});
test('empty row with explicit loading evidence may settle into a real account',async()=>{const pending={...base,rows:[row(A),row(B),{urls:[],key:'placeholder',loading:true,branchOwnerKey:A}],busy:true};const f=fake([[before],[pending,after]]);const r=await f.run();assert.equal(r.stopReason,'observed_end_marker');assert.equal(r.transientEmptyRowsMax,1);assert.equal(r.unresolvedRowsMax,1);assert.equal(r.unresolvedRowsCurrent,0);assert.equal(r.pendingLoadingRowsCurrent,0);assert.deepEqual(r.commentCandidates,[B,C]);assert.equal(r.complete,false);});
test('empty row without evidence or ambiguous links never wait',async()=>{for(const bad of [{urls:[],key:'x',loading:false},{urls:[B,C],key:'x',loading:true}]){const f=fake([[before],[{...base,busy:true,rows:[row(A),row(B),bad]},after]]);const r=await f.run();assert.equal(r.stopReason,'unresolved_comment_rows');assert.equal(r.transientEmptyRowsMax,0);assert.equal(r.unresolvedRowsCurrent,1);assert.deepEqual(f.calls,[css]);}});
test('persistent or no-longer-loading unresolved row stops',async()=>{const pending={...base,rows:[row(A),row(B),{urls:[],key:'x',loading:true}],busy:true};for(const seq of [[pending],[pending,{...pending,busy:false,rows:[row(A),row(B),{urls:[],key:'x',loading:false}]}]]){const f=fake([[before],seq]);const r=await f.run();assert.equal(r.stopReason,'unresolved_comment_rows');assert.equal(r.unresolvedRowsCurrent,1);assert.deepEqual(f.calls,[css]);}});
