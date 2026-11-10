# Agent Note: 从 Mono 迁移视频反推

Status: implemented

[English](2026-09-06-video-to-prompt-migration.md) | 中文

## 问题

dsh 完全没有视频能力——全仓库 grep 不到 `ffmpeg`、`video_url`、`video/mp4`。而 Mono 这个 Chrome 扩展里，一套可用的视频反推流程已经跑通：给一个视频，产出逐镜头拉片、同时覆盖画面与声音的风格总结，以及一段可直接粘进 Sora、可灵、即梦的提示词。这套东西只活在一个浏览器扩展和 workbench 的一次移植里，harness 完全够不着。

真正值得迁移的从来不是代码，而是三件事：

1. **`VIDEO_OMNI_PROMPT`**（Mono `src/popup/config.js`）—— 一份在真实短视频上验证过措辞的中英双语三段式指令。那份措辞至今仍被钉住；答复当前的小节集合与默认语言见[面向生产使用的重塑](2026-11-09-video-to-prompt-production-template.zh.md)。
2. **分级传输的判断** —— base64 会把负载放大 `1.37×`；不超过网关上限就内嵌为 data URI，超过则需要对象存储。公网直链原样透传。
3. **`video_url` 内容块协议** —— OpenAI 兼容的 `chat/completions`，消息内容里放 `{ type: 'video_url', video_url: { url } }`。

## 决策

三个包，以 `tool-image-to-prompt` / `ui-image-to-prompt` / keyed `image-prompt-row` toolview 为模板——那正是同一形态、且已经过 gate 的现成范例。

- **`@deepseek-ai/dsh-tool-video-to-prompt`** 注册 `video_to_prompt`。参数是 `videoUrl` **异或** `videoPath`，外加可选的 `focus`、`view` 与 `bilingual`；来源为零个或两个都在任何厂商请求之前失败。迁移来的措辞是 `src/prompt.ts` 里被钉住的模型可见文本，分置于 `PREAMBLE`、`CN_SECTIONS` 与 `EN_SECTIONS`，由 `instruction()` 组装。`videoPath` 经可选的 `ctx.fs` 服务读取（按 `packages/AGENTS.md` 用 `ctx.get('fs')`，而不是声明 inject），因此继承 sandbox 策略，以及 `readBytes` 在 `maxLocalBytes` 上强制的 `FS_TOO_LARGE` 上限。厂商调用用裸 `fetch`，因为 `@ai-sdk/openai-compatible` 的消息模型里没有 `video_url` 块。`src/parse.ts` 从中文半区里抽出结构化投影作为 `presentationMeta`，并施加显式上界（`MAX_SHOTS`、`MAX_CELL_CHARS`、`MAX_SECTION_CHARS`）——因为该值会被持久化并穿过 WebSocket mux；它抽出的字段与读取的半区已由[面向生产使用的重塑](2026-11-09-video-to-prompt-production-template.zh.md)扩展。
- **`@deepseek-ai/dsh-ui-video-to-prompt`** 贡献 composer chip，与图片版一致：起草请求、取走工具焦点，并在点击手势内调用 `pickAttachments()`。
- **`@deepseek-ai/dsh-video-resolve`** 定义 `ctx.videoResolve`——一个可选 seam，持有把分享页 URL 变成视频字节的平台 provider。选择依据是 `canResolve` 认领的 URL 而不是配置，因此多个平台可以并排注册而不产生顺序问题。它返回的是**字节而不是链接**：平台 CDN 直链只有带上平台自己的 `Referer` 才能访问且很快过期，把解析出的链接交给厂商得到的是一次抓取失败，而不是一段视频。
- **`@deepseek-ai/dsh-video-resolve-douyin`** 为抖音实现它，移植自 Mono 部署的 veFaaS `video/resolve` 函数：跟随短链、合并网页版详情接口与 `iesdouyin.com` 移动端分享页及页面 HTML、抽取三种内嵌 JSON 形状、给候选打分排序（`play_addr` +90、`playwm`/`watermark` −60——正是这套排序选出了无水印源），再带魔数嗅探下载。`src/parse.ts` 是纯函数，因此页面形状契约可用 fixture 测试；`src/provider.ts` 拥有全部 fetch。
- **`@deepseek-ai/dsh-client-ui-tool`** 新增 keyed 的 `video_to_prompt` toolview。可复用提示词的复制按钮与新增的 `tool.call.videoPrompt.actions` list slot 钉在行下；拉片表格放在展开体里，收起态只显示镜头数与总时长。

实现之前先定下三个取舍：

- **入口是 composer 附件、公网 URL 或本地路径。** 本次改动的初版假定 composer 收不了视频，依据是 `packages/client/ui-conversation/src/client/intake-files.ts`。但那个辅助函数（`classifyFiles`）没有任何生产调用方：真正生效的准入是 `ConversationService.createDrafts`，它把每个非图片文件变成正在上传的 `kind: 'file'` 草稿，`serializeDraftAttachments` 在普通发送时携带它，`LlmService.fileReadPath` 再把持久引用解析成模型可作为 `videoPath` 传入的执行世界路径。也就是说文件选择器这条路本来就是通的，因此 chip 会打开它。
- **端点、模型、凭据全部可配置，默认 DashScope `qwen3.5-omni-plus`。** 这里选 omni 模型不是偏好问题：指令逐镜头要求 BGM、旁白与音效，纯画面的模型只会把这些单元格留空或编造。
- **范围是工具加 chip 加专属表格渲染**，一次交付到底，不切片。

