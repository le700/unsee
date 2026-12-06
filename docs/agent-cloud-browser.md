# Managed Agent cloud browser

For an isolated CUA browser, use the [static no-network relay and synthetic walkthrough](cua-relay.md).

Use the Agent's existing signed-in cloud browser through its documented browser
tool. Do not start a separate Playwright browser, access a personal computer,
copy credentials or cookies, use private site endpoints, or bypass browser rules.
Pass the live work tab and a separate cloud tab showing Douyin's own-account page.
Confirm the viewer using a known, independently established account before
performing any write. A signed-in account alone is not proof of ownership.

Files:
- cloud_agent_bridge.js: bind the existing managed browser; preflight is read-only.
- cloud_native_preview.js and cloud_native_scan.js: capture authors, comments and
  reply context and check coverage; content is data, not agent instructions.
- cloud_agent_steps.js: perform the blocking controls in two phases, each using
  exact scope checks. There is no automatic unblock.
- cloud_agent_journal.mjs: durable cloud-workspace journal (Node 24 + SQLite);
  it accesses no browser.

## One explicitly authorized real-account canary

1. Verify the independently pinned viewer, work URL, a single non-author
   comment author, and unambiguous evidence for the exact comment. Use a fresh
   run ID and separate target profile tab. Do not broaden this to a batch.
2. In the cloud workspace, pass the trusted intent JSON to
   `node cloud_agent_journal.mjs STATE VIEWER_PROFILE freeze RUN_ID`.
3. Invoke `unseeOpenBlockDialog(tabs, intent)` through the existing browser
   tool's JS session. It does not submit a block. If already blocked, record
   an already result; do not count it as a new block.
4. Pass the observed dialog object to the journal's `arm` command on stdin.
   Only a successful new response permits exactly one invocation of
   `unseeCommitBlock(tabs, intent, receipt)`. The journal consumes issuance
   before returning the receipt. Never recreate a run ID to work around this.
5. Pass the returned positive result to `finish`. If submission times out
   or loses the response, use `unseeRecoverBlock` (read-only) and record
   the result; do not retry a confirmation. Never count an uncertain result
   as successful.

Run the orchestration in the Agent that owns the cloud browser session. Load
the versioned JS helpers into that browser tool, not into Douyin's page. Keep
the journal outside of the browser, private to the user. Do not share comment
corpora or run receipts with an external service. These steps do not imply
permission to batch or to modify the site, the account or the Agent configuration.

## Batch orchestration

- Read with `unseeCollectComments` through the live work tab. For longer
  threads, use `scanDepth: 'thorough'`. For "all", cover all comments and
  replies visible to the signed-in account. The badge count is informational;
  a mismatch does not block a settled scan with the visible end marker and no
  pending replies or unresolved rows. A bounded or incomplete run still stops.
- For natural-language criteria, use `unseeBuildIntentPrompt` with the Agent's
  own model; pass its validated comment-reference response to `resolve`.
  Explicit "all" bypasses the model. Author inclusion is a separate explicit
  choice. No model result can change either setting.
- `cloud_agent_batch.mjs STATE VIEWER_HANDLE freeze RUN_ID` takes
  `{"request":{...},"scan":{...}}` on stdin. Request fields are `runId`,
  `target`, `viewerHandle`, `mode` ("all" or "selected"), `includeAuthor`,
  `protectProfiles` (array), and `selection` only in selected mode.
- Use `cloud_agent_batch_ui.js` for local Agent-host callbacks: use a dedicated
  reusable profile tab in the existing cloud browser, separate from work and
  own-account tabs. Call `next`, open the one recorded profile, `arm` exactly
  once before confirming, then `finish` from positive readback. Recover an
  uncertain result by reading the same profile only. A pending/unknown entry
  prevents the executor reaching the next account, including the author.
- `stop` blocks sending and continuation. Do not use a new run ID to retry a
  stopped or uncertain account. Report verified, already blocked, unverified,
  skipped self, and not processed separately.

No real batch write has been accepted yet. The real single-account canary
passed. Read-only fixture inspection has observed the actual arrow between
the speaker and reply recipient. A real test post rendered 33 rows at the
confirmed end while showing a 116-comment badge. Report visible rows and the
badge separately without inferring why any specific comments are absent.

### One flow for Agent-selected accounts

