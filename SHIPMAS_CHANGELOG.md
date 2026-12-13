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
