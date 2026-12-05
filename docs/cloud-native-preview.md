# Native hosted-browser JS preview

This branch adds a directly pasteable, read-only JS function. It does not use the earlier injected Python Page adapter, import an SDK, launch a browser, attach to CDP, inspect login state, send requests to private endpoints or perform account mutations.

## One hosted JS invocation

Use the authorized hosted browser to open the full target post first. The existing tab must be bound to the host's documented variable `tab`. Paste the complete contents of `cloud_native_preview.js` followed by the following expression into ONE invocation of the host's native JavaScript tool:

```js
await unseePreview(tab, {
  target: 'https://www.douyin.com/note/7714616625743310834',
  includeAuthor: false
})
```

If the host requires an explicit result-output method, use its documented method on the returned report, not a new browser bridge. No Node module loading or external Python process is needed in the hosted tool. The callable uses the host's `tab.playwright.evaluate(fn)` for DOM reads, `tab.playwright.locator(selector).click()` for at most one comment-open UI action, and standard host-side JS timers for up to 20 samples. The actual host must support these methods, serializable evaluation results, the `:visible` selector and host timers; if it does not, report the blocker without attempting alternate hidden capabilities. The tab is not navigated or closed by the adapter. A wrong target stops before clicking.

The request allows only target, includeAuthor (boolean, default false) and optional protectProfiles (full HTTPS Douyin profile URLs). Unknown fields, including execute, are rejected. No account-write path is implemented. The only locator action is opening a uniquely visible feed-comment-icon when the comment list is hidden. No reply pagination, scrolling, profile visits, block menu or confirmation clicks occur.

## Meaning of the report

- `commentCandidates` contains deduplicated observed account URLs, never the identified author or an explicitly protected profile.
- `authorCandidate` is separate and only present when selected and not protected; `authorStatus=deferred_coverage_unknown` means the author is NOT actionable, and would be last in a future separately authorized execution design. Author ambiguity or disappearance clears candidates.
- `scanStatus=observed_loaded` denotes a stable observed sample, not a complete scan. `complete=false`, `coverage=unknown_loaded_sample_only` and `executionAvailable=false` always remain in the report, even with a visible platform end marker.
- `pendingReplyControls`, `unresolvedRowsMax`, `rowsRemovedObserved`, `endMarkerObserved`, and `stopReason` describe the observed sample. Row keys without explicit IDs are heuristics and cannot prove that there was no virtualized node recycling.
- A changed target, platform/login guard, ambiguous root/opener, unidentified author, unresolved rows or unsettled loading produces an incomplete report. Observations are not an executable queue.
- `accountWrites=0` denotes no account mutation implemented by this source; `uiClicks` counts the successful comment-opening UI action, which is not a block. Keep reports containing profile URLs within the user's authorized context.

## Reproduction and evidence

```sh
node --test tests/test_native_preview.cjs
```

Node v22.16.0, 12/12 fake-driver tests passed locally. The first run exposed a stability counter continuing from the busy state; adding busy to the snapshot signature fixed it and all tests were rerun. The fake driver validates the orchestration and permitted locator, not the real hosted tool.

Optional synthetic DOM validation (developer test environment only, NOT the restricted babe Chrome environment):

```sh
python tests/check_native_preview_dom.py
```

Four checks passed locally with actual Chromium in an offline context and network requests aborted: hidden list/delayed rows/nested aliases/mentions/recommendations, disjoint lists, ambiguous commenter, ambiguous author. The Python harness is test-only and emulates the host JS methods; it is not part of the production invocation. No real profile was visited. The exact source and both test files were checked against the local tested Git blobs.

Babe's previously reported native hosted JS run read eight identifiable loaded comment accounts and performed zero account writes. That verifies batch native JS capability on the existing session, not the new adapter itself. The new source still needs read-only hosted invocation acceptance, including both author modes, actual supported method signatures and truthful coverage flags. Do not start a restricted independent browser or transfer the session.

## Separate legacy CI issue

