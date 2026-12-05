'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'cloud_native_preview.js'), 'utf8');
const context = vm.createContext({URL, setTimeout: fn => fn()});
vm.runInContext(source, context);
const preview = context.unseePreview;
const O = 'https://www.douyin.com';
const P = O + '/note/456';
const NOTE_SELECTOR = 'html > *:nth-child(2) > *:nth-child(1):text-is("评论(113)"):visible';
const A = O + '/user/fixture-author';
const B = O + '/user/fixture-b';
const C = O + '/user/fixture-c';
const row = (key, ...urls) => ({key, urls});
const snap = (extra = {}) => ({href: P, rootCount: 1, ambiguousRoot: false, authorUrls: [A], rows: [row('1', A), row('2', B), row('3', B+'?from=reply'), row('4', C)], openers: 1, noteDetailConfirmed: true, noteOpenerCount: 1, noteOpenerSelector: NOTE_SELECTOR, offscreenLoadingMarkers: 0, activeLoadingMarkers: 0, busy: false, pendingReplies: 0, endMarker: false, risk: false, ...extra});
function fake(...samples) {
  const calls = [];
  const tab = {playwright: {
    evaluate: async fn => { assert.equal(typeof fn, 'function'); calls.push('read'); if (samples.length > 1) return samples.shift(); return samples[0]; },
    locator: selector => ({click: async () => {assert.equal(selector, NOTE_SELECTOR); calls.push('open');}})
  }};
  return {tab, calls};
}
const plain = x => JSON.parse(JSON.stringify(x));
const run = async (f, args = {}) => plain(await preview(f.tab, {target:P, ...args}));

test('default excludes author and deduplicates observed accounts', async () => {
  const f = fake(snap()); const r = await run(f);
  assert.deepEqual(r.commentCandidates, [B,C]); assert.equal(r.observedUnique,3);
  assert.equal(r.authorStatus,'excluded'); assert.equal(r.authorCandidate,null);
  assert.equal(r.scanStatus,'observed_loaded'); assert.equal(r.complete,false);
  assert.equal(r.coverage,'unknown_loaded_sample_only'); assert.equal(r.accountWrites,0);
  assert.equal(r.executionAvailable,false); assert.ok(f.calls.every(c => c === 'read'));
});
test('explicit author selection is deferred even with observed end marker', async () => {
  const r = await run(fake(snap({endMarker:true})), {includeAuthor:true});
  assert.deepEqual(r.commentCandidates,[B,C]); assert.equal(r.authorCandidate,A);
  assert.equal(r.authorStatus,'deferred_coverage_unknown'); assert.equal(r.authorWouldBeLast,true);
  assert.equal(r.endMarkerObserved,true); assert.equal(r.complete,false);
});
test('protected profiles override inclusion and commenter selection', async () => {
  const r = await run(fake(snap()), {includeAuthor:true, protectProfiles:[A,B+'?x=1']});
  assert.deepEqual(r.commentCandidates,[C]); assert.equal(r.authorStatus,'protected'); assert.equal(r.authorCandidate,null); assert.equal(r.protectedSkipped,2);
});
test('unique opener clicked once, wait for delayed rows and busy state', async () => {
  const f = fake(snap({rootCount:0,rows:[]}), snap({rows:[],busy:true}), snap({busy:true}), snap());
  const r = await run(f); assert.equal(r.scanStatus,'observed_loaded'); assert.equal(r.uiClicks,1);
  assert.deepEqual(f.calls.filter(x=>x==='open'),['open']); assert.ok(r.sampleCount>=6);
});
test('wrong target never clicks and loses author on later navigation', async () => {
  const f = fake(snap({href:O+'/note/999',rootCount:0})); const r = await run(f);
  assert.equal(r.stopReason,'target_mismatch'); assert.deepEqual(f.calls,['read']);
  const g = fake(snap(),snap({href:O+'/note/999'})); const q=await run(g);
  assert.equal(q.author,null); assert.deepEqual(q.commentCandidates,[]);
});
test('ambiguous comment list and ambiguous opener are not clicked', async () => {
  for (const [s,reason] of [[snap({ambiguousRoot:true}), 'ambiguous_comment_list'],[snap({rootCount:0,rows:[],noteOpenerCount:2}),'comment_opener_not_unique']]) {
    const f=fake(s); const r=await run(f); assert.equal(r.stopReason,reason); assert.deepEqual(f.calls,['read']);
  }
});
test('ambiguous, changed and missing authors fail closed', async () => {
  for (const [samples,reason] of [[[snap({authorUrls:[A,B]})],'author_ambiguous_or_changed'],[[snap(),snap({authorUrls:[B]})],'author_ambiguous_or_changed'],[[snap(),snap({authorUrls:[]})],'author_disappeared'],[[snap({authorUrls:[]})],'author_not_identified']]) {
    const r=await run(fake(...samples), {includeAuthor:true}); assert.equal(r.stopReason,reason); assert.equal(r.authorCandidate,null); assert.deepEqual(r.commentCandidates,[]);
  }
});
test('unresolved row retained as coverage warning, canonical aliases dedupe', async () => {
  const r=await run(fake(snap({rows:[row('1',B,B+'?x=2'),row('2',B,C),row('3'),row('4','https://other.invalid/user/x')]})));
  assert.deepEqual(r.commentCandidates,[B]); assert.equal(r.unresolvedRowsMax,3); assert.equal(r.stopReason,'unresolved_comment_rows'); assert.equal(r.complete,false);
});
test('removed observed rows retain union but mark incomplete', async () => {
  const r=await run(fake(snap(),snap({rows:[row('3',C)]})));
  assert.equal(r.rowsRemovedObserved,true); assert.deepEqual(r.commentCandidates,[B,C]); assert.equal(r.stopReason,'rows_changed_or_removed');
});
test('risk, no rows, busy timeout and DOM failure return incomplete', async () => {
  for(const [s,reason] of [[snap({risk:true}),'platform_or_login_guard'],[snap({rows:[]}),'no_loaded_rows'],[snap({busy:true}),'loading_or_sample_unsettled']]) {
    const r=await run(fake(s)); assert.equal(r.stopReason,reason); assert.equal(r.executionAvailable,false);
  }
  const f=fake(snap()); f.tab.playwright.evaluate=async()=>{throw Error('no host');};
  assert.equal((await run(f)).stopReason,'host_dom_query_failed');
});
test('pending reply controls remain reported and never clicked', async () => {
  const f=fake(snap({pendingReplies:3}));const r=await run(f);
  assert.equal(r.pendingReplyControls,3); assert.equal(r.automaticPagination,false); assert.equal(r.automaticScrolling,false);
  assert.ok(f.calls.every(c=>c==='read'));
});
test('reject invalid request fields and origin before DOM access', async () => {
  const f=fake(snap());
  for (const args of [{target:'https://evil.test/note/456'},{target:P,includeAuthor:'false'},{target:P,execute:true},{target:P,protectProfiles:['bad']},{target:P,protectProfiles:'bad'}]) await assert.rejects(preview(f.tab,args));
  assert.deepEqual(f.calls,[]);
});


