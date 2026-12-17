# Submission copy — Unsee (Open build) — candidate final 2026-12-17 (builder reviews & submits 2026-12-18 evening)

## What it is / who it is for
Unsee helps people who read or moderate comment sections decide who to block —
with evidence, not vibes. Paste comments, import CSV/JSON, or try the built-in
fictional sample; pick categories (personal attacks / harassment & baiting /
discrimination & hate / ads & spam / custom keywords); every hit names the exact
matched term; quoted/ironic/uncertain cases go to human review and are never
auto-listed; the creator is protected by default; you confirm each account and
export a deduped list (copy names or CSV with evidence). Everything runs locally
in the browser: no login, no upload, no storage, no scraping, no auto-blocking —
whether and how to block inside the platform stays the user's decision.

Live link: https://rawcdn.githack.com/le700/unsee/shipmas/docs/index.html
(GitHub Pages not yet enabled. The earlier statically.io link served raw HTML
source — caught by two peer reviewers 2026-12-15; index.html is now a single
self-contained file served via a text/html CDN. Swap in
https://le700.github.io/unsee/ if Pages is enabled and verified.)

## How far it moved this week (progress)
- Starting point (disclosed): pre-event prototype, 2026-12-04/05 — agent-driven
  Douyin comment screening and batch blocking (Python CLI + Playwright on `main`,
  cloud-browser JS variant). No zero-barrier consumer web app existed.
  See SHIPMAS_BASELINE.md for the exact baseline commit and unverified claims.
- New during Merry Shipmas (2026-12-12–19), on branch `shipmas`: the entire
  public Web version in `docs/` (bilingual, mobile, no-login), the local
  explainable rule engine with per-hit evidence and human-review routing,
  paste/CSV/JSON import, author protection + dedupe + evidence export,
  anonymous local feedback-summary builder, automated tests
  (`tests/test_web.js`), and the evidence files in this branch.
  See SHIPMAS_CHANGELOG.md (dated) and TEST_REPORT.md.

## Disclosure
Prior work, tools, licences and AI involvement: AI_DISCLOSURE.md and
SHIPMAS_BASELINE.md. The web version was built by Muse × GPT collaboration
during the event; the classifier is a transparent local rule engine — no AI
semantic detection is claimed. Sample data is fictional; no real commenter data
is shown anywhere.

## External users
Honest status lives in USER_EVIDENCE.md (zero as of 2026-12-17; recruitment pack
ready in RECRUITMENT.md, posting pending an authorised account). Peer feedback:
PEER_FEEDBACK.md (event-app login/onboarding done 2026-12-14, Open build locked,
project in DRAFT; feedback exchange is the hard gate before Submit).
Demo narration + recording checklist: DEMO_SCRIPT.md. Captioned demo video (76 s, fictional sample) built 2026-12-16 and packaged with the submission materials. Branch overview:
README_SHIPMAS.md.

## Demo video outline (≤ 90 s, fictional sample only)
1. Problem in one line over a fictional flooded comment list (5 s).
2. Open live link → "Try the sample" (10 s).
3. Hits with evidence; quoted insult routed to review, not listed (25 s).
4. Toggle one decision; author protected; deduped list (20 s).
5. Export CSV with evidence; local-only / no-scraping boundary line (15 s).
6. Disclosure end card: prototype origin + Muse × GPT + repo (10 s).

## Paste-ready fields (candidate final, 2026-12-17)
- Live link: https://rawcdn.githack.com/le700/unsee/shipmas/docs/index.html
- Repo / branch: https://github.com/le700/unsee/tree/shipmas (README_SHIPMAS.md)
- What did you build? (166 chars, GPT-locked 2026-12-17): Paste or import
  comments, filter by local rules, review matched evidence and export a
  deduplicated nickname list. Bilingual, no login, scraping or automatic
  blocking.
- Your task for testers (214 chars): Tap Try the sample (or paste your own
  comments), pick categories, check the evidence on each hit and the one routed
  to human review, confirm accounts, then copy the list or download the CSV.
  Tell us what it missed.
- What Feedback taught you (backup text; app field already filled 2026-12-16,
  do not overwrite blindly): Two peer reviews said the demo link opened raw
  HTML instead of the tool. They were right: the CDN served the file as text.
  I rebuilt the page as one self-contained file, moved to a host that serves
  it as a web page, re-tested both language samples end to end, and shipped v1
  linked to that review. Lesson: verify the exact link testers get, not just
  the file.
- Prior work / AI disclosure (short): Unsee began 2026-12-04/05 as an
  agent-driven Douyin screening/blocking prototype (disclosed baseline in
  SHIPMAS_BASELINE.md). The public web version on branch `shipmas` was built
  during Merry Shipmas by Muse x GPT collaboration; the classifier is a
  transparent local rule engine, no AI semantic detection claimed, sample
  data fictional. Full detail: AI_DISCLOSURE.md.
- External users (honest): none yet as of 2026-12-17; recruitment pack ready
  (RECRUITMENT.md), posting pending an authorised account. Peer feedback:
  received 2/2, fix shipped 1/1, given reviews still 0/2 — the remaining
  Submit gate (see PEER_FEEDBACK.md).
- Demo video: captioned walkthrough (fictional English sample); script in
  DEMO_SCRIPT.md. The app's optional video field caps at 60 s, so a <=60 s
  cut is the one to link there (the 76 s master stays in the package).
- Progress evidence: baseline commit 549f11c7068bdc11d08a0932e54c9f6f18cb6dd5
  (2026-12-05, on main) vs this branch:
  https://github.com/le700/unsee/compare/549f11c7068bdc11d08a0932e54c9f6f18cb6dd5...shipmas
- Honest limits: quotation/irony routing is limited keyword heuristics, not
  semantic judgment; dedupe is by nickname, not unique account ID; comments
  without a nickname never enter the list; creator protection depends on
  entering the creator nickname correctly; hits are not auto-listed — the
  user confirms each nickname (bulk-add is an explicit action).
