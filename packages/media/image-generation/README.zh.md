---
description: "图片生成服务内核（`ctx.imageGeneration`）：面向 MONO_IMAGE HTTP 厂商的共享入口，供 generate-image 聊天工具与 Image2 模式使用。可从 `cordis.yml` 配置厂商 base URL、路径、API 密钥、模型与时序预算。"
kind: "package-reference"
---

# @deepseek-ai/dsh-image-generation

[English](README.md) | 中文

图片生成内核（`ctx.imageGeneration`）：面向 MONO_IMAGE HTTP 服务的唯一共享厂商入口，服务所有生图消费方——[`generate_image`](../tool-generate-image/README.zh.md) 聊天工具与 Image2 模式。内核校验一次请求、展开为并行的变体槽位、驱动厂商（`POST` generate，抽取直链 URL 或轮询 result 端点）、按槽重试、支持软取消，并把每张结果图经附件存储落盘。刻意不拆 Service Definition / Provider / Consumer 三件套：目前只有一家厂商，出现第二家时再拆分（见 [media/README.md](../README.zh.md)）。

## 概述


为 `generate_image` 聊天工具与 Image2 模式提供唯一共享的图片生成入口，由 MONO_IMAGE HTTP 厂商支撑。一次 `generate` 调用扇出为并行的变体槽位，每个槽位在其尝试预算内重试且可软取消；产出的每张图都经附件存储落盘，作为持久引用留存。从 `cordis.yml` 指向厂商：base URL、generate 与 result 路径、API 密钥、默认模型与时序预算。内核不注册任何 prompt 或 schema，所有模型可见表面由消费工具拥有。

## 目录

