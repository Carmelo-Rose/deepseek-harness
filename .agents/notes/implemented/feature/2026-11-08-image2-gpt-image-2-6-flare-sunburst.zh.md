# Agent Note: 在 Image2 中加入 GPT Image 2.6 Flare 与 Sunburst

Status: implemented

[English](2026-11-08-image2-gpt-image-2-6-flare-sunburst.md) | 中文

## 问题

MONO_IMAGE 厂商新增了 `gpt-image-2.6-flare` 和 `gpt-image-2.6-sunburst` 两个模型，Image2 需要提供它们。厂商文档把这两个模型和 `gpt-image-2.5-sunburst` 归在同一组：`aspectRatio` 里要填 1K–4K 的像素值，不接受比例标签。它们的 `quality` 字段只收 `auto`、`low`、`medium`、`high`，没有 `xhigh` 和 `max`。现有会话事件的模型字段装不下这两个 id。

## 决策

这两个 id 是排在 GPT Image 2.6 之后的 Image2 模型，只有高清档，尺寸为 `1K`、`2K`、`4K`。`resolveImage2Model` 发送同名厂商 id，并带所选 `imageSize`。内核把它们当作像素尺寸模型：把比例标签加尺寸换算成 `宽x高` 字符串，不再发送 `imageSize`，和 Sunburst 一样。

两者都进入 `IMAGE2_EFFORT_MODELS`，档位列表是 `auto`、`low`、`medium`、`high`。这里 `auto` 是合法值，所以两个模型都不设产品默认档。它们不在透明背景厂商集合里：厂商文档没有给出 `background` 的模型清单。

这两个 id 的选择写入新的可选字段 `modelV5`，覆盖任务事件，以及覆盖了任务模型的槽位。`model`、`modelV2`、`modelV3` 和 `modelV4` 保持原有字面量集合。`SESSION_FORMAT_VERSION` 不变，`image2_history` 保持版本 3，由能力表原地加宽。读取方先读 `modelV5`。

这两个主模型的参考模型与 GPT Image 2.6 相同：各自排除 `gpt-image-2.6`（本家族的参考 id），保留 `gpt-image-2.5`。它们自己都不是参考 id。

模型菜单在这两个模型上把 1K 标成高清。GPT Image 2.6 仍把它唯一的 1K 档叫标准，所以标签函数现在要接收模型参数。

## 考虑过的替代方案

**把 `modelV4` 拓宽来装新 id。** 未采用。`modelV4` 的字面量只有 `gpt-image-2.6`，改动已有属性的类型需要做兼容性评审。新增可选字段是既有的同版本做法，也与 `modelV2`、`modelV3`、`modelV4` 一致。

**发送 `outputFormat: gif`。** 厂商文档说这两个模型可以返回 GIF。本次不做，理由沿用 GPT Image 2.6 那份记录：内核本来就会保存厂商返回的 `image/gif`，而请求级格式要动内核请求体、历史行、会话事件和一个控件。以后可以单独加，不影响这两个模型 id。

**让 Host 对这两个模型拒绝 `xhigh` 和 `max`。** 未采用。可选轴在 wire 上一贯宽松，档位由菜单限制，Sunburst 也是这样。

**给所有只有高清档的模型都把 `1K` 标成标准。** 未采用。1K 是 GPT Image 2.6 唯一的尺寸，读作它的标准档。在有三个高清尺寸的模型上沿用这个标签，会掩盖它其实是最小的高清尺寸。

## 后果

`image2.model` 多两个取值。策略里列了 `image2.model` 或 `image2.hdSize` 的账号，要等运营方加入模型和尺寸后才看得到新模型；只列了 `2K` 和 `4K` 的账号仍不能用 `1K`。管理台目录必须带着同样顺序的取值，并且必须和有这两个取值的 runtime 一起或在它之后上线：角色覆盖里写了线上 runtime 不认识的值，会让 Image2 权益加载失败。

旧读取方忽略 `modelV5`；用了这两个模型的任务在旧读取方里不显示模型标签，但提示词和结果仍保留。回滚到旧构建时，写有新模型的历史行会被挪到一旁。

这两个 id 是按厂商文档加进内核清单的，没有做过真实调用探测。厂商文档现在还给 `gpt-image-2.5-sunburst` 列了 `auto`，而档位表仍然没有；本记录不改动那个模型。

## 测试

`packages/media/image-generation/tests/image-generation.spec.ts` 检查两个 id 在 1K、2K、4K 下的像素尺寸。`packages/media/image2-mode/tests/image2-mode.spec.ts` 映射每条路由，拒绝标准档和 `3K`，解析含 `auto` 的精细度，运行两个模型并检查请求体、快照、历史和 `modelV5`，并在任务和槽位两级往返 `modelV5`。`packages/media/image2-mode/tests/entitlements.spec.ts` 仅在模型和尺寸都获准时放行。ui-image2 的 spec 覆盖菜单列表、精细度与尺寸的携带、1K 标签以及按权限回退。`scripts/gen-entitlement-catalog.spec.ts` 检查已发布的取值。

## 相关

- [在 Image2 中加入 GPT Image 2.6](2026-11-06-image2-gpt-image-2-6.zh.md) — 单一 1K 路由和共享高清尺寸列表，本记录以它为基础；其中不发送 GIF 格式的决定仍然有效。
- [把 gpt-image-2.5 家族加入 Image2](2026-09-09-image2-add-gpt-2-5-models.zh.md) — 这两个模型照搬的按模型能力表和 Sunburst 路由。
- [Image2 目录排除 Flare 与 Nano Banana 2](2026-09-16-image2-model-catalog-trim.zh.md) — 那份记录移除了 `gpt-image-2.5-flare`；2.6 Flare 是另一个模型。
