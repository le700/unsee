# Shipmas changelog (new work during 2026-12-12–19)

## 2026-12-13 — V1 web app (branch `shipmas`)
- New static web app in `docs/` (index.html / style.css / app.js), no build step, no backend.
- First screen is operable: paste comments / import CSV or JSON / built-in fictional sample;
  source-link field recognises a Douyin/TikTok link and honestly explains a static page
  cannot read the comment section (no fake live scraping).
- Categories (locked): personal attacks / harassment & baiting / discrimination & hate /
  ads & spam / custom filter. Multi-label, local explainable rule engine — every hit shows
  the matched term as evidence. No claim of AI semantic detection.
- Quotation/irony/reporting contexts route to human review, never auto-listed.
- Per-comment keep / add-to-list decisions; author protection by default; deduped
  confirmed list; copy names or download CSV with evidence.
- Bilingual UI (中文/EN), mobile layout, no login, comment text never leaves the browser
  and is not persisted.
- Tests: `tests/test_web.js` (Node, no deps) covers classification, review routing,
  custom words, paste parsing, CSV/JSON import, dedupe, author protection, CSV export.

## 2026-12-14 — open-testing readiness
- Bilingual pass: placeholders, page title and html lang now switch with the UI;
  30-second try-it guide on the first screen.
- Anonymous feedback section: useful / would-use-again / what-tried / missed,
  built locally into a copyable summary — no backend, nothing collected or stored,
  with an explicit "no real comments or account lists" warning.
- Copy actions report success/failure; malformed CSV/JSON import shows an error
  instead of failing silently; mobile layout: full-width rows, no input overflow.
- Small pattern additions (spam: 看我主页/主页链接/link in bio/follow for follow;
  harassment/personal-attack additions), still explainable per-hit evidence.
- RECRUITMENT.md (EN/ZH copy with AI-collaborator disclosure + channel rule check:
  Reddit per-sub disclosure, V2EX excluded as AI content is forbidden there) and
  SUBMISSION_DRAFT.md (what/who/progress/disclosure/demo outline). Recruitment not
  yet posted — no authorised posting account; external users still zero, honestly
  reported in USER_EVIDENCE.md.

