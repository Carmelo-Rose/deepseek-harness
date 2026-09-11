---
description: "视频解析能力 seam（ctx.videoResolve）的 Service Definition：由平台 provider 把分享页 URL 变成可下载的视频字节，供组合视频输入的维护者阅读。"
kind: "package-reference"
---

# @deepseek-ai/dsh-video-resolve

[English](README.md) | 中文

`ctx.videoResolve` 的 Service Definition：一个平台 provider 注册表，把分享页 URL——今天是抖音链接，将来还有别的——变成可下载的视频字节。

## 概述


分享页不是视频文件。把 `https://v.douyin.com/xxx` 直接交给推理厂商只会得到 HTML，模型会把它当成视频来描述——失败是静默的，产出是编造的。这条 seam 用来堵住这个缺口：provider 注册平台知识，消费方索要字节。选择按 URL 而非按配置进行——provider 通过 `canResolve` 认领 URL——因此并排注册多个平台永远不会变成排序问题或"配了哪个 id"的问题。请至少配上一个 provider，例如 [`video-resolve-douyin`](../video-resolve-douyin/README.zh.md)。

## 目录

- [服务](#service)
- [返回字节，而不是 URL](#bytes-not-urls)
- [模型体验](#model-experience)
- [已知限制与待办事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="service"></a>
## 服务

| 成员 | 签名 | 行为 |
|---|---|---|
| `registerProvider` | `(provider) => () => void` | 注册一个平台解析器并返回其释放函数。id 重复会抛错，因此配置错误的组合会在加载时失败，而不是让恰好胜出的那个注册去解析。 |
| `canResolve` | `(url: string) => boolean` | 是否有已注册 provider 认领该 URL。某个 provider 的 `canResolve` 自己抛错时会被跳过，而不会拖垮整个 seam。 |
| `resolve` | `(request) => Promise<ResolvedVideo>` | 派发给第一个认领 `request.url` 的 provider。都不认领时抛 `VideoResolveError('NO_PROVIDER')`。 |

`VideoResolveRequest` 携带 `url`、闭区间的 `maxBytes` 上限，以及可选的 `signal`。`VideoResolveError` 把失败分类为 `NO_PROVIDER`、`UNSUPPORTED_URL`、`SOURCE_NOT_FOUND`、`DOWNLOAD_FAILED`、`VIDEO_TOO_LARGE`。

-----

<a id="bytes-not-urls"></a>
## 返回字节，而不是 URL

`ResolvedVideo` 返回的是 `data: Uint8Array` 而不是链接。这是刻意的形状：平台 CDN 直链通常只有带上平台自己的 `Referer` 才能访问，而且很快过期，所以把解析出的链接交给推理厂商得到的是一次抓取失败，而不是一段视频。只有 provider 能带上正确的请求头，因此由它下载。确实能给出公网可抓取链接的 provider 仍会把它填在 `sourceVideoUrl` 里，但那只用于诊断。

`maxBytes` 上限属于请求而不是 provider 配置，因为消费方才知道自己的天花板——对 `video_to_prompt` 来说就是 base64 请求体上限——而 provider 必须以 `VIDEO_TOO_LARGE` 失败，而不是返回一个被截断的文件。

-----

<a id="model-experience"></a>
## 模型体验

间接影响：通过实际解析视频的那个消费方；本包自身不注册任何提示词、schema 或结果文本。

#### KV Cache 影响

无。该 seam 不参与请求组装。

## 已知限制与待办事项

<a id="known-limitations-and-deferred-work"></a>

- **一个 URL 只对应一个 provider**：第一个认领该 URL 的注册胜出，失败时不会回退到第二个 provider。某个平台若有多条可行的解析策略，需要在它自己的 provider 内部表达。
- **不缓存**：每次 `resolve` 都会重新读页面、重新下载。对同一个链接反复分析，每次都要付全额成本。
- **只返回字节**：没有流式变体，解析出的视频会被完整缓冲。`maxBytes` 上限就是把这件事约束住的东西。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

请把平台知识挡在本包之外：它只负责持有 provider 并做派发，别的都不做。如果出现第二个需求不同的消费方（要 URL 而不是字节，或者要流式），请扩展结果类型，而不要让任何一方的形状去规定契约。

不发布运行时不变式伴生入口；该注册表只持有 provider 注册，没有独立的事件序列或持久数据关系。

</details>
