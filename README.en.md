<p align="center"><img src="assets/unsee-logo.png" alt="Unsee logo" width="120"></p>

<h1 align="center">Unsee 不见</h1>

<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong></p>

<p align="center"><strong>Let your Agent find and block Douyin commenters based on your own criteria.</strong></p>

<table align="center">
<tr>
<td align="center"><strong>▣</strong><br><sub>Video & photo posts</sub></td>
<td align="center"><strong>↳</strong><br><sub>Threaded replies</sub></td>
<td align="center"><strong>◇</strong><br><sub>AI filtering</sub></td>
<td align="center"><strong>✓</strong><br><sub>Verified blocks</sub></td>
</tr>
</table>

<p align="center"><a href="#workflow">Workflow</a> · <a href="#selection">Selection</a> · <a href="#results">Results</a> · <a href="#coverage">Coverage</a> · <a href="#integration">Integration</a></p>

---

> **⌘ You → Agent**
>
> Block commenters who make direct personal attacks on this post. Leave ordinary disagreements alone.

| Comment thread | Decision |
| :--- | :--- |
| **GrayGrid_demo**: I disagree with this take. | ○ Keep |
| ↳ **SilverDot_demo** replying to GrayGrid_demo: You're an idiot. | ● Add to block list |
| **SoftMist_demo**: Is there another explanation? | ○ Keep |

```text
UNSEE / RUN SUMMARY
──────────────────────────────
Visible comments       3
Matching accounts      1
Confirmed blocks       1
Pending verification   0
──────────────────────────────
```

<sub>Illustrative example. All comments, usernames and results are fictional.</sub>

---

<a name="workflow"></a>

## ⌘ Start with a link

### ↗ 01 / Set your criteria

Send your Agent a share link to a Douyin video or photo post and describe which commenters you want to block. You can also explicitly request all visible commenters.

### ≡ 02 / Read the conversation

Unsee scrolls through the comment section and expands nested replies in the Agent's existing signed-in cloud browser. It captures comment text, the account behind each comment and who is replying to whom. The Agent evaluates your criteria in context.

### ◇ 03 / Finalize the block list

The Agent selects targets supported by comment evidence. Unsee deduplicates accounts and freezes the list before execution. The post creator is excluded by default and added last only at your explicit request. The signed-in account and any designated protected accounts are also excluded.

### ✓ 04 / Execute and verify

Once authorized, Unsee opens each target profile, uses Douyin's native web blocking controls and reads back the resulting state. The final report distinguishes confirmed new blocks, previously blocked accounts, skipped accounts, uncertain outcomes and accounts not yet processed.

<a name="selection"></a>

## ◇ Two selection modes

| Criteria-based selection | All visible commenters |
| :--- | :--- |
| The Agent evaluates comments and replies against your instructions. | Skip semantic filtering and select accounts from the completed scan of visible comments. |
| Comments without sufficient evidence are excluded. | Each account is included only once, even if it posted multiple comments. |

Both modes include nested replies. A read-only scan never triggers blocking. Including the post creator always requires explicit authorization.

<a name="results"></a>

## ▥ Real-world run

<table>
<tr>
<td align="center">▤<h2>752</h2>Visible comments</td>
<td align="center">◇<h2>17 + 1</h2>Matching accounts + post creator</td>
<td align="center">✓<h2>18 / 18</h2>Confirmed blocks</td>
</tr>
</table>

In a real Agent cloud-browser run, Unsee collected 752 visible comments. The Agent identified 17 matching commenter accounts, and the post creator was added last at the user's request. Execution was interrupted and subsequently resumed using the frozen list. All 18 blocks were ultimately confirmed.

<a name="coverage"></a>

## ◎ Coverage and execution state

Each scan has a limit of **1,000 visible comments and replies**. Coverage is based on what the signed-in account can actually see on the web page. The displayed comment count is recorded separately. If the scan reaches its limit, the list fails to load completely, or comment ownership is unclear, execution stops at the scan or review stage.

Unsee retains the frozen list and execution state. If the outcome of a submission is uncertain, it checks the same account's state without submitting another confirmation. An unresolved outcome prevents execution from advancing to later accounts, including the post creator.

**◌ Current status:** Blocking and frozen-list continuation have been demonstrated in real cloud-browser runs. The latest crash-recovery mechanism remains under development validation and has not completed live acceptance testing.

<a name="integration"></a>

## ⊞ Agent integration

Unsee operates through the supported browser tools of an Agent's existing, authorized, signed-in Douyin cloud-browser session. No separate browser, cookie copying or personal computer is required.

The integration host loads the versioned JavaScript helpers. The durable batch workflow uses Node.js 24 with built-in SQLite in the Agent's cloud workspace to retain execution records. Setup currently depends on the host environment.

**[↗ Read the cloud-browser integration guide](docs/agent-cloud-browser.md)**

The earlier Python CLI is a separate development track, distinct from the cloud-browser integration described here.
