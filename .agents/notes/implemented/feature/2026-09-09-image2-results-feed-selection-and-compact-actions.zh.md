# Agent Note: Image2 结果流多选与压缩操作

Status: implemented

[English](2026-09-09-image2-results-feed-selection-and-compact-actions.md) | 中文

本文所述的角落常驻溢出入口与宽选择条由 [Image2 更安静的选择条与图块操作](../simplification/2026-09-10-image2-quieter-selection-and-tile-actions.zh.md)取代。

## 问题

Image2 结果流在每张已提交图片下重复三个等权操作（查看原图 / 继续创作 / 下载），每张任务卡用泛化的「组图」作标题、读起来像嵌套相册子页，且没有多选下载或继续创作路径。Critiquito 与产品负责人将这些 UX 修复锁定在桌面工作台结果流（不含商品套图）。现场评审后又要求更明确的复制反馈、点击图片打开原图、一条全局选择条，以及更安静的单图元信息。

## 决策

在 `packages/client/ui-image2` 中：

- **图块操作动词（桌面继续创作 + 下载）。** 任务节点可继续创作时，桌面悬停 chrome 同时给出继续创作与下载的圆形图标 FAB；查看原图与「图片信息」仍进省略号 `Menu`。工具视图没有迭代路径，悬停 chrome 仅下载。呈现为图上叠放而非永久图下栏——见[图块叠放操作](2026-09-10-image2-tile-overlay-chrome.zh.md)。溢出仍用共享 `Menu` 原语，粗指针通过角上「⋯」到达全部操作。
- **点击图片打开同一灯箱。** 直接点击图块图片（含长图滚动框）打开画廊持有的 `ImageLightbox`。溢出菜单中的「查看原图」仍保留并共用该灯箱（含上一张/下一张与方向键）。
- **批次标题取自提示词。** `Image2JobNode` 与 `GenerateImageRow` 把提示词首行放进卡片标题（截断），状态留在右侧。展开/收起显示完整提示词；复制成功后复制控件约 1.5s 切换为对勾（`data-copied`）。不出现每批相册返回链；历史/相册入口仍是全局组图历史控件。
- **一条全局选择条。** 已提交图块提供复选框。选中项登记在按任务/`selectionScope` 分区、挂在 `globalThis` 上的映射中，跨批次选择与重复模块求值共用同一 portal 宿主（`#image2-selection-dock-host`），显示合计「已选 N 张」、不透明背景、「下载已选」，任务节点另显示「用已选继续创作」。恰好一个画廊宿主认领该 portal。
- **安静元信息。** 去掉单图「作品 N」编号。尺寸叠在图上，默认 `visibility`/`opacity` 隐藏，直至图块悬停、`:focus-within`，或「图片信息」切换 `data-info`（触屏/无悬停回退）。
- **复制控件反馈。** 复制成功（clipboard API 或 textarea 回退）后，批次复制控件约 1.5s 切换为对勾（`data-copied` / `data-image2-copy="done"`）。
- **点击缩略图打开灯箱。** 图片预览是 `data-image2-open="thumbnail"` 按钮，调用与「查看原图」相同的 `openLightbox` 路径。

## 备选方案

- **保留三个常驻带文字按钮（旧画廊笔记）：** 否决——空闲图块须以图片为先；[叠放操作](2026-09-10-image2-tile-overlay-chrome.zh.md)仅在悬停时恢复双圆形 FAB，查看原图/信息与触屏仍走溢出。
- **次要操作仅悬停且无触屏路径：** 否决——粗指针需要可达的 Menu；后续[叠放操作](2026-09-10-image2-tile-overlay-chrome.zh.md)在去掉永久图下栏的同时保留角上「⋯」。
- **桌面 chrome 只用带文案主按钮：** 评审后否决——单颗「继续创作」/「下载」文字 chip 把另一动词藏进「⋯」；产品更倾向双圆形 FAB，悬停即可点到继续创作与下载（见[叠放操作](2026-09-10-image2-tile-overlay-chrome.zh.md)）。
- **任务节点悬停只给下载 FAB：** 否决——Image2 文案已把继续创作（`gallery.continue` / `gallery.useAsReference*`）当作迭代路径；下载与其并列出现在桌面，并留在溢出与选择条。
- **每批「← 相册」或继续用「组图」作标题：** 否决——相册/历史保持全局；批次标题是提示词摘要。
- **仅菜单打开原图（图片不可点）：** 现场评审后否决——读者期望缩略图本身打开同一灯箱。
- **每批卡片各一条选择条：** 否决——跨批次选择看起来重复，半透明条盖住底部 chrome；一条不透明的全局条持有合计。
- **尺寸与「作品 N」常显：** 否决——图块过吵；悬停/焦点加「图片信息」即可到达尺寸且无需永久编号。

## 结果

`useAsReference` 接收 `readonly ImageAttachmentRef[]`，一次手势可挂上多张参考图。`gallery-selection.ts` 持有结果流跨卡片的短暂选中态。组件规格覆盖压缩操作、提示词批次标题、复制对勾、点击打开灯箱、全局选择条与安静元信息。收藏与 A/B 对比仍不在本次范围。Composer chip / 占位归属见 [Image2 底栏占位与间距](2026-09-10-image2-composer-param-toolbar-separation.zh.md)；统一工具行 ModeChip 的还原见[统一 ModeChip 还原](2026-09-10-image2-unified-modechip-restore.zh.md)。图下永久操作栏的移除见[图块叠放操作](2026-09-10-image2-tile-overlay-chrome.zh.md)。