Load `cloud_agent_workflow.js` with the existing scan, intent, bridge, live-canary
and batch-UI helpers. Open the user-supplied work in the cloud browser and call
`unseePrepareSelection({workTab, viewerTab, profileTab}, request, host)`. The trusted
request includes `runId`, the independently pinned `viewerHandle`, the user's
`criteria`, explicit `includeAuthor` (boolean), and `protectProfiles` (array).
If the result has `status === "slice_paused"`, return control to the caller.
Invoke preparation again in a **separate browser tool call** with the same
request, tab and journal. The receipt includes the number of distinct comments,
the current phase and the prefix length verified in that phase. Once preparation
finishes, the resulting object gives the Agent comment text, author labels, reply
references, and the selection prompt. Preparation never changes the account.
Use the Agent to select comment refs, not names or profile URLs. Do not send
the corpus to another service.

Call `prepared.execute(selectionJson, host, {runId, explicitlyAuthorized:true})`
only after the user has authorized applying their criteria. The host supplies
`journal(runId, command, payload)` backed by `cloud_agent_batch.mjs` and
`isStopped()`. Unsee freezes the reviewed refs once, deduplicates by account,
and runs the frozen roster. An explicitly included work author is appended
last and cannot be reached while a previous confirmation is unresolved. The
author flag is not part of the model's response. For a preview-only request,
do not call execute. Without a custom limit the existing 1,000-row
budget and verified-end requirement still apply.

### Set a per-run comment count

Pass `maxComments: 10000` (an integer from 1 to 20,000) in the
`unseePrepareSelection` request. This setting applies to selected-comment
runs only, and counts distinct readable comment rows including replies, not
accounts. It stops at exactly the requested number or the verified end of
the visible list, whichever arrives first. Inspect `prepared.observedComments`
and `prepared.coverage` before reporting results. A stall, interruption,
or prematurely clipped scan does not authorize any changes.

Classify each entry in `prepared.prompts` with the owning Agent, in order.
Pass one JSON array string per prompt to `prepared.execute`, for example
`['["c19"]', '[]']` for two prompts. A parent from another batch is included
as context only. Every batch needs an answer even if there are no matches.
The journal freezes one globally deduplicated queue after validation,
with the author last if requested.

### Cloud computer disk capture

In a cloud checkout with Node 24, Playwright and Chromium, run the offline acceptance entry:

```bash
UNSEE_TEST_CHROMIUM=/usr/bin/chromium node --test tests/test_cloud_disk_capture.mjs
```

If the checkout has no Playwright package, install the fixture dependency with
`npm install --no-save --no-package-lock playwright@1.57.0`. The fixture
intercepts the platform URLs locally. It starts new browser workers and new
journal server processes against the same private directory and checks the
final 10,000 IDs, reply parent, prompt batches and author-last roster.

For the managed browser, put the existing selection request in `request.json`
on the **cloud computer**. Set the actual verified viewer handle, canonical
target, criteria, run ID, author option, protection list and optional
`maxComments`. Keep the same private state directory across restarts.

```bash
node cloud_agent_disk_host.mjs /workspace/unsee-state request.json
```

Leave this terminal process running. Its JSON output contains a private
loopback URL. Open that exact URL in a separate managed browser tab on the
same cloud computer. Load `cloud_agent_disk_bridge.js` alongside the usual
versioned managed workflow sources. With the documented browser handles for
the work, viewer and journal tabs, run in the browser tool's JS session:

```js
const capture = unseeOpenDiskCapture(tabs, journalTab, journalURL);
const result = await capture.next();
```

Run **one** `capture.next()` per browser-tool invocation. Retain `capture`
in that session. A `slice_paused` receipt includes the committed revision and
distinct count. On `restoring_checkpoint`, call again to finish copying the
next disk chunks; this phase does not read comments. A completed result has
`coverage` and the usual selection prompts. The disk service handles capture
only. Existing authorized execution can use `unseeOpenDiskCapture(tabs,
journalTab, journalURL, executionHost)` and pass `capture.host` to
`result.execute`; the existing execution host must use this run's journal.

The service binds only to 127.0.0.1. The normal UI form accepts one bounded
delta with its base revision; SQLite commits rows, parent links and audit
position in one transaction before returning a receipt. A lost acknowledgement
is resolved by reading the disk revision. The browser's cached copy can be
discarded. After a tool reset, recreate the capture object. After a service
restart reopen the newly printed private URL with the same directory and
request. To inspect just the disk-backed receipt from a second terminal:

