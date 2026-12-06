# Dot 云浏览器的断点（只读）
在同一个 Dot 云浏览器中打开已授权的抖音作品、账号核验页，以及所有者专用的 Unsee 断点页（最终路径为 /dot）。断点页仅用当前浏览器 IndexedDB，不使用服务器存储。保留同一浏览器资料与任务 ID；清除站点数据会删除断点。

按现有 CUA 指引加载采集、身份及筛选辅助函数，再加载 cua/dot-checkpoint.js。把原作品句柄包装成 unseeCloudWorkTab(work,work)，提供现有 viewerTab。构造 unseeDotCapture(tabs, request, checkpointTab, exactCheckpointUrl)，request.target 必须为已确认的作品链接。用同一 request 重复短调用 flow.next()；工具重启后重新构造 flow 即可恢复。runId、来源、账号、条数、筛选条件及作者选项绑定到同一断点，不可混用。此入口仅能读取及准备筛选，不可执行拉黑。

仅在明确核验为所有者私有且无上传的断点页上使用。拒绝登录、页面换址、存储配额耗尽或断点冲突时停止。勿输出评论正文到工具回执。当前已验证 Dot 浏览器中的合成记录保存、刷新后恢复与绑定冲突拒绝；未验证真实 10,000 条。

## 一次调用内自动续跑

加载普通采集、预检、workflow 和 intent 辅助函数后，加载
`node cua/build.mjs dot-capture-cell` 输出的静态声明（不使用 eval、不注入站点）。
调用 `flow.run({budgetMs:90000})`。给浏览器工具设置更长的外层超时，
让传输及最后一次持久化有缓冲。入口默认每个短窗口最多 6 次操作及 12 次采样，
并在同次浏览器调用内自动执行多个窗口。窗口不等于写盘批次：
累计新增 120 条或经过约 12 秒才提交断点，以先到者为准。
完成、停止或修复传输故障之前都会先提交最近一个已校验窗口；
只把收到写入确认的数据计作可恢复进度。突然中断可能需要重新读最后一个尚未保存的窗口。
旧的 `next()` 仅用于逐批诊断。
启用 `run()` 必须显式指定 `request.maxComments`。

`budget_exhausted` 和 `slice_limit` 保留已确认写入的断点；调用方可使用同样的
任务绑定重新提交 `run()`，续读而不是新开任务。预算是协作式的：
不会在进行中的采集或保存中途强制切断。对于无进展、账号或作品不一致、
站点限制、持久化错误，不自动重试整个任务。仍使用原有覆盖核验逻辑；
评论数达到目标但二次校验未通过，不能筛选或执行。此分支只覆盖只读采集
调度，独立工具调用之间的无人值守唤醒与真实帖吞吐量尚未验收。

## 主评论优先的只读预览（实验）

`node cua/build.mjs breadth-preview-cell` 输出静态声明。仅对已打开的
原作品使用，仍调用现有账号预检；断点 ID 和绑定必须与正式遍历分开。

```js
const flow = unseeDotBreadthRun({workTab, viewerTab},
  {target, viewerHandle, runId: previewId, topLimit: 1000}, checkpointTab, checkpointUrl);
const counts = await flow.run({replyActions: 80});
```

先记录已经呈现在网页里的主评论及有展开入口的楼层，再轮转处理楼层，
每次只展开一页；拿不到同一楼层的身份或新回复时，移出本轮并标为待复查。
断点会自动使用单独的 breadth 命名空间。在同次运行内用已核验的接续锚点
只读取新渲染窗口，锚点变化时从头观察并按评论 ID 去重。重开浏览器后，
未重新渲染的楼层不会被判为失效：每次最多向下检查 16 次，其余留待续跑。
正式扫描、筛选和拉黑接口仍沿用原证据格式。这里只提供
`partial_preview`，即使暂时没有可见展开控件，也不判定回复已读完。

## 独立的 Dot 批量执行入口

运行 `node cua/build.mjs dot-batch-cell N`（N 为 1–7，按顺序），在受支持的 CUA
会话中加载静态声明。绑定现有作品页、自身抖音号核验页、执行器专用主页标签和
所有者私有的断点页。四个标签必须不同。用 `unseeDotManagedExecution(tabs, request,
checkpointTab, checkpointUrl)` 构造执行器；request 含 `runId`、`target`、`viewerHandle`。
仅在用户明确授权的同一任务中，调用
`start(batchRequest, formalScan, {runId, explicitlyAuthorized:true})`；
如中断，使用同一绑定调用 `resume(authorization)`，不要重建名单。

`batchRequest` 和 `formalScan` 使用原批处理契约。不得将 `partial_preview` 转为
正式扫描结果，也不把人工操作计作执行成功。名单、发送意图与回读结果独立于
采集断点保存。提交原生确认前，必须读回刚保存的记录；未知结果只读回，不重发。
作者仅在明确纳入时进入名单末尾。若账号、作品、证据或持久化不匹配，停止，不退回手动点击。
