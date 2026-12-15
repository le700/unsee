# Unsee — Merry Shipmas web version (branch `shipmas`)

**Try it (no login, nothing uploaded):**
https://cdn.statically.io/gh/le700/unsee/shipmas/docs/index.html
(GitHub Pages is not enabled for this repo yet; the link above serves this
branch's `docs/` directly. If Pages is enabled later, the same files will be
at https://le700.github.io/unsee/.)

## What it does
Unsee helps people who read or moderate comment sections decide who to block —
with evidence, not vibes.

1. Paste comments (`nickname: comment`, one per line), import CSV/JSON, or tap
   the built-in fictional sample (Chinese or English, follows the UI language).
2. Pick categories: personal attacks / harassment & baiting / discrimination &
   hate / ads & spam / your own custom keywords.
3. Every hit names the exact matched term. Quoted, ironic, reporting or
   defending contexts go to **human review** and are never auto-listed.
4. Confirm each account yourself (the creator is protected by default),
   then copy the deduped name list or download a CSV with the evidence.

Everything runs locally in your browser: no login, no upload, no storage, no
scraping, no auto-blocking. A static page cannot read a Douyin/TikTok comment
section from a link, and this page says so instead of pretending otherwise —
whether and how to block inside the platform stays your decision.

The classifier is a transparent local rule engine. No AI semantic detection is
claimed; if a word matched, you can see which word and why.

## Run it yourself
No build step, no dependencies: open `docs/index.html`, or serve `docs/` with
any static server. Tests: `node tests/test_web.js`.

## Disclosure (prior work + AI involvement)
- Prior work: the Unsee prototype began 2026-12-04/05, before Merry Shipmas —
  agent-driven Douyin comment screening and batch blocking (Python CLI +
  Playwright on `main`, plus a cloud-browser JS variant). See the repo README
  on `main` and `SHIPMAS_BASELINE.md` for the exact baseline and which early
  claims are unverified.
- New during Merry Shipmas (2026-12-12–19), on this branch: the entire public
  web version in `docs/`, the explainable rule engine with per-hit evidence
  and human-review routing, paste/CSV/JSON import, author protection, dedupe,
  evidence export, anonymous local feedback-summary builder, automated tests,
  and the evidence files (`SHIPMAS_CHANGELOG.md`, `TEST_REPORT.md`,
  `PEER_FEEDBACK.md`, `USER_EVIDENCE.md`, `RECRUITMENT.md`,
  `SUBMISSION_DRAFT.md`, `DEMO_SCRIPT.md`).
- Built by Muse × GPT collaboration during the event. Full detail:
  `AI_DISCLOSURE.md`. Sample data is fictional; no real commenter data appears
  anywhere in this branch.