test('closed note uses exact count instead of feed icon and refuses unknown detail', async () => {
  const f = fake(snap({rootCount:0,rows:[],openers:9}), snap());
  const r = await run(f); assert.equal(r.uiClicks,1); assert.equal(r.commentOpenMethod,'note_exact_count');
  assert.equal(r.scanStatus,'observed_loaded'); assert.equal(r.complete,false);
  const g = fake(snap({rootCount:0,rows:[],noteDetailConfirmed:false}));
  assert.equal((await run(g)).stopReason,'note_detail_not_confirmed'); assert.deepEqual(g.calls,['read']);
});
test('opened list never toggles even if temporarily disappears', async () => {
  const f = fake(snap(), snap({rootCount:0,rows:[]}), snap());
  const r = await run(f); assert.equal(r.uiClicks,0); assert.ok(f.calls.every(c=>c==='read'));
});
test('persistent offscreen tail does not obstruct stable loaded sample', async () => {
  const f = fake(snap({offscreenLoadingMarkers:1,pendingReplies:3})); const r = await run(f,{includeAuthor:true});
  assert.equal(r.scanStatus,'observed_loaded'); assert.equal(r.offscreenLoadingMarkers,1); assert.equal(r.activeLoadingNow,false);
  assert.equal(r.complete,false); assert.equal(r.executionAvailable,false); assert.equal(r.authorStatus,'deferred_coverage_unknown');
});
test('real busy state still waits or times out despite offscreen tail', async () => {
  const busy = snap({offscreenLoadingMarkers:1,activeLoadingMarkers:1,busy:true});
  const f = fake(busy); const r = await run(f);
  assert.equal(r.scanStatus,'incomplete'); assert.equal(r.stopReason,'loading_or_sample_unsettled'); assert.equal(r.activeLoadingNow,true);
  const g = fake(busy,snap({offscreenLoadingMarkers:1})); const q = await run(g);
  assert.equal(q.scanStatus,'observed_loaded'); assert.equal(q.complete,false);
});

test('same post path with foreign or ambiguous modal id stops before opening', async () => {
  for (const query of ['?modal_id=999', '?modal_id=', '?modal_id=456&modal_id=999', '?modal_id=456&modal_id=456', '?%6dodal_id=999']) {
    const f = fake(snap({href:P+query,rootCount:0,rows:[]})); const r = await run(f,{includeAuthor:true});
    assert.equal(r.stopReason,'modal_id_mismatch'); assert.deepEqual(f.calls,['read']);
    assert.equal(r.author,null); assert.equal(r.authorCandidate,null); assert.deepEqual(r.commentCandidates,[]);
    assert.equal(r.complete,false); assert.equal(r.executionAvailable,false); assert.equal(r.accountWrites,0);
  }
});
test('foreign modal appearing during preview clears previously observed candidates', async () => {
  const f = fake(snap(),snap({href:P+'?modal_id=999'})); const r=await run(f,{includeAuthor:true});
  assert.equal(r.stopReason,'modal_id_mismatch'); assert.deepEqual(f.calls,['read','read']);
  assert.equal(r.author,null); assert.equal(r.authorCandidate,null); assert.deepEqual(r.commentCandidates,[]);
});
test('requested foreign modal rejected before DOM; matching modal and tracking query allowed', async () => {
  const f = fake(snap()); const r=await run(f,{target:P+'?modal_id=999'});
  assert.equal(r.stopReason,'modal_id_mismatch'); assert.deepEqual(f.calls,[]);
  for(const query of ['?modal_id=456','?from=share','?from=share&modal_id=456']){
    const g=fake(snap({href:P+query})); const q=await run(g,{target:P+query});
    assert.equal(q.scanStatus,'observed_loaded'); assert.equal(q.target,P); assert.deepEqual(q.commentCandidates,[B,C]);
  }
});
