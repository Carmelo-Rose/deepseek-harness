---
description: "面向模型的 generate_video 工具：通过 MiniMax H3 或 Wan 3.0 生成视频、轮询异步任务，并把结果 MP4 保存为持久附件。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-generate-video

[English](README.md) | 中文

## 概述

使用各模型支持的输出参数和参考素材生成 MiniMax H3 或 Wan 3.0 视频。两者最长十五秒；H3 在1080p下最长十秒。Wan 接受当前 Session 的参考 MP4 与可选图片。工具和 Web 直接请求共用参数校验、GrsAI 提交、轮询和 MP4 持久存储，服务商结果链接和编码后的视频字节不进入 Session 数据。

## 目录

- [工具](#tool)
- [配置](#config)
- [帽子参考模板](#hat-reference-template)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="tool"></a>
## 工具

| 工具 | 参数 | 行为 |
|---|---|---|
| `generate_video` | 必填 `prompt`；可选启用的 `model`、数值比例 `aspectRatio`、`resolution`、`duration`、`seed`、H3专属 `promptSkill`；图片/音频链接、成对 `firstFrame`/`lastFrame`，或本次消息的 `referenceVideoAttachmentId` 及 `startSeconds`/`requireAudio` | 校验模型限制，提交一次、轮询并持久保存第一份 MP4。省略图片链接时使用最后一条直接用户消息的图片，显式空数组禁用。首尾帧排斥其他参考素材，视频参考排斥独立音频。 |

H3 支持 `16:9`/`9:16`、480p/768p/1080p、1–15秒（1080p为1–10秒）、九张图与三段音频。Wan 支持 `16:9`/`9:16`/`21:9`/`4:3`/`1:1`/`3:4`、480p/720p/1080p、3–15秒、十张图与五段各不超过十五秒的音频。默认五秒、`16:9`；H3默认768p，Wan默认720p。远端音频时长由服务商验证。

Wan 视频参考请求由 Host 将一个 MP4 编码为 data URI，置于 `videos[].url`，明确指定起始秒数与声音策略。直接调用方提供归当前 Session 所有的上传凭据，模型工具选择最后一条用户消息附上的文件。源视频与输出附件使用不同角色，输入字节与完整编码请求大小在提交前受限。此接口允许视频参考与图片组合，不与首尾帧或独立音频组合。

-----

<a id="config"></a>
## 配置

挂载 Session、Session Projection 与 Agent 服务时，此包还为 [Web 输入框](../../client/ui-generate-video/README.zh.md)提供生成的视频 Remote。直接请求使用同一份服务商配置，不创建 LLM Turn。运行与终态检查点保存提示词、输出参数、参考图和持久 MP4，供 Session 回放使用。服务商错误记录为失败检查点，本地取消记录为停止检查点。Host 重启后恢复 Session 时，将遗留任务标记为停止，不再次提交厂商请求。

挂载 Session 标题服务时，未命名会话受理首个直接视频任务后，以 Host 本地日期命名为 `视频生成 - MMDD`。后续任务保留会话名。

查询结果时遇到网络故障，或 GrsAI 返回结果不存在，生成器会在 `timeoutMs` 内继续查询原任务 ID。MP4 下载遇到连接失败时最多尝试三次，相邻两次间隔 `pollIntervalMs`。仅在发送前连接失败时自动重试一次；提交超时、中断或重定向时结果不确定，不会重新提交。请配置最终生成地址：提交不会跟随重定向。Host 在 `$DSH_HOME/storages/video_generation_diagnostics.jsonl` 追加任务 ID、可用的会话 ID、阶段、收到的厂商任务 ID、厂商状态及安全错误代码或类别，不记录提示词、素材、链接或凭据。

| 键 | 默认值 | 含义 |
|---|---|---|
| `toolFeature` | 省略 | 仅在请求携带匹配功能标记的 Agent Turn 中启用宿主注册；省略时按普通工具注册。 |
| `baseUrl` | `https://grsai.dakka.com.cn/v1/api/generate` | 完整生成端点。 |
| `resultUrl` | `https://grsai.dakka.com.cn/v1/api/result` | 完整异步结果端点。 |
| `apiKey` | 未设置 | 字面 API key；优先于 `apiKeyEnv`。 |
| `apiKeyEnv` | `MONO_IMAGE_API_KEY` | API key 环境变量，默认与生图共用。 |
| `model` | `minimax-h3` | 默认受支持模型，必须已启用。 |
| `enabledModels` | `[minimax-h3, wan-3.0]` | 向调用方提供的不同模型，未知 ID 导致配置失败。 |
| `maxReferenceVideoBytes` | `33554432` | 参考 MP4 字节上限，编码前及读取中检查。 |
| `maxRequestBytes` | `134217728` | base64编码后完整 JSON 请求的字节上限。 |
| `replyType` | `async` | `async` 轮询或厂商 `json` 响应模式。 |
| `timeoutMs` | `1200000` | 生成预算；异步直接调用和工具调用会加上提交预算。帽子参考模板将其作为整次调用预算。 |
| `submissionTimeoutMs` | `120000` | 异步提交和响应的最长时间，两次连接尝试共用。同步 `json` 响应使用 `timeoutMs`。 |
| `pollIntervalMs` | `5000` | 两次结果读取之间的等待时间。 |
| `maxVideoBytes` | `536870912` | MP4 下载字节上限。 |
| `registerTool` | `true` | 是否注册面向模型的 `generate_video` 工具。`false` 时只保留 `videoGeneration` Remote（共享 web-app bundle 使用此值，使生成保留在直接 Remote 路径上）。 |

```yaml
- id: tool-generate-video
  name: '@deepseek-ai/dsh-tool-generate-video'
  config:
    apiKeyEnv: MONO_IMAGE_API_KEY
```

生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-tool-generate-video)是所有可接受字段的完整来源。

<a id="hat-reference-template"></a>
### 帽子参考模板

Web 输入框的 `hat-reference-v1` 模板携带一张产品图和归当前 Session 所有的原视频上传凭据，调用 `videoGeneration.remake`。流程读取前十秒，分析动作与产品，通过 `imageGeneration` 修正首帧及最多两张遮挡参考帧，再生成一条 480p H3 视频并在本地回贴原声。调用服务商前，商品参考图编码为最长边 1536 像素的 JPEG，原始上传图继续保存。请求的仿拍只改变头戴帽子，手持帽子继续作为参考对象。输入素材、分析、编辑提示词、修正参考帧及结果保存在 `video/generation` 检查点中。

Grsai 同步生图请求超过连接超时时，可在 Web Host 环境中设置 `MONO_IMAGE_REPLY_TYPE=async`。`MONO_IMAGE_TIMEOUT_MS` 配置共享生图服务的预算（默认 180000）；`MONO_IMAGE_MAX_ATTEMPTS=1` 禁用单次生图运行内的厂商重新提交（默认 3）。分析使用配置的 `VIDEO_VISION_*` 端点，租户只需选择模板并附上两个素材文件。模板不依赖 OpenMontage。

流程需要已启用的 `minimax-h3` 模型、`fileUploads`、`fs`、`subprocess`、`videoPromptAnalysis`、`imageGeneration`、FFmpeg/FFprobe，以及与 Host 共享的执行文件系统。`maxSourceBytes` 默认 100 MiB，`ffmpegCommand` 与 `ffprobeCommand` 指定部署使用的可执行程序。不支持的多镜头或多人视频在参考图生成前停止。失败或中断任务不会自动重新提交。最多三次参考图生成和一次视频生成可能产生费用；生图服务商按自身配置决定重试次数。

计划会在付费生图或生视频之前，按共享配置 `maxInlineBase64Bytes` 校验内嵌分析片段。预览属于生成式仿拍。人物、产品文字、遮挡前后一致性和口型都需人工审片；回贴原声只保留录音，不能锁定嘴部动作。原台词不会自动改成新产品文案。

-----

<a id="model-experience"></a>
## 模型体验

### 工具 schema

#### 模型看到什么

模型看到生成的 [`generate_video` schema](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-generate-video)，其中包含时长与参考素材上限。 配置 `toolFeature` 后，仅请求选中的 Agent Turn 可见此 schema；普通输入、Turn 结束和卸载会撤销访问。参见[功能工具注册](../../core/tools/README.zh.md)。

#### Token 影响

未限定作用域的工具注册期间，每次请求承担固定 schema 开销。

#### KV Cache 影响

schema 不变时前缀稳定。

### 工具结果

#### 模型看到什么

成功时返回紧凑中文摘要，包含模型、时长、分辨率、比例与文件名。规范结果及持久 `tool/result.meta` 仅携带持久附件引用与显示字段；厂商 URL 和 MP4 字节均不会进入。参数校验、厂商、超时与存储失败会返回错误工具结果，模型可以说明失败或请用户调整提示词。

#### Token 影响

仅保留的摘要或错误在压缩前增加 token。

#### KV Cache 影响

只追加；结果位于可复用请求前缀之后。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **前台等待**：厂商任务运行期间工具保持活跃，不向模型暴露百分比进度。
- **单个返回视频**：只持久化第一个有效结果 URL。
- **MP4 校验有意保持窄范围**：下载器检查 ISO BMFF `ftyp` 标志和字节上限，不校验全部编解码器或轨道。
- **无法确认是否送达的提交不会重试**：检查点会说明服务商可能已经接受该任务。该任务仍可能完成并计费。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

不发布运行时不变式伴生入口。直接任务投影从已提交检查点派生，本地取消状态保留在单次操作内，附件提供方负责文件持久化与完整性。

</details>
