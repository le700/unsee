# Unsee 不见 v0.5 — Playwright 独立开发预览

无需 Chrome 扩展、油猴或大模型逐次点击。Playwright 自动操作独立 Chromium 浏览器中的原生页面。当前只支持抖音网页版单个视频或图文帖的完整 URL。没有 5000 人容量查询、人数截断、AI 内容筛选或本地屏蔽替代功能。平台实际拒绝操作、页面身份不一致、结果无法验证时会停止，不绕过限制。

## 安装与运行

需要 Python 3.10+、可执行代码的环境、可访问抖音的 Chromium，以及本人授权的登录会话。Windows/macOS/Linux 均可按以下步骤安装（本次只在 Linux 中测试）。

```sh
python -m pip install -r requirements.txt
python -m playwright install chromium
python unsee.py login
```

第一次运行 login 时，在独立窗口中使用抖音原生登录流程，完成后回到终端按 Enter。浏览器会话默认保存在 `~/.unsee/browser`，请勿分享、上传此目录，也不要让其他程序使用它。后续无需再次登录，除非会话过期。不能自动继承 Agent 原浏览器的会话。

```sh
# 仅收集，不拉黑（建议首次适配时使用）
python unsee.py scan 'https://www.douyin.com/video/实际数字ID'
# 执行真实拉黑；将 URL 换成实际视频 URL
python unsee.py block 'https://www.douyin.com/video/实际数字ID'
# 已经登录且环境允许无界面 Chromium 时
python unsee.py --headless block 'https://www.douyin.com/video/实际数字ID'
```

如果已安装系统 Chromium，可用 `--browser /path/to/chromium`。全局选项必须在子命令前。Linux 若缺少浏览器系统依赖，按 Playwright 官方安装文档补全。视频短链请先在浏览器中打开并取得完整的 `/video/数字ID` 或 `/note/数字ID` 链接。使用 `--profile` 可选择单独的本地浏览器数据目录；同一目录不能同时被两个任务使用。

## Agent 接入

Agent 只需在自己的可执行环境中一次性调用 CLI。stdout 为 JSON Lines（逐行 JSON），可直接解析，不必读取网页截图。退出码 0：程序处理结束；2：运行被阻断或结果不明确；130：人工中止。每次任务生成独立 JSONL 报告，逐条落盘，支持 Ctrl+C 停止。报告包含用户主页链接，请仅保存在本人控制的环境，不公开共享。

没有终端、不能安装运行依赖且不能调用外部服务的 Agent 无法直接运行此工具；本版本没有 MCP 服务或公共部署。第一次登录需要用户在可见浏览器完成，不能把账号密码或 Cookie 发给程序作者。

## 流程

识别唯一评论区 → 收集已加载的评论用户 → 尝试展开回复和滚动加载 → 去重 → 逐个打开用户主页 → 原生更多菜单 → 拉黑及确认 → 验证成功提示或解除拉黑状态 → 写入记录。没有用户数量上限。扫描设有时间超时（默认 1800 秒，可用 `--scan-timeout` 调整），避免无法识别页面时无限运行。

## 当前验证边界

- 29 项测试通过：其中 24 项通过真实 Chromium 的内存 DOM 模拟页面验证浏览器元素查找、点击及回复收集；5 项纯逻辑测试验证 URL、作者排序和 5002 个模拟队列任务。所有模拟对象均为虚构，不对真实账号操作。
- 本运行环境的浏览器策略拒绝访问抖音及本地测试服务器（ERR_BLOCKED_BY_ADMINISTRATOR）。模拟测试用 `set_content` 构建页面并用测试替身提供导航 URL，不代表真实导航、登录、DOM 结构或服务器状态成功。
- 抖音真实页面选择器仍是候选适配器。评论区可能采用虚拟列表、无链接头像或不同的控件，故不能保证全量覆盖。报告记录可见的未识别行数量峰值，不是遗漏人数总数。
- 尚未进行本人授权的实机拉黑，未验证登录持久化、真实速度、真实平台上限或其他平台。平台协议可能限制自动化操作；遇平台验证、拒绝或不明确状态不继续尝试。

