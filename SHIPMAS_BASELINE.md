# Shipmas baseline (locked 2026-12-13)

Event start reference: 2026-12-12 11:00 Asia/Shanghai (2026-12-12 10:00 PT opening per Luma).
Baseline = everything in this repository before that point. It is prior work, not Shipmas output.

- Repository: le700/unsee (public), default branch `main`.
- Baseline head on main: 549f11c7068bdc11d08a0932e54c9f6f18cb6dd5
  ("docs: rebuild English README in a unified transparent visual system", 2026-12-05).
- Also pre-existing: branch `feat/durable-native-host` (cloud-browser JS + Node 24/SQLite path).

## What already existed before Shipmas
- Agent-driven Douyin comment screening: read main comments + nested replies in an
  already-logged-in cloud browser, semantic selection by the agent, dedupe by account,
  author/protected-account protection, frozen list, batch blocking with per-account
  status read-back (main = older Python CLI + Playwright path).
- README-reported real run (self-reported, not independently re-verified from raw logs):
  752 visible comments scanned, 17 matched accounts + author as explicitly requested,
  18/18 confirmed in effect. Offline fixture tests exist (TEST-RESULTS.txt, 29 tests).
- Known unfinished item disclosed in README: new crash-recovery path had not completed
  live acceptance.

## What did NOT exist before Shipmas
- No consumer web app: nothing a judge or external user could open without an agent,
  a Douyin login, or local setup. That gap is what the Shipmas build addresses.
