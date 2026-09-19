---
description: "面向模型的 generate_video 工具：通过 MiniMax H3 生成短视频、轮询异步任务，并把结果 MP4 保存为持久附件。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-generate-video

[English](README.md) | 中文

## 概述

把 `generate_video` 交给模型：一次调用把提示词、画面方向、分辨率、时长与可选图片或音频参考交给 MiniMax H3。工具等待厂商任务，下载结果，校验 MP4 文件头，再通过 `ctx.attachments` 落盘；有时效的厂商 URL 不进入持久 Session 数据。省略图片 URL 时会复用最近最多九张用户附图。这是单一职责独立工具，厂商 HTTP 调用直接位于 `execute()`，不额外建立 capability seam。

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
| `generate_video` | `prompt`（必填）；`aspectRatio`（`landscape`/`portrait`，默认 `landscape`）；`resolution`（`480p`/`768p`/`1080p`，默认 `768p`）；`duration`（默认 5 秒）；可选整数 `seed`；最多 9 个 `referenceImageUrls`；最多 3 个 `referenceAudioUrls` | 提交 MiniMax H3 生成，轮询异步任务，下载并校验第一份 MP4，返回持久文件附件。`1080p` 最长 10 秒，其他分辨率最长 15 秒。省略图片 URL 时复用最近的用户图片附件。 |

-----

<a id="config"></a>
## 配置

| 键 | 默认值 | 含义 |
|---|---|---|
| `baseUrl` | `https://grsai.dakka.com.cn/v1/api/generate` | 完整生成端点。 |
| `resultUrl` | `https://grsai.dakka.com.cn/v1/api/result` | 完整异步结果端点。 |
| `apiKey` | 未设置 | 字面 API key；优先于 `apiKeyEnv`。 |
| `apiKeyEnv` | `MONO_IMAGE_API_KEY` | API key 环境变量，默认与生图共用。 |
| `model` | `minimax-h3` | 厂商模型 id。 |
| `replyType` | `async` | `async` 轮询或厂商 `json` 响应模式。 |
| `timeoutMs` | `1200000` | 整次调用预算。 |
| `pollIntervalMs` | `5000` | 两次结果读取之间的等待时间。 |
| `maxVideoBytes` | `536870912` | MP4 下载字节上限。 |

```yaml
- id: tool-generate-video
  name: '@deepseek-ai/dsh-tool-generate-video'
  config:
    apiKeyEnv: MONO_IMAGE_API_KEY
```

生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-tool-generate-video)是所有可接受字段的完整来源。

-----

<a id="model-experience"></a>
## 模型体验

### 工具 schema

#### 模型看到什么

模型看到生成的 [`generate_video` schema](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-generate-video)，其中包含时长与参考素材上限。

#### Token 影响

未限定作用域的工具注册期间，每次请求承担固定 schema 开销。

#### KV Cache 影响

schema 不变时前缀稳定。

### 工具结果

#### 模型看到什么

成功时返回紧凑中文摘要，包含时长、分辨率、方向与文件名。规范结果及持久 `tool/result.meta` 仅携带持久附件引用与显示字段；厂商 URL 和 MP4 字节均不会进入。参数校验、厂商、超时与存储失败会返回错误工具结果，模型可以说明失败或请用户调整提示词。

#### Token 影响

仅保留的摘要或错误在压缩前增加 token。

#### KV Cache 影响

只追加；结果位于可复用请求前缀之后。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **前台等待**：厂商任务运行期间工具保持活跃，不向模型暴露百分比进度。
- **单个返回视频**：只持久化第一个有效结果 URL。
- **MP4 校验有意保持窄范围**：下载器检查 ISO BMFF `ftyp` 标志和字节上限，不校验全部编解码器或轨道。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

不发布运行时不变式伴生入口。每次调用的轮询状态只存在于工具执行内；附件提供方负责文件持久化与完整性。

</details>
