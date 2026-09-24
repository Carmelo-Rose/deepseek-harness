# Agent Note：1688 → 得物批量筛款插件

Status: implemented

[English](2026-09-01-tool-dewu-sourcing.md) | 中文

## 问题

`dewu_image_search`（[note](2026-09-01-tool-dewu-bridge.zh.md)）筛的是人手里已有的那一张图。真正的筛款工作从一条 1688 供应商链接开始，问的是另一个问题：这个品类里哪些款得物上还没人卖。缺三样东西——拿不到 1688 那一侧的商品目录；Top5 结果只有标题没有图（因此没法判同款）；以及跨多个商品的编排。1688 一侧也不可能用一个全新的自动化浏览器去抓，那会立刻撞上风控。

## 决策

`packages/experimental/tool-dewu-sourcing` 注册两个面向模型的工具并自己持有编排逻辑；不拆 kernel/tool 两个包，因为这套循环只有一个消费者。

1688 一侧是遵循同一约定的第二个外部命令行：`aliBridgeRoot` 下的 `catalog.mjs`，经 `ctx.subprocess` 启动，stdout 只留一行 JSON，并采用同一套退出码分类（`2` 风控或页面解析不出并带截图，`3` 连接不可用，`1` 未预期）。它通过 CDP 附着到一台已被人工登录 1688 的 Chrome，而不是自己起浏览器，因此请求带着真实的 profile、真实 Cookie 与真实指纹。页面解析刻意采用启发式——1688 改版频繁，版面变化应当以退出码 `2` 暴露，而不是静默产出错误的行。

退出码契约现在是共享的而不是复制的。`dsh-experimental-tool-dewu-bridge` 以具名导出提供 `runBridgeSearch`、`readManifest`、`resolveConfig`、`parseBridgeJsonLine`，以及新增的携带 `exitCode` 与 `blockedScreenshot` 的 `BridgeCliError`；`runBridgeSearch` 的入参从 `ToolRunContext` 改为 `AbortSignal`，因为后台 job 没有工具执行上下文可传。正是这个带类型的错误让整批得以区分「立刻停下、需要人处理」与「把这个商品记为失败并继续」。

同款判定是每个商品一次 Ark 视觉请求、一次带六张图（供应商主图加最多五张 Top5 裁图），而不是五次请求。判定是二元的：给出 rank，或者 `null`。不设「存疑」档；任何答不出来的情况——请求失败、回复无法解析、rank 越界、缺裁图——都把该商品记为失败，因此存疑绝不会进 `qualified.txt`。

持久化的方向与日志相反：`state.json` 是唯一权威来源，`report.csv` 与 `qualified.txt` 在每个商品之后从它重写。运行目录由来源 URL 与品类推导而不是时间戳，因此重跑同一条命令会续用同一份报告并跳过已完成的商品——这正是风控停批之后需要的恢复路径。

节流与停批都是显式的。`--post-count 0` 去掉了每次搜款的翻页滚动。每个设备工人在自己的两次搜款之间等待 `searchGapMs` ±40%。得物退出码 `2` 或设备不在线只让那一路工人退下，并把进行中的商品退回队列给其余手机。1688 目录侧的 `2` 仍会使整批失败。不处理验证码。

## 后果

- 启用本插件的部署机必须同机承载两个桥接检出、USB 手机，以及一个有人保持 1688 登录态的浏览器；其他安装根本不组合它。
- 一批中每个商品各进行一次完整 bridge 搜款；有可比对的 Top5 时最多发出 `judgeAttempts` 次 Ark 请求，可重试失败只重复判定。`devices` 为空时仍是一路串行工人；列出 serial 则按台并行。节奏被证明稳定之前 `defaultLimit` 为 `3`。
- `runBridgeSearch` 的签名从 `ToolRunContext` 改为 `AbortSignal`。它在仓库内唯一的调用方是桥接工具自己的 `execute()`，已在同一次改动里更新；桥接工具对外呈现的 exit 2 与 exit 3 文本没有变化，因此它的行为测试仍然钉住同样的文本。
- `BridgeCliError` 继承 `Error` 并保留原有消息，因此只读 `message` 的调用方不受影响。
- 报告目录树与两个桥接目录树经 `node:fs/promises` 读写，把桥接工具已被接受的 `ctx.fs` 旁路扩展到 `reportRoot` 与目录 run 目录。
- 风控在两侧都仍是人工步骤，运行会留下清掉它所需的证据（截图路径、拷出的结果页）。
- `job_output` 最多嵌入十个合格款的 markdown 主图路径与 1688 链接，方便助手在 Web 聊天里直接展示图库；Windows 报告路径在 `![](...)` 内使用正斜杠，避免 CommonMark 吃掉反斜杠转义，且 `AssistantMarkdown.localPathMediaUrl` 接受 Host 盘符路径以走 `/api/file`。聊天侧以缩略图展示这些图片并可点击放大（[记录](../feature/2026-09-17-markdown-image-thumbnail-lightbox.zh.md)）。
- 默认开启的 `autoStartChrome` 会在 catalog 调用前探测 CDP，端口不通时拉起 `start-chrome-1688.cmd`；服务机登录计划任务用同一 profile 保持常热。两者都不能代过验证码或新建 1688 登录。Host 跑在 session 0，部署配置里设了 `chromeStartTask`，自动拉起改走那个交互式计划任务（Chrome 落在桌面）；没配任务时 session 0 下直接拒绝，不再拉起一个看不见、没法登录还占着 profile 锁的 Chrome。启动脚本带 `--restore-last-session`，让只存会话期的 `unb`/`_nk_` Cookie 扛过 Chrome 重启。

## 考虑过的其他方案

**逆向 1688 目录接口。** 它有签名且被主动防护；伪造签名的客户端恰恰是风控专门抓的模式，为一个单机内部流程把账号搭上去不值得。

**起一个全新的自动化浏览器。** 干净 profile 加自动化指纹几乎立刻撞上验证页。附着到真人已登录的 Chrome 才让流量看起来是普通的。

**逐张候选各发一次请求。** 同一个结论要花五倍调用，而且丢掉了模型真正需要的那次比较：这五张里到底哪一张（如果有）是同一件东西。

**带时间戳的运行目录。** 列目录时更好看，但会破坏续跑，而续跑正是风控停批之后 `state.json` 的全部意义。

**给 `bridge.py` 加批量子命令。** 三个商品串行不需要它，而且把批量放进 bridge 会把「拦截即停批」的决定挪离持有报告的编排方。
