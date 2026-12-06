# 托管 CUA 的无网络断点交接

在云电脑终端和已有的托管 CUA 工具之间传递工具结果。SQLite 在云电脑。CUA 每个采集窗口最多返回 32 条新记录，另有复核窗口。宿主分片提交同一批的所有片段后才递增 revision。源码只读采集与准备筛选提示，入口没有执行拉黑的方法。

在提供受支持原生编辑器与同一私有工作目录的 Work 中，可使用[自动文件断点入口](cua-editor.md)。

## 先跑合成演练

1. 在仓库根目录的云电脑终端执行以下命令。使用 Node 24。保留这个私有目录和终端变量。

   ```bash
   unsee_state=$(mktemp -d)
   node cua/build.mjs --check
   node cua/handoff.mjs "$unsee_state" cua/demo-request.json --start
   ```

2. 在一个持久的 CUA JS 会话中，把 [relay.js](../cua/relay.js) 的**完整文件正文**作为一次 JS 工具输入直接提交。只加载函数声明。文件较大时，可在终端逐次执行 `node cua/build.mjs cell N`，将每次输出的完整函数声明作为一次独立的 CUA 输入。N 按 **1 到 7** 顺序，分别是账号核验、DOM 采集与标签绑定、传输错误识别、筛选提示、只读准备、持久回执协议、会话入口。两个加载方法任选一个。源码在工具层运行，页面 evaluate 仅负责读 DOM。

3. 把 [demo-tabs.js](../cua/demo-tabs.js) 的完整正文直接提交到同一 CUA 会话。它创建合成工作页、合成账号页和 `session`。这一步没有网页访问。

4. 将第 1 步终端打印的整行 `nodeRepl.write(...)` 复制到 CUA 执行。CUA 返回一行 JSON。将这行 JSON 原样放在下面两个标记之间送入云终端。**只取工具结果正文，不含 Markdown 围栏和 UI 的 Output 标签。** 使用带单引号的 heredoc，正文中的反引号、引号和美元符号均作为数据。

   ```bash
   node cua/handoff.mjs "$unsee_state" cua/demo-request.json <<'UNSEE_JSON'
   在此粘贴 CUA 的单行 JSON
   UNSEE_JSON
   ```

5. 继续将终端给出的整行 JS 直接提交到 CUA，再将 CUA 给出的单行 JSON 提交到终端。看到 `status:"ready"` 即结束。该合成演练的期望结果是 `observedComments:1`、`coverage:"requested_comment_limit"`、`prompts:1`、`revision:2`。终端可独立检查落盘结果。

   ```bash
   node cloud_agent_disk_host.mjs "$unsee_state" cua/demo-request.json status
   ```

只重放最小流程（Node 24）或运行完整套件（另需 Playwright 和 Chromium）：

```bash
node --test --test-name-pattern='two CUA capture steps|terminal handoff' tests/test_cua_static_relay.mjs
UNSEE_TEST_CHROMIUM=/usr/bin/chromium node --test tests/test_cua_static_relay.mjs
```

## 已授权工作页

使用云电脑上的真实请求 JSON 和该 run 的私有状态目录，按第 1、2 步加载。将第 3 步换为已有的两个云浏览器标签句柄。用工具返回的实际 ID 替换示例字符串，遵循该运行时的首次浏览器绑定要求。

```js
var workHandle = await cua.getTab('WORK_TAB_ID', {browser:'cdp'});
var viewerHandle = await cua.getTab('VIEWER_TAB_ID', {browser:'cdp'});
var session = unseeCuaSession(unseeCloudWorkTab(workHandle,workHandle),viewerHandle);
```

工作页须已定位到请求的作品；独立 viewer 标签须显示自己的抖音号。原有账号、作者、回复父级、限额和完成覆盖校验照常运行。验证码、访问限制或页面明确拒绝时停止。工具结果会携带每批的真实正文；只有在允许该内容进入工具记录和指定云电脑时才使用。此次实测只传合成数据。

CUA 会话丢失后，重新加载静态声明、绑定标签，用相同请求和目录重新执行 `--start`。按宿主打印的下一行继续。宿主使用 `part-wire` 每次回送最多 1,000 个 UTF-16 码元，直至恢复快照。相同片段重传幂等，不同内容的冲突片段会被拒绝。乱序或缺失片段不能形成已提交批次。

## 文件交接与实际成本

本次 CUA 浏览器文档中的 `cloud-shared-files`、`file-uploads` 支持通过网页已有的文件控件选择 `/workspace/shared` 的文件，并从已有下载控件获取完成路径。文档未列出将任意 REPL JSON 直接写为该目录文件的接口。本次独立交接页的 `file:` 导航被 URL 策略明确拒绝；现场的环回日志页也已实测连接被拒绝。因此本入口使用工具结果，未建立自动文件通道。

- 加载一次源码后，正常运行的固定开销是初始宿主 `status` 一次和最后 CUA 消费终态回执一次。
- 默认每片装入最多 1,600 个 ASCII 字符。若已验证工具能完整返回更大结果，可在创建会话时传第三个参数，例如 `{pieceChars:8000}`（范围 256–16,000）。有效载荷之外另加索引、校验值等 JSON 元数据。若有 K 片，则该批花费 K 次 CUA 工具调用和 K 次宿主工具调用。第一片携带在采集调用返回值中。审核批次也需要落盘。中文及非 ASCII 正文的转义会增加片数。
- 一条短合成评论经过采集和复核，两批各一片。运行阶段合计 **3 次 CUA + 3 次宿主**，另计启动源码及绑定标签。恢复 P 个快照片额外需要 P 次宿主和 P 次 CUA 调用。大列表的实际总量取决于正文、页面展开及恢复情况。
- 默认片长下，10,000 条短 ASCII 合成评论的受限接口回归实际用了 **714 个采集或复核批次、2,853 个数据片、2,854 次 CUA 方法调用和 2,854 次宿主 CLI 调用**。每片均交给独立云终端进程。这个数值来自离线测试驱动；真实 CUA 工具实跑的是上面的一条评论演练。两端仍需逐片交接，不能把万条离线结果当作托管现场吞吐量。
- 传输中断后，可从相同目录和请求再次运行 `--start`。仅 `revision` 已推进的磁盘回执能证明一批已提交。`piece_saved` 只表示一个片段已经暂存。
