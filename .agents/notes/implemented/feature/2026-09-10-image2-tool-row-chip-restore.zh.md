# Agent Note: Image2 工具行芯片 — 去掉身份+× 胶囊

Status: implemented

[English](2026-09-10-image2-tool-row-chip-restore.md) | 中文

## Problem

Cut 4 把模板 / 模型 / 清晰度 / 比例 / 张数挪到 `data-image2-params-toolbar` 后，`conversation.input.left` 只剩聚焦 ModeChip 上的模式身份「生成图片」与 × 退出。这颗单独的蓝色闪光+文案+× 胶囊被否决：没人要求那样改模式芯片，它也不像 Cut 4 之前的聚焦 ModeChip（模板目标 + 参数 + 退出）。

## Decision

保留 Cut 4 的参数分离与生成占位，只改工具行 chrome：

- **空闲：** `conversation.input.left` 上描边「生成图片」ModeChip（进入方式不变）。
- **聚焦：** left 条目返回 null。dock 参数工具栏上的 ModeChip 即聚焦芯片——模板 / 模型 / 清晰度 / 比例 / 张数 **以及** `ModeChip.Exit`——退出与 Cut 4 之前一样挂在同一条带上，composer 工具行不再多一颗蓝色身份胶囊。
- **范围外：** Cut 5 图块叠放、灯箱、全局选择条、占位文案，以及把参数搬回工具行。

## Alternatives considered

- **整段回滚 Cut 4、参数重回工具行芯片：** 否决 — Critiquito + Rose 锁定保留独立参数工具栏。
- **工具行保留身份+× 同时显示工具栏：** 否决 — 正是用户拒绝的胶囊。
- **聚焦时工具行放描边切换芯片：** 否决 — 等于发明新芯片样式；聚焦 ModeChip 已在工具栏上。

## Consequences

部分取代 [composer 参数工具栏分离](2026-09-10-image2-composer-param-toolbar-separation.zh.md) 中「left 芯片只留模式身份与退出」一条；工具栏对生成参数的归属与 `toolPlaceholder` 仍成立。云预览前对 `ui-image2` 执行 `pnpm bundle`。
