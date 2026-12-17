# Unsee — Merry Shipmas web version (branch `shipmas`)

**Try it (no login, nothing uploaded):**
https://rawcdn.githack.com/le700/unsee/shipmas/docs/index.html
(one-click external-content notice first; backup with no notice:
https://htmlpreview.github.io/?https://raw.githubusercontent.com/le700/unsee/shipmas/docs/index.html )

> **Which Unsee is this?** This branch is the **new public web version** built
> during Merry Shipmas (2026-12-12–19) by Muse × GPT collaboration: paste or
> import comments, filter by local rules, review matched evidence, confirm a
> deduplicated nickname list yourself. Bilingual, no login, no scraping, no
> automatic blocking.
>
> The **pre-event prototype** (2026-12-04/05, agent-driven Douyin comment
> screening and batch blocking, Python CLI + Playwright) lives on `main` and
> is prior work, disclosed in `SHIPMAS_BASELINE.md` — it is not presented as
> Shipmas output. Full branch guide: `README_SHIPMAS.md`. Submission copy:
> `SUBMISSION_DRAFT.md`. AI/prior-work disclosure: `AI_DISCLOSURE.md`.
> Dated new work: `SHIPMAS_CHANGELOG.md`. Tests: `node tests/test_web.js`.

## Honest limits
- The classifier is a transparent local rule engine; no AI semantic detection
  is claimed. Quotation/irony routing is limited keyword heuristics.
- Hits are **not** auto-listed: you confirm each nickname (or use the explicit
  bulk-add), the creator nickname you enter is protected, dedupe is by
  nickname (not unique account ID), and comments without a nickname never
  enter the list.
- A static page cannot read a Douyin/TikTok comment section from a link; it
  says so instead of pretending. Whether and how to block inside the
  platform stays your decision. Sample data is fictional.
