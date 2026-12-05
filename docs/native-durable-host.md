# Dedicated browser runner (not live-accepted)

This branch provides an opt-in host for the existing executor. It starts its own normal
headed Playwright Chromium profile and does not assume access to any preexisting cloud
browser session. A human signs in interactively; no cookies or credentials are imported.
The runner stops unless the normal self-profile route redirects to the prior known
account's exact canonical profile URL. This condition still requires live validation.
Do not use the paused post, queued posts, or unrelated third-party accounts as test data.

Requirements: Node.js 24, the Playwright npm package, and Playwright Chromium installed.
Use a dedicated new local state directory, not a synced or shared filesystem. The
directory includes a browser profile and a SQLite journal and must be kept private.
The runner serializes processes using one exclusive SQLite lock per state directory
and commits each checkpoint in a separate SQLite database with synchronous FULL.
The OS releases the lock on process exit; the intent record remains durable. Do not
reset the state or change the run ID to retry an uncertain block.

```bash
node cloud_native_host.mjs sign-in --state PATH --viewer CANONICAL_YOUR_PROFILE_URL
node cloud_native_host.mjs execute --state PATH --viewer CANONICAL_YOUR_PROFILE_URL --target AUTHORIZED_CANONICAL_POST_URL --run UNIQUE_ID
node cloud_native_host.mjs resume --state PATH --viewer CANONICAL_YOUR_PROFILE_URL --target AUTHORIZED_CANONICAL_POST_URL --run UNIQUE_ID
```

Pass `--include-author` only with explicit scope; keep arguments identical on resume.
The target and viewer must be clean canonical URLs. Do not use a short link or a modal
URL as identity proof. Reports can contain profile URLs and are local/private.
A nonzero result, no complete scan, or a missing visible readback is not success.

Offline regression: `node --test tests/test_native_host.mjs`. The test-only browser
intercepts every request, uses synthetic viewer and comment profiles, and does not access
a real platform account. It covers an OS-released exclusive lock, durable crash intent,
a block with unknown readback followed by resume with no duplicate click, author last,
and correct handling of already-blocked accounts. Good offline results do not validate
the live layout, login or durability of any managed cloud-browser integration.