## 被否决的方案

- **因为「composer 收不了视频」而不给文件选择器。** 先采纳后推翻——追踪真实准入路径后发现前提是一个死函数（见上面的入口决策）。根本不需要扩宽任何东西：视频在选中时就已经上传，也已经以路径形式到达模型。现在 chip 与图片版一样会打开选择器。
- **迁移 Mono 的 TOS 上传分支，让超大本地文件也能用。** 否决。Mono 通过 veFaaS 签发预签名 URL 并上传到 TOS；dsh 没有对象存储，迁移这条分支等于迁移那套基础设施。改为在超限时带着体积、上限，以及「自行托管后用 videoUrl 传入」的提示直接失败。未来的形态是一个 `ctx.mediaUpload` Service Definition，只在存在对象存储的地方挂 provider，而 `inlineLocalVideo()` 是唯一会调用它的 seam。这条已写进包 README 的 `## Known Limitations and Deferred Work`，作为最该补的下一块。
- **让模型直接吐 JSON，这样拉片表就不用解析。** 否决。那意味着改写 `VIDEO_OMNI_PROMPT`，而那份措辞正是迁移的资产本身——是它在生产使用中产出了可用的拉片。结构化输出还会让一次格式漂移毁掉整次调用。改为解析自由文本后，漂移只损失表格：`output.render` 仍把完整答复交给模型，`shots` 降级为 `[]`。
- **把请求接进共享 LLM 栈。** 否决。`@ai-sdk/openai-compatible` 不建模 `video_url` 内容块，这么做等于为一个工具的传输去扩展那个模型。
- **像复制按钮一样把拉片表钉在行下。** 否决。一条 20 镜头的表格常驻会淹没整个对话流。表格只在展开时出现，收起态改为显示镜头数与总时长。
- **直接调用 Mono 已部署的 veFaaS 解析器。** 否决。它能用、也不需要凭据，但会把 dsh 绑在另一个产品的私有网关上：那边一改，这边的视频解析就断，而且这条依赖从本仓库里根本看不见。
- **移植 Mono 仓库里的 `douyin/` 浏览器模块。** 否决——它在浏览器之外无法工作。它的机制明确是*不*调用抖音 API：开一个真实标签页，拦截页面自己发出的、已带签名的 `aweme/detail` 请求。Node 进程里没有发请求的页面，也就没有东西可拦。
- **在 Node 里复刻抖音的 `a_bogus` / `X-Bogus` 请求签名。** 否决。那是会轮换的风控签名，等于长期负债；而且已部署的解析器证明根本没必要：公开分享页里本来就带着数据。本次移植没有任何一处对请求签名。
- **保留 Mono 的对象存储那一步。** 在这里被否决为多余。Mono 把下载到的视频上传到 TOS 并返回预签名 URL，是因为它的消费方要把 URL 交给厂商。`video_to_prompt` 会把字节内嵌成 base64，所以本移植止步于字节，完全不涉及对象存储——比原版还少一个环节。
- **复用 `tool.call.imagePrompt.actions` 承载视频交接。** 否决。子 slot 只能由恰好一个条目声明；而且即便今天两者的载荷形状相同，两行在概念上承载的也是不同的货币。

## 影响

`video_to_prompt` 已按 `DASHSCOPE_API_KEY` 注册进默认 web-app 名单；没有该变量的部署会在厂商请求之前失败，而不是在请求时失败。composer 无需改动：视频本来就走通用的非图片草稿路径。`ToolRow` 新增一个可选的 `videoShots` prop，刻意排除在互斥的 `card` 链之外，因此表格渲染在答复文本**之上**而不是替换它——其他行不受影响。`conversation` 字典新增 `videoPrompt.*` 键，用于表头与收起态摘要；`copy`/`copied` 仍来自共享的 client locale。分享页现在会在厂商请求之前被解析：`https://v.douyin.com/xxx` 变成内嵌字节，而不是那份模型本会当成视频来描述的 HTML。解析器的字节上限通过 `maxInlineSourceBytes()` 从 `maxInlineBase64Bytes` 推导——该函数把浮点商向上顶到真实边界，因此 seam 路径与 `inlineLocalVideo` 在完全相同的体积处拒绝。没有挂载 provider 时，分享 URL 原样透传——厂商自己的失败仍是诚实的结果。`tool.call.videoPrompt.actions` 已声明，并由 `ui-generate-video` 的 `VideoUsePrompt` 填充，也就是对标 Image2 图片行入口的「用它生视频」交接。

覆盖：`tool-video-to-prompt.spec.ts` 钉住 schema 形状、异或参数规则、内嵌阈值两侧、URL 透传不读文件系统、缺服务与 `FS_TOO_LARGE` 两种失败、四类厂商失败、abort 原样抛出、带上界的表格解析、漂移降级，以及 HMR 释放。`loader.spec.ts` 经真实 app/boot 路径启动组合，打向一个回环 fixture——该 fixture 在请求没有携带被钉住指令下的 `video_url` 块时回 400，因此报告通过本身就是协议断言。`video-prompt-row.client.spec.tsx` 与 `video-to-prompt.client.spec.tsx` 覆盖工具行与 chip，包括 chip 激活时会打开选择器、且只在点击手势内触碰 composer。
