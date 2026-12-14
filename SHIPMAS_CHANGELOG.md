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