Parent commit b897ef4bbd37c485b038ddcac1a34e304b6558de, run 47470419018: Ubuntu 83 tests passed (35.864s); Windows ran 83, 1 failure (80.986s). The Windows log for job 145517373088 shows test_delayed_nested_more_and_unrelated_controls missing fixture-a; fixture-author and fixture-b were observed. Root cause remains unconfirmed. No change to the Python scanner, that test or its original workflow is made here. The separate native JS workflow runs only the new Node fake-driver tests; its result cannot certify the old Windows Python regression.

## Live feedback patch: first-open and clipped loading tail

The previous real hosted run reported a failed first-open using the feed icon, followed by a loaded eight-account sample blocked by a plain loading label below the scrollable list viewport. This patch changes only those two behaviors. For notes, opening requires one recognized detail region containing the observed author and one exact visible comment-count label (ASCII or full-width parentheses around digits). The DOM-derived locator includes the exact label and visible constraint. Ambiguous or unsupported detail layouts stop; no global feed-icon fallback on notes. Once a list has been observed open, do not toggle it even if it temporarily disappears. Video opening behavior is unchanged.

Plain loading labels below a clipped scrollable list viewport, outside comment/reply rows, are counted separately as offscreenLoadingMarkers. Explicit aria-busy, progressbar and active loading text remain blocking. Reports include commentOpenMethod, activeLoadingMarkers, offscreenLoadingMarkers and activeLoadingNow. This is a geometry heuristic for the loaded sample only, not a statement that network loading or pagination is finished. complete and executionAvailable are always false; there are no scroll, pagination or write actions.

Local tests: Node fake-driver 16/16 (four added), offline Chromium synthetic DOM 10/10 (six added). The synthetic DOM harness emulates the hosted locator, so actual supported locator syntax and detail-region matching still require hosted read-only verification. The exact real detail container structure was not supplied in the feedback; if recognized detail selectors do not identify it, record note_detail_not_confirmed and obtain the actual DOM structure rather than broadening clicks indiscriminately. CI is the independent native JS workflow; legacy Windows Python fixture failure remains separate.

## Bounded native scan milestone

Retain the previously component-verified preview unchanged. Paste both cloud_native_preview.js and cloud_native_scan.js into the same authorized host JS invocation, then call:

```js
await unseeBoundedScan(tab, {
  target: 'https://www.douyin.com/note/7714616625743310834',
  includeAuthor: false
})
```

This invocation can open the comment list (using the existing preview) and expand scoped in-view reply controls via the supported locator. It performs no account mutations. It will stop with scroll_capability_unavailable if list scrolling becomes necessary and no supported host scroll callback has been supplied. Do not substitute evaluate mutations, hidden API calls, or a guessed browser method.

For a host that has documented and verified list scrolling, bind that capability once as the third argument `{scrollList: async spec => ...}`. The fixed callback contract receives the DOM-derived recognized list selector, current top/max scroll positions, viewport-verified x/y and positive deltaY (70% of list client height). It must perform a supported UI scroll inside that list only, using the host's own documented operation. The adapter re-reads the list to verify observed progress; it never trusts a success return alone. The current feedback established scroll movement but did not establish the exact supported method signature. No host-specific callback implementation is claimed or guessed here. A missing callback does not prevent scoped reply expansion.

Budget: 30 seconds checked between calls (includes initial preview; not a cancellation guarantee for an in-flight host call), at most 12 reply/scroll actions after preview, 80 additional snapshots, and 12 polling samples per action. Opening the comment panel is separately counted in uiClicks. One action at a time; after a reply click require a new observed row, after a scroll require movement or new observed rows, then require stability. Do not repeatedly click a stalled control. The script reads DOM only in evaluate; locator clicks and the explicitly provided UI callback are the only interaction routes. It restricts scrolling to a recognized list alias and visible hit-tested geometry. A missing or ambiguous list, risk prompt, changed author, conflicting explicit comment ID, unresolved row, unsettled loading or exhausted budget stops the run.

Report additions: baselineRows, addedRowObservations, removedRowObservations, observedCommentCandidates, initialObservedUnique, observedUnique (bounded snapshots, or initial count if no additional snapshot), replyClicks, scrolls, scanSamples, events and limits. Counts of row additions/removals are observed transitions, not globally unique comments. Fallback row keys are heuristic when no explicit comment ID exists. The author remains separately deferred and excluded from commenter candidates; protected profiles are excluded. Observing the end marker does not establish complete coverage. complete=false, executionAvailable=false, accountWrites=0 and coverage=unknown_bounded_observation are invariant. No inference from platform comment totals.

