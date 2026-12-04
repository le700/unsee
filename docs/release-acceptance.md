# Unsee / 不见：首版验收

产品目标：用户在自己的账号上管理不想再互动的人。先做抖音单平台、本地优先，不收集登录凭证，不发布共享黑名单。现有 Python + Playwright 用来验证适配层；不把技术预览等同于规划中的易用成品。

## 首版闭环

1. 接收单条抖音视频或图文链接，先只读扫描一级评论和楼中楼，去重并显示覆盖不足、无法确认身份和未处理的数量。不能把观察到的样本称作全量。
2. 执行前显示将要处理的范围，支持全选和手动选择。作者排除必须可验，保护名单优先于一切选择；身份不明确、保护项识别不到或页面换成其他账号则停止。
3. 用平台原生操作；逐项验证并记录成功、已拉黑、排除、失败和未处理。遇到验证、平台拒绝或不确定结果就停止，不绕过。
4. 优先提供本地可用的界面和记录。AI 语义筛选、跨平台、批量恢复均不作为首版交付条件；恢复仅在平台支持且用户明确要求时考虑。

## 已有证据及发布门槛

- **已验证**：真实图文上唯一识别作者；原生浏览器可打开真实三点菜单、完成确认并显示已拉黑，作者未被操作。确认框为没有 dialog role 的 `.modal-pannel`；分支已加入针对实际结构的回归用例。
- **回归**：纯逻辑和无登录 Chromium DOM 测试全部跑通才算通过，不能用他处旧版本记录替代。
- **真机**：在明确允许的 Playwright 环境中，对授权的单条图文完成只读扫描、确认作者及保护名单未入队，再在明确授权的测试范围内完成一次 CLI 端到端；原生浏览器样本不代替。
- **交付**：可复现安装，失败可读，支持预览、确认和记录，不承诺全量或平台上限。未同时通过回归和独立实测时标记为预览版。

## 第二轮验收（独立分支 fix/round2-acceptance）

保留原保护名单和作者排除机制。新增 --only-profile URL：只能选择本次扫描实际观察到、且不在作者及保护名单中的单个账号；必须同时指定 --exclude-author。队列在第一个操作前检查全部目标合法性。已知 #user_detail_element 存在但隐藏或歧义时停止，不回退到其他区域。缺少说明的拉黑面板以及多个候选面板不会确认。

### A. 无登录回归

在支持 Chromium 的环境安装 requirements.txt 中的依赖，再执行：

```sh
python -m unittest discover -s tests -v
```

若 Agent 已证实禁止独立 Chrome，则不重试；可读取 CI 证据或只跑：

```sh
python -m unittest discover -s tests -k CoreTests -v
```

新增测试使用虚构账号、离线浏览器上下文、网络请求拦截和合成页面。不得把模拟结果称为真实平台成功。

### B. 只读验收

仅在有受支持的独立浏览器执行环境中运行 CLI。指定完整作品 URL，并在已登录的原生浏览器中只读核对作者的真实主页链接，设置 AUTHOR_PROFILE 为该链接。不得复制登录态或绕过平台验证。

```sh
python unsee.py scan "$POST_URL" --exclude-author --protect-profile "$AUTHOR_PROFILE" --report scan.jsonl
```

读取 scan_complete：author 必须与实际作者身份一致，targets 不得包含作者及任何保护对象；observed_unique、protected_skipped、max_visible_unresolved_rows、coverage 均需记录。报告含账号链接，仅保留在本人控制的环境。扫描只读不等于完整覆盖。

### C. 最小单账号验收

仅由真人测试负责人在本人授权的可执行环境操作，并使用明确授权的测试账号。先用 --only-profile 与同样的保护参数重新扫描，确认报告只包含该目标。之后才可以针对这一明确授权账号，用相同保护参数执行单账号验收；若目标已不存在、是作者、受保护、状态不明确或平台拒绝，立即停止。不得扩大范围或换用其他账号。

验收记录须包含精确 SHA、运行方式、平台原生操作与 CLI 操作的区别、观察数量、排除结果、确认前后状态和错误。云浏览器无受支持 CDP 地址时，CLI 端到端仍为阻塞，原生浏览器只读核验不替代。未经明确授权不执行真实拉黑。

### 第二轮本地回归证据

Python 3.13.5 / Playwright 1.57.0 / Chromium 144.0.7559.96（Debian）。41 项（30 浏览器 + 11 纯逻辑）通过，16.828 秒。最初一轮发现空操作区域会触发错误回退，已修复后重跑。见 ROUND2-TEST-RESULTS.txt。原分支 CI 35 项通过；本分支 CI 状态须独立确认。

## 第三轮验收（fix/round3-reply-pagination）

基于第二轮 ad6b643d83432352b89ace8654fb65559888ba1f。针对真实图文楼中楼的原生 button「展开更多」，仅在唯一评论列表内、最近评论行所属的 .replyContainer 内识别；不点击同文案正文、推荐区域及「收起」。点击后等待新回复节点及加载状态稳定，同一账号的新回复也算进展；不凭用户数变化判定。没有可观察进展时停止，不反复点击。滚动以重叠窗口逐步前进，保留已观察到的账号并集。

- `scan_status=observed_end` 只是观察到稳定结束，不证明服务器全部评论已加载。
- `scan_status=incomplete`、`scan_stop_reason` 表示本次未达到执行门槛；例如 `reply_no_progress`、`loading_unsettled`、`scan_timeout`、`virtualized_coverage_unverified`、`unresolved_comment_rows`。发现虚拟列表或节点移除时保留观察统计，但不能保证覆盖。
- 不完整扫描写入 `scan_incomplete`，记录 `observed_unique`、`observed_eligible`、`protected_skipped`、`reply_clicks` 等；执行目标为空，CLI 退出码 2，不启动拉黑队列，即使指定 --only-profile。
- 原作者排序、--exclude-author、--protect-profile、--only-profile、执行前队列拦截均保留。
- 第三轮本地完整回归：Python 3.13.5 / Playwright 1.57.0 / Chromium 144.0.7559.96，51 项（38 浏览器 + 13 纯逻辑）通过，31.295 秒。新增 10 项，见 ROUND3-TEST-RESULTS.txt。GitHub Actions 与真实平台验收独立核实。

### 运行环境可行路径

在用户控制、允许启动图形 Chromium 且网络可访问抖音的独立本地电脑中，使用仓库既有 CLI 和 Playwright 自带浏览器；由用户在该浏览器会话中完成抖音原生登录，登录目录仅在本地保留。无需安装插件、无需外部 CDP、无需从 babe 导出或复制登录态，不使用受限的 Agent Chrome。也可以在具有同等条件、明确授权的独立执行环境中运行。测试阶段只执行离线回归和只读扫描。

尚缺可运行图形浏览器、可以实际访问抖音并由用户完成登录的环境；此外，若希望 babe 自动调用，还缺它到该运行环境的受支持命令调用或工具接口。当前未交付外部服务，也未验证任何 Agent 具有此接口。不得把 GitHub Actions 当作持有真实用户会话的运行服务，不上传账号凭证，不绕过浏览器或平台限制。云浏览器原生只读核对仍不等于 CLI 实机执行。
