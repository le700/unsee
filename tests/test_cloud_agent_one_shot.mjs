import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const js=readFileSync(new URL('../cloud_agent_one_shot.js',import.meta.url),'utf8');
const {unseeNormalizeShareDestination:normalize,unseeVerifiedVisibleRoster:roster,unseeCreateOneShotStore:createStore,unseeResumeFromCheckpoint:resume}=
  runInNewContext(js+'\n({unseeNormalizeShareDestination,unseeVerifiedVisibleRoster,unseeCreateOneShotStore,unseeResumeFromCheckpoint});',{structuredClone});
const target='https://www.douyin.com/note/1',author='https://www.douyin.com/user/a',peer='https://www.douyin.com/user/b';
test('normalizes only the observed sharing query, never an identity-bearing query',()=>{
  assert.equal(normalize(target+'?previous_page=app_code_link'),target);
  assert.equal(normalize(target+'?previous_page=app_code_link&modal_id=2'),null);
  assert.equal(normalize('https://another.example/note/1'),null);
});
test('settled visible roster excludes the author and deduplicates',()=>{
  const scan={target,author,scanStatus:'observed_end',stopReason:'observed_end_marker',pendingReplyControls:0,
   unresolvedRowsCurrent:0,pendingLoadingRowsCurrent:0,activeLoadingNow:false,rowsRemovedObserved:false,
   commentEvidence:{rows:[0,1,2],capped:false},commentCandidates:[author,peer,peer]};
  assert.equal(JSON.stringify(roster(scan,target).commenters),JSON.stringify([peer]));
  assert.throws(()=>roster({...scan,pendingReplyControls:1},target),/visible_scan_not_complete/);
});
test('same-session checkpoints do not replay an unknown submission',async()=>{
  const store=createStore(), report={runId:'example',target,author,entries:[{profile:peer,state:'submitted_unverified'}],status:'stopped'};
  assert.equal(await store.create(report),true);
  assert.equal(await store.create(report),false);
  await assert.rejects(()=>resume({},report.runId,store),/no_safe_resume/);
  assert.equal((await store.load(report.runId)).entries[0].state,'submitted_unverified');
});
