---
description: "面向模型的 `generate_image` 工具：经共享 image-generation 内核调用 MONO_IMAGE 厂商生图，供选择或配置模型驱动生图的用户与维护者阅读。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-generate-image

[English](README.md) | 中文

面向模型的 `generate_image` 工具：经共享的 [`ctx.imageGeneration`](../image-generation/README.zh.md) 内核调用 MONO_IMAGE 厂商生图。工具把模型参数加上最近的会话附件解析为一次内核请求，前台等到全部变体槽位结束（模型需要结果才能叙述），并返回紧凑的规范值——图片按附件引用，绝不内嵌图片内容。厂商端点配置在 `image-generation` 服务上，不在此包。

## 概述


把 `generate_image` 工具交给模型：一次调用把提示词、宽高比、变体数量与可选参考图合成一次对共享 [`image-generation`](../image-generation/README.zh.md) 内核的请求。它把最近的会话附件与参数一并解析，前台等到所有变体槽位结束，并返回一个紧凑的值——按附件引用已落盘图片，绝不内嵌内容——同时报告每个槽位的图片或其失败。模型省略参考图时，它发送最近最多 6 张用户会话附图。厂商端点在内核上配置，不在此包。

## 目录

- [工具](#tool)
- [配置](#config)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="tool"></a>
## 工具

| 工具 | 参数 | 行为 |
|---|---|---|
| `generate_image` | `prompt`（必填）、`model`（可选 `nano-banana-2.1` 或 `nano-banana-3`，省略使用内核配置的默认模型）、`imageSize`（可选 `1K` / `2K` / `4K`。Nano Banana 2.1 默认使用 2K）、`aspectRatio`（可选枚举，默认 `1:1`）、`variants`（可选枚举 `1/2/4/6/8`，默认 `1`）、`referenceImageUrls`（可选，最多 6 个 http(s) URL 或 png/jpeg/webp 绝对路径） | 多张图的普通修改发一次内核请求，每个槽位一张原图、提示词相同，各原图在工具时限内并行生成；忽略 `variants`，每张原图出一张。`perImage` 为 true，`variants` 是原图数，`sources` 列出每一张原图。`images` 只保留成功图，每张带 `sourceIndex`，不能按数组下标对原图。失败的槽位留在原序号，不影响其他张。内核在任何槽位开始前拒绝请求时，整次调用失败，和联合参考一样。`not-run` 只出现在旧版串行实现记录的结果里。一张图作用到另一张图上（换装、把商品放进场景、参考风格）的提示词仍是联合参考。明确的海报或共同参考仍联合，即使同时说出版本，`variants` 是这次请求的总输出张数。单独「分别出两版」、普通修改再要求多个版本，或普通修改和合成同时出现时，抛出 `ask_user_question` 指引且不调用厂商。省略 `referenceImageUrls` 时仍复用最近的用户附图。 |

-----

<a id="config"></a>
## 配置

| 键 | 默认值 | 含义 |
|---|---|---|
| `toolFeature` | 省略 | 仅在请求携带匹配功能标记的 Agent Turn 中启用宿主注册；省略时按普通工具注册。 |
| `timeoutMs` | `180000` | 协作式工具调用预算（毫秒），按并行槽位加重试设定；挂到 `ToolDefinition.timeoutMs`。 |

```yaml
- id: image-generation
  name: '@deepseek-ai/dsh-image-generation'
  config:
    baseUrl: !!js process.env.MONO_IMAGE_BASE_URL
    apiKeyEnv: MONO_IMAGE_API_KEY

- id: tool-generate-image
  name: '@deepseek-ai/dsh-tool-generate-image'
```

-----

<a id="model-experience"></a>
## 模型体验

### 工具 schema

#### 模型看到什么

模型看到生成的 [`generate_image` schema](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-generate-image)。 配置 `toolFeature` 后，仅请求选中的 Agent Turn 可见此 schema；普通输入、Turn 结束和卸载会撤销访问。参见[功能工具注册](../../core/tools/README.zh.md)。

#### Token 影响

工具注册且未限定作用域时，每次请求固定 schema 开销。

#### KV Cache 影响

schema 不变则前缀稳定。配置驱动的 `timeoutMs` 变化或插件生命周期可能从首个变化的 schema token 起使复用失效。

### 工具结果

#### 模型看到什么

成功调用返回文本摘要（`render`）：生成张数、每张尺寸、每个失败槽位的原因——绝不输出 image block，因为附件会跟随会话后续每个请求，非视觉路由会被毒化。规范值以附件引用携带同样事实。持久化的 `tool/result.meta` 只存小字段（附件 id、比例、槽位事实）；`data:` URL 绝不出现。全部失败也以摘要 resolve，模型可以如实转述原因；内核校验失败与厂商未配置（缺 `baseUrl` 或密钥）返回 `Error: <message>` 并标记 `isError`，会话模型可以继续。工具绝不调用 `concludeTurn()`。

#### Token 影响

只有保留的结果或错误增加 token；压缩前持续重发。

#### KV Cache 影响

只追加；结果跟在可复用请求前缀之后，不使既有 KV-cache 条目失效。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- **此处没有模板层**：Workbench Image2 模板在 Image2 UI 里编译为提示词文本加参考图；`templateId` 绝不进入模型可见 schema。
- **逐图读法** — 多张参考图的普通修改每张原图出一张，与 `variants` 无关。明确的合成、海报或共同参考仍是联合参考。没有这些说法的版本要求或冲突时，要求模型调用 `ask_user_question`，并且不生成。
- **前台等待**：`execute()` 阻塞到全部槽位结束；厂商长轮询让调用时长等于槽位预算，而不是流式表面。
- **自动参考图取最新**：省略 `referenceImageUrls` 时按时间正序取最近最多 6 张用户附图，对齐 Workbench 工具契约。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

本包是共享 `image-generation` 内核之上的薄工具层；base URL 与 API key 配置位于该服务，不在此包。若内核将来提供流式或后台面，再审视前台槽位等待与取最新的附件解析。

不发布运行时不变式伴生入口；该包只注册一个无状态工具，其输出是 registry 拥有的工具调用事件，加上存储拥有的附件。

</details>