测试：`python -m unittest discover -s tests -v`。测试脚本会使用系统 Chromium（若无则使用 Playwright 自带浏览器）。参见 TEST-RESULTS.txt。

参考： https://playwright.dev/python/docs/api/class-browsertype ，https://playwright.dev/python/docs/locators 。代码独立实现，不包含私有接口调用或签名机制。

## v0.3 — babe 反馈修复

- 支持有明确 profile-more 标识的控件，以及已识别个人主页头部内的无文字三圆点 SVG 按钮。未识别图标仍需真实 DOM 适配，不盲点。
- 识别已知状态区域及个人主页头部内的「你已经拉黑对方」「你已拉黑对方」；已拉黑且无菜单时直接记录 already。
- 独立识别视频作者，去重后把作者移至队列最后；即使未评论也排到最后。无法唯一识别作者时 scan 仍可输出观察结果，但 block 不启动，以免违反顺序约定。
- 新增六项模拟回归测试。真实抖音和无标签图标的实际 DOM 尚未核验。

## v0.4 — d234e9a 实测反馈

- 单个 SVG path 通过几何采样识别三个独立、尺寸相近、排列规则的填充区域，兼容三圆点图标；未确认真实 path 数据及外层控件结构，真实页面仍待验证。
- 识别正文完整提示「你已经拉黑对方，无法查看其作品」，排除已知简介、评论和作品区域。
- 接受 /note/数字ID 图文链接，增加候选图文作者标识，作者仍最后处理。
- 新增八项测试，全部 24 项在本地合成页面及纯逻辑环境通过。

### Agent 环境限制

babe 的 Python 3.12、Playwright 1.57 可运行，但独立 Chrome 启动返回 Operation not permitted，故不能执行浏览器测试或真实任务。仅运行无需浏览器的四项逻辑测试：

```sh
python -m unittest discover -s tests -p 'test_unsee.py' -k CoreTests -v
```

这不是 Chrome 扩展问题，也不是 DOM 选择器问题。不建议重复安装 Chrome 或绕过沙箱。如果 Agent 的已登录云浏览器明确提供授权的 CDP/Playwright 接口，后续可针对该接口适配；否则必须使用允许启动浏览器的独立运行环境。本版本尚未实现 CDP 接入，也不能控制封闭云浏览器。请先只读核对真实 SVG path、外层元素及图文作者/评论区结构，不执行额外拉黑。

## v0.5 — 实页反馈后的适配修复

- 三点菜单的几何识别扩展到整个个人主页，不再受已知主页头部范围限制；排除导航、评论、作品、侧栏等区域。候选不唯一时停止。
- 增加 `data-e2e="user-info"` 与 `.user-info` 作者候选；作者身份不唯一或未识别时不启动拉黑任务。
- 新增 `--exclude-author`，从扫描/拉黑队列排除已识别作者，即使作者出现在评论区也排除。默认不改变作者最后处理规则。
- 29 项本地模拟及逻辑测试全部通过。真实页面报告中，完整成功提示已匹配；扩大菜单范围与新增作者选择器仍需实页核验。
- 云浏览器原生操作已验证平台拉黑结果，但不等于 Unsee CLI 真机成功。当前无受支持的 CDP 地址，独立 Chrome 启动受限，CLI 仍未能在该环境运行。

排除作者示例（使用已解析的完整作品链接）：

```sh
python unsee.py scan 'https://www.douyin.com/note/数字ID' --exclude-author
python unsee.py block 'https://www.douyin.com/note/数字ID' --exclude-author
```

仅运行纯逻辑测试：

```sh
python -m unittest discover -s tests -p 'test_unsee.py' -k CoreTests -v
```
