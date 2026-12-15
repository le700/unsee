# Submission draft — Unsee (Open build) — draft 2026-12-14, updated 2026-12-15, finalise 2026-12-17/18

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
Honest status lives in USER_EVIDENCE.md (zero as of 2026-12-15; recruitment pack
ready in RECRUITMENT.md, posting pending an authorised account). Peer feedback:
PEER_FEEDBACK.md (event-app login/onboarding done 2026-12-14, Open build locked,
project in DRAFT; feedback exchange is the hard gate before Submit).
Demo narration + recording checklist: DEMO_SCRIPT.md. Branch overview:
README_SHIPMAS.md.

## Demo video outline (≤ 90 s, fictional sample only)
1. Problem in one line over a fictional flooded comment list (5 s).
2. Open live link → "Try the sample" (10 s).
3. Hits with evidence; quoted insult routed to review, not listed (25 s).
4. Toggle one decision; author protected; deduped list (20 s).
5. Export CSV with evidence; local-only / no-scraping boundary line (15 s).
6. Disclosure end card: prototype origin + Muse × GPT + repo (10 s).
