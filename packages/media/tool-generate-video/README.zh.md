---
description: "面向模型的 generate_video 工具：通过 MiniMax H3 生成短视频、轮询异步任务，并把结果 MP4 保存为持久附件。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-generate-video

[English](README.md) | 中文

## 概述

根据提示词、方向、分辨率、时长及可选图片或音频参考生成 MiniMax H3 视频。模型工具 `generate_video` 与 Web 直接请求共用厂商提交、轮询、MP4 校验和持久附件存储；会过期的厂商 URL 不进入 Session 数据。省略工具图片 URL 时，使用最后一条直接用户消息中的最多九张图片；直接请求只使用本次上传的图片。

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
| `generate_video` | `prompt`（必填）；`aspectRatio`（`landscape`/`portrait`，默认 `landscape`）；`resolution`（`480p`/`768p`/`1080p`，默认 `768p`）；`duration`（默认 5 秒）；可选整数 `seed`；最多 9 个 `referenceImageUrls`；最多 3 个 `referenceAudioUrls` | 提交 MiniMax H3 生成，轮询异步任务，下载并校验第一份 MP4，返回持久文件附件。`1080p` 最长 10 秒，其他分辨率最长 15 秒。省略图片 URL 时仅使用最后一条直接用户消息的附图，显式空数组禁用参考图。 |

-----

<a id="config"></a>
## 配置

挂载 Session 与 Session Projection 服务时，此包还为 [Web 输入框](../../client/ui-generate-video/README.zh.md)提供生成的视频 Remote。直接请求使用同一份服务商配置，不创建 LLM Turn。运行与终态检查点保存提示词、输出参数、参考图和持久 MP4，供 Session 回放使用。服务商错误记录为失败检查点，本地取消记录为停止检查点。Host 重启后恢复 Session 时，将遗留任务标记为停止，不再次提交厂商请求。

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

不发布运行时不变式伴生入口。直接任务投影从已提交检查点派生，本地取消状态保留在单次操作内，附件提供方负责文件持久化与完整性。

</details>
