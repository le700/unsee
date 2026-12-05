<p align="center">
  <img src="assets/unsee-logo.png" alt="Unsee logo" width="120">
</p>

<h1 align="center">Unsee 不见</h1>

<p align="center">让 Agent 按你的条件筛选抖音评论者，并批量拉黑。</p>

<p align="center"><strong>简体中文</strong> · <a href="README.en.md">English</a></p>

<p align="center">
  <a href="#demo">演示</a> &nbsp; / &nbsp;
  <a href="#workflow">工作方式</a> &nbsp; / &nbsp;
  <a href="#results">实测</a> &nbsp; / &nbsp;
  <a href="#integration">接入</a>
</p>

<p align="center"><img src="assets/unsee-brand.svg" width="960" alt="Less noise. More control."></p>

<a name="demo"></a>

## 01 / 从你的要求开始

将抖音视频或图文链接发给 Agent，再告诉它想过滤哪类评论者。Unsee 负责读取评论上下文、固定名单、执行和核验。

<p align="center"><img src="assets/unsee-demo.zh.svg" width="960" alt="虚构演示：三条评论，筛选一个账号，确认拉黑一个账号，零待确认。"></p>

<sub>流程示意；评论、昵称和结果均为虚构，非真实产品截图。</sub>

<details>
<summary>演示文字版</summary>

用户指令：拉黑直接进行人身攻击的评论者，保留普通讨论。

- 灰格_示例：我不同意这个观点。——保留。
- 银点_示例回复灰格_示例：你真是个蠢货。——加入名单。
- 浅雾_示例：有没有其他解释？——保留。

示例结果：3 条可见评论、1 个命中账号、1 个确认拉黑、0 个待确认。

</details>

<a name="workflow"></a>

## 02 / 从评论到结果

<p align="center"><img src="assets/unsee-flow.zh.svg" width="960" alt="输入作品链接和条件，Unsee 读取评论及回复，Agent 筛选，Unsee 固定名单并拉黑，最后读回状态。"></p>

Unsee 使用 Agent 已登录的云浏览器，滚动评论区并展开楼中楼，读取评论正文、发言账号和回复关系。Agent 根据上下文选出目标，Unsee 去重、冻结名单，并在获得授权后通过抖音网页逐个执行拉黑、核验状态。

**按条件筛选** — 根据自然语言要求筛选，有明确评论证据的账号才进入名单。

**全部可见评论者** — 跳过语义筛选，从完整扫描结果中按账号去重处理。

两种方式均默认保护当前登录账号、指定保护名单及作品作者。只有明确要求处理作者时，才将作者放在最后；仅扫描不会触发拉黑。

<a name="results"></a>

## 03 / 真实运行记录

<p align="center"><img src="assets/unsee-results.svg" width="960" alt="752 条可见评论，17 个命中账号加作者，共 18 个确认生效。"></p>

一次真实云浏览器任务扫描了 **752** 条可见评论，筛出 **17** 个账号，并按用户要求加入作品作者。中途发生中断，沿用冻结名单续跑，最终 **18 / 18** 确认生效。

每次报告分别记录确认生效、原已拉黑、跳过、待确认及未处理的账号。仅以网页明确的成功状态计入本次新增。

<details>
<summary>覆盖范围与执行边界</summary>

- 单次最多扫描 1,000 条可见评论及回复；作品评论总数与实际可见数量分开记录。
- 扫描达到上限、列表未完整加载或评论归属不明时，停止在扫描或复核阶段。
- 提交后结果不明确，只读回同一账号状态，不重复提交确认；未决项会阻止继续处理后续账号及作者。
- 既有名单续跑已在真实任务中完成。新版崩溃恢复机制尚未完成线上验收。

</details>

<a name="integration"></a>

## 04 / Agent 接入

通过 Agent 已有、获授权且登录抖音的云浏览器及其受支持的浏览器工具运行，无需另启浏览器、复制 Cookie 或使用个人电脑。

接入端加载对应的 JavaScript 辅助模块；持久批处理路径在 Agent 云工作区使用 Node.js 24 与 SQLite 管理运行记录。接入须根据宿主环境配置。

**[云浏览器接入文档 →](https://github.com/le700/unsee/blob/feat/durable-native-host/docs/agent-cloud-browser.md)**

云浏览器实现位于 [开发分支](https://github.com/le700/unsee/tree/feat/durable-native-host)。`main` 保留独立的旧版 Python CLI，两者是不同开发路径。

---

<p align="center"><sub>UNSEE &nbsp; / &nbsp; LESS NOISE. MORE CONTROL.</sub></p>
