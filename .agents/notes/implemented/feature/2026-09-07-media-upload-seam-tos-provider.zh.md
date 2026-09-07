# Agent Note：媒体上传能力缝、TOS 提供方与抖音浏览器解析

Status: implemented

[English](2026-09-07-media-upload-seam-tos-provider.md) | 中文

## 问题

[视频反推迁移 note](2026-09-06-video-to-prompt-migration.zh.md) 暂缓了对象存储：DashScope 把 base64 视频上限设在 10MB，而同一批模型接受公网 URL 背后的 2GB；dsh 当时没有任何对象存储，因此超大的本地视频只能带尺寸、上限和自行托管的指引 loud fail。暂缓形态是 `ctx.mediaUpload` Service Definition，加上只在存在存储的部署里挂载的 provider，并由 `inlineLocalVideo()` 这个唯一接缝调用——本次变更交付的正是这一块。

抖音解析还有第二个缺口。迁移只移植了 veFaaS 那套基于 API 的解析器，并否决了 Mono 仓库内浏览器模块，理由是 Node 进程没有页面可以发出待拦截的已签名请求。这个否决对纯 API 进程成立，但真实浏览器能解析 HTTP fetch 拿不到的东西：`video-resolve-douyin` 现在也通过 playwright-core 驱动已安装的 Chromium，页面自己发出的已签名网络流量于是可以在 Node 里被观察。

## 决策

- **`@deepseek-ai/dsh-media-upload`** 是能力缝的 Service Definition。它不持有任何存储语义：provider 通过 `registerProvider(provider)` 注册（重复 id 会被拒绝，让配错的组合在加载期就失败），`upload(request)` 分派给被选中的 provider。`MediaUploadRequest` 携带字节、媒体类型、可选文件名与生命周期以及 abort 信号；返回的是存储键和可抓取的 URL。
- **`@deepseek-ai/dsh-media-upload-tos`** 为火山引擎 TOS 实现该缝：签名 PUT 落盘字节，返回短期有效的预签名 GET URL。签名是 TOS 自己的方案，已对照线上 `cn-shanghai` 端点钉死：算法 `TOS4-HMAC-SHA256`，凭据作用域以 `request` 收尾（而非 `aws4_request`），`x-tos-date` / `x-tos-content-sha256` 头，签名键从原始密钥推导且**不加**前缀——AWS SigV4 与火山通用 `HMAC-SHA256` 都会被服务拒绝。bucket 在加载期必填（组合决策），凭据属于部署自身环境（`TOS_ACCESS_KEY_ID` / `TOS_SECRET_ACCESS_KEY`；首次上传会指名缺失的变量）。`keyPrefix` 按部署划分享用 bucket——web-app patch 用的是 `dsh/videos`。
- **`video-resolve-douyin`** 增加浏览器 provider：`launchChromium` 惰性导入 playwright-core（从不解析分享页的组合不为驱动程序付费），驱动已安装的 Chromium 通道，观察页面自身已提交的请求，并经由浏览器上下文下载排名候选，使 cookie 与 `Referer` 得以保留。它与既有 API 流程并存；字节上限与候选排名不变。
- **`tool-video-to-prompt`** 仅在 base64 载荷会超过请求上限时把字节交给 `mediaUpload`：小片段保持内联（无往返、无落盘字节），超上限字节变成上传 URL，其生命周期为调用预算加 `UPLOAD_URL_GRACE_SECONDS`（300 秒），使 vendor 在补全请求内部的抓取永不超期。未挂载缝时保留旧的 loud fail（带尺寸、上限与替代做法）。
- **web-app bundle** 默认挂载 `media-upload` 与 `media-upload-tos`（bucket `video-plugin`、region `cn-shanghai`、键前缀 `dsh/videos`）；组合在无密钥时也能加载，因此没有存储的部署维持纯内联行为。

## 备选方案

- **上传每个片段。** 否决：vendor 读 data URL 一样好，全量上传让每段被分析的视频落盘白白多一次往返。
- **用 AWS SigV4 或火山通用方案签名。** 被线上端点亲自否决——`Unsupported Authorization Type`。
- **一切走纯 API 的抖音解析，跳过浏览器。** 保留为默认路径；浏览器 provider 只是 API fetch 生产不出结果时的页面驱动回退。

## 影响

超大本地或分享页视频现在通过预签名 URL 被分析，而不再失败。URL 带有限期，因此越过宽限期的排队失败会 loud fail 而非静默。会话与 UI 载荷保持紧凑来源标签（`data URL`、`本地视频` 或 http(s) URL）——兆级 data URI 永不穿过 WebSocket mux。迁移 note 的暂缓区块已交付；本 note 是它的权威记录，并记录不得违背线上服务改动的 TOS 签名事实。

覆盖：`media-upload.spec.ts` 钉死重复 id 拒绝与分派；`sign.spec.ts` 对照已知向量断言 TOS 线上契约、`provider.spec.ts` 覆盖存储流程；`browser.spec.ts` 驱动页面形状 fixture；`tool-video-to-prompt.spec.ts` 覆盖内联/上传阈值两侧、无缝回退与 URL 生命周期推导。web-app patch 层经共享组合门挂载。