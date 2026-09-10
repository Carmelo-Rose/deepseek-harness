# Agent Note: Image2 底栏 — 参数工具栏与聊天输入分离

Status: implemented

[English](2026-09-10-image2-composer-param-toolbar-separation.md) | 中文

## Problem

Image2 工作台上，Critiquito 锁定了页面底栏必须把打字区与生成参数分开。模型 / 比例 / 张数 / 风格芯片若与草稿同处 composer 工具行，聊天输入与生图会读成一块糊控件，且共用的「发消息或做任务…」占位也不匹配生成模式。结果流「已选 N」选择条还需要在更高的底栏 chrome 上方留出空隙。

## Decision

- **参数工具栏挂在 input dock。** Image2 持有工具焦点时，模板 / 模型 / 清晰度 / 比例 / 张数由 `Image2ParamsToolbar` 渲染在 `conversation.input.dock`、composer 卡片上方（`data-image2-params-toolbar`）。聚焦时的工具行 chrome 见[工具行芯片还原](2026-09-10-image2-tool-row-chip-restore.zh.md)（无单独身份+× 胶囊；退出挂在工具栏 ModeChip 上）。
- **模式自有占位。** `ctx.conversation.toolPlaceholder` 是与 `toolFocus` 平行的按会话注册表。Image2 在焦点期间发布「描述下一张图…」；InputBar 在插话/计划之后优先用该字符串，否则保留「发消息或做任务…」。
- **选择条净空。** 抬高固定「已选 N」条（`bottom: 176px`，有参数工具栏时 `220px`），避免与底栏糊成一团。收藏 / 对比仍不在范围。

## Alternatives considered

- **参数继续放在焦点 ModeChip 工具行：** 否决 — Critiquito 要求它们不能与占位读成同一控件。
- **在 InputBar 内写死 Image2 文案：** 否决 — composer 不得导入功能插件；占位注册表与 `toolFocus` 对称。
- **用会话 projection 表示生成模式：** 延后 — 本表面已由工具焦点定义生成模式；projection 会重复。

## Consequences

`ui-image2` 与 `ui-conversation` 均有改动。云预览前对两包执行 `pnpm bundle` 以同步 `lib/`。组件规格覆盖 dock 工具栏、精简芯片与占位优先级。延续 [结果流选择与压缩操作](2026-09-09-image2-results-feed-selection-and-compact-actions.md)（该切分曾把 composer chip 分离列为范围外）。
