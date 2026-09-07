---
description: "视频解析 seam 的抖音 provider：用真实浏览器打开分享页、给页面暴露出的视频源打分排序，并下载无水印的那一个，供组合抖音视频输入的维护者阅读。"
kind: "package-reference"
---

# @deepseek-ai/dsh-video-resolve-douyin

[English](README.md) | 中文

抖音 `VideoResolveProvider`：用真实浏览器打开分享页，给页面暴露出的视频源打分排序，把最好的那个下载成字节。它向 [`ctx.videoResolve`](../video-resolve/README.zh.md) 贡献能力，但不拥有该服务。

## 概述

`dsh-video-resolve-douyin` 把 `https://v.douyin.com/xxx` 变成视频字节，好让 [`dsh-tool-video-to-prompt`](../tool-video-to-prompt/README.zh.md) 这类消费方去分析它。它用真实浏览器打开分享 URL，读取页面为自己抓取的那些载荷，再给这些载荷暴露出的视频源打分排序，下载排名最高、且确实返回真实视频字节的那一个。浏览器不是图省事：抖音对未签名的 HTTP 客户端根本不给任何视频源，而它详情接口要的签名是页面自己的 JS 算出来的——所以这个请求必须由页面来发。**不做任何请求签名，也没有复刻签名算法。** 该 provider 不需要凭据，但需要一个已安装的浏览器渠道和一个超时。旧的页面读取路径作为无浏览器时的兜底保留。移植自 Mono 扩展，而 Mono 在用的那套抖音模块正是同样的做法。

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
| `resolve` | 用浏览器打开分享 URL、给页面暴露的源排序、下载最优的一个，返回字节以及 `sourceId`（aweme id）、`title`、`author`、`sourceVideoUrl`。 |

失败都是 `VideoResolveError`：非抖音链接是 `UNSUPPORTED_URL`；页面没有暴露任何可下载视频（私密、已删除、纯图文作品，或是一个验证中间页）是 `SOURCE_NOT_FOUND`；超过请求上限是 `VIDEO_TOO_LARGE`；所有候选都被拒是 `DOWNLOAD_FAILED`。调用方的 abort 原样抛出，不会被改写成平台故障。

如果浏览器这一路的失败本身不构成答案——渠道没装、启动失败——就会落到页面读取路径，并把浏览器自己的报错追加在那一路的失败信息后面，让一行错误就说清该修的是哪一头。而浏览器给出的 `SOURCE_NOT_FOUND` 或 `VIDEO_TOO_LARGE` 本身就是答案，因此不会再用一条只会更慢地得出同样结论的路重试一遍。

-----

<a id="how-a-page-is-read"></a>
## 页面是怎么读的

### 浏览器路径（主路径）

1. **用真实 Chromium 打开分享 URL**，经由 `playwright-core` 驱动一个已安装的浏览器渠道（默认 `chrome`），而不是自己下一份。
2. **看页面自己发了什么请求。** 每一份 JSON / JavaScript / HTML 响应体都留下来。网页版详情接口要的 `X-Bogus` / `a_bogus` / `_signature` 是页面自己的 JS 算出来的，所以让页面去发那个请求，是拿到合法签名请求的唯一诚实做法。**这里不做任何签名，也没有复刻签名算法**——与 Mono 在用的那套抖音模块同一个原则。
3. **等页面安顿下来再读。** 带签名的详情请求发生在 `domcontentloaded` 之后，因此解析器盯的是 `browserSettleMs` 这段时间内的流量，而不是文档结构。播放器写进 DOM 的 `<video>` / `<source>` 地址也一并收集。
4. **把拿到的一切交给下面同一个解析器**，让候选打分只有一份资产，而不是两份。
5. **在浏览器上下文里下载。** `context.request.get` 会带上该上下文的 cookie，以及落定后的页面 URL 作为 `Referer`——这是裸 fetch 复现不出来的。

### 页面读取路径（兜底）

留给没有装浏览器的部署，也留给抖音哪天重新把数据吐给普通客户端。它跟随短链、合并网页版详情接口、`iesdouyin.com` 移动端分享页与原始 HTML，并抽取抖音过去发布的三种内嵌 JSON 形状：百分号编码的 `RENDER_DATA` 脚本、明文的 `__UNIVERSAL_DATA_FOR_REHYDRATION__` 脚本，以及裸的 `window._ROUTER_DATA` / `__INIT_PROPS__` / `__INITIAL_STATE__` 赋值（用会跳过字符串内括号的括号配平扫描器读取）。**截至 2026-09-07，这条路解析不出任何东西**：`www.douyin.com/video/<id>` 返回的是一个 JS 虚拟机引导壳，三种形状一个都没有；移动端分享页的 `_ROUTER_DATA` 里已经没有 `videoInfoRes`；详情接口对未签名请求回的是 `403 Blocked by ArgusSecurityPlugin Uifid Not Found`。

### 两条路径共用的部分

