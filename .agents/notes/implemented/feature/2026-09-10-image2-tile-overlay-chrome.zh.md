# Agent Note: Image2 图块叠放操作（取消图下常驻操作栏）

Status: implemented

[English](2026-09-10-image2-tile-overlay-chrome.md) | 中文

本文所述的角落常驻溢出入口由 [Image2 更安静的选择条与图块操作](../simplification/2026-09-10-image2-quieter-selection-and-tile-actions.zh.md)取代。

## 问题

压缩操作落地后，每张已提交的 Image2 结果仍带一条永久白色图下栏（「继续创作」与「⋯」），结算后的结果流读起来像一排按钮墙而不是画廊。Critiquito 与产品负责人锁定：空闲图块必须先突出图片，操作仅在读者与图块交互时叠放在图上——且不得回归灯箱、全局选择条或页面底栏。

## 决策

在 `packages/client/ui-image2`（`ImageGallery` / `GenerateImageRow.module.css`）中：

- **空闲只见图片（外加角上可点的 ⋯）。** 去掉带内边距的图下 footer。悬停 chrome 落在 `data-image2-tile-chrome`。「⋯」落在常驻的 `data-image2-tile-overflow`，避免被 chrome 的 `pointer-events: none` / `opacity: 0` 吞掉空闲与触屏点击（共享 `Menu` 还会在该祖先内再包一层 span）。
- **桌面（精细指针）。** 图块 `:hover` / `:focus-within`（以及菜单或「图片信息」打开时）沿**图片右下**叠放两个白色圆形图标 FAB（任务节点可迭代时为回形针继续创作，下载始终有），并避开角上「⋯」。
- **触屏（粗指针）。** 隐藏 FAB chrome；「继续创作」/「图片信息」/「下载」（及「查看原图」）进始终可点的角上「⋯」菜单——不依赖悬停，也不要长按。
- **选择复选框。** 悬停/焦点时出现；一旦结果流有任意图块被选中（`data-selecting`），所有复选框保持可见。粗指针保留淡显常驻复选框。
- **尺寸。** 契约不变：悬停/焦点或「图片信息」（`data-info`）时显示，现叠在图上而非 caption 行。
- **桌面 chrome 否决带文案主按钮。** 叠放切之后曾试过底边左侧单颗「继续创作」/「下载」文字 chip；产品更倾向恢复更早的双圆形 FAB（仅图标回形针 + 下载），让两个动词悬停即可点、空闲仍不成按钮墙。

## 备选方案

- **保留图下永久白栏：** 否决——Critiquito 锁定空闲 chrome 以图片为先。
- **仅悬停且无触屏路径：** 已在[压缩操作](2026-09-09-image2-results-feed-selection-and-compact-actions.zh.md)中否决；本切仍为粗指针保留角上「⋯」菜单。
- **触屏长按继续创作：** 否决——产品要求无长按；菜单项足够。
- **桌面也常显角上继续创作 + ⋯：** 否决——空闲时仍会成按钮墙。

## 结果

部分取代[结果流多选与压缩操作](2026-09-09-image2-results-feed-selection-and-compact-actions.zh.md)中「每张图下方常显主 CTA」的呈现；触屏/信息仍走溢出 `Menu`，全局选择条仍成立。桌面 chrome 为双圆形 FAB，而非带文案主按钮。灯箱与底栏分离不在范围。云预览前对 `ui-image2` 执行 `pnpm bundle` 以同步 `lib/`。
