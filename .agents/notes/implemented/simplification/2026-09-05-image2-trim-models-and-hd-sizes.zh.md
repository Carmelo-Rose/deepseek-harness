# Agent Note: Trim Image2 to two models and 4K-only HD

Status: implemented

[English](2026-09-05-image2-trim-models-and-hd-sizes.md) | 中文

## Problem

Image2 composer 之前上线了三个模型名（GPT Image 2、Nano Banana 2、Nano Banana Pro）和一个提供标准加三档高清尺寸（1K、2K、4K）的清晰度控件。Nano Banana Pro 是没人要求保留的第三个家族，1K/2K 也是产品不想在一个朴素的「高清」选项旁边暴露的分辨率。这些多出来的分支带来实打实的复杂度：一个每个消费方都得记住不能配「标准」的纯高清模型、switch 规则里的 `image2SupportsStandard` 判定和 Pro 提升分支，以及要在类型、存储 schema、Remote 校验和 UI 之间保持一致的九条合法模型路由。

这次精简还暴露了一个潜在缺陷。内核给 `gpt-image-2-vip` 发的是 `aspectRatio` 比例标签加 `imageSize` 字段，但厂商的 `gpt-image-2-vip` 模型不接受比例标签、也没有 `imageSize`——它要的是 `宽x高` 像素字符串。所以精简后 GPT Image 2 唯一会保留的那条高清路由，参数是发错的。

## Decision

Image2 显示两个模型——GPT Image 2 和 Nano Banana 2——以及一个恰好两项的清晰度控件：标准，和高清 4K。保留四条合法路由：每个模型的标准档或高清 4K 档。

`packages/media/image2-mode/src/types.ts` 从 `IMAGE2_MODEL_CHOICES` 移除 `nano-banana-pro`，把 `IMAGE2_HD_SIZES` 收窄为 `['4K']`，并删除 `Image2StandardCapableModel`（剩下的每个模型都支持标准，所以联合类型的标准分支就是普通的 `Image2ModelChoice`）。`resolveImage2Model` 形状不变：

| UI 模型 | 清晰度 | 厂商 `model` | 返回值上的 `imageSize` |
|---|---|---|---|
| GPT Image 2 | 标准 | `gpt-image-2` | 省略 |
| GPT Image 2 | 高清 4K | `gpt-image-2-vip` | `4K` |
| Nano Banana 2 | 标准 | `nano-banana-fast` | 省略 |
| Nano Banana 2 | 高清 4K | `nano-banana-2` | `4K` |

高清分支仍带 `size`，即便 `4K` 是唯一取值，好让历史行和 `image2/job-*` 事件记录该次运行用的分辨率。`isImage2ModelSelection` 与 `image2_history` 的 `modelSelectionSchema` 收窄到同样四条路由；存储域升到版本 2 且不声明 `compatibleVersions`，所以版本 1 的介质——或任何持有 Nano Banana Pro、1K/2K 选择的行——在打开时被拒绝而不是迁移。这与[主体/模型选择那次改动](../feature/2026-09-04-image2-subject-references-and-model-selection.zh.md)升到版本 1 时的预发布立场一致。

`packages/client/ui-image2` 跟进：`IMAGE2_MODEL_CHOICES` 与 `IMAGE2_HD_SIZES` 收缩，`models.ts` 去掉 `image2SupportsStandard` 和 `DEFAULT_HD_SIZE` 提升逻辑（换模型现在只是把清晰度带过去），`model.nano-banana-pro` locale 键删除，清晰度菜单始终显示标准行。持久化的 mode store 键从 `dsh.image2.mode.v2` 移到 `v3`：v2 的 blob 可能存了 `model: nano-banana-pro` 或 `size: 1K | 2K`，chip 已无法渲染，而引擎按整体值 rehydrate、不做合并，所以让旧键退役而不是打补丁。之前选过这两者的用户会重置为默认值 GPT Image 2 标准。

### `gpt-image-2-vip` 的厂商编码

`packages/media/image-generation` 拥有厂商 HTTP 形状，所以像素尺寸换算放在那里，而不是 `image2-mode`。`vendorSizing(model, aspectRatio, imageSize)` 返回请求体的 `aspectRatio` 与 `imageSize` 字段：除 `gpt-image-2-vip` 外的每个模型都原样透传比例标签和 `imageSize`；对 `gpt-image-2-vip`，用比例标签加尺寸在 `PIXEL_DIMENSIONS`（厂商为内核接受的五种比例发布的 `gpt-image-2-vip` 参考表）里查出 `宽x高` 字符串发送，并不带 `imageSize`。`validateRequest` 在任何 fetch 之前就拒绝没有 `imageSize` 的 `gpt-image-2-vip`。终态快照仍向 UI 和历史回显请求的 `imageSize`（`4K`）；只有 wire 请求体不同。