Local Node 22.16.0: 14 new fake-driver tests plus 16 existing preview tests, 30/30 passed. The new tests substitute snapshots and a simulated scroll driver; they do not prove actual browser scrolling or actual DOM selector compatibility. Real hosted component verification of the prior preview patch is separate from this new bounded scanner. The exact new source and tests were hash-verified. Run `node --test tests/test_native_preview.cjs tests/test_native_scan.cjs`. Independent JS CI is checked against the final commit. Legacy Windows Python issue remains untouched.

## CUA scroll binding and branch-local progress patch

The latest hosted component feedback established the CUA Tab method scroll([x,y], "down", 0.65). Paste the unchanged cloud_native_preview.js and updated cloud_native_scan.js into the same authorized JS invocation:

```js
await unseeCuaScan(tab, {
  target: 'https://www.douyin.com/note/7714616625743310834',
  includeAuthor: false
})
```

Here tab is the existing host-owned Tab exposing playwright and the verified CUA scroll method. If the host exposes its CUA Tab handle separately, pass that already-confirmed handle as the third argument (unseeCuaScan(tab, request, cuaTab)); it must control the same tab. The adapter binds precisely cuaTab.scroll([spec.x,spec.y], 'down', 0.65), preserving its receiver. No guessed method names, automatic attachment, or DOM scroll mutation. Missing scroll capability retains the existing safe stop. The supplied coordinates are the current clipped, hit-tested list viewport point. The default operation budget and read-only restrictions are unchanged.

The new progress criteria require settled evidence:
- Scroll position decrease is recorded as scrollResetsObserved and per-action scrollResets. A rollback plus settled new rows can continue, and a transient rollback followed by verified forward movement can continue. A reset alone, or transient progress that vanishes, stops with scroll_reset_without_confirmed_progress.
- Reply rows are associated with the nearest replyContainer's owning comment, whose key must be uniquely identifiable before and after clicking. branchAddedRows counts new row-key multiplicities in that specific branch. A new branch member can confirm progress even if total rows and deduped accounts are unchanged. Unrelated list changes or another branch cannot confirm the action. Ambiguous or missing owner stops with reply_owner_unconfirmed; no branch progress stops with reply_no_progress.
- Fallback row keys remain heuristics; they now exclude only controls and reply containers belonging to the row itself, not the enclosing branch. A reply moving into a branch should not spuriously change its key. Explicit comment ID identity guards are retained.

Local Node 22.16.0: 36/36 fake-driver regression tests passed (6 added). Optional local offline Chromium fixture, python tests/check_native_scan_branch_dom.py, passed both cases using the production DOM reader and a synthetic locator: a new branch member with unchanged global rows/accounts, and a new unrelated row that does not validate expansion. The first DOM check identified an erroneous global key change on moving a reply; correcting row-local text extraction and rerunning both suites resolved it. These are synthetic tests only. The user-provided CUA and reply evidence is separate real-host component validation, not end-to-end verification of this commit. No account actions were performed. Independent CI runs Node tests, not the optional Chromium script. complete=false, executionAvailable=false, accountWrites=0 and coverage=unknown_bounded_observation remain invariant.

## Same-path foreign modal identity guard

The reported real-page example kept the original /note/ path while displaying another work via modal_id. Both preview and bounded scan now require the canonical path match and either no modal_id or exactly one modal_id equal to the target path's work ID. Different, empty or duplicate modal_id values (including repeated identical values) stop as modal_id_mismatch. The preview checks the requested URL before DOM access, and both stages check each actual location.href snapshot before consuming rows or deciding the next UI action. Ordinary tracking query parameters remain supported. A matching ID is not proof of total page identity; the existing author and list guards remain required.

On modal mismatch, the author and candidate lists are invalidated, no further UI action is issued, and no automatic modal dismissal or navigation occurs. The host may explicitly open the clean target URL and start a new read-only scan. Like all sampled guards, this detects the mismatch when observed; it is not an atomic browser transaction preventing a UI change between sampling and interaction. No write route is added.

