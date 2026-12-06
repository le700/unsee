# 私有 Work 云桌面文件断点

此入口适用于同一个 Work 同时提供以下能力的情况：托管 CUA 允许操控现有网页，支持通过已记录的原生应用接口绑定专用 Mousepad 窗口，且该编辑器和 Node 24 宿主实际共享同一个私有工作目录。在其他 Dot 环境须重新确认这些能力。站点身份、来源和回复证据仍由原采集入口核对。遇到账号缺失、页面拦截或证据漂移即停止。

## 启动

由 Work 宿主在仓库根目录运行，使用原请求 JSON（runId、作品、viewerHandle、筛选条件、保护名单、作者选项以及可选的 maxComments）。同一任务重启时使用相同的目录与请求。目录必须仅当前用户可访问，使用无空格的 /workspace 下路径。

```sh
state=$(mktemp -d /workspace/unsee-editor-XXXXXXXX)
node cua/editor-host.mjs "$state" /absolute/path/request.json
```

宿主保持运行。它打印 exchange、binding、anchor，只通过私有目录与编辑器交换数据。在此 Work 的 CUA 中，按运行时文档打开专用 Mousepad 窗口，由下方 bindAnchor 用普通“打开文件”控件打开宿主打印的 anchor。让此专用窗口只包含该任务的文件。用返回的实际窗口 ID 绑定 `editor = await cua.getApp({windowId})`。控制器负责启动与文件读写，全程无需人工搬运批次。

按 1 至 12 顺序将 `node cua/build.mjs editor-cell N` 输出的静态源码作为工具代码加载到 CUA。加载一次；工具重置后重新加载。保持数据为 JSON；代码加载仅限受信任的仓库源码。选择已授权的作品、自身账号标签以及原执行流程需要的账号标签。将实际作品标签包装为 `unseeCloudWorkTab(workHandle,workHandle)`，沿用原 viewer 与 profile 标签绑定。创建：

```js
var transport = unseeEditorTransport(editor, exchange, binding);
await transport.bindAnchor();
var flow = unseeEditorCapture(tabs, transport, executionHost);
var prepared;
```

只读采集时可以省略 executionHost。每次短 CUA 调用运行下列代码，控制器依据返回状态重复调用，直到可以筛选或出现明确阻塞。每次最多一次文件往返。工具结果只输出统计，正文保留在私有工作环境。

```js
var step = await flow.next();
if (step.prompts) prepared = step;
nodeRepl.write(prepared
  ? {status:'ready', observed:prepared.observedComments, prompts:prepared.prompts.length}
  : step);
```

`checkpoint_saved` 表示整批 SQLite 事务已提交。`staging` 只表示分片已暂存。`restoring_checkpoint` 是恢复进度。恢复过程按修订号读取每片最多 6,000 个 UTF-16 码元，再由扫描器复核网页。确认输出的 revision、observedComments、verified；只有原工作流返回 prepared 才能分批筛选。原执行接口为 `prepared.execute(selection, flow.host, authorization)`，需要另行显式授权和原账号执行宿主。本传输层只处理采集，不发账户指令，不会因重启自动执行。

如工具在未知位置终止，宿主再次用同一目录启动，由 bindAnchor 重新打开该任务的 anchor，它可取消专用窗口内未完成的普通文件选择器。从新建的 flow 再读 SQLite，处理中断前的最后一版已提交状态。保留原 runId。缺少可信回执、界面不符或内容冲突时停下。选择明确拒绝的页面不会经由此通道重试。

## 事务与成本

每个分片携带任务绑定、基准版本、批 ID、顺序、总片数和内容校验。分片齐全才在同一个 SQLite IMMEDIATE / synchronous=FULL 事务中写快照、审核进度、审计记录并清理暂存。丢失最后回执后重发同一分片会核对已提交分片的 SHA-256。旧版本、冲突分片及其他任务的数据不会覆盖已提交断点。进程退出后只有 SQLite 已提交事务作为恢复依据。底层磁盘和 Work 生命周期决定物理持久性。

```sh
node cloud_agent_disk_host.mjs "$state" /absolute/path/request.json status
node cloud_agent_disk_host.mjs "$state" /absolute/path/request.json audit 1
```

audit 的新增行数、累计行数、复核行数、片数、载荷字节与提交时间按修订号查询，不含正文。transport.stats 记录当前 REPL 成功往返数、字符数和耗时。完成的交换文件在宿主运行期间约一分钟后清理；私有 SQLite 保留供恢复。

在一次真实托管 CUA 与云桌面编辑器测试中，正式扫描器从合成接口生成一批 32 条短中文记录。输入载荷为 8,269 字节，编辑器一次文件往返保存并读回 SQLite 修订号用时 6.965 秒；重发同批用时 6.923 秒，仍为版本 1、32 条。强制终止宿主进程并重置 REPL 后，状态往返 8.270 秒，随后 2 个恢复片耗时 19.939 秒，32 条正文与行 ID 全部匹配。该测量只覆盖传输和持久化，未计真实抖音页面展开、筛选、审批或账号执行耗时。真实长正文和大断点可能需要更多往返。

离线回归通过真实文件宿主和 SQLite，网页提供受限的合成句柄。默认 65 行覆盖半批暂存后杀进程、整批回执丢失、冲突重传、重新绑定与原筛选入口。万条用相同测试扩大样本：

```sh
node --test tests/test_editor_checkpoint.mjs
UNSEE_EDITOR_STRESS=1 node --test tests/test_editor_checkpoint.mjs
```

首次绑定窗口时，托管工具可能自动显示当前窗口的可访问性树。专用空窗口及私有目录应与此任务的隐私范围相符。若运行时不能提供这些界面能力，就不启用该入口。
