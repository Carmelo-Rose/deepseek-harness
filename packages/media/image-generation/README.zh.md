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
| `resume(request, options?)` | 使用 `request.model` 轮询已检查点保存的 `request.taskId`，不重新提交 generate 请求，然后保存恢复的图片或返回终态失败快照。厂商任务进行期间，更新中的 `taskId` 会保留。 |

请求携带 `prompt`（1..8000）、`aspectRatio`（`1:1` / `3:4` / `9:16` / `4:3` / `16:9`）、`variants`（`1` / `2` / `4` / `6` / `8`）、可选 `referenceImages`（最多 6 张；http(s)/data URL 或已准入的附件，此处从不去重；设置 `slotReferenceImages` 时须省略）、可选 `slotReferenceImages`（每个变体槽一张列表，每张最多 6 张；槽 `i` 发送列表 `i`）、可选 `model`、可选 `imageSize`（`1K` / `2K` / `4K`）、可选 `quality`（`auto` / `low` / `medium` / `high` / `xhigh` / `max`）与可选 `background`（`transparent`）。默认值由消费方决定：工具默认 `aspectRatio` 为 `1:1`，Image2 UI 默认 `9:16`。

其他模型省略 `imageSize` 时使用厂商默认分辨率；Nano Banana 2.1 则默认高清 2K，包括它被设为默认模型时。除 `gpt-image-2-vip` 外的高清模型，`imageSize` 原样写入厂商请求体，与 `aspectRatio` 比例标签并列。`gpt-image-2-vip` 没有 `imageSize` 字段、也不接受比例标签，所以内核把 `aspectRatio` 标签加 `imageSize` 换算成该模型要的 `宽x高` 字符串，并不再发送 `imageSize`。`quality` 与 `background` 只在存在时原样透传——省略 `quality` 就不发这个字段（用厂商默认）；两者是否被支持取决于模型（内核不推断、不校验）。终态快照会回显实际发送的 `model`，以及生效的 `imageSize` / `quality` / `background`（若存在）。UI 上的模型名解析成哪个厂商模型由消费方决定：Image2 模式把它可见的两个模型映射到 `gpt-image-2.5` / `gpt-image-2.5-sunburst`，内核只发送拿到的值。

每个槽位：最多 `maxAttempts` 次厂商尝试；每次尝试按 `pollIntervalMs` 轮询 result 端点，直到配置的整轮 `timeoutMs` 截止时间。因此，部署给予更长预算时，已接受的任务可以在两分钟后完成。任务明确失败或鉴权被拒绝时，轮询直接返回厂商错误。软取消只挡下一次尝试或未启动的槽位——在飞的厂商请求会跑完（大概率已经计费）。结果字节下载（`redirect: 'error'`）后经 `ctx.attachments.saveImage` 落盘，落盘自带重试循环，瞬时下载失败不会再次触发厂商计费；超出附件准入限制的图片按准入错误判定该槽失败。

`./slot-result` 子路径导出 `imageGenerationSlotFailure(index, error, errorSource?, errorDetail?)`，供消费方先判定槽失败后投影错误字段。它会省略不存在的厂商详情字段，且不持有可变状态。

新生成在加载参考图或提交供应商之前，将解析后的模型和基础 URL 传入 `image-generation/admit` waterfall。准入拒绝会使运行结果拒绝兑现，不发送生成请求；每个监听器通过 `next()` 委托。[`grsai-model-status`](../grsai-model-status/README.zh.md)可选地使用此钩子阻止公告维护的线路。`resume` 收集已有供应商任务，不经过新生成准入。

对于 `async` 厂商响应，`ImageGenerationSlot.taskId` 是消费者可以检查点保存的厂商任务 ID。进程重启后，`ImageGenerationService.resume({ taskId, model })` 会在不重复计费 generate 请求的情况下收集任务；缺失或过期的任务会结算为失败。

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
| `replyType` | `json` | generate 调用的厂商 `replyType`：`json`（同步）或 `async`（返回任务 id，再由内核轮询）。当代理读超时短于慢速高清渲染时设为 `async`。 |
| `maxAttempts` | `3` | 每个槽位的厂商尝试次数。 |

```yaml
- id: image-generation
  name: '@deepseek-ai/dsh-image-generation'
  config:
    baseUrl: !!js process.env.MONO_IMAGE_BASE_URL
    apiKeyEnv: MONO_IMAGE_API_KEY
```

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

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

厂商 generate/result 路径须与 MONO_IMAGE 服务保持同步，轮询截止时间由 `timeoutMs` 控制。indirect 模型体验短式须保持恰好三个非空行，以通过包 README 门禁。

不发布运行时不变式伴生入口；每次运行都把可变状态保留在其返回的句柄内，因此除工具 registry 与附件存储自身的契约外，服务不持有跨调用事件序列或共享可变数据。

</details>
