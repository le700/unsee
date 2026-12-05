<p align="center">
  <img src="assets/unsee-logo.png" alt="Unsee logo" width="120">
</p>

<h1 align="center">Unsee 不见</h1>

<p align="center">Tell your Agent which Douyin commenters to block. Unsee handles the batch.</p>

<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong></p>

<p align="center">
  <a href="#demo">Demo</a> &nbsp; / &nbsp;
  <a href="#workflow">Workflow</a> &nbsp; / &nbsp;
  <a href="#results">Field test</a> &nbsp; / &nbsp;
  <a href="#integration">Integration</a>
</p>

<p align="center"><img src="assets/unsee-brand.svg" width="960" alt="Less noise. More control."></p>

<a name="demo"></a>

## 01 / Start with your intent

Share a Douyin video or photo post with your Agent and describe the commenters you want to filter out. Unsee captures the conversation, freezes the target list, executes the blocks and verifies the outcomes.

<p align="center"><img src="assets/unsee-demo.en.svg" width="960" alt="Fictional example: three visible comments, one selected account, one confirmed block, zero pending."></p>

<sub>Conceptual illustration, not a live product screenshot. All comments, usernames and outcomes are fictional.</sub>

<details>
<summary>Text version of the demo</summary>

Request: Block direct personal attacks. Keep ordinary disagreements.

- GrayGrid_demo: I disagree with this take. — Keep.
- SilverDot_demo replies to GrayGrid_demo: You're an idiot. — Select.
- SoftMist_demo: Is there another explanation? — Keep.

Illustrative result: 3 visible comments, 1 matching account, 1 confirmed block, 0 pending.

</details>

<a name="workflow"></a>

## 02 / From comments to outcomes

<p align="center"><img src="assets/unsee-flow.en.svg" width="960" alt="Input a post link and criteria; Unsee scans comments and replies; the Agent selects targets; Unsee freezes the list, blocks accounts and reads back results."></p>

Unsee scrolls through the comments and expands nested replies in the Agent's existing signed-in cloud browser. It captures comment text, authors and reply relationships. The Agent selects targets in context; Unsee deduplicates and freezes the list, then uses Douyin's native web controls to block each account and verify its state once authorized.

**Criteria-based** — Follow natural-language instructions. Only accounts supported by clear comment evidence enter the list.

**All visible commenters** — Skip semantic filtering and deduplicate accounts from a completed scan.

Both modes protect the signed-in account, designated protected accounts and the post creator by default. The creator is added last only at your explicit request. A read-only scan never triggers blocking.

<a name="results"></a>

## 03 / Field test

<p align="center"><img src="assets/unsee-results.svg" width="960" alt="752 visible comments, 17 matching accounts plus the creator, 18 out of 18 confirmed blocks."></p>

In one real cloud-browser run, Unsee scanned **752** visible comments and identified **17** matching accounts. The creator was included at the user's request. After an interruption, execution resumed from the frozen list and ultimately confirmed **18 / 18** blocks.

Reports distinguish confirmed new blocks, previously blocked accounts, skipped accounts, pending verification and unprocessed accounts. Only explicitly confirmed new blocks count as successful execution.

<details>
<summary>Coverage and execution boundaries</summary>

- Each scan covers up to 1,000 visible comments and replies. The displayed comment count and the number actually visible are recorded separately.
- Reaching the cap, incomplete loading or ambiguous comment ownership stops the run at the scan or review stage.
- If a submission has an uncertain outcome, check the same account without repeating confirmation. An unresolved outcome prevents execution from advancing to later accounts, including the creator.
- Frozen-list continuation has been demonstrated in a real run. The latest crash-recovery mechanism has not completed live acceptance testing.

</details>

<a name="integration"></a>

## 04 / Agent integration

Unsee operates through the supported browser tools of an Agent's existing, authorized, signed-in Douyin cloud-browser session. No separate browser, cookie copying or personal computer is required.

The host loads the corresponding JavaScript helpers. Durable batch execution uses Node.js 24 and SQLite in the Agent's cloud workspace to retain run records. Setup depends on the host environment.

**[Cloud-browser integration guide →](https://github.com/le700/unsee/blob/feat/durable-native-host/docs/agent-cloud-browser.md)**

The cloud-browser implementation is on the [development branch](https://github.com/le700/unsee/tree/feat/durable-native-host). The earlier standalone Python CLI remains on `main` as a separate development track.

---

<p align="center"><sub>UNSEE &nbsp; / &nbsp; LESS NOISE. MORE CONTROL.</sub></p>