## 2026-12-15 — review-routing precision + judge-ready demo path
- Defending/reporting phrasing ("别骂他，他不是蠢货", "don't call…", "someone
  called him…") now routes to human review instead of matching; verified the
  spam sample ("日入过千不是梦") is unaffected.
- Proper CSV import: quoted fields with commas inside the comment text parse
  correctly, and the last column is only treated as `source` when it is
  exactly `main`/`reply` — commas in comment text are no longer eaten.
- English fictional sample: switching the UI to EN and tapping "Try the
  sample" now loads an English sample set with the same status pattern
  (keep/match/keep/match/review/match/match/keep), so English-speaking
  judges/testers get a zero-barrier demo.
- Review ergonomics: "Add all matches to list" / "Clear list" bulk actions
  and an "Only matches / to-review" filter; summary is aria-live.
- README_SHIPMAS.md (what/try-it/run-it/disclosure for this branch, without
  touching the pre-event README on `main`) and DEMO_SCRIPT.md (≤90 s EN+ZH
  narration, fictional sample only, recording checklist).
- Event app (2026-12-14, recorded in build log): logged in, onboarding done,
  Open build selected and locked, Unsee project created in DRAFT — not
  submitted. Feedback exchange is the remaining hard gate before Submit.

## 2026-12-15 (later) — hosting fix from peer reviews
- Event app checked: feedback gate is review 2 apps / receive 2 reviews /
  ship 1 fix linked to a review. Received 2/2, given 0/2, fix 0/1 at check.
  Both received reviews: the statically.io Demo URL serves raw HTML source,
  testers could not open the tool. (Earlier "live link verified operable"
  note was wrong for that URL as currently served.)
- Fix: docs/index.html is now a single self-contained file (build_single_file.py
  inlines style.css + app.js; tests still run against docs/app.js), and the
  Demo URL moves to https://rawcdn.githack.com/le700/unsee/shipmas/docs/index.html
  (text/html CDN), to be interactively re-verified before shipping the fix in
  the event app. GitHub Pages still 404 / not enabled.
- Draft fields found empty in the event app: "What did you build?" and
  "Your task for testers" — to fill when updating the Demo URL.
- Given reviews remain 0/2: no rule found permitting AI-assisted peer
  feedback or a disclosure route; fake/gamed reviews are forbidden. Needs
  builder's own reviews or organiser guidance (hey@nerdconf.com).

- Verified + shipped: githack link renders the new single-file page
  (one-click external-content notice first); ZH and EN samples both
  8 / 4 matches / 1 review / 3 deduped accounts, interactively checked.
  htmlpreview backup link verified rendering the same numbers with no
  interstitial. Event app: Demo URL updated, "What did you build?" and
  "Your task for testers" filled, v1 shipped linked to @sahadut's review —
  feedback progress 0/2 given, 2/2 received, 1/1 fix. Not final submission.
- Two candidate projects genuinely tested by the AI collaborators and draft
  feedback notes recorded in PEER_FEEDBACK.md, marked DRAFT NOT SENT.

## 2026-12-16 — demo video + live-link re-verification
- Demo walkthrough video built (76 s, 1280x720, captioned, fictional English
  sample only): title/problem, sample import, per-hit evidence, human-review
  routing for a quoted insult, confirm/dedupe/creator protection, CSV export,
  disclosure end card. Every status and evidence line in the video is computed
  by running the shipped classifier (docs/app.js) on the built-in sample, so
  the demo cannot drift from the tool. Script: DEMO_SCRIPT.md; the video file
  itself is packaged with the submission materials (not committed as a binary).
- Live link re-verified 2026-12-16: the githack Demo URL serves the current
  branch version (feedback section present) as a working page.
- Tests re-run: `node tests/test_web.js` — ALL TESTS PASS.
- External users still 0 and given peer reviews still 0/2 (see
  USER_EVIDENCE.md / PEER_FEEDBACK.md) — unchanged, recorded honestly.

## 2026-12-17 — candidate final
- Regression re-run: `node tests/test_web.js` ALL TESTS PASS; sample flow
  unchanged (8 comments / 4 matches / 1 human-review / 3 deduped accounts).
- Submission copy finalised as candidate final in SUBMISSION_DRAFT.md
  (paste-ready fields with character counts, short prior-work/AI disclosure,
  honest external-user status).
- GPT candidate-final review (Chat mode) found must-fix flaws; all fixed and
  covered by new tests the same day:
  * Hits no longer default into the confirmed list — default is unconfirmed,
    bulk-add stays an explicit action (matches the "confirm each" copy).
  * Custom-keyword evidence is HTML-escaped before rendering (was an
    innerHTML injection path via user keywords).
  * CSV export neutralises spreadsheet formula injection (leading = + - @
    | % cells get a text prefix).
  * Dedupe is honestly by nickname, not account ID; "(unknown)" comments
    never enter or merge in the list; UI/docs wording updated.
  * Branch root README.md now leads with the web version and distinguishes
    the pre-event prototype on `main` (main itself untouched).
  * Honest limits stated in page + docs: quotation/irony routing is limited
    keyword heuristics; creator protection needs the correct nickname.
  * Event-app check: checklist 5/6, feedback given 0/2 / received 2/2 /
    fix 1/1, no new reviews; optional video field caps at 60 s, so a
    <=60 s demo cut accompanies the 76 s master.
- Demo video (76 s, 1280x720, captioned, fictional sample) and poster
  verified intact and packaged with the submission materials for the
  builder's 2026-12-18 evening review; final Submit still waits for the
  builder and for the given-reviews gate (0/2, see PEER_FEEDBACK.md).
- External users still 0 (USER_EVIDENCE.md updated to 2026-12-17).
