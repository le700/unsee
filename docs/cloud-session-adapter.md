# Cloud session adapter (preview)

Base: frozen read-only Runner 4db4803f1489401dd6b7813d774e4dc51a07bccb.
This branch is an independent prototype, not a deployment. It does not depend on Levin's Windows PC. It does not attach to CDP, start a browser, transfer login state, expose a listener or inspect credentials. The local Runner remains read-only.

## Reproducible no-login demo

The fixture module uses only Python's standard library and a synthetic driver. No network or browser process is involved.

```sh
python cloud_session.py --fixture
python cloud_session.py --fixture --include-author
python -m unittest discover -s tests -p test_cloud_session.py -v
```

The first demo records two synthetic commenter actions and no author action. The second records the same two actions followed by the author, even though the author occurs twice in the synthetic comment list. All returned URLs in this demo are fictitious.

## Fixed in-session callable

The orchestration contract is run_session(driver, request, *, execute=False). A request accepts only target (canonical full HTTPS Douyin /note/ or /video/ URL), includeAuthor (boolean, default false) and optional protectProfiles (array of canonical full profile URLs). execute is a separate host-side permission, never an input field from the Agent. Default mode is preview; there is no live CLI entry in cloud_session.py.

When and only when the authorized browser host provides a real supported synchronous Playwright-compatible Page object to the same trusted execution runtime, its fixed invocation is:

```python
from cloud_session import PlaywrightSessionDriver, run_session
# page must be provided by the host's documented interface, not discovered or attached.
report = run_session(PlaywrightSessionDriver(page),
                     {"target": post_url, "includeAuthor": False},
                     execute=False)
```

The Page remains owned by that host. The adapter reuses the existing scan, guard, menu, confirmation, positive-state logic, and verifies the target/profile and visible block state after each action. No model decision per commenter is required *if* the host can run this callable. A host may implement the same driver protocol with documented element operations, but it must supply synchronous scan_post and block_profile results; fake responses do not constitute live verification. The prototype does not implement a tool transport, nor is it a registered callable in babe's existing browser. An Agent's ability to individually click elements does not establish its ability to pass a Page or execute this function. If there is no supported injection/callback execution facility, stop at fixture acceptance. Do not attempt hidden interfaces or launch a replacement Chrome.

## Author policy

Author excluded by default; explicit includeAuthor=true plans the author last, independently of where the author appears in replies. Explicit protection always wins. No writes on incomplete scan, unknown author, invalid targets, virtualized coverage or unresolved comments. Every eligible commenter must return blocked/already with matching profile and positive visible verification before the optional author is considered. The cloud adapter additionally requires an observed exact end marker, then repeats a read-only scan before the author. Changed author, new unprocessed commenters, unknown rows, absent end marker or scan failure defers the author; it never silently enlarges the requested work. observed_end and the end marker are observations, not proof of total server-side coverage. The legacy CLI on this branch also defaults to exclusion and supports explicit --include-author; its older scan/queue path does not have the additional cloud-adapter end-marker/re-scan gate. The CLI is not the cloud invocation mechanism. The existing single-profile constraint remains incompatible with author inclusion.

## Verification status

Local standard-library fixture tests: 10/10 passed, both fixture demos actually executed, no real account actions. Additional CLI entry regression tests and full offline CI are separately verified by the exact commit. Existing real hosted-browser evidence consists only of babe's previously reported native element operations, scoped selectors and read-only scans. This new adapter has not run inside that browser. Neither hosted Page access nor a supported tool transport has been established. Real read-only adapter acceptance and later separately authorized action acceptance remain outstanding. Do not treat the fake driver or existing platform-native operations as a working hosted integration.
