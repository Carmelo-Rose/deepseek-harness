---
description: "视频解析 seam 的抖音 provider：读取公开分享页、给页面内嵌的视频源打分排序，并下载无水印的那一个，供组合抖音视频输入的维护者阅读。"
kind: "package-reference"
---

# @deepseek-ai/dsh-video-resolve-douyin

[English](README.md) | 中文

抖音 `VideoResolveProvider`：读取公开分享页，给页面里内嵌的视频源打分排序，把最好的那个下载成字节。它向 [`ctx.videoResolve`](../video-resolve/README.zh.md) 贡献能力，但不拥有该服务。

## 概述

`dsh-video-resolve-douyin` 把 `https://v.douyin.com/xxx` 变成视频字节，好让 [`dsh-tool-video-to-prompt`](../tool-video-to-prompt/README.zh.md) 这类消费方去分析它。它只读取抖音本来就渲染进公开分享页的数据：先把短链跟随到规范 URL，然后合并三路来源——网页版详情接口、`iesdouyin.com` 移动端分享页、原页面 HTML——并遍历每一份内嵌 JSON 载荷寻找视频 URL。候选经过排序，取排名最高、且确实返回真实视频字节的那一个。**不做任何请求签名，也没有复刻签名算法。** 该 provider 不需要凭据，除了一个超时之外也不需要配置。移植自 Mono 扩展已部署的 `video/resolve` 函数。

## 目录

- [Provider](#provider)
- [页面是怎么读的](#how-a-page-is-read)
- [配置](#config)
- [模型体验](#model-experience)
- [已知限制与待办事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="provider"></a>
## Provider

| 成员 | 行为 |
|---|---|
| `id` | `douyin` |
| `canResolve` | 主机名等于或从属于 `douyin.com`、`iesdouyin.com` 时为真。 |
| `resolve` | 读取分享页、给内嵌源排序、下载最优的一个，返回字节以及 `sourceId`（aweme id）、`title`、`author`、`sourceVideoUrl`。 |

失败都是 `VideoResolveError`：非抖音链接是 `UNSUPPORTED_URL`；页面里没有可下载视频（私密、已删除或纯图文作品）是 `SOURCE_NOT_FOUND`；超过请求上限是 `VIDEO_TOO_LARGE`；所有候选都被拒是 `DOWNLOAD_FAILED`。调用方的 abort 原样抛出，不会被改写成平台故障。

-----

<a id="how-a-page-is-read"></a>
## 页面是怎么读的

1. **跟随短链。** 落定后的 URL 同时提供 `aweme_id` 和后续每个请求都需要的 `Referer`。
2. **合并三路来源。** 网页版详情接口（未签名请求经常被拒——这是预期内且可承受的）、`iesdouyin.com` 移动端分享页、原始 HTML。丢掉其中任何一路，其余两路仍在。
3. **抽取内嵌 JSON**，覆盖抖音发布的三种形状：百分号编码的 `RENDER_DATA` 脚本、明文的 `__UNIVERSAL_DATA_FOR_REHYDRATION__` 脚本，以及裸的 `window._ROUTER_DATA` / `__INIT_PROPS__` / `__INITIAL_STATE__` 赋值（用会跳过字符串内括号的括号配平扫描器读取）。
4. **收集候选并排序。** 遍历每份载荷寻找视频 URL，并记住每个 URL 来自哪条 JSON 路径。打分把 `play_addr`（+90）和 `/aweme/v1/play`（+80）顶到最前，把 `playwm` / `watermark`（−60）和 `.m3u8`（−90）压到最后——**正是这套排序让选中的源成为无水印的那一个**。
5. **下载并嗅探。** 按顺序尝试每个候选，只有响应体确实是视频才接受：ISO-BMFF（`ftyp`）或 Matroska/WebM（EBML）魔数，且绝不接受以 HTML 或 JSON 开头的响应体。以 `Content-Type: video/mp4` 返回的拦截页会被拒绝，而不是当成损坏文件传下去。

打分权重与页面形状是迁移过来的资产——它们是在真实页面上验证过的东西。只在对着真实页面时才改动它们。

-----

<a id="config"></a>
## 配置

| 键 | 默认值 | 含义 |
|---|---|---|
| `timeoutMs` | `30000` | 每次页面读取与每次下载尝试的单请求超时。 |

```yaml
- id: video-resolve
  name: '@deepseek-ai/dsh-video-resolve'

- id: video-resolve-douyin
  name: '@deepseek-ai/dsh-video-resolve-douyin'
```

不需要任何凭据。

-----

<a id="model-experience"></a>
## 模型体验

间接影响：通过实际解析视频的那个消费方；本包自身不注册任何提示词、schema 或结果文本。

#### KV Cache 影响

无。该 provider 不参与请求组装。

## 已知限制与待办事项

<a id="known-limitations-and-deferred-work"></a>

- **只支持抖音**：小红书与 B 站的分享页不在处理范围内。每个平台都需要自己的 provider；seam 就是为此设计的，本包不应长出第二个平台。
- **与页面形状耦合**：解析依赖抖音渲染出的页面结构，因此页面改版可能让它失效。失败是显式的（`SOURCE_NOT_FOUND`），绝不会静默给出错误的视频，而 `tests/parse.spec.ts` 钉住了这些形状，变化是可见的。
- **浏览器 `User-Agent`**：请求呈现的是桌面与移动浏览器 UA。这是对仓库「绝不伪装成浏览器」默认约定的一次刻意例外（见 `dsh-web-fetch-http`），范围限于本 provider：抖音只对浏览器形态的客户端返回带数据的文档，产品化 UA 拿到的是一个没有视频源的空壳。该例外不会扩散到通用 HTTP 抓取工具。
- **不处理纯图文作品**：抖音图文作品会解析为 `SOURCE_NOT_FOUND`，而不是返回它的图片。seam 的契约是视频字节。
- **不缓存、无重试预算**：每次解析都重新读页面、重新下载；一次瞬时 CDN 故障会直接抛给调用方。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

`src/parse.ts` 是纯函数、零依赖，因此整个页面形状契约都能用 fixture HTML 在无网络下测试；`src/provider.ts` 拥有全部 fetch。请保持这条切分——正是它让页面改版可诊断。

移植自 Mono 部署的 veFaaS `video/resolve` 函数。Mono 那版最后会上传到对象存储并返回预签名 URL，因为它的消费方是把 URL 交给厂商的。本移植止步于字节：`video_to_prompt` 会把它们内嵌成 base64，因此完全不涉及对象存储。

</details>
