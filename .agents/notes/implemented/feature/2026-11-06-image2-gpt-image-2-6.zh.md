# Agent Note: 在 Image2 中加入 GPT Image 2.6

Status: implemented

[English](2026-11-06-image2-gpt-image-2-6.md) | 中文

## 问题

Image2 需要一条可选的 `gpt-image-2.6` 路由，能以 1K 运行，并保留厂商返回的 GIF。本仓库的 MONO_IMAGE 生成请求体没有输出格式字段，也没有现场调用确认过该 id 的像素尺寸或精细度约定。

## 决策

`gpt-image-2.6` 是排在 Sunburst 之后的 Image2 模型。它只有高清档，且唯一的高清尺寸是 `1K`。`resolveImage2Model` 发送厂商模型 `gpt-image-2.6`，带 `imageSize: '1K'` 和比例标签。它不在 `PIXEL_DIMENSION_MODELS`、`IMAGE2_EFFORT_MODELS` 或透明背景厂商集合中。

`IMAGE2_HD_SIZES` 为 `['1K', '2K', '4K']`。这份列表同时供 `image2.hdSize` 权益和快照 `imageSize` 使用。其他模型的 `hdSizes` 保持原样，因此它们的清晰度菜单和历史行仍然拒绝 `1K`。策略里只列出 `2K` 和 `4K` 的账号，要等策略加入 `1K` 才能使用。没有策略时仍表示整份列表。

GPT Image 2.6 的选择写入可选的 `modelV4`。`model`、`modelV2` 和 `modelV3` 保持原先的模型 id。`SESSION_FORMAT_VERSION` 不变。`image2_history` 域保持版本 3；行 schema 按能力表原地加宽。

`image/gif` 仍是内核已经为每个模型接受的结果媒体类型。Image2 不发送 `output_format`、`frame_count` 或 `frame_duration_ms`。

该主模型的参考调用与 GPT Image 2.5 和 Sunburst 相同：GPT Image 2，加上 Nano Banana Fast、Nano Banana 2 Lite 和 Nano Banana 2.1。

## 考虑过的替代方案

**发送 OpenAI 风格的 `output_format: gif` 请求体。** 未采用。本仓库的 MONO_IMAGE 请求体是 `model`、`prompt`、`images`、`aspectRatio`，以及可选的 `imageSize`、`quality`、`background` 和 `replyType`。那些 GIF 字段不属于该请求体。

**把 1K 当成隐式标准档并省略 `imageSize`。** 未采用。标准档已经表示“不发送尺寸”。所要的 1K 路由是现有的高清尺寸列表，内核已经接受 `1K`。

**把 `1K` 加进每个模型的 `hdSizes`。** 未采用。只有 `gpt-image-2.6` 被确认接受 1K。共享尺寸列表仍必须包含 `1K`，因为权益和快照 `imageSize` 用的是同一份列表。

**把 1K 编成像素尺寸。** 未采用。像素尺寸编码只记录在 `gpt-image-2-vip`、flare 和 sunburst 上。这个 id 没有这类记录。

## 后果

权益目录的 `image2.hdSize` 取值为 `1K`、`2K` 和 `4K`。运营方可以授予 `1K`，而旧模型的菜单行不会因此出现 1K。只有厂商响应是 `image/gif` 时才会得到 GIF；组图器没有格式控件。旧读取方忽略 `modelV4`，仍能展示选择留在 `model`、`modelV2` 或 `modelV3` 上的任务。

## 测试

`packages/media/image2-mode/tests/image2-mode.spec.ts` 映射 1K 路由，拒绝其他模型的 1K，并检查 1K 运行发送比例标签加 `imageSize`、不带格式字段、存储 `image/gif`、写入 `modelV4`。`packages/media/image2-mode/tests/entitlements.spec.ts` 仅在模型和 `1K` 都获准时放行该路由。

## 相关

- [把 gpt-image-2.5 家族加入 Image2](2026-09-09-image2-add-gpt-2-5-models.zh.md) — 本路由所扩展的按模型能力表和共享高清尺寸列表。
- [Image2 目录排除 Flare 与 Nano Banana 2](2026-09-16-image2-model-catalog-trim.zh.md) — 目录仍排除这些 id；本记录在它们旁边增加一个模型。
