# Agent Note: Image2 模型内 effort 浮层与 8 路变体

Status: implemented

[English](2026-09-11-image2-effort-flyout-and-variants-8.md) | 中文

## 问题

五个 Image2 模型背后的厂商路由接受互不相交的 effort 现实：普通 `gpt-image-2` / `gpt-image-2.5` 只接受 `auto`（无可选），`gpt-image-2-vip`（HD `gpt-image-2`）只接受 `quality: 'medium'`，只有 `gpt-image-2.5-flare` / `gpt-image-2.5-sunburst` 接受显式档位——flare 接受 `low`/`medium`/`high`，sunburst 再加 `xhigh`/`max`，两者都不接受 `auto`。作曲器用一个独立 Detail 段给整个 2.5 家族展示完整档位表，内核与 UI 把并行变体上限卡在 6，而厂商路由接受 8。

## 决定

`IMAGE2_VARIANT_COUNTS`（内核、image2-mode、UI 镜像）、`image2_history` 变体 schema、`generate_image` 描述与参数 enum、工具目录全部放行 `1/2/4/6/8`；`resolveVariants` 带有 `case 8` 分支，一次 execute 测试固定 8 图扇出。

`IMAGE2_EFFORT_MODELS` 只覆盖 `gpt-image-2.5-flare` / `gpt-image-2.5-sunburst`。`packages/media/image2-mode/src/types.ts` 新增 `IMAGE2_MODEL_EFFORT_TIERS`（UI 侧在 `packages/client/ui-image2/src/client/constants.ts` 镜像），把每个模型映射到其合法档位，其余为空；`IMAGE2_MODEL_DEFAULT_EFFORT` 记录无可携带时切换落点的产品默认值（Flare `medium`、Sunburst `high`——默认值，不是厂商要求）。`resolveImage2Model` 在 selection 未命名时给 vip 路由强制 `quality: 'medium'`，UI 的 `axesFor` 只在目标档位表仍接受时才把 `effort` 带过模型切换，否则回落到目标默认值，有档位的模型不会展示空 effort。

作曲器不设独立 effort 控件：自身有档位的模型行在 hover/focus 时打开 effort 浮层，普通点击仍直接选中模型。`Menu` 新增 `selectableWithSubmenu`，给本身就是合法选项的行用——子菜单照常在 hover/focus 独立打开——子菜单叶子渲染菜单选中态，`selectedIds` 匹配子菜单叶子 id，模型行与其 live 档位一起打勾。比例菜单用 `RatioGlyph` 替代通用图标，每个 tag 按自身形状绘制，取自 `image2RatioShape`：与画廊 `tileSize` 同一张表，并用 `satisfies` 锁死为恰好 `IMAGE2_ASPECT_RATIOS`，新比例不带形状就发不出货。透明底模板排第二位并配独立缩略图。

## 备选方案

**保留带完整档位表的独立 Detail 段。** 否决：它提供所选厂商路由拒绝的 `auto` 与档位，把线路无法兑现的选择摆出来。

**effort 只留在 Host 侧，不给 UI 选择。** 否决：显式档位是 flare/sunburst 用户可见的质量杠杆，藏起来会让产品默认值无处可调。

**变体上限保持 6。** 否决：厂商路由接受 8 并行槽，内核本来就是通用扇出；6 是 UI 侧谨慎，不是厂商限制。

**透明模板继续垫底并复用产品缩略图。** 否决：VIP 透明路由是一等产品路径，有了独立素材就该有独立 chrome 与更靠前的位置。

## 后果

effort 从厂商路由到菜单都是按模型的属性：Host 默认值（vip `medium`、有档位模型的默认值）让每条路由无需用户操作即合法，UI 不再提供路由拒绝的档位。历史值空间按超集扩宽（旧行仍合法），`SESSION_FORMAT_VERSION` 不动——没有会话事件形状变化。模型可见的 `generate_image` 描述与 enum 变了，工具目录与 ACP tool-schema fixture 随之重生成。

## 测试

`packages/media/image2-mode/tests/image2-mode.spec.ts` 固定路由表里的 vip `medium` 默认；`packages/media/tool-generate-image/tests/tool-generate-image.spec.ts` 固定变体 enum 与 8 图扇出；`packages/client/ui-image2/tests/subjects.client.spec.ts` 固定跨模型携带、按模型默认值与透明底保持；`packages/client/ui-image2/tests/composer.client.spec.tsx` 固定模型内嵌浮层、`selectedIds` 打勾与三个 `RatioGlyph` 用例；`packages/client/ui-primitives/tests/atoms.client.spec.tsx` 固定 `selectableWithSubmenu` 的点击/hover 分工。`pnpm run test:gui`（390 文件）与所属包类型检查覆盖共享 `Menu` 改动的所有消费方。

## 相关

- [生成图片与 Image2 模式](../feature/2026-08-21-generate-image-and-image2-mode.zh.md)——拥有最初的变体契约；其问题行随本次改动就地更新为 1/2/4/6/8。
- [给 Image2 加 gpt-image-2.5 家族](../feature/2026-09-09-image2-add-gpt-2-5-models.zh.md)——拥有本改动保留的五模型路由表；effort 按模型而不按家族。
- [恢复作曲器工具行统一 ModeChip](../feature/2026-09-10-image2-unified-modechip-restore.zh.md)——拥有本改动嵌入 effort 的 chip。
