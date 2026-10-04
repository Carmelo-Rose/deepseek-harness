# Agent Note: 生成图片与 Image2 模式

Status: implemented

[English](2026-08-21-generate-image-and-image2-mode.md) | 中文

## 问题

Workbench 的 Image2 组图器跑在 MONO_IMAGE 厂商上（`POST /v1/api/generate`、轮询 `/v1/api/result`、模型 `gpt-image-2`、变体 1/2/4/6/8、最多 6 张参考图、每槽重试加软停止）。dsh 需要同样的能力，但不 fork Web ChatView：一个模型可调用的聊天工具，加上一个完全绕过 agent loop 的专用组图模式。迁移必须逐字复用厂商契约，并落在 dsh 的组合规则上——可选插件、不在无密钥默认组合里广告、厂商调用在 Host、Web 用 slot 组合而不是 fork。

两个消费方需要同一个厂商入口：模型可见的 `generate_image` 工具与 Image2 UI 模式。每个消费方复制一份厂商调用会重复端点配置，并在重试/取消语义上漂移。

## 决定

四个包，一个厂商：

- `packages/media/image-generation` —— `ctx.imageGeneration`：内核。校验一次请求（prompt 1..8000、比例枚举、变体枚举、最多 6 张参考图，接受 http(s)/data URL 或已准入附件），把变体展开为并行槽位，以每槽重试（`maxAttempts`，默认 3）驱动厂商，按 `pollIntervalMs` 在上游固定的 120s 单次预算内轮询，经 `ctx.attachments.saveImage` 落盘（落盘自带重试），并执行整轮 `timeoutMs` 预算。不拆 Service Definition/Provider/Consumer 三件套——只有一家提供方，出现第二家时再拆。
- `packages/media/tool-generate-image` —— 内核之上的 `generate_image` 工具。厂商端点配置放在内核服务上（一个配置面）；工具只拥有自己的 `timeoutMs`（默认 180000，按并行槽加重试设定）。
- `packages/media/image2-mode` —— `ctx.image2` Typert Remote（`super(ctx, 'image2')`）：`generate` 等到内核 `result`；进度是可忽略的 `image2/job-start|progress|end` 会话事件，携带 branded `jobId` 与整轮 snapshot 检查点；`cancel` 为软停止（挡住未开始槽；在飞厂商请求不 abort）；`list` / `setFavorite` / `delete` 把工作区级历史写进 `image2_history` storage-domain，不是 Session 投影，也不是 `ui-jobs`。客户端只通过 `@deepseek-ai/dsh-api-remotes/client` 调用。结果不进模型上下文。不提升 `SESSION_FORMAT_VERSION`。内核第一次 `onUpdate` 记为 start，使开场 snapshot 已有 model id；缺 API 密钥时在任何事件之前失败。`Session.append` 接受 `{ ignorable: true }`；本包是该信封的第一个写入者。
- `packages/client/ui-image2` —— keyed `generate_image` 工具卡（画廊、灯箱、下载），外加注入 `remote.image2` 的嵌套组图插件，使未挂 Image2 的 Host 仍能显示工具卡。pill 占 `conversation.input.left`；dock 占 `conversation.input.dock`（仅在客户端编译的模板，捆绑轨缩略图作 UI chrome、UI 默认比例 `9:16`、历史）。模式状态是按会话 `defineStore`，持久化键 `dsh.image2.mode`（无 `?mode=`）。`conversation.input.attachments` 是 selector chain：`owner.presentation.kind` 为 `structured` 时 Image2 接管（恰好两槽）；否则默认轨（最多 6）。Send 是可选的会话作用域 hub interceptor，调用 `remote.image2.generate` 而不走 agent prompt。`image2-job` Conversation Node 回放检查点（progress 使用 `publication: 'animation-frame'`）。历史复用回填 store 与 composer 附件且不自动发送；「用它生图」占 `ui-tool` 的 `tool.call.imagePrompt.actions`，只写草稿文本。

组合：这些包都不进 `dsh-base`；都进 `dsh-web-app`，缺 `MONO_IMAGE_BASE_URL`/`MONO_IMAGE_API_KEY` 时加载成功、首次调用响亮失败。ACP/CLI 用 overlay 挂内核与工具，且必须像 `examples/acp-agent/image-generation.cordis.snapshot.yml` 一样重述 `acp-agent` config 钉 `deepseek-v4-flash`，否则会把共享 `text-turn` prompt 刷成 pro。

设计决策：

