---
description: "媒体上传能力 seam 的 Service Definition（ctx.mediaUpload）：把消费方手里的字节变成别人能拉取的 URL，供组合大体积媒体输入的维护者阅读。"
kind: "package-reference"
---

# @deepseek-ai/dsh-media-upload

[English](README.md) | 中文

`ctx.mediaUpload` 的 Service Definition：一个存储 provider 注册表，把消费方手里的字节变成别人能拉取的 URL。

## 概述

推理厂商读不到本进程的内存，也读不到本网络的文件系统。把字节内嵌成 base64 data URL 是绕开这一点的办法，但**只对小负载成立**：厂商对编码后请求体的上限，远低于它们通过 URL 能接受的体积——同一个模型，DashScope 内嵌只给 10MB，走 URL 却给到 2GB——所以再大一点的东西必须先落到某个可拉取的地方。`dsh-media-upload` 就是这条 seam。这个"某个地方"到底在哪（哪个云、哪个桶、公读还是预签名、活多久），是部署自己的决定，正是这一点让它成为 seam 而不是一个工具函数。该服务不掌握任何存储知识，自身也不做任何 I/O。请挂载它并配上一个 provider，例如 [`dsh-media-upload-tos`](../media-upload-tos/README.zh.md)；今天唯一的消费方是 [`dsh-tool-video-to-prompt`](../tool-video-to-prompt/README.zh.md)。不发布运行时不变式伴生入口；该注册表只持有 provider 注册，没有独立的事件序列或持久数据关系。

## 目录

- [服务](#service)
- [选择哪个 provider](#selection)
- [模型体验](#model-experience)
- [已知限制与待办事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="service"></a>
## 服务

| 成员 | 签名 | 行为 |
|---|---|---|
| `registerProvider` | `(provider) => () => void` | 注册一个存储后端并返回其 disposer。id 重复会抛错，因此配错的组合会在加载期失败，而不是让某个碰巧胜出的注册去存东西。 |
| `available` | `boolean` | 上传是否会有 provider 可派发。消费方在"内嵌还是上传"之间做选择**之前**读它，因此挂了 seam 却没有可用 provider 的组合应当回答 false，而不是等到调用时才失败。 |
| `upload` | `(request) => Promise<UploadedMedia>` | 通过选中的 provider 存一个文件。没有选中任何 provider 时抛 `MediaUploadError('NO_PROVIDER')`。 |

`MediaUploadRequest` 携带 `data`、其 `mediaType`、可选的 `fileName`（只是给存储对象扩展名的提示，绝不承诺这个名字会被保留）、可选的 `expiresSeconds`，以及可选的 `signal`。`UploadedMedia` 返回可拉取的 `url`、provider 拥有的 `key`，以及以毫秒时间戳表示的 `expiresAt`（不过期则为 null）。`MediaUploadError` 把失败分类为 `NO_PROVIDER`、`UNAUTHORIZED`、`UPLOAD_FAILED`、`MEDIA_TOO_LARGE`。

`expiresSeconds` 由消费方给出，因为只有消费方知道这个链接有效期间必须发生什么——对 `video_to_prompt` 来说就是一次厂商 completion 请求。provider 可以往上取整，但绝不能往下砍。

-----

<a id="selection"></a>
## 选择哪个 provider

和 [`ctx.videoResolve`](../video-resolve/README.zh.md) 不同，一次上传里没有任何可供 provider "认领"的东西：任何存储都能接受任何字节，因此不存在可以据此派发的逐请求答案。这里改用 `dsh-web` 的惯例——只注册了一个 provider 时自动选中，注册了多个时通过 `provider` 按 id 指定。

注册了两个却没有指定，会报告 `available: false` 并拒绝派发。这是刻意的：两个存储又不做选择是组合层面的错误，而默默挑第一个注册的，等于把用户的媒体放进"碰巧先加载"的那个桶里。

-----

<a id="model-experience"></a>
## 模型体验

间接影响：通过实际执行上传的那个消费方；本包自身不注册任何提示词、schema 或结果文本。

#### KV Cache 影响

无。该 seam 不参与请求组装。

## 已知限制与待办事项

<a id="known-limitations-and-deferred-work"></a>

- **只负责上传**：seam 只做存储并交回一个 URL，不提供列举、回读或删除，因此消费方用完之后没有任何东西会来回收这个对象——参见 provider 自己的生命周期备注。
- **整份负载在内存里**：`data` 是 `Uint8Array`，也就是说调用方已经把文件缓冲完了。流式上传需要另一种请求形状，目前还没有消费方需要它。
- **不做内容寻址**：同样的字节上传两次会产生两个对象。去重需要一份 seam 并不持有的摘要索引。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

`available` 之所以存在，是因为消费方那个决定是**分叉**而不是兜底：`video_to_prompt` 要根据这个答案先定下自己的字节上限，而两种情况下的上限差了一个数量级，这一切发生在它读第一个字节之前。如果只能靠调 `upload()` 才知道答案，它就得先把文件读完，再发现自己根本没被允许这么做。

这里不涉及 `data/users` 那类隐私分区问题：seam 存的是消费方交给它的东西，返回的是它去了哪里。那个对象是不是全世界可读，属于 provider 的契约——而 `dsh-media-upload-tos` 刻意让它的桶保持私有。

</details>