`ImageGenerationRequest`、内核的 `IMAGE_SIZES`（`1K` / `2K` / `4K`）和 `imageSize` 字段都不变——内核是共享的厂商面，仍接受厂商支持的每个尺寸；只是 Image2 是唯一的消费方，而它现在只要 `4K`。

## Alternatives considered

**保留 Nano Banana Pro，只藏 1K/2K。** 否决：Pro 是个没人认领的第三家族，而这次精简的目的就是把菜单做成两模型、两清晰度的网格。留下 Pro 就得留下本次删掉的纯高清特例（`image2SupportsStandard`、提升分支、缺失的标准分支）。

**让 GPT Image 2「标准」调用 `gpt-image-2-vip` 的 1K。** 否决：厂商的 `gpt-image-2` 模型本身就出 ~1K 图、不需要尺寸旋钮，所以「标准」→ `gpt-image-2` 是诚实的映射。把标准走 vip 模型，等于为用户要求作为基线的东西发一个付费的更高档调用。用户查过厂商文档后确认了这一点。

**把高清分支塌缩成没有 `size` 的 `{ quality: 'hd' }`。** 否决：会波及 `Image2JobSnapshot.imageSize`、内核、会话事件和历史 schema，却没有收益，还会把行运行时的分辨率从记录里抹掉。保留单值 `size` 是更小的改动，也保住每个耐久形状不变。

**把 `gpt-image-2-vip` 的像素尺寸表放到 `image2-mode`。** 否决：`resolveImage2Model` 看不到请求的 `aspectRatio`，而厂商的按模型请求体规则（哪个模型要比例标签、哪个要像素、哪个收 `imageSize`）正是 `image-generation` 内核存在的意义。把编码摊到两个包，正是内核要防的 seam 违规。

**迁移旧历史行而不是拒绝它们。** 否决：那意味着要为没人依赖的预发布数据，凭空造一套从 `nano-banana-pro` 和 1K/2K 到幸存路由的映射。版本 1 也是出于同样理由拒绝了版本 0。

## Consequences

Image2 的模型面成了干净的二乘二：两个模型，标准或高清 4K，四条路由。`image2SupportsStandard`、`Image2StandardCapableModel` 和 Pro 提升分支都没了，switch 规则是两个一行的函数。

已有的 `image2_history` 介质在打开时被拒绝，需先删除——预发布立场下接受，也是域版本移动的原因。本次改动之前的持久化 UI mode 设置会在下次加载时重置为默认。已发布的会话 JSONL 不受影响：`image2/job-*` 事件按类型化数据读取、不做二次校验，所以记录了 `nano-banana-pro` 或 1K/2K 尺寸的旧事件仍可回放；`SESSION_FORMAT_VERSION` 不移动，因为只是一个可选字段的取值空间收窄，没有结构性格式改变。

`gpt-image-2-vip` 高清路由现在发的是厂商接受的请求。面向模型的 `generate_image` 工具和产品流水线不受影响：两者都用 `gpt-image-2`、不带 `imageSize` 调用内核，所以 `vendorSizing` 对它们是透传。

## Testing

`packages/media/image-generation/tests/image-generation.spec.ts` 覆盖 `gpt-image-2-vip` 的像素尺寸请求体（`9:16` + `4K` → `aspectRatio: '2160x3840'`，无 `imageSize`）、快照仍回显 `4K`，以及 `gpt-image-2-vip` 不带 `imageSize` 时在 fetch 前被拒绝。`packages/media/image2-mode/tests/image2-mode.spec.ts` 覆盖四条路由、被拒的组合（Nano Banana Pro、1K 高清尺寸、带尺寸的标准分支）以及历史行 schema。`packages/client/ui-image2/tests/subjects.client.spec.ts` 覆盖两个 switch 函数；`composer.client.spec.tsx` 断言模型菜单显示两个名字、清晰度菜单恰好显示标准和高清 4K。

一次产品用户可见的 GUI 改动：PR 必须按 [record-browser-gif](../../../skills/record-browser-gif/SKILL.md) 附一段从真实服务与模型流程录制的 GIF。

## Related

- [Image2 subject references and model selection](../feature/2026-09-04-image2-subject-references-and-model-selection.zh.md) — 引入了本次精简的三模型 / 三高清尺寸面，以及本次复用的版本 1 预发布立场。
- [在 Image2 中新增 gpt-image-2.5 家族模型](../feature/2026-09-09-image2-add-gpt-2-5-models.zh.md) — 部分超驰了本文 2×2 / 仅 4K 的表面，扩宽为按模型能力表排布的五个模型，同时保留 Pro 移除与本文的 `-vip` 像素编码修正。