Local Node 22.16.0: 42/42 passed (6 added). Tests cover foreign modal at request, initial preview, later preview, initial bounded sample, later sample and after a reply/scroll; matching modal and benign query compatibility; empty/duplicate modal rejection. Real hosted end-to-end verification remains outstanding.

## Reply locator and transient empty-row patch

Hosted feedback on 35e4327 found that the actual CSS path matched one reply button but the host's appended :text-is(...):visible matched none. The bounded scanner now uses plain CSS only for reply actions. Before the action it requires unique root, owner and button paths, the exact allowed label, matching owner key, containment in the recognized comment list and a clipped viewport point whose elementFromPoint hit belongs to that button. It reads a fresh snapshot immediately before clicking and repeats the URL/modal, author, list, owner, label and hit guards. Any changed or unverified target stops; it does not globally search or blindly retry. The new action baseline is taken after the preflight so changes before clicking cannot be credited as action progress. Preview comment-panel opening is unchanged.

Default reply execution uses the verified plain CSS locator. If the host has a separately documented native coordinate-click method, bind it explicitly as the fourth argument of unseeCuaScan(tab, request, cuaTab, clickReply), where clickReply is an async function receiving the freshly verified spec with x, y, selector, scope, ownerCss, ownerKey and label. It must operate on the same tab. The exact coordinate-click signature was not supplied, so no specific host method is guessed. The scanner never retries a failed locator as a coordinate click. The sampled guard is not atomic with the subsequent UI action.

An account row is temporarily waitable only when its extracted URL list is empty and it has explicit loading evidence from that row, its owning reply container or aria-busy on the recognized list. Ambiguous/noncanonical links, or an empty row without such evidence, stop immediately. Pending loading rows prevent stability and further actions; when loading evidence disappears while the row is still empty, or the per-action polling budget expires with unresolved rows, stop. A row that resolves may contribute a candidate and branch progress. No inferred account identity, no additional waiting budget, no coverage claim. unresolvedRowsMax remains the historical maximum including transient empty rows; transientEmptyRowsMax, unresolvedRowsCurrent and pendingLoadingRowsCurrent distinguish the temporary condition from current unresolved rows. The earlier preview stage is unchanged and may still conservatively stop on unresolved initial rows.

Local validation: six new Node fake-driver tests passed; the updated optional offline Chromium script tests/check_native_scan_branch_dom.py passed all four checks (including an actual synthetic loading placeholder resolving and an empty row without loading evidence stopping). Independent CI includes the six new tests plus the previous 42, with the older scan test driver adapted for the new replySpec structure. Real hosted end-to-end verification remains pending. The source remains read-only: no account mutations, no new external interfaces, complete=false and executionAvailable=false. Main was not changed.

## Multi-account reply identity patch

For both DOM readers, only visible links whose nearest comment-item is the current row are considered; recommendation descendants are excluded. If known username aliases resolve to conflicting accounts, or disagree with a qualified avatar, the row stays unresolved. Multiple qualified avatar anchors are ambiguous even when they refer to the same account. When there is no known username and multiple distinct account links, accept only a unique row-owned .comment-item-avatar profile anchor containing a visible image, corroborated by a separate visible non-avatar text link with the same canonical Douyin profile. Query aliases are normalized. The other linked account is not added from that row. No ordering inference, cross-row avatar borrowing or display-name inference. Existing unambiguous single-account and known username paths remain supported. A conflict with present links cannot be treated as an empty loading placeholder.

Local offline Chromium 144.0.7559.96 / Playwright 1.57.0: all 12 synthetic DOM cases passed against both production readers (24 checks), including reversed link order, no avatar, distinct and duplicate avatar anchors, conflicting known username aliases, missing text corroboration, external/recommendation/outside-row mentions, nested ownership and compatibility. The bounded-reader harness injects an independent synthetic initial report so negative cases exercise both actual readers, even when preview correctly refuses them. The new dedicated CI job runs the same synthetic script. No real hosted browser or account action was executed. Real hosted end-to-end verification remains pending. The invocation and read-only invariants are unchanged.
