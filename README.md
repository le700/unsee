<p align="center">
  <img src="assets/unsee-logo.png" alt="Unsee logo" width="120">
</p>

<h1 align="center">Unsee 不见</h1>

<p align="center"><strong>用自然语言筛选抖音评论者，交给 Agent 批量拉黑。</strong></p>
<p align="center">读懂讨论上下文，固定目标名单，逐一确认执行结果。</p>

<p align="center">
  <strong>简体中文</strong> · <a href="README.en.md">English</a>
</p>

<p align="center">
  <a href="#demo">交互演示</a> ·
  <a href="#workflow">工作原理</a> ·
  <a href="#results">实测记录</a> ·
  <a href="#integration">Agent 接入</a>
</p>

<table align="center">
  <tr>
    <td align="center"><strong>▣</strong> 视频 / 图文</td>
    <td align="center"><strong>↳</strong> 楼中楼</td>
    <td align="center"><strong>◇</strong> 语义筛选</td>
    <td align="center"><strong>✓</strong> 状态核验</td>
  </tr>
</table>

---

<a name="demo"></a>

## 交互演示

> **YOU → AGENT**
>
> 拉黑这条作品下直接进行人身攻击的评论者，保留普通讨论。

<table>
  <thead>
    <tr><th>COMMENT THREAD · 评论区</th><th>DECISION · 筛选</th></tr>
  </thead>
  <tbody>
    <tr><td><strong>灰格_示例</strong><br>我不同意这个观点。</td><td>○ 保留</td></tr>
    <tr><td>↳ <strong>银点_示例</strong> 回复灰格_示例<br>你真是个蠢货。</td><td><strong>● 加入名单</strong></td></tr>
    <tr><td><strong>浅雾_示例</strong><br>有没有其他解释？</td><td>○ 保留</td></tr>
  </tbody>
</table>

```text
UNSEE / RUN SUMMARY
─────────────────────────────────
SCAN       可见评论           3
SELECT     命中账号           1
VERIFY     确认拉黑           1
PENDING    待确认             0
─────────────────────────────────
```

<sub>交互示意。评论、昵称与结果均为虚构。</sub>

<a name="workflow"></a>

## 工作原理

```mermaid
flowchart TD
    A["01 · 作品链接 + 筛选条件"] --> B["02 · Unsee 读取评论与回复关系"]
    B --> C["03 · Agent 筛选账号"]
    C --> D["04 · Unsee 固定名单并逐个拉黑"]
    D --> E["05 · 读回网页状态与执行报告"]
```

| 能力 | 如何工作 |
| :--- | :--- |
| ↗ **链接输入** | 将抖音视频或图文分享链接连同筛选条件发给 Agent。 |
| ↳ **上下文读取** | 在 Agent 已登录的云浏览器滚动评论区，展开楼中楼，读取正文、发言者和回复对象。 |
| ◇ **名单筛选** | Agent 根据要求选择有证据支持的评论账号，Unsee 去重并冻结名单。 |
| ✓ **执行核验** | 获得执行授权后逐个打开目标主页，通过抖音原生网页菜单拉黑，并读回真实状态。 |

### 两种筛选模式

<table>
  <tr>
    <td width="50%" valign="top"><strong>◇ 按条件筛选</strong><br><br>由 Agent 结合评论及回复上下文判断是否符合你的自然语言要求，证据不足时跳过。</td>
    <td width="50%" valign="top"><strong>▤ 全部可见评论者</strong><br><br>跳过语义筛选，根据完整扫描结果按账号去重，处理当前登录账号可见的评论者。</td>
  </tr>
</table>

两种模式均默认排除作品作者。只有用户明确要求，作者才会进入名单最后一位。当前登录账号与指定保护名单也会被排除；只读扫描不会触发拉黑。

<a name="results"></a>

## 实测记录

<table align="center">
  <tr>
    <td align="center" width="33%"><sub>SCAN</sub><h2>752</h2>可见评论</td>
    <td align="center" width="33%"><sub>SELECT</sub><h2>17 + 1</h2>命中账号及作者</td>
    <td align="center" width="33%"><sub>VERIFY</sub><h2>18 / 18</h2>确认生效</td>
  </tr>
</table>

一次真实 Agent 云浏览器任务中，Unsee 扫描了 752 条可见评论，筛出 17 个评论账号，并按用户要求将作者列在最后。执行中途发生中断，随后沿用冻结名单续跑，最终 18 个账号均确认生效。

### 执行报告

| 状态 | 含义 |
| :--- | :--- |
| ✓ 确认生效 | 已读到网页明确的拉黑成功状态。 |
| = 原已拉黑 | 操作前已处于拉黑状态，不计入新增。 |
| — 跳过 | 按保护规则排除或无需执行。 |
| ? 待确认 | 已提交但结果不明确，只允许读回核实。 |
| · 未处理 | 尚未执行，不计入成功。 |

<a name="coverage"></a>

## 覆盖范围与开发进度

- **扫描上限：** 单次最多 1,000 条可见评论及回复。网页显示的评论总数与实际可见条数分开记录。
- **覆盖检查：** 若达到上限、列表加载不完整或评论归属不清，停止在扫描或复核阶段。
- **执行顺序：** 存在待确认的账号时，不能继续后续账号或作者；结果不明确时读回同一账号，不重复提交确认。

> [!NOTE]
> 云浏览器拉黑和按冻结名单续跑已有真实任务记录。最新版崩溃恢复机制仍处于开发验证阶段，尚未完成线上验收。

<a name="integration"></a>

## Agent 接入

Unsee 运行在 Agent 已有、获授权且登录抖音的云浏览器中，通过宿主支持的浏览器工具工作。无需另启浏览器、复制 Cookie 或使用个人电脑。

| 运行组件 | 用途 |
| :--- | :--- |
| Agent 云浏览器 | 扫描评论、操作网页与读取结果 |
| JavaScript 辅助模块 | 连接浏览器、校验目标、编排执行 |
| Node.js 24 + SQLite | 持久批处理路径的运行记录与状态管理 |

**[↗ 阅读云浏览器接入说明](https://github.com/le700/unsee/blob/feat/durable-native-host/docs/agent-cloud-browser.md)**

接入需要根据宿主环境配置。旧版 Python CLI 属于独立开发路径，不适用上述云浏览器接入流程。

云浏览器实现位于 [开发分支](https://github.com/le700/unsee/tree/feat/durable-native-host)；`main` 保留独立的 Python CLI。

---

<p align="center"><sub>UNSEE / 不见</sub></p>
