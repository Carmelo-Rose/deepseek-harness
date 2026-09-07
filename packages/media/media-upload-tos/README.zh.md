---
description: "媒体上传 seam 的火山引擎 TOS provider：带签名 PUT 进私有桶，交回一个短时效预签名 URL，供组合大体积媒体输入的维护者阅读。"
kind: "package-reference"
---

# @deepseek-ai/dsh-media-upload-tos

[English](README.md) | 中文

火山引擎 TOS 的 `MediaUploadProvider`：带签名 PUT 进私有桶，交回一个短时效预签名 URL。它向 [`ctx.mediaUpload`](../media-upload/README.zh.md) 贡献能力，但不拥有该服务。

## 概述

`dsh-media-upload-tos` 把字节存进火山引擎 TOS 的桶，并交回一个推理厂商能在限定时间窗内拉取的 URL。桶保持**私有**：公读对象等于任何见过这个 URL 的人永远都能读，而预签名 GET 只在请求需要的时间内可读，之后就失效。签名在这里直接实现——对着 `node:crypto` 大约六十行，不引入厂商 SDK——因为 TOS 用的是一个小而稳定的 V4 变体，依赖本身会比它包装的东西还大。请把它和 seam 一起挂载；今天唯一的消费方是 [`dsh-tool-video-to-prompt`](../tool-video-to-prompt/README.zh.md)。不发布运行时不变式伴生入口；该包只注册一个 provider，没有独立的事件序列或可变数据关系。

## 目录

- [Provider](#provider)
- [TOS 的签名](#the-tos-signature)
- [配置](#config)
- [模型体验](#model-experience)
- [已知限制与待办事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="provider"></a>
## Provider

| 成员 | 行为 |
|---|---|
| `id` | `tos` |
| `upload` | 给字节签名并 PUT 到一个按日期分区的 key 下，然后返回一个在请求时长内有效的预签名 GET URL。 |

失败都是 `MediaUploadError`：缺凭据环境变量、或存储返回 401/403 是 `UNAUTHORIZED`；其他拒绝或传输错误是 `UPLOAD_FAILED`，并带上存储自己的响应体。调用方的 abort 原样抛出，不会被改写成存储故障。

对象 key 是 `<keyPrefix>/<YYYY>/<MM>/<DD>/<uuid>.<扩展名>`。扩展名取自 media type，其次退到调用方文件名的后缀，最后退到 `bin`；除此之外调用方的任何东西都不会进入 key。用户的文件名不该由我们发布进一个桶 URL，而随机命名意味着同一个视频上传两次也绝不会互相覆盖。

-----

<a id="the-tos-signature"></a>
## TOS 的签名

TOS 用的是它自己的 V4 变体。它既不是 AWS SigV4，也不是火山引擎通用的 `HMAC-SHA256` 方案——这两种服务端都回 `Unsupported Authorization Type`——四处细节把它们区分开：

| 细节 | TOS | AWS SigV4 |
|---|---|---|
| 算法标识 | `TOS4-HMAC-SHA256` | `AWS4-HMAC-SHA256` |
| scope 结尾段 | `request` | `aws4_request` |
| 日期 / 摘要头 | `x-tos-date`、`x-tos-content-sha256` | `x-amz-date`、`x-amz-content-sha256` |
| 签名密钥种子 | 原始 secret | 加 `AWS4` 前缀的 secret |

签错其中任何一项，失败方式是可区分的：结尾段错了会回 `AuthorizationHeaderMalformed` 并点名那个 terminal，密钥加了前缀则回 `SignatureDoesNotMatch`。只有 `host`、`x-tos-content-sha256`、`x-tos-date` 参与签名；`content-type` 不签名地随行，这样重写它的代理就无法让请求失效。

预签名 URL 把同一套签名挪进 query string（`X-Tos-Algorithm`、`X-Tos-Credential`、`X-Tos-Date`、`X-Tos-Expires`、`X-Tos-SignedHeaders`、`X-Tos-Signature`），规范请求里的负载哈希是 `UNSIGNED-PAYLOAD`。key 和有效期都在签名之内，因此一个链接既不能被改指到别的对象，也不能被拉长寿命。

-----

<a id="config"></a>
## 配置

| 键 | 默认值 | 含义 |
|---|---|---|
| `bucket` | *(必填)* | 所有对象落进的桶。缺失会在加载期失败——桶是组合层面的决定，不是环境变量。 |
| `region` | `cn-shanghai` | TOS 地域，用于凭证范围和默认 endpoint。 |
| `endpoint` | `tos-<region>.volces.com` | 不含桶名的 endpoint 主机。 |
| `accessKeyEnv` | `TOS_ACCESS_KEY_ID` | 存放火山引擎 access key id 的环境变量名。 |
| `secretKeyEnv` | `TOS_SECRET_ACCESS_KEY` | 存放火山引擎 secret access key 的环境变量名。 |
| `keyPrefix` | `dsh/media` | 所有对象落进的 key 前缀。桶被共用时，给 dsh 一个自己的前缀。 |
| `expiresSeconds` | `3600` | 调用方未指定时，预签名 URL 的有效期。 |
| `timeoutMs` | `120000` | 单请求超时。 |

```yaml
- id: media-upload
  name: '@deepseek-ai/dsh-media-upload'

- id: media-upload-tos
  name: '@deepseek-ai/dsh-media-upload-tos'
  config:
    bucket: my-bucket
    region: cn-shanghai
    keyPrefix: dsh/videos
```

凭据是每次上传时读取的，不在加载期读：这个 provider 装在一个共享 bundle 里，而那个 bundle 必须在没有凭据时也能加载起来——因此没配 key 的组合照样能起，第一次上传才失败，并点名该设哪个变量。凭据本身从不出现在配置里，出现的只有变量名。

-----

<a id="model-experience"></a>
## 模型体验

间接影响：通过实际执行上传的那个消费方；本包自身不注册任何提示词、schema 或结果文本。

#### KV Cache 影响

无。该 provider 不参与请求组装。

## 已知限制与待办事项

<a id="known-limitations-and-deferred-work"></a>

- **没有任何东西回收对象**：上传的视频在 URL 过期之后仍留在桶里。预签名链接会失效，但字节还在，并且继续占存储费用。目前给桶配生命周期规则是部署方的活；seam 没有删除操作。
- **只支持火山引擎 TOS**：换一个存储需要它自己的 provider。这里的签名是 TOS 的变体，改个 host 并不能推广到 S3 或 OSS。
- **整份负载都在内存里**：PUT 发送的是调用方已经持有的 `Uint8Array`，因此内存峰值就是文件大小。TOS 分片上传能去掉这个上限，尚未实现。
- **不校验完整性回执**：provider 不会拿存储返回的 ETag 与负载摘要做比对，因此一次被静默截断却回了 200 的 PUT，在这里发现不了。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

`src/sign.ts` 是纯函数、除 `node:crypto` 外零依赖，因此整个 wire 契约都能用固定向量在无网络下测试；`src/provider.ts` 拥有全部 fetch。请保持这条切分——正是它让签名变更可诊断。

上表那四条签名事实是对着线上 `cn-shanghai` endpoint 试出来的，而不是从文档抄的，因为官方签名文档页取不到正文。`tests/sign.spec.ts` 把每一条都单独钉住，这样将来某次悄悄向 AWS 惯例漂移的改动，会挂在一个有名字的测试上，而不是变成线上的 403。

预签名 URL 是用**与上传同一个瞬间**签的，不是用 TOS 应答之后的时间：消费方要的有效期，从它开口那一刻起算。

</details>
