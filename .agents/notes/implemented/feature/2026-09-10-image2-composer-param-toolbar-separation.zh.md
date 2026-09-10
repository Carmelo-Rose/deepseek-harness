# Agent Note: Image2 底栏 — 模式占位与选择条间距

Status: implemented

[English](2026-09-10-image2-composer-param-toolbar-separation.md) | 中文

## Problem

Image2 工作台需要比共享「发消息或做任务…」更贴合生成模式的草稿占位，且结果流全局「已选 N」选择条要与更高的底栏 chrome 留出空隙。更早一刀曾把参数拆到 composer 上方的独立工具栏；该工具栏 chrome 已由[统一 ModeChip 还原](2026-09-10-image2-unified-modechip-restore.zh.md)撤回。

## Decision

- **模式拥有的占位。** `ctx.conversation.toolPlaceholder` 是与 `toolFocus` 平行的按会话注册表。Image2 聚焦时发布「描述下一张图…」；InputBar 在 steer/plan 之后优先该字符串，否则保留「发消息或做任务…」。
- **选择条间距。** 抬高固定「已选 N」条（`bottom: 176px`），避免并入底栏 chrome。收藏 / 对比仍不在范围。
- **生成参数**再次挂在聚焦态工具行 ModeChip 上——见[统一 ModeChip 还原](2026-09-10-image2-unified-modechip-restore.zh.md)。独立的 `Image2ParamsToolbar` / `data-image2-params-toolbar` 条已移除。

## Alternatives considered

- **在 InputBar 内写死 Image2 文案：** 否决 — composer 不得导入 feature 插件；占位注册表镜像 `toolFocus`。
- **用 Session 投影表示生成模式：** 推迟 — 本表面已由工具焦点定义生成模式；投影会重复。
- **把参数留在输入框上方的 dock 工具栏：** 已取代 — 产品要求还原统一的工具行 ModeChip；见[统一 ModeChip 还原](2026-09-10-image2-unified-modechip-restore.zh.md)。

## Consequences

`ui-conversation` 仍拥有 `toolPlaceholder`。选择条间距仍在 `ui-image2`。参数 chrome 归属按还原笔记回到 `Image2Chip`。延续[结果流选择与压缩操作](2026-09-09-image2-results-feed-selection-and-compact-actions.zh.md)。
