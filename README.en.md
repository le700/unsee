<p align="center">
  <img src="assets/unsee-logo.png" alt="Unsee logo" width="120">
</p>

<h1 align="center">Unsee 不见</h1>

<p align="center"><strong>Tell your Agent which Douyin commenters to block. Unsee handles the batch.</strong></p>
<p align="center">Understand the conversation, freeze the target list, verify every outcome.</p>

<p align="center">
  <a href="README.md">简体中文</a> · <strong>English</strong>
</p>

<p align="center">
  <a href="#demo">Demo</a> ·
  <a href="#workflow">How it works</a> ·
  <a href="#results">Real-world results</a> ·
  <a href="#integration">Integration</a>
</p>

<table align="center">
  <tr>
    <td align="center"><strong>▣</strong> Video &amp; photo posts</td>
    <td align="center"><strong>↳</strong> Threaded replies</td>
    <td align="center"><strong>◇</strong> AI filtering</td>
    <td align="center"><strong>✓</strong> Verified outcomes</td>
  </tr>
</table>

---

<a name="demo"></a>

## In action

> **YOU → AGENT**
>
> Block commenters who make direct personal attacks on this post. Leave ordinary disagreements alone.

<table>
  <thead>
    <tr><th>COMMENT THREAD</th><th>DECISION</th></tr>
  </thead>
  <tbody>
    <tr><td><strong>GrayGrid_demo</strong><br>I disagree with this take.</td><td>○ Keep</td></tr>
    <tr><td>↳ <strong>SilverDot_demo</strong> replying to GrayGrid_demo<br>You're an idiot.</td><td><strong>● Add to block list</strong></td></tr>
    <tr><td><strong>SoftMist_demo</strong><br>Is there another explanation?</td><td>○ Keep</td></tr>
  </tbody>
</table>

```text
UNSEE / RUN SUMMARY
─────────────────────────────────
SCAN       Visible comments     3
SELECT     Matching accounts    1
VERIFY     Confirmed blocks     1
PENDING    Awaiting readback    0
─────────────────────────────────
```

<sub>Illustrative example. All comments, usernames and results are fictional.</sub>

<a name="workflow"></a>

## How it works

```mermaid
flowchart TD
    A["01 · Post link + criteria"] --> B["02 · Unsee reads comments and replies"]
    B --> C["03 · Agent selects accounts"]
    C --> D["04 · Unsee freezes the list and blocks"]
    D --> E["05 · Verify web state and report outcomes"]
```

| Capability | What it does |
| :--- | :--- |
| ↗ **Link input** | Share a Douyin video or photo post with your Agent and describe your selection criteria. |
| ↳ **Context capture** | Scroll through the comment section and expand nested replies in the Agent's existing signed-in cloud browser. Capture comment text, authors and reply relationships. |
| ◇ **Account selection** | The Agent selects accounts supported by comment evidence; Unsee deduplicates and freezes the target list. |
| ✓ **Verified execution** | Once authorized, Unsee opens each target profile, uses Douyin's native web blocking controls, and verifies the resulting state. |

### Two selection modes

<table>
  <tr>
    <td width="50%" valign="top"><strong>◇ Criteria-based</strong><br><br>The Agent evaluates comments and replies in context against your natural-language instructions, excluding targets without sufficient evidence.</td>
    <td width="50%" valign="top"><strong>▤ All visible commenters</strong><br><br>Skip semantic filtering and deduplicate accounts from a completed scan of the comments visible to the signed-in account.</td>
  </tr>
</table>

Both modes exclude the post creator by default. The creator is added last only at your explicit request. The signed-in account and designated protected accounts are excluded as well. A read-only scan never triggers blocking.

<a name="results"></a>

## Real-world results

<table align="center">
  <tr>
    <td align="center" width="33%"><sub>SCAN</sub><h2>752</h2>Visible comments</td>
    <td align="center" width="33%"><sub>SELECT</sub><h2>17 + 1</h2>Matching accounts + creator</td>
    <td align="center" width="33%"><sub>VERIFY</sub><h2>18 / 18</h2>Confirmed blocks</td>
  </tr>
</table>

In a real Agent cloud-browser run, Unsee collected 752 visible comments. The Agent identified 17 matching commenter accounts, and the post creator was added last at the user's request. Execution was interrupted and later resumed using the frozen list. All 18 blocks were ultimately confirmed.

### Execution report

| State | Meaning |
| :--- | :--- |
| ✓ Confirmed | The web interface explicitly confirms the block. |
| = Already blocked | The account was blocked beforehand; not counted as a new block. |
| — Skipped | Excluded by protection rules or otherwise not subject to execution. |
| ? Pending verification | A submission has an uncertain outcome; only readback is permitted. |
| · Not processed | No execution yet; not counted as successful. |

<a name="coverage"></a>

## Coverage and development status

- **Scan limit:** Up to 1,000 visible comments and replies per scan. The displayed comment count and the number actually visible are reported separately.
- **Coverage checks:** Reaching the cap, incomplete loading or ambiguous comment ownership stops the run at the scan or review stage.
- **Execution order:** An unresolved account prevents execution from advancing to subsequent accounts, including the post creator. An uncertain submission requires checking the same account, never repeating confirmation.

> [!NOTE]
> Blocking and frozen-list continuation have been demonstrated in real cloud-browser runs. The latest crash-recovery mechanism is still undergoing development validation and has not completed live acceptance testing.

<a name="integration"></a>

## Agent integration

Unsee works through the supported browser tools of an Agent's existing, authorized, signed-in Douyin cloud-browser session. No separate browser, cookie copying or personal computer is required.

| Component | Role |
| :--- | :--- |
| Agent cloud browser | Read comments, operate the web interface and verify outcomes |
| JavaScript helpers | Bind the browser, validate targets and orchestrate execution |
| Node.js 24 + SQLite | Persist run records and state for the durable batch workflow |

**[↗ Read the cloud-browser integration guide](https://github.com/le700/unsee/blob/feat/durable-native-host/docs/agent-cloud-browser.md)**

Integration requires host-specific setup. The earlier Python CLI is a separate development track and does not follow this cloud-browser integration process.

The cloud-browser implementation is on the [development branch](https://github.com/le700/unsee/tree/feat/durable-native-host); `main` retains the standalone Python CLI.

---

<p align="center"><sub>UNSEE / 不见</sub></p>
