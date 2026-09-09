# Agent Note: 在 Image2 中新增 gpt-image-2.5 家族模型

状态：已实现

[English](2026-09-09-image2-add-gpt-2-5-models.md) | 中文

## 问题

九月修剪后，Image2 是干净的 2×2：两个模型（GPT Image 2、Nano Banana 2），每个都有标准 + 高清 4K，共四条合法路由，整个表层假设所有模型都支持标准、高清只有 4K。产品现在希望新增三个模型，每个的档位都不同：`gpt-image-2.5` 只有标准档（输出约 1K，同 GPT Image 2 标准档），`gpt-image-2.5-flare` / `gpt-image-2.5-sunburst` 只有高清档（支持 2K/4K，没有标准档）。这把修剪已经移除的两种形状重新带回来了：没有标准档的模型，以及非 4K 的高清尺寸。

## 决策

Image2 现在展示五个模型：GPT Image 2、GPT Image 2.5、GPT Image 2.5 Flare、GPT Image 2.5 Sunburst、Nano Banana 2，每个模型只接受它能力表开放的档位。`packages/media/image2-mode/src/types.ts` 中的 `IMAGE2_MODEL_CAPABILITIES` 按模型记录 `supportsStandard` 标志和 `hdSizes` 集合；所有合法路由就是能力表平展而来，每个验证器都从这里派生：

| UI 模型 | 标准档？ | 高清尺寸 | 厂商标准模型 | 厂商高清模型 |
|---|---|---|---|---|
| GPT Image 2 | 是 | `4K` | `gpt-image-2` | `gpt-image-2-vip` (`4K`，以像素尺寸发送) |
| GPT Image 2.5 | 是 | — | `gpt-image-2.5` | — |
| GPT Image 2.5 Flare | 否 | `2K`、`4K` | — | `gpt-image-2.5-flare`（以像素尺寸发送） |
| GPT Image 2.5 Sunburst | 否 | `2K`、`4K` | — | `gpt-image-2.5-sunburst`（以像素尺寸发送） |
| Nano Banana 2 | 是 | `4K` | `nano-banana-fast` | `nano-banana-2` |

`IMAGE2_MODEL_CHOICES` 扩展为五项，`IMAGE2_HD_SIZES` 扩展为 `['2K', '4K']`。`resolveImage2Model` 按质量在质量表（`IMAGE2_STANDARD_VENDOR` / `IMAGE2_HD_VENDOR`）中查厂商模型，遇到模型不支持的质量直接失败——既然 resolver 运行的时候，wire 已经校验过，不可能走这里，所以不需要兜底厂商。`isImage2ModelSelection` 和 `image2_history` 的 `modelSelectionSchema` 都从能力表枚举路由，因此 `gpt-image-2.5`+HD、Flare+标准这类非法配对在 wire 边界和历史行都会被拒绝，而不只是 UI 隐藏。

`gpt-image-2.5-flare` / `-sunburst` 和 `gpt-image-2-vip` 一样是像素尺寸模型：2026-09-09 的一次真实厂商调用证实它们拒绝比例标签（`gpt-image-2.5-flare model does not support 3:4 parameter, please use pixel value input`）。`packages/media/image-generation` 把这两个 id 加入 `PIXEL_DIMENSION_MODELS`，于是 `vendorSizing` 通过共享的 `PIXEL_DIMENSIONS` 表把请求的比例加高清尺寸翻译成 `WIDTHxHEIGHT` 字符串，并从请求体去掉 `imageSize` 字段。厂商接受 `gpt-image-2-vip` 表里已有的同一批 2K/4K 像素值，因此无需新建尺寸表。

`image2_history` 域保持版本 2。每条版本 2 行（GPT Image 2 或 Nano Banana 2 在标准或 HD 4K）在扩宽后的按模型 schema 下仍然合法，因此值空间是超集，旧介质无需迁移即可重新打开。UI 持久化 key 也保持 `dsh.image2.mode.v3`，原因同上。`image2` 检查点保留可选的 `imageSize`，现在可以回显 `2K` 或 `4K`。

## 备选方案

**像 `nano-banana-2` 一样，让 flare/sunburst 在 `imageSize` 字段发送高清尺寸。** 最初的做法，基于「只有 `gpt-image-2-vip` 需要像素尺寸编码、三个新 id 可以直接用比例标签」的猜测。一次真实厂商调用证明猜错了——flare/sunburst 拒绝比例标签、要求像素输入——于是按本文档给自己留的退路，把这两个 id 移入 `vendorSizing` / `PIXEL_DIMENSION_MODELS`，不改变契约。

**保留 2×2 表层，把新档位映射到现有路由。** 否决：`Image2HdSize` 必须扩宽到 `'2K' | '4K'`才能放 HD-only 模型的 2K，藏不住。

## 后果

Image2 模型表层现在是五模型能力矩阵，不是均匀网格。切换规则会夹紧到合法路由（仅标准切换到标准，仅高清在选中时夹紧到第一尺寸，不支持的 HD 尺寸回退到模型默认），质量菜单按模型渲染行，持久化表层向后兼容。会话事件结构不变，`SESSION_FORMAT_VERSION` 不 bump；只有可选 `imageSize` 的值空间扩宽，所以旧事件仍可回放。`generate_image` 工具和产品管线不受影响——它们都直接调用内核请求 `gpt-image-2`，不带尺寸。

## 测试

`packages/media/image2-mode/tests/image2-mode.spec.ts` 覆盖了九条合法路由、被拒绝配对（仅标准模型带 HD、仅高清模型带标准、模型不支持的尺寸），以及 2K HD 运行回显 `imageSize: '2K'`。`packages/client/ui-image2/tests/subjects.client.spec.ts` 覆盖了跨模型夹紧逻辑；`composer.client.spec.tsx` 断言五个模型名和按模型渲染质量菜单。`packages/media/image-generation/tests/image-generation.spec.ts` 覆盖 flare/sunburst 的像素尺寸编码——请求的比例加高清尺寸变成 `WIDTHxHEIGHT` 形式的 `aspectRatio`，不带 `imageSize` 请求体字段。产品用户可见 GUI 变化：PR 按 [record-browser-gif](../../../skills/record-browser-gif/SKILL.md) 在真实服务上录制 GIF。

## 相关

- [Image2 主体引用与模型选择](../feature/2026-09-04-image2-subject-references-and-model-selection.zh.md) —— 引入了三模型 / 三高清尺寸表层和版本 1 预发布姿态。
- [修剪 Image2 到两模型与仅 4K 高清](../simplification/2026-09-05-image2-trim-models-and-hd-sizes.zh.md) —— 移除了 Nano Banana Pro 和 1K/2K 尺寸，修复了本改动保留的 `gpt-image-2-vip` 像素编码。**部分超驰**：它干净的 2×2 / 仅 4K 表层不再成立，但其移除 Pro 和 `-vip` 编码修正仍具权威性。