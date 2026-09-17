# Agent Note: 罗盘异动与榜单列表卡片，带相邻轮次名次

Status: implemented

[English](2026-09-16-luopan-list-cards.md) | 中文

## Problem

V1 的 luopan 工具用中文文本回答轮次、异动、榜单切片和商品走势。商品图只有在 `withImages` 打开时才进对话，而通用 Web 工具行会把这些图堆在正文后面。这个包所替代的飞书多维表格把相邻轮次的名次对比当作操作者真正扫的那一列；V1 的异动行已经带 `rankPrevious` / `rankDelta`，但 `luopan_board` 没有，Web UI 也没有把升幅做成最醒目的数字。重启采集器或回写飞书不在范围内：这次部署只要 DSH 侧的只读阅读面。

V1 的只读工具包决策仍由[只读工具包 Agent Note](2026-09-07-tool-luopan.zh.md)拥有。本笔记拥有列表卡片呈现，以及榜单上的相邻轮次标注。

## Decision

保留四个工具和只读的 `compass.db` 连接。给 `luopan_board` 加上相邻轮次名次，把可回放的行列表持久化在 `tool/result.meta`，并在只通过 product-pipeline overlay 挂载的新私有 UI 包里，把 `luopan_events` 与 `luopan_board` 渲染成按行的 Web 卡片。

- **榜单上的相邻轮次列。** 对当前轮每个 `scope_key`，`previousSnapshotRunId` 找到 `run_id < current` 的最新更早 `products_snapshot`，`annotateAdjacentRanks` 把那一轮的名次抄到当前行。`rankDelta = rankPrevious - rankCurrent`（正数表示上升），`change` 为 `up | down | new | unchanged`。异动行在缺少上轮或本轮名次时仍标成 `new`。
- **卡片下载 vs 模型可见。** 除非 `attachImages` 为 `never`，对话卡片会下载靠前商品主图。`withImages` 默认关闭，是把图也作为模型可见图片块发出的额外开关；`auto` 仍检查调用路由。`maxImages` 默认 24，让一轮典型异动能填满卡片，而不把模型上下文打爆。
- **可回放的 `list` 加 `images` 写在 `result.meta`。** `eventsPresentationMeta` / `boardPresentationMeta` 为每条返回商品持久化一行（标题、店铺、URL、本轮 / 上轮 / 升幅、`change`、业务带），与已存储的附件放在一起。Web 卡片从该信封重建，并不 import Host 工具包。
- **仅 overlay 的实验 UI 包。** `@deepseek-ai/dsh-experimental-ui-tool-luopan` 把 `tool.call.toolview` 的 `luopan_events` 与 `luopan_board` 两个 key 注册到同一个列表组件：48px 缩略图、标题/店铺、本轮、上轮，以及醒目的带符号升幅；点击缩略图用共享 `ImageLightbox` 放大原图，多图时左右切换。这两个工具名也在 `PROCESS_INDEPENDENT_TOOL_NAMES` 里，所以紧凑模式下列表卡留在「N 次工具调用」折叠组外，不必先展开才能看到。它不声明 `tool.call.images`（该子槽已由 `read_image` 拥有）。正式 `dsh-web-app` 仍不依赖实验包；`examples/web-cordis/product-pipeline.cordis.yml` 在 `tool-luopan` 旁插入 UI 行。
- **文本名次子句保持紧凑。** 面向模型的行渲染 `#10 ← #200 ↑190`、`#199 ← — 新进`、`#80 ← #80 —`，下降用 `↓`。卡片用列展示同一组事实。

## Alternatives considered

- **给核心 `dsh-tools` 加一种图片列表卡片 kind：** 否决。这份列表是 luopan 专用的（相邻名次、店铺、被掩饰的业务带），会逼着每个通用工具都走一种新的呈现 kind。keyed `tool.call.toolview` 留在 overlay 本地。
- **把 `tool.call.images` 声明成这些 toolview 的子槽：** 否决。该子槽已由 `read_image` 拥有；第二次声明会在加载时抛错。卡片改为通过聊天节点的 `loadImage` 解析缩略图。
- **把 UI 包放进正式 Web bundle：** 否决。`packages/experimental/AGENTS.md` 禁止正式发布的 app 在 `dependencies` 里依赖实验包。overlay 加上 `apps/cli` 的 `devDependency`，就是 `tool-luopan` 已经用来到达 source launch 的路径。
- **重启采集器或回写飞书：** 不在范围内。阅读面不启动 Playwright、不调度 `run.py`、也不复活 `notify/lark.py`。
- **默认把图喂给模型：** 否决。CDN 原图仍然比它所配的那一行文本贵得多；卡片可以展示它们，模型继续只看文本。
- **任意两轮的 `luopan_compare`：** 仍留待后续。对 `products_snapshot` 做相邻轮次 join，已经能回答操作者「相对上次抓取动了什么」，不必重算任意一对轮次。

## Consequences

`luopan_board` 行带 `rankPrevious`、`rankDelta` 与 `change`。异动与榜单结果持久化 `presentationMeta.list` 和 `images`。product-pipeline overlay 挂载 `@deepseek-ai/dsh-experimental-ui-tool-luopan`，后者注册两个 keyed toolview 以及 locale 命名空间 `luopan`。夹具覆盖上升、下降、新进与不变行；UI 测试把畸形 `meta` 重新解析成回退文本。采集、推送、webhook ingress 与任意两轮对比仍留在 V1 笔记里延期。
