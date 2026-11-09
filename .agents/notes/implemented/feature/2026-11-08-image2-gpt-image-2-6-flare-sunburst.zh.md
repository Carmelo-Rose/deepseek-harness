# Agent Note: 在 Image2 中加入 GPT Image 2.6 Flare 与 Sunburst

Status: implemented

[English](2026-11-08-image2-gpt-image-2-6-flare-sunburst.md) | 中文

## 问题

MONO_IMAGE 厂商新增了 `gpt-image-2.6-flare` 和 `gpt-image-2.6-sunburst` 两个模型，Image2 需要提供它们。厂商文档把这两个模型和 `gpt-image-2.5-sunburst` 归在同一组：`aspectRatio` 里要填 1K–4K 的像素值，不接受比例标签。它们的 `quality` 字段只收 `auto`、`low`、`medium`、`high`，没有 `xhigh` 和 `max`。现有会话事件的模型字段装不下这两个 id。

## 决策

这两个 id 是排在 GPT Image 2.6 之后的 Image2 模型，只有高清档，尺寸为 `2K`、`4K`。选中任一模型时从能力表第一项 `2K` 开始。请求写了 `1K` 时过不了 `isImage2ModelSelection`，`generate` 抛出 `image2: model must be a supported model/quality pair`，和 Sunburst 收到 `1K` 一样。`resolveImage2Model` 发送同名厂商 id，并带所选 `imageSize`。内核把它们当作像素尺寸模型：把比例标签加尺寸换算成 `宽x高` 字符串，不再发送 `imageSize`，和 Sunburst 一样。内核像素表仍有这两个 id 的 `1K` 行；Image2 不会发送它。

两者都进入 `IMAGE2_EFFORT_MODELS`，档位列表是 `auto`、`low`、`medium`、`high`。这里 `auto` 是合法值，所以两个模型都不设产品默认档。它们不在透明背景厂商集合里：厂商文档没有给出 `background` 的模型清单。

这两个 id 的选择写入新的可选字段 `modelV5`，覆盖任务事件，以及覆盖了任务模型的槽位。`model`、`modelV2`、`modelV3` 和 `modelV4` 保持原有字面量集合。`SESSION_FORMAT_VERSION` 不变，`image2_history` 保持版本 3，由能力表原地加宽。读取方先读 `modelV5`。

这两个主模型的参考模型与 GPT Image 2.6 相同：各自排除 `gpt-image-2.6`（本家族的参考 id），保留 `gpt-image-2.5`。它们自己都不是参考 id。

这两个模型的清晰度菜单只有高清 2K 和 4K。GPT Image 2.6 仍把它唯一的 1K 档叫标准，所以标签函数仍然接收模型参数。

## 考虑过的替代方案

**把 `modelV4` 拓宽来装新 id。** 未采用。`modelV4` 的字面量只有 `gpt-image-2.6`，改动已有属性的类型需要做兼容性评审。新增可选字段是既有的同版本做法，也与 `modelV2`、`modelV3`、`modelV4` 一致。

**发送 `outputFormat: gif`。** 厂商文档说这两个模型可以返回 GIF。本次不做，理由沿用 GPT Image 2.6 那份记录：内核本来就会保存厂商返回的 `image/gif`，而请求级格式要动内核请求体、历史行、会话事件和一个控件。以后可以单独加，不影响这两个模型 id。

**让 Host 对这两个模型拒绝 `xhigh` 和 `max`。** 未采用。可选轴在 wire 上一贯宽松，档位由菜单限制，Sunburst 也是这样。

**给所有只有高清档的模型都把 `1K` 标成标准。** 未采用。1K 是 GPT Image 2.6 唯一的尺寸，读作它的标准档。这两个模型不提供 1K。

## 后果

`image2.model` 多两个取值。策略里列了 `image2.model` 或 `image2.hdSize` 的账号，要等运营方加入模型以及这两个模型能用的尺寸（`2K` 或 `4K`）后才看得到它们。只列了 `1K` 的账号用不了这两个模型。GPT Image 2.6 仍然只要 `1K`。共用的 `image2.hdSize` 目录仍是 `1K`、`2K`、`4K`。管理台目录必须带着同样顺序的取值，并且必须和有这两个取值的 runtime 一起或在它之后上线：角色覆盖里写了线上 runtime 不认识的值，会让 Image2 权益加载失败。

旧读取方忽略 `modelV5`；用了这两个模型的任务在旧读取方里不显示模型标签，但提示词和结果仍保留。回滚到旧构建时，写有新模型的历史行会被挪到一旁。

这两个 id 是按厂商文档加进内核清单的，没有做过真实调用探测。厂商文档现在还给 `gpt-image-2.5-sunburst` 列了 `auto`，而档位表仍然没有；本记录不改动那个模型。

## 测试

`packages/media/image-generation/tests/image-generation.spec.ts` 检查内核像素行，其中仍包含 1K。`packages/media/image2-mode/tests/image2-mode.spec.ts` 映射 2K 与 4K 路由，在厂商请求之前拒绝 1K，拒绝标准档和 `3K`，并保持 GPT Image 2.6 使用 1K。`packages/media/image2-mode/tests/entitlements.spec.ts` 即使账号有 1K 权限也拒绝 1K，并把省略的选择默认到 2K。ui-image2 的 spec 覆盖 2K 默认值、没有 1K 的清晰度菜单，以及 GPT Image 2.6 仍然提供 1K。

## 相关

- [在 Image2 中加入 GPT Image 2.6](2026-11-06-image2-gpt-image-2-6.zh.md) — 单一 1K 路由和共享高清尺寸列表，本记录以它为基础；其中不发送 GIF 格式的决定仍然有效。
- [把 gpt-image-2.5 家族加入 Image2](2026-09-09-image2-add-gpt-2-5-models.zh.md) — 这两个模型照搬的按模型能力表和 Sunburst 路由。
- [Image2 目录排除 Flare 与 Nano Banana 2](2026-09-16-image2-model-catalog-trim.zh.md) — 那份记录移除了 `gpt-image-2.5-flare`；2.6 Flare 是另一个模型。