- [服务](#service)
- [配置](#config)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="service"></a>
## 服务

| 方法 | 行为 |
|---|---|
| `generate(request, options?)` | 返回运行句柄：全部槽位结束后 `result` 以终态快照 resolve；`cancel()` 软取消。`options.signal` 硬中止在飞厂商请求并令 `result` reject；`options.onUpdate` 在每次槽位变化后收到新快照。 |
| `resume(request, options?)` | 使用 `request.model` 轮询已检查点保存的 `request.taskId`，不重新提交 generate 请求，然后保存恢复的图片或返回终态失败快照。原截止时间已过时，只进行一次有界结果查询；任务仍处理中就保留 ID 并失败。 |

Image2 也可使用[商品套图服务](../product-pipeline/README.zh.md#service)提供的可选 `ctx.imageLogoRemoval`。它接收已验证的附件字节并返回处理后的 PNG 或 JPEG。识别不确定或修补失败时，该图片处理失败。

`resolveImageReferenceDispatch`（来自 `@deepseek-ai/dsh-image-generation/reference-dispatch` 子路径）把一条提示词和原图数量读成 `joint`、`each` 或 `clarify`。它不调用厂商。Image2 和 `generate_image` 在组装内核请求前使用它。两张及以上原图的普通修改是 `each`：每张原图各改一次。这个读法不含调用方选的张数；Image2 和 `generate_image` 在组装内核请求时再应用它。明确的合成、海报或共同参考是 `joint`，同时说出版本也一样。一张图作用到另一张图上的提示词也是 `joint`，与逐图读法出现之前所有多图请求一致：用图号或位置指图（`图1`、`图片2`、`第二张`、`另一张`）、把商品或衣服放到另一张图上（`换到`、`放到`、`穿上`、`身上`），或参考某张图的样子。共同参考（`一起参考`）可以同时带修改。这两类提示词同时又说每张各自修改（`每张`、`分别`）时是 `clarify`。没有这些说法的版本要求，或互相冲突的提示词，是 `clarify`。`clarify` 带原因：提示词本身冲突是 `conflict`，逐图修改又要求参考模型是 `reference-models`；`imageReferenceClarifyText` 对两种原因各有一句给用户的话。带 `slotReferenceImages` 的请求可以用 1 到 8 的任意 `variants`，因为每个槽位各自调用一次厂商；共享参考图的请求仍只接受 `VARIANT_COUNTS` 里的值。

请求携带 `prompt`（1..8000）、`aspectRatio`（`1:1` / `3:4` / `9:16` / `4:3` / `16:9`）、`variants`（`1` / `2` / `4` / `6` / `8`）、可选 `referenceImages`（最多 6 张；http(s)/data URL、png/jpeg/webp 绝对路径或已准入的附件，此处从不去重；设置 `slotReferenceImages` 时须省略）、可选 `slotReferenceImages`（每个变体槽一张列表，每张最多 6 张；槽 `i` 发送列表 `i`）、可选 `model`、可选 `imageSize`（`1K` / `2K` / `4K`）、可选 `quality`（`auto` / `low` / `medium` / `high` / `xhigh` / `max`）与可选 `background`（`transparent`）。默认值由消费方决定：工具默认 `aspectRatio` 为 `1:1`，Image2 UI 默认 `9:16`。

其他模型省略 `imageSize` 时使用厂商默认分辨率；Nano Banana 2.1 则默认高清 2K，包括它被设为默认模型时。除 `gpt-image-2-vip` 外的高清模型，`imageSize` 原样写入厂商请求体，与 `aspectRatio` 比例标签并列。`gpt-image-2-vip`、`gpt-image-2.5-flare`、`gpt-image-2.5-sunburst`、`gpt-image-2.6-flare` 与 `gpt-image-2.6-sunburst` 没有 `imageSize` 字段、也不接受比例标签，所以内核把 `aspectRatio` 标签加 `imageSize` 换算成该模型要的 `宽x高` 字符串，并不再发送 `imageSize`。`-flare` 与 `-sunburst` 这几个 id 是按厂商文档加进这份清单的，没有做过真实调用探测。`quality` 与 `background` 只在存在时原样透传——省略 `quality` 就不发这个字段（用厂商默认）；两者是否被支持取决于模型（内核不推断、不校验）。终态快照会回显实际发送的 `model`，以及生效的 `imageSize` / `quality` / `background`（若存在）。UI 上的模型名解析成哪个厂商模型由消费方决定：Image2 模式把它可见的两个模型映射到 `gpt-image-2.5` / `gpt-image-2.5-sunburst`，内核只发送拿到的值。

`auto` 模式下，单张 1K、2K 或厂商默认尺寸使用 `json`。4K、多槽位请求或调用方标记了 `partOfBatch` 的请求使用 `async`。每个槽位独立提交，最多 `maxAttempts` 次。单次请求的 `replyType` 或 `maxAttempts` 优先于服务配置。厂商返回任务 ID 后，轮询或下载失败都不会再次提交 generate 请求。正常轮询使用 `pollIntervalMs`，瞬时失败会退避，最长间隔为 `pollBackoffMaxMs`。generate、轮询、响应体读取和下载共用一个截止时间。软取消阻止下一次提交或尚未启动的槽位，已接单的任务继续完成。结果字节经 `ctx.attachments.saveImage` 提交，使用独立的保存重试循环。超出附件准入限制的图片会使该槽失败。

厂商导致失败的槽位，把厂商自己的消息保存在 `errorDetail`，并把厂商返回的原始 JSON 失败体（截断到 2000 个代码单元）保存在 `errorRaw`；HTTP 拒绝和厂商报告为 `failed` 的任务都适用。厂商返回非 JSON 响应体或失败来自本地时，不存在 `errorRaw`。

`./slot-result` 子路径导出 `imageGenerationSlotFailure(index, error, errorSource?, errorDetail?)`，供消费方先判定槽失败后投影错误字段。它会省略不存在的厂商详情字段，且不持有可变状态。

新生成在加载参考图或提交供应商之前，将解析后的模型和基础 URL 传入 `image-generation/admit` waterfall。准入拒绝会使运行结果拒绝兑现，不发送生成请求；每个监听器通过 `next()` 委托。[`grsai-model-status`](../grsai-model-status/README.zh.md)可选地使用此钩子阻止公告维护的线路。`resume` 收集已有供应商任务，不经过新生成准入。

对于 `async` 厂商响应，`options.onTaskAccepted({ slotIndex, taskId, model, deadline })` 必须等消费方持久写入完成后才兑现，内核随后才开始轮询或下载。检查点写入拒绝时，该槽以 `errorCode: 'task-checkpoint-failed'` 结束，并保留任务 ID。取结果失败也会保留 ID；附件成功提交后才清除。进程重启后，`resume({ taskId, model }, { deadline })` 会按原有的绝对 epoch 毫秒截止时间收集同一个任务。原截止时间已过时，可以通过一次有界结果查询收取供应商已返回的图片；查询和图片下载使用新的配置时限。若仍处理中或查询结果不确定，则保留任务 ID 并失败，不再轮询。省略 `deadline` 时使用配置的整轮预算。

`options.onBeforeSubmit(slotIndex, attempt)` 在每次提交供应商前执行，可以等待调用方持久写入在途检查点。设置 `keepCollectingAccepted: true` 后，`generate` 和 `resume` 会在已接单任务超时或收取结果不确定时继续执行有界查询。每次新查询沿用原任务 id 和配置的轮询退避；只有供应商明确失败、图片保存成功或调用方取消才停止收取。该选项不会重试失败的接单检查点。

查询返回 HTTP 401/403 时，任务仍视为已接单。原时限内，内核会持续有限轮询，并在每次查询时重新解析配置的凭据。原时限过后，`resume` 只进行一次有界结果查询。查询时限以 401/403 结束时，槽位保留任务 ID 并返回 `query-auth-failed`。调用方必须报告结果尚未确认并保留恢复状态，以便修复凭据后再次调用 `resume`。提交或查询返回 HTTP 2xx 或 400 且状态为 `failed` 或 `violation` 时，分别以 `vendor-task-failed` 或 `vendor-task-violation` 结算。

异步提交的响应丢失，或响应没有可用图片及任务 ID 时，以 `errorCode: 'submission-outcome-unknown'` 结算，不自动重新提交。消费方负责明确报告并决定是否手动重试，因为是否接单和计费尚不明确。准入和请求校验失败仍在提交前拒绝兑现。其他稳定错误码区分厂商请求拒绝、已接受任务失败、截止时间耗尽及保存失败。

<a id="config"></a>
## 配置

| 键 | 默认值 | 含义 |
|---|---|---|
| `baseUrl` | 省略 | MONO_IMAGE 厂商基础 URL。无默认值：缺少它的组合加载成功、首次 `generate` 调用时才响亮失败。部署从 `MONO_IMAGE_BASE_URL` 派生。 |
| `generatePath` | `/v1/api/generate` | `baseUrl` 下的厂商 generate 路径。 |
| `resultPath` | `/v1/api/result` | `baseUrl` 下的厂商 result 轮询路径。 |
| `apiKey` | 省略 | 字面量厂商 API 密钥。非空时优先于 `apiKeyEnv`。没有内置密钥。 |
| `apiKeyEnv` | `MONO_IMAGE_API_KEY` | 持有厂商 API 密钥的环境变量。 |
| `model` | `gpt-image-2.5` | 请求省略 `model` 时使用的厂商模型。 |
| `timeoutMs` | `180000` | 覆盖全部槽位与尝试的整轮预算（毫秒）。 |
| `pollIntervalMs` | `3000` | 厂商 result 轮询间隔（毫秒）。 |
| `pollBackoffMaxMs` | `30000` | 瞬时轮询失败后的最长间隔（毫秒），不短于 `pollIntervalMs`。 |
| `replyType` | `auto` | 按尺寸和批次选择。设为 `json` 固定使用同步响应，设为 `async` 固定使用任务 ID 收取。Web Host 读取 `MONO_IMAGE_REPLY_TYPE`。 |
| `maxAttempts` | `3` | 每个槽位的厂商尝试次数。 |

```yaml
- id: image-generation
  name: '@deepseek-ai/dsh-image-generation'
  config:
    baseUrl: !!js process.env.MONO_IMAGE_BASE_URL
    apiKeyEnv: MONO_IMAGE_API_KEY
```

## Nano Banana 3 透明背景与图层

Nano Banana 3 透明生图使用 Gemini 格式接口，结果须为含实际透明像素的 PNG。Grsai Gemini 兼容接口沿用 MONO_IMAGE 鉴权配置。若 Grsai 模型名与 `gemini-nano-banana-3` 不同，通过 `MONO_IMAGE_NANO_GRSAI_MODEL` 配置。

`MONO_IMAGE_NANO_ALPHA_PROVIDER` 和 `MONO_IMAGE_NANO_LAYERS_PROVIDER` 接受 `auto`、`grsai` 或 `google`。Auto 先走已配置的 Grsai 接口。若提交时明确拒绝该接口且尚未接单，可切到 Google。Grsai 拆层通过 `/v1/api/generate` 提交 `nano-banana-3` 4K 请求并收取完整的异步结果。`splitNanoLayers` 将调用方说明包上固定的整画布 PNG 输出要求；没有说明字段的已记录拆分则重发原先的英文指令。Host 将唯一的不透明 PNG 放到底层，保留透明前景的相对顺序。生图超时为默认的 180 秒时，拆层超时为 360 秒。另行配置的超时也适用于拆层。

使用 Google 时配置 `GOOGLE_CLOUD_PROJECT`，为服务进程配置可访问 Vertex AI 的 Google 应用默认凭据。可选的 `MONO_IMAGE_NANO_GOOGLE_OUTPUT_BUCKET` 将图层写入已有 Cloud Storage 桶的 `dsh-image2-layers/` 前缀。为服务账号授予对象读写权限，并为该前缀配置生命周期清理。

<a id="model-experience"></a>
## 模型体验

间接，经 dsh-tool-generate-image：内核不注册任何 prompt 或 schema；工具拥有全部模型可见表面。

#### KV Cache 影响

内核不贡献模型上下文；只有已注册的工具 schema 与其保留的结果影响 token 与缓存复用。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- **结果图不缩放**：单边超出附件准入限制（2000px）的图片按准入错误判定该槽失败；内核绝不在准入政策背后偷偷 resize。
- **落盘媒体类型取自声明**：落盘媒体类型来自厂商响应的 `content-type`（未知类型回退 `image/png`）；附件存储会用解码字节校验，厂商头撒谎则该槽失败。
- **结果不去重**：多槽产出完全相同的厂商输出时，按内容寻址存储每个槽各自落盘（`attachmentId` 相同），这是有意行为。
- **逐图读法** — 多张图的普通修改读成每张原图各改一次。这个读法不含调用方选的张数。明确的合成、海报、共同参考，一张图作用到另一张图上（换装、把商品放进场景、参考风格），以及没有修改要求也没有版本要求的提示词，仍是联合参考。判断依据是一份固定的中文说法表，表外的跨图说法仍会读成逐图修改。没有这些说法的版本要求，或互相冲突时是 `clarify`，并且不调用厂商。暂不支持每张原图出多个版本。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

厂商 generate/result 路径须与 MONO_IMAGE 服务保持同步，轮询截止时间由 `timeoutMs` 控制。indirect 模型体验短式须保持恰好三个非空行，以通过包 README 门禁。

不发布运行时不变式伴生入口；每次运行都把可变状态保留在其返回的句柄内，因此除工具 registry 与附件存储自身的契约外，服务不持有跨调用事件序列或共享可变数据。

</details>
