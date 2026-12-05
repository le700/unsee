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
