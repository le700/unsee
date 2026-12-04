# Windows-first local Runner (preview 0.1)

This Runner exposes only four fixed operations: doctor, fixture-scan, scan, report. It is a local process, not a server or remote control adapter. It does not use CDP, inspect/export cookies or passwords, accept shell commands, open a listener, or provide a block operation. The original unsee.py CLI remains in the repository for compatibility; it is not exposed through Runner.

## Windows startup (PowerShell)

On a user-controlled Windows PC with Python 3.12+ and Git installed, open PowerShell in the checked-out repository at the fourth-round commit. Use the venv interpreter directly; no activation or execution policy changes are needed.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m playwright install chromium
.\.venv\Scripts\python.exe runner.py doctor
.\.venv\Scripts\python.exe runner.py fixture-scan
```

If Python 3.12 is not installed, substitute your supported installed version (e.g. py -3.13). Doctor checks installation, not launch or login. Fixture-scan actually launches an offline, temporary Chromium context; it never accesses Douyin. Expected summary: mode fixture, author_verified true, observed_unique 4, protected_skipped 2, observed_eligible 2, reply_clicks 1, scan_status observed_end, execution_available false.

For complete local regression:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

## Fixed stdio interface

Start one local process per request. Send exactly one UTF-8 JSON line (max 16,384 bytes including newline), read exactly one JSON response on stdout, then the process exits. No background server, no localhost/public port, no MCP or remote bridge is installed.

```powershell
'{"op":"doctor","args":{}}' | .\.venv\Scripts\python.exe runner.py stdio
'{"op":"fixture-scan","args":{}}' | .\.venv\Scripts\python.exe runner.py stdio
```

The exact request shape is {"op": operation, "args": object}. Only the following keys and types are accepted:

| Operation | Allowed arguments |
|---|---|
| doctor | empty object |
| fixture-scan | empty object |
| scan | url (full HTTPS Douyin /note/ or /video/ URL), expected_author (full HTTPS Douyin /user/ URL), optional protect_profiles (array of at most 100 canonical profile URLs), optional timeout_s (integer 10–300, default 120) |
| report | id (32 lowercase hexadecimal characters returned by scan) |

Unknown operation/field, duplicate JSON key, malformed JSON, oversized line, arbitrary paths, and external target origins are rejected. Report is summary-only; the caller cannot specify a file path. Example: replace REPORT_ID with a returned ID:

```powershell
.\.venv\Scripts\python.exe runner.py report REPORT_ID
```

An accepted request returns {"ok":true,"result":{...}}. Incomplete scans also return a report but exit 2 and include scan_status incomplete; invalid or failed requests return {"ok":false,"error":"fixed_error_code"} and exit 2. Success with observed_end exits 0. Doctor/fixture results do not establish real login or live-page compatibility. Diagnostics omit raw exceptions to reduce accidental local path or account disclosure. A browser startup failure may therefore appear as operation_failed.

## Native login and read-only live acceptance (not yet performed)

Only perform these steps on a user-controlled online Windows PC (not the restricted babe cloud browser, not CI). Close any Runner/browser instance using this profile first. Use the existing native-login command manually; login is intentionally NOT a stdio operation.

```powershell
$profile = Join-Path $env:LOCALAPPDATA 'UnseeRunner\browser'
.\.venv\Scripts\python.exe unsee.py --profile "$profile" login
```

Complete login directly in the opened browser yourself, then follow the terminal prompt. The browser stores its own local profile; do not send, copy, inspect or export session files. Runner will use this exact profile. Profile directory existence is not a login check; an expired session or unsupported page may stop a scan. Linux default is ~/.unsee-runner/browser.

Independently verify the exact author profile URL in the browser, and set the variables below to the chosen post and that verified profile. Do not substitute a guessed identity. Then run only the read-only scan:

```powershell
$post = 'https://www.douyin.com/note/7714616625743310834'
$author = 'REPLACE_WITH_VERIFIED_FULL_AUTHOR_PROFILE_URL'
.\.venv\Scripts\python.exe runner.py scan "$post" --expected-author "$author" --protect-profile "$author"
```

Repeat --protect-profile for additional accounts. Expected author is required; the observed author must match exactly and the author is always excluded, even if present in comments/replies. On missing or mismatched author, eligible profiles are empty. An incomplete scan can report observations but cannot execute anything. Runner performs no block actions, even when the scan succeeds.

On Windows, reports are local JSON files under %LOCALAPPDATA%\UnseeRunner\reports; on Linux they are under ~/.unsee-runner/reports. Stdio and report return summary counts only. The local file contains the observed and expected author URLs, protected URLs and observed eligible URLs, not credentials. This relies on the current user's OS directory permissions; it is not an encrypted vault. Keep reports on the user's PC; do not commit or upload them. CI explicitly refuses live scans and publishes no report artifacts.

The acceptance gate is: fixture plus full offline regression passes on Windows; native browser startup/login works on the actual user's PC; real read-only scan returns author_verified true, both protections hold, observed coverage/stop reason are honest, and no real account action occurs. observed_end is not proof of all comments. The observed end text from the real page is supplementary evidence, not a full-coverage guarantee. This Runner does not change the third-round scanner.

## Remote invocation status

An Agent with a supported local command execution interface on the user's PC could launch the fixed stdio executable; the Agent still needs separate, authorized access to that local execution environment. No such interface has been verified for babe. No remote tunnel, arbitrary shell, cloud profile transfer or CDP workaround is included. The user's offline Windows PC and inaccessible cloud session remain live-test blockers.

## Test evidence

Local Linux: Python 3.13.5, Playwright 1.57.0, Chromium 144.0.7559.96; 60 tests (39 Chromium, 21 pure logic/protocol), 33.460 seconds; see ROUND4-TEST-RESULTS.txt. Third round CI 47398500191 independently passed 51 tests. Fourth round Windows/Linux CI is separately checked by exact commit. No real Douyin actions or login occurred in development.

## Round 5: static doctor diagnostics

The supported and pinned Playwright version remains 1.57.0. On the original round-4 commit, Linux Python 3.13.5 / Playwright 1.57.0 ran three CLI doctor and three stdio doctor invocations: all exited 0, one JSON line each, zero stderr bytes. The reported pending-task / TargetClosedError on babe's Python 3.12.16 / Playwright 1.62.0 was not reproduced locally; no claim about its exact cause or version-specific behavior is made.

Doctor now uses installed distribution metadata, a static package manifest and executable file existence only. It does not start the Playwright driver or launch a browser, and does not suppress stderr. The scan backend import is optional for doctor; missing dependency is reported rather than preventing diagnosis. Other operations requiring it fail with playwright_dependency_unavailable.

- probe_mode=static and driver_started=false: no Playwright driver initiated by doctor.
- playwright_importable: scan backend imported successfully; not proof that its driver works.
- playwright_version_pinned: true only for 1.57.0. Other versions are not certified.
- browser_installed=true: a candidate full Chromium executable file exists (system path or recognized managed cache).
- browser_installed=false: expected executable not found in recognized pinned-version cache; not an exhaustive system browser inventory.
- browser_installed=null: installation status unknown (dependency/manifest missing, unsupported layout/version, or nonstandard configuration). Consult browser_probe_source.
- browser_launch_tested, login_verified and remote_control remain false. Doctor success is diagnostic success, not readiness or authenticated-session proof.

The managed cache lookup supports the pinned registry layout, standard OS cache paths, PLAYWRIGHT_BROWSERS_PATH (including 0), and relative overrides. No profile or credential files are inspected, and no paths are returned in the diagnostic response. Unknown versions do not get a guessed managed-cache layout. The separate offline fixture still validates actual browser startup; Windows-specific cache layouts were also exercised using synthetic directories.

Local Linux full offline regression: 66/66, including 6 new doctor tests; 39 Chromium and 27 logic/protocol tests, 33.712 seconds, see ROUND5-TEST-RESULTS.txt. CI for this commit must be checked independently. The local Windows PC remains offline, and there is no verified supported babe-to-PC execution channel or logged-in Runner. These remain independent live-delivery gates. No remote write endpoint, external service, session migration or actual account action was added.
