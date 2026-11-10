# Agent Note: 视频反推结果区的模板 A 控件外观

Status: implemented

[English](2026-09-18-video-to-prompt-result-ui-chrome.md) | 中文

## 问题

`video_to_prompt` 卡片已是两块结构（带分区标识的总结字段，加上硬六列表格），但控件外观仍对不上锁定的「原 A · 硬表格」稿：复制控件只有图标、成功反馈约 1000ms 就消失，可复用提示词也只是一块低对比描边盒。

## 决策

继续用两块（音画总结 / 逐镜分析）、带 overflow-x 滚动的硬六列 `VideoShotTable`，以及 `presentationMeta` 里现有的剪贴板载荷。

- 每块的复制控件是共享的 `Button` `outline`/`sm`，复制图标加上 locale（语言包）文案（`videoPrompt.copy.summary` / `videoPrompt.copy.storyboard`；解析失败时的回退控件用 `copy`）。写入成功后，该文案换成 `copied`，持续 1500ms。
- 可复用提示词做成一块强调色面板：填充与发丝边用 `--dsw-alias-state-business-primary` 的 `color-mix`，标识用强调色，并以前导装饰用现有的 `IconSparkle16`。其余总结字段仍是带标识的网格行。
- 两块标题不加图标：共享图标集里没有能读成胶片条或表格的现成字形，为此单独做新图不值。

不加第三块，zh 词典不加英文块标题，也不改宿主 / `presentationMeta`。分区字段、缩短表头、以及隐藏 ToolRow 双语展开，仍按[分区标识展示说明](2026-09-17-video-to-prompt-labeled-display.zh.md)。

## 被否决的方案

- **继续只用图标复制，靠 tooltip 补文案。** 否决：锁定稿把 locale 动词「复制总结」/「复制逐镜」画成可见按钮文案，而且这些键已经存在。
- **沿用 `useCopyFeedback` 的 1000ms 成功回显。** 否决：这张卡片的成功停留是 1500ms；共享原语对其它表面仍保持 1000ms。
- **可复用提示词继续用低对比的 `bg-layer-1` 描边盒。** 否决：稿上的产品重点是着色面板加强调标识；第三块或「提示词优先」单块已在分区标识说明里否决。
- **为两块标题向 ui-primitives 添加胶片条和表格字形。** 推迟：稿上这是可选项，而且只为一张卡片的一对标题新增共享图，在没有现成匹配字形时不值。

## 影响

`@deepseek-ai/dsh-client-ui-tool` 只改 `video_to_prompt` 行的控件外观。剪贴板文本、表格列，以及本 note 新增的 locale 键，都不因它而变；该行此后已长出超过两块模块并新增了键，见[分段交接](2026-11-09-video-prompt-group-handoff.zh.md)。其它复制控件仍用 1000ms 原语。实机 `dsh --profile web` 审查前仍需重建 `ui-tool` 客户端包。

## 测试

`packages/client/ui-tool/tests/video-prompt-row.client.spec.tsx` 覆盖可见复制文案、1500ms 回显，以及可复用提示词标识上的 `IconSparkle16`。