- **收集候选并排序。** 遍历每份载荷寻找视频 URL，并记住每个 URL 来自哪条 JSON 路径。打分把 `play_addr`（+90）和 `/aweme/v1/play`（+80）顶到最前，把 `playwm` / `watermark`（−60）和 `.m3u8`（−90）压到最后——**正是这套排序让选中的源成为无水印的那一个**。而域名白名单则保证 `douyinstatic.com` 上的站点素材不会被当成视频。
- **下载并嗅探。** 按顺序尝试每个候选，只有响应体确实是视频才接受：ISO-BMFF（`ftyp`）或 Matroska/WebM（EBML）魔数，且绝不接受以 HTML 或 JSON 开头的响应体。以 `Content-Type: video/mp4` 返回的拦截页会被拒绝，而不是当成损坏文件传下去。

打分权重是迁移过来的资产——它们是在真实页面上验证过的东西。只在对着真实页面时才改动它们。

-----

<a id="config"></a>
## 配置

| 键 | 默认值 | 含义 |
|---|---|---|
| `timeoutMs` | `30000` | 导航、每次页面读取与每次下载尝试的单请求超时。 |
| `browser` | `true` | 先驱动真实浏览器，失败再落到纯页面读取。今天关掉它等于让所有分享链接必然失败；只有在确实没装浏览器、且那个失败就是你要的答案时才关。 |
| `browserChannel` | `chrome` | 要驱动的已安装浏览器渠道，例如 `chrome` 或 `msedge`。 |
| `browserExecutablePath` | *(未设置)* | 当渠道没有按标准名安装时，显式指定浏览器可执行文件。 |
| `browserHeadless` | `true` | 无窗口运行浏览器。 |
| `browserSettleMs` | `9000` | 页面加载后继续观察多久，用来等页面自己发出的那个带签名请求。 |

```yaml
- id: video-resolve
  name: '@deepseek-ai/dsh-video-resolve'

- id: video-resolve-douyin
  name: '@deepseek-ai/dsh-video-resolve-douyin'
```

不需要任何凭据。但**需要一个浏览器**：部署机上要装有 Chrome 或 Edge 供 `browserChannel` 解析，并且要有 `playwright-core` 来驱动它。

-----

<a id="model-experience"></a>
## 模型体验

间接影响：通过实际解析视频的那个消费方；本包自身不注册任何提示词、schema 或结果文本。

#### KV Cache 影响

无。该 provider 不参与请求组装。

## 已知限制与待办事项

<a id="known-limitations-and-deferred-work"></a>

- **只支持抖音**：小红书与 B 站的分享页不在处理范围内。每个平台都需要自己的 provider；seam 就是为此设计的，本包不应长出第二个平台。
- **必须装有浏览器**：主路径通过 `playwright-core` 驱动 Chrome 或 Edge。没有浏览器就会落到页面读取路径，而抖音目前对那条路什么都不给。
- **页面读取兜底今天解析不出东西**：保留它是为了没有浏览器的部署，以及抖音哪天重新把数据吐给普通客户端，而不是因为它现在能用。`tests/parse.spec.ts` 钉住的是它已知的那些形状，因此那些 fixture 测的是解析器，从来测不到线上平台。
- **一次访问的代价是秒级而不是毫秒级**：真实页面加载加上 `browserSettleMs`，一次解析在十秒量级；并且每次都自己启动、自己关闭一个浏览器，让平台状态不会在本部署的用户之间累积。
- **浏览器 `User-Agent`**：请求呈现的是桌面与移动浏览器 UA。这是对仓库「绝不伪装成浏览器」默认约定的一次刻意例外（见 `dsh-web-fetch-http`），范围限于本 provider：抖音只对浏览器形态的客户端返回带数据的文档，产品化 UA 拿到的是一个没有视频源的空壳。该例外不会扩散到通用 HTTP 抓取工具。
- **不处理纯图文作品**：抖音图文作品会解析为 `SOURCE_NOT_FOUND`，而不是返回它的图片。seam 的契约是视频字节。
- **不缓存、无重试预算**：每次解析都重新读页面、重新下载；一次瞬时 CDN 故障会直接抛给调用方。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>面向维护者的工作上下文——点击展开</summary>

`src/parse.ts` 是纯函数、零依赖，因此整个页面形状契约都能用 fixture HTML 在无网络下测试；`src/provider.ts` 拥有全部 fetch，`src/browser.ts` 拥有浏览器。请保持这条切分——正是它让页面改版可诊断，也正因如此 `src/browser.ts` 接收一个注入的 `BrowserLauncher`，好让 `tests/browser.spec.ts` 不需要真浏览器就能跑通整条流程。

移植自 Mono 部署的 veFaaS `video/resolve` 函数，随后对着线上平台做了纠正：那个服务端爬虫正是被抖音风控干掉的那一半，而 Mono **在用**的那套抖音模块（`douyin/README.md`）是通过真实浏览器标签页解析的——页面内部发出的 fetch 自带合法签名。这里的浏览器路径就是同一个机制，只是不依赖扩展。Mono 那版最后还会上传到对象存储并返回预签名 URL，因为它的消费方是把 URL 交给厂商的。本移植目前仍止步于字节：`video_to_prompt` 会把它们内嵌成 base64，因此还不涉及对象存储。

</details>
