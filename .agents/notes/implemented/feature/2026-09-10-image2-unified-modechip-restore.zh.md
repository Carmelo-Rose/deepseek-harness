# Agent Note: Image2 — 在工具行还原统一 ModeChip

Status: implemented

[English](2026-09-10-image2-unified-modechip-restore.md) | 中文

## Problem

「还原 chip」指的是原来的聚焦态 Image2 ModeChip：composer 工具行（`conversation.input.left`）里那颗长蓝色胶囊，内含 生成图片 · 模型 · 标准 · 比例 · 张数 · ×。之后一次误读保留了 Cut 4 的独立 `data-image2-params-toolbar`（在文本框上方），只去掉了工具行上单独的身份+× 胶囊——结果工具行空着、参数仍拆在上方，并不是目标。

## Decision

还原 Cut 4 之前的统一 ModeChip，并停止挂载独立参数工具栏：

- **聚焦芯片：** `Image2Chip` 再次在 `conversation.input.left` 的一颗聚焦 ModeChip 上渲染模板 / 模型 / 清晰度 / 比例 / 张数 / `ModeChip.Exit`，挨着「工作区内修改」。
- **无参数工具栏：** 删除 `Image2ParamsToolbar`；`Image2Dock` 回到仅模板轨 + 历史 + 主体面板，轨收起时用 `data-collapsed` 折叠。
- **保留：** 模式感知的 `toolPlaceholder`（「描述下一张图…」）、抬高的选择条间距（`bottom: 176px`），以及 Cut 5 图块叠放 chrome。
- **合并**误读的工具行芯片还原笔记（本变更中已删除）：该笔记保留工具栏并清空工具行；本次还原才是「还原 chip」的正确含义。

## Alternatives considered

- **保留 Cut 4 工具栏、只去掉身份+× 胶囊：** 否决 — 正是误读；目标截图是工具行统一胶囊，不是输入框上方的条。
- **工具栏与工具行芯片同时放完整参数：** 否决 — chrome 重复；产品只要一颗 ModeChip。
- **还原芯片时去掉模式感知占位：** 无必要 — 占位无害，且仍匹配生成模式。

## Consequences

部分取代 [composer 参数工具栏分离](2026-09-10-image2-composer-param-toolbar-separation.zh.md)：独立参数工具栏已移除；`toolPlaceholder` 与选择条间距仍保留。云预览前对 `ui-image2` 执行 `pnpm bundle`。组件规格断言聚焦态工具行 ModeChip 拥有全部参数 + 退出，且不存在「生成参数」工具栏。
