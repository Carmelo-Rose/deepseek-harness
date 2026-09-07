# Agent Note: 从 Mono 迁移视频反推

Status: implemented

[English](2026-09-06-video-to-prompt-migration.md) | 中文

## 问题

dsh 完全没有视频能力——全仓库 grep 不到 `ffmpeg`、`video_url`、`video/mp4`。而 Mono 这个 Chrome 扩展里，一套可用的视频反推流程已经跑通：给一个视频，产出逐镜头拉片、同时覆盖画面与声音的风格总结，以及一段可直接粘进 Sora、可灵、即梦的提示词。这套东西只活在一个浏览器扩展和 workbench 的一次移植里，harness 完全够不着。

真正值得迁移的从来不是代码，而是三件事：

1. **`VIDEO_OMNI_PROMPT`**（Mono `src/popup/config.js`）—— 一份在真实短视频上验证过措辞的中英双语三段式指令。
2. **分级传输的判断** —— base64 会把负载放大 `1.37×`；不超过网关上限就内嵌为 data URI，超过则需要对象存储。公网直链原样透传。
3. **`video_url` 内容块协议** —— OpenAI 兼容的 `chat/completions`，消息内容里放 `{ type: 'video_url', video_url: { url } }`。

## 决策

三个包，以 `tool-image-to-prompt` / `ui-image-to-prompt` / keyed `image-prompt-row` toolview 为模板——那正是同一形态、且已经过 gate 的现成范例。

- **`@deepseek-ai/dsh-tool-video-to-prompt`** 注册 `video_to_prompt`。参数是 `videoUrl` **异或** `videoPath`，外加可选的 `focus`；来源为零个或两个都在任何厂商请求之前失败。`VIDEO_OMNI_PROMPT` 逐字迁移进 `src/prompt.ts`，作为被钉住的模型可见文本。`videoPath` 经可选的 `ctx.fs` 服务读取（按 `packages/AGENTS.md` 用 `ctx.get('fs')`，而不是声明 inject），因此继承 sandbox 策略，以及 `readBytes` 在 `maxLocalBytes` 上强制的 `FS_TOO_LARGE` 上限。厂商调用用裸 `fetch`，因为 `@ai-sdk/openai-compatible` 的消息模型里没有 `video_url` 块。`src/parse.ts` 从 `[CN]` 半区里抽出 `{ shots, summary, reusablePrompt }` 作为 `presentationMeta`，并施加显式上界（`MAX_SHOTS`、`MAX_CELL_CHARS`、`MAX_SECTION_CHARS`）——因为该值会被持久化并穿过 WebSocket mux。
- **`@deepseek-ai/dsh-ui-video-to-prompt`** 贡献 composer chip。它起草请求并取走工具焦点，但与图片版不同，从不调用 `pickAttachments()`。
- **`@deepseek-ai/dsh-client-ui-tool`** 新增 keyed 的 `video_to_prompt` toolview。可复用提示词的复制按钮与新增的 `tool.call.videoPrompt.actions` list slot 钉在行下；拉片表格放在展开体里，收起态只显示镜头数与总时长。

实现之前先定下三个取舍：

- **入口是 URL 加本地路径，不做 composer 上传。** `packages/client/ui-conversation/src/client/intake-files.ts` 只接受 png/jpeg/webp/gif 与纯文本。接受视频意味着同时扩宽附件准入、队列坞与 wire 协议——那是另一个量级的改动。
- **端点、模型、凭据全部可配置，默认 DashScope `qwen3.5-omni-plus`。** 这里选 omni 模型不是偏好问题：指令逐镜头要求 BGM、旁白与音效，纯画面的模型只会把这些单元格留空或编造。
- **范围是工具加 chip 加专属表格渲染**，一次交付到底，不切片。

## 被否决的方案

- **扩展附件层，让用户把视频拖进 composer。** 本次否决，但不是因为它不好。它正是图片 chip 有、而这个 chip 缺的那一个手势；但它需要 `intake-files.ts` 准入、附件持久化、队列坞与 wire 协议一起动。推迟；chip 的测试里钉了「从不打开文件选择器」这条断言，将来做这件事时首先要回来改它。
- **迁移 Mono 的 TOS 上传分支，让超大本地文件也能用。** 否决。Mono 通过 veFaaS 签发预签名 URL 并上传到 TOS；dsh 没有对象存储，迁移这条分支等于迁移那套基础设施。改为在超限时带着体积、上限，以及「自行托管后用 videoUrl 传入」的提示直接失败。未来的形态是一个 `ctx.mediaUpload` Service Definition，只在存在对象存储的地方挂 provider，而 `inlineLocalVideo()` 是唯一会调用它的 seam。这条已写进包 README 的 `## Known Limitations and Deferred Work`，作为最该补的下一块。
- **让模型直接吐 JSON，这样拉片表就不用解析。** 否决。那意味着改写 `VIDEO_OMNI_PROMPT`，而那份措辞正是迁移的资产本身——是它在生产使用中产出了可用的拉片。结构化输出还会让一次格式漂移毁掉整次调用。改为解析自由文本后，漂移只损失表格：`output.render` 仍把完整答复交给模型，`shots` 降级为 `[]`。
- **把请求接进共享 LLM 栈。** 否决。`@ai-sdk/openai-compatible` 不建模 `video_url` 内容块，这么做等于为一个工具的传输去扩展那个模型。
- **像复制按钮一样把拉片表钉在行下。** 否决。一条 20 镜头的表格常驻会淹没整个对话流。表格只在展开时出现，收起态改为显示镜头数与总时长。
- **复用 `tool.call.imagePrompt.actions` 承载视频交接。** 否决。子 slot 只能由恰好一个条目声明；而且即便今天两者的载荷形状相同，两行在概念上承载的也是不同的货币。

## 影响

`video_to_prompt` 已按 `DASHSCOPE_API_KEY` 注册进默认 web-app 名单；没有该变量的部署会在厂商请求之前失败，而不是在请求时失败。`ToolRow` 新增一个可选的 `videoShots` prop，刻意排除在互斥的 `card` 链之外，因此表格渲染在答复文本**之上**而不是替换它——其他行不受影响。`conversation` 字典新增 `videoPrompt.*` 键，用于表头与收起态摘要；`copy`/`copied` 仍来自共享的 client locale。`tool.call.videoPrompt.actions` 已声明但目前无人填充，留给对标 Image2 图片行入口的「用它生视频」交接。

覆盖：`tool-video-to-prompt.spec.ts` 钉住 schema 形状、异或参数规则、内嵌阈值两侧、URL 透传不读文件系统、缺服务与 `FS_TOO_LARGE` 两种失败、四类厂商失败、abort 原样抛出、带上界的表格解析、漂移降级，以及 HMR 释放。`loader.spec.ts` 经真实 app/boot 路径启动组合，打向一个回环 fixture——该 fixture 在请求没有携带被钉住指令下的 `video_url` 块时回 400，因此报告通过本身就是协议断言。`video-prompt-row.client.spec.tsx` 与 `video-to-prompt.client.spec.tsx` 覆盖工具行与 chip，包括 chip 不打开文件选择器这一点。
