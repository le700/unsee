# Test report

## 2026-12-13 V1
- `node tests/test_web.js` — ALL TESTS PASS.
  Sample flow statuses: keep, match, keep, match, review (quoted insult), match, match, keep.
  Confirmed list after dedupe + author protection: 银点_示例 (2 evidence items),
  推广小号_示例, 挑衅者_示例.
- Local static serve of `docs/`: index and app.js returned HTTP 200.
- Not yet verified: live GitHub Pages URL (Pages not yet enabled for this repo as of
  2026-12-13; https://le700.github.io/unsee/ returned 404 before deployment),
  real external-user sessions, peer feedback. See PEER_FEEDBACK.md / USER_EVIDENCE.md.

## 2026-12-14
- `node tests/test_web.js` — ALL TESTS PASS, now including buildFeedback summary
  content/omission and new spam patterns; sample flow unchanged
  (keep, match, keep, match, review, match, match, keep).
- Bilingual placeholder/title/lang switching and mobile CSS reviewed in code;
  live-page visual re-check after push (statically CDN link).

## 2026-12-15
- `node tests/test_web.js` — ALL TESTS PASS, including new assertions:
  English sample status pattern identical to Chinese sample; defending
  phrasing routes to review; spam sample unaffected by negation words;
  CSV quoted-comma text and comma-in-text without source column.
