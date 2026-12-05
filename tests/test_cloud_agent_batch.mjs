import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildManagedBatch,applyBatchCommand,withBatchJournal} from '../cloud_agent_batch.mjs';

const target='https://www.douyin.com/note/1', account=id=>'https://www.douyin.com/user/'+id;
const author=account('sample_author'), first=account('sample_first'), second=account('sample_second');
const scan={target,author,scanStatus:'observed_end',stopReason:'observed_end_marker',displayedCommentTotal:1,displayedCommentTotalChanged:false,pendingLoadingRowsCurrent:0,unresolvedRowsCurrent:0,pendingReplyControls:0,activeLoadingNow:false,rowsRemovedObserved:false,commentCandidates:[author,first,first,second],commentEvidence:{capped:false,rows:[{sender:first,body:{text:'test',truncated:false},ambiguous:false,rowId:'c1'}]}};
const req={runId:'example',target,viewerHandle:'sample_viewer',mode:'all',includeAuthor:true,protectProfiles:[]};
const stamp=(profile,status,tabId='tab')=>({runId:req.runId,profile,status,tabId});

test('deduplicates, then processes the explicitly included author last',()=>{
  const run=buildManagedBatch(req,scan);
  assert.deepEqual(run.entries.map(x=>x.profile),[first,second,author]);
  assert.equal(applyBatchCommand(run,'next').profile,first);
  assert.throws(()=>applyBatchCommand(run,'arm',stamp(second,'confirm_ready')),/not_current_entry/);
  applyBatchCommand(run,'finish',stamp(first,'already'));
  applyBatchCommand(run,'finish',stamp(second,'already'));
  assert.equal(applyBatchCommand(run,'next').role,'author');
});
test('incomplete scans and invented comment evidence cannot freeze a write batch',()=>{
  assert.throws(()=>buildManagedBatch(req,{...scan,rowsRemovedObserved:true}),/comment_scan_not_ready/);
  const selected={...req,mode:'selected',includeAuthor:false,selection:[{sender:first,text:'test',rowId:'c1'}]};
  assert.equal(buildManagedBatch(selected,scan).entries.length,1);
  assert.throws(()=>buildManagedBatch({...selected,selection:[{sender:second,text:'test',rowId:'c1'}]},scan),/selection_evidence_mismatch/);
});
test('write intent survives process boundaries, cannot be reissued and recovers by readback',()=>{
  const dir=mkdtempSync(join(tmpdir(),'unsee-batch-test-'));
  try {
    const run=buildManagedBatch(req,scan);
    withBatchJournal(dir,req.viewerHandle,j=>j.write(run,true));
    withBatchJournal(dir,req.viewerHandle,j=>{
      const r=j.load(req.runId); applyBatchCommand(r,'arm',stamp(first,'confirm_ready'));j.write(r,false);
    });
    withBatchJournal(dir,req.viewerHandle,j=>{
      const r=j.load(req.runId);
      assert.equal(applyBatchCommand(r,'next').operation,'readback_only');
      assert.throws(()=>applyBatchCommand(r,'arm',stamp(first,'confirm_ready')),/send_permit_not_available/);
      assert.throws(()=>applyBatchCommand(r,'finish',stamp(first,'blocked_verified','different-tab')),/invalid_entry_result/);
      const recovered=applyBatchCommand(r,'recover',stamp(first,'blocked_verified','new-tab'));
      assert.equal(recovered.counts.blocked_verified,1);
      assert.equal(applyBatchCommand(r,'next').profile,second);
    });
    assert.throws(()=>withBatchJournal(dir,'different_viewer',j=>j.load(req.runId)),/viewer_mismatch/);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
test('stop never advances the roster',()=>{
  const run=buildManagedBatch(req,scan);
  applyBatchCommand(run,'stop');
  assert.throws(()=>applyBatchCommand(run,'next'),/run_stopped/);
  assert.equal(applyBatchCommand(run,'status').counts.queued,3);
});

test('visible full scope follows settled pagination, not the site-wide badge',()=>{
  const run=buildManagedBatch(req,{...scan,displayedCommentTotal:116});
  assert.equal(run.coverage.scope,'visible_to_current_account');
  assert.equal(run.coverage.observedRows,1);
  assert.equal(run.coverage.displayedTotal,116);
  assert.equal(run.entries.length,3);
  assert.equal(buildManagedBatch(req,{...scan,displayedCommentTotal:null,displayedCommentTotalChanged:true}).coverage.displayedTotal,null);
  assert.throws(()=>buildManagedBatch(req,{...scan,displayedCommentTotal:116,pendingReplyControls:2}),/comment_scan_not_ready/);
  assert.throws(()=>buildManagedBatch(req,{...scan,displayedCommentTotal:116,stopReason:'scan_budget_exhausted'}),/comment_scan_not_ready/);
  assert.throws(()=>buildManagedBatch(req,{...scan,displayedCommentTotal:116,commentEvidence:{...scan.commentEvidence,capped:true}}),/comment_scan_not_ready/);
});
