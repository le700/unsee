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

## 2026-12-16
- `node tests/test_web.js` — ALL TESTS PASS (sample flow unchanged).
- Live Demo URL fetched and confirmed serving the current branch version
  (anonymous feedback section present), not raw source.
- Demo video frames generated from classifier output on the English sample:
  8 comments / 4 matches / 1 review / 3 deduped accounts — matches the tool.

## 2026-12-17 (candidate final)
- `node tests/test_web.js` — ALL TESTS PASS (sample flow unchanged:
  keep, match, keep, match, review, match, match, keep; confirmed list
  3 deduped accounts with author protection).
- Demo video file verified: H.264, 1280x720, 76.0 s; poster present.
- GPT-review fixes verified by new assertions: unknown-identity comments
  excluded from buildList, CSV formula-injection cells prefixed, escapeHtml
  on custom-keyword evidence. Default decision is now unconfirmed for hits
  (UI behaviour; sample statuses unchanged).