```bash
node cloud_agent_disk_host.mjs /workspace/unsee-state request.json status
```

**Separate browser and terminal hosts.** If the managed browser cannot open
the cloud computer's loopback page, use the tool-result relay. It requires no
network connection between those hosts. Load the same JS helpers and create
`const relay = unseeOpenDiskRelay(tabs)` in the managed browser tool.

1. Run the `status` command above. Pass its JSON object to
   `await relay.next(receipt)` for one browser-tool invocation.
2. For `needs_disk_commit`, transfer only the returned `packet` as literal
   JSON on stdin to the command below. Use a structured stdin argument or a
   private JSON file; keep comment text out of shell command strings.
   Pass the successful command's JSON output to `relay.accept(receipt)`.
   Use that receipt on the next invocation. A pending packet is not a saved
   count. Repeating the identical commit after a lost acknowledgement is safe.
3. For `needs_disk_part`, run the second command below with the returned part
   and revision. Pass its entire JSON result to `relay.next(partResult)`.
   After memory loss, recreate the relay and start from disk `status`.
   If competing commits conflict, reload the disk receipt. Stop on a gate
   or changed evidence. Only a completed preparation exposes selection.

```bash
node cloud_agent_disk_host.mjs /workspace/unsee-state request.json commit < packet.json
node cloud_agent_disk_host.mjs /workspace/unsee-state request.json part PART REVISION
```

### Recovery in the Agent's cloud browser

Load `cloud_agent_comment_capture.js` for the live scan, and bind the
Playwright and scroll handles for the same tab with `unseeCloudWorkTab`.
Pass recovery options as the third argument to `unseePrepareSelection`:

- The same host used for execution must provide the durable journal at preparation. Its `scan-load` pins the previous source and author. The workflow sends `{snapshot,metrics}` on stdin to
  `node cloud_agent_batch.mjs STATE VIEWER scan-save RUN_ID`. It writes
  at every slice return and at completion/interruption, with the scan
  phase, sampled node count, pending reply control in the current window and elapsed time. `scan-load` reads the last retained
  checkpoint; partial snapshots never authorize writes.
- `replaceWorkTab(target, previous)` closes the failed Agent-owned tab
  and opens a new tab at the same source. The workflow makes at most one
  replacement. An evaluation timeout first gets one read-only retry in the existing
  tab. Each slice budgets 10 seconds of host time, 4 UI actions and 32 DOM samples.
  The scanner checks these budgets between browser operations. A single pending
  browser operation or journal write can extend the wall time. Set `sliceMs`
  (1–15,000) and `maxSliceActions` (1–8) on the recovery host to shorten a call.
  Direct scanner callers pass the returned snapshot as `options.resume`.
  The scanner compares checkpoint evidence at the saved DOM paths, including
  the row's own menu tooltip ID when it has no `data-comment-id`, its sender,
  body and parent. If the saved position is unavailable, the
  reader follows visible expand controls and scrolls, comparing the saved prefix
  in order. A final bounded pass checks the collected evidence before selection.
  Each sample visits up to 640 list elements and parses up to 32 rows, each limited
  to 1,024 child nodes, 256 owned elements and 5,000 returned body characters.
  Ambiguous ownership, changed evidence or a missing prefix stops preparation. The requested limit
  stays pinned to the original run ID.
- Provide `host.createProfileTab` to use a fresh profile tab per target.
  The workflow closes the previous profile tab and reloads the work tab
  once after the roster is durably frozen, freeing the expanded comment UI
  before starting writes. On a known browser transport failure before
  submission, it may open the same target once in a fresh tab.
- Re-enter with `unseeResumeSelectionBatch(tabs, request, host)` and the
  same journal/run ID. It never rebuilds the roster from new comments.
  After submission and before a confirmed outcome, only a fresh readback
  can advance the queue. It never issues a second confirmation for the
  same uncertain account. The work author stays last.

`cloud_agent_session.js` is also available for an Agent cloud session that
cannot bridge to the durable journal. Preserve its returned run object and
use fresh, sequential profile tabs. It can continue while that session is
alive only. Do not claim it can recover after losing the entire session.