- **诚实的会话事件，绝不伪造 tool 流。** Workbench 的聊天模式用一条从未真正执行的合成 `image2Response` 工具调用作答。dsh 记录真实事件：工具路径走注册表自有的 `tool/call`/`tool/result` 对；Image2 路径写 `image2/job-*` 事件，而不是假扮工具管线。
- **模型可见 render 不含 image block。** 工具结果只渲染文本摘要（张数、尺寸、失败原因）。落盘图片以附件身份随会话走——image block 会跟随会话后续每个请求，毒化非视觉路由（见 2000px 尺寸准入 note）。规范值与 `presentationMeta` 只携带附件引用（`attachmentId`、`mediaType`、`width`、`height`、`bytes`）——绝无 `data:` URL。
- **模板绝不进入工具 schema。** Image2 模板在 UI 里编译为提示词文本加参考图；`templateId` 不进模型可见面，工具与模式的内核请求完全一致。捆绑的模板轨缩略图只作 UI chrome。[围巾标准摆拍模板](2026-09-15-image2-scarf-studio-fold-template.zh.md) 把一张姿势图编译为最后一张生成参考图；其余生成参考图仍由用户附件提供。
- **前台执行工具。** `execute()` 等到全部槽位结束：模型必须叙述结果。部分失败仍是 success 形状的值（images 加带原因的 `failedSlots`）；`isError` 涵盖内核请求校验失败、厂商未配置，以及 [Grsai 维护准入](2026-10-04-grsai-maintenance-admission.zh.md) 经 `image-generation/admit` 抛出的拒绝。
- **软取消。** `cancel()` 挡住下一次尝试或未启动的槽位；在飞的厂商请求跑完（大概率已计费）。调用方的 `AbortSignal` 硬中止并令运行 reject。result 轮询的瞬时失败继续轮询而不是重新提交 generate（绝不因轮询抖动烧掉一次已计费的尝试）。Image2 对不存在的 live job 的 `cancel` 返回 `{ cancelled: false }`。
- **有意的默认值不对称。** 工具默认 `aspectRatio` 为 `1:1`（Workbench 工具契约）；Image2 UI 默认 `9:16`（Workbench 组图器）。默认值归消费方；内核要求显式值。
- **规范值图片条目上的 `bytes`。** UI 需要完整的 `ImageAttachmentRef` 才能经 conversation 服务解析展示图，`bytes` 是唯一缺失的小事实。模型看到精确文件大小是收益，不是泄漏。
- **画廊住在 ui-tool 之外。** `ui-image2` 以 keyed `tool.call.toolview`（`image_to_prompt` 的 keyed 模式）注册，自带行外观；`ui-tool` 保持通用。跨插件值导入被禁止，因此 `ImageLightbox` 住在 `ui-primitives`，`IConversation` 暴露 `resolveImage(sessionId, attachment)` 作为 sanctioned 图片解析路线。反推交接是 `ImagePromptRow` 上的 list slot，而不是对该行的值导入。
- **不 fork ChatView，也不整块接管 composer。** Image2 注册座位、一个只读 `owner.presentation` 的 chain selector，以及 hub submit interceptor。整包 `ui-image2` 不 inject `remote.image2`；只有嵌套组图插件这样做。

仍不在 Image2 交付：商品套图（独立的 Host 内核见[商品套图内核笔记](2026-08-22-product-pipeline-kernel.zh.md)）、主体库 / `@主体`、seed/negative、工具 schema 里的 `templateId`、伪造 `tool/call`、新的 `card: 'image'`。

图库使用单张大预览或响应式两列布局，展示完整图片、像素尺寸，每张图一个主操作、其余进溢出菜单，并支持可选的多选批量操作。首次使用的模板入口保持紧凑，让输入区占据主要位置，而不放大低分辨率示例。两种使用方式均支持滚动查看长图。相较于紧凑的 96px 缩略图和仅悬停可见的控件，这种方式优先满足构图检查和触屏操作。工具视图没有中间检查点，因此只显示等待状态而不显示百分比；只有任务节点显示实时图片完成数。任务卡与工具视图以提示词首行作为批次标题；相册/历史入口留在全局组图控件。原生折叠控件保留完整提示词，同时避免长指令占满对话。首次使用的模板栏提供可视示例和直接进入历史记录的入口，并保留生成后收起的既有行为。

## 备选方案

- **厂商调用内联在工具里（`image_to_prompt` 的形状）**：否决——Image2 模式需要同一个厂商入口但不经工具注册表，内核是两个消费方共享的服务；反推工具今天只有一个消费方，保留自己的内联厂商调用。
- **现在就把内核拆成 Service Definition / Provider / Consumer 三件套**：否决——只有一家厂商；shell 式 seam 拆分是第二家提供方到来时的晋升路径，不是前置条件。
- **流式聊天工具（经 tool 事件报进度）**：v1 否决——注册表每次调用结算一个结果；Image2 模式通过 `image2/job-*` 事件拥有实时进度，聊天工具保持单次前台结果。
- **在准入处缩放超限结果图**：否决——附件准入政策是权威；在厂商驱动里偷偷 resize 会把政策边界挪进驱动。
- **Web 客户端 HTTP 轮询 / 为组图器伪造 `tool/call` / `?mode=` URL / fork ChatView**：否决——generate 是等到 `result` 的长 Remote；进度走会话事件流；组图模式是持久化的客户端 store 加 interceptor。
- **历史做成 Session 投影或 `ui-jobs`**：否决——Image2 历史是工作区范围、Host 拥有，独立于任一 Session 的寿命。

## 结果

单一内核意味着厂商契约漂移（`results[0].url`、`id`/`task_id`/`data.id`）会让两个消费方同时断开。慢厂商会把一次前台工具调用占满 `timeoutMs`，工具卡没有中间进度。把 `ImageLightbox` 放进 `ui-primitives` 使每个画廊都依赖其焦点恢复行为。Image2 job 结果永不进入模型请求，后续回合除非用户重新挂上否则看不见那些图。历史行在 Session 删除后仍在。start 之后的硬 `AbortSignal` 可能留下 start/progress 而无 `image2/job-end`；Image2 UI 使用软取消。`ignorable: true` 让不认识该类型的第一方读取器跳过 Image2 事件，且不提升 `SESSION_FORMAT_VERSION`。
