# Agent Note: 生成图片与 Image2 模式

Status: proposed

[English](2026-08-21-generate-image-and-image2-mode.md) | 中文

## 问题

Workbench 的 Image2 组图器跑在 MONO_IMAGE 厂商上（`POST /v1/api/generate`、轮询 `/v1/api/result`、模型 `gpt-image-2`、变体 1/2/4/6、最多 6 张参考图、每槽重试加软停止）。dsh 需要同样的能力，但不 fork Web ChatView：一个模型可调用的聊天工具，加上一个完全绕过 agent loop 的专用组图模式。迁移必须逐字复用厂商契约，并落在 dsh 的组合规则上——可选插件、不在无密钥默认组合里广告、厂商调用在 Host、Web 用 slot 组合而不是 fork。

两个消费方需要同一个厂商入口：模型可见的 `generate_image` 工具与（后续的）Image2 UI 模式。每个消费方复制一份厂商调用会重复端点配置，并在重试/取消语义上漂移。

## 提案

四个包，一个厂商：

- `packages/media/image-generation` —— `ctx.imageGeneration`：内核。校验一次请求（prompt 1..8000、比例枚举、变体枚举、最多 6 张参考图，接受 http(s)/data URL 或已准入附件），把变体展开为并行槽位，以每槽重试（`maxAttempts`，默认 3）驱动厂商，按 `pollIntervalMs` 在上游固定的 120s 单次预算内轮询，经 `ctx.attachments.saveImage` 落盘（落盘自带重试），并执行整轮 `timeoutMs` 预算。不拆 Service Definition/Provider/Consumer 三件套——只有一家提供方，出现第二家时再拆。
- `packages/media/tool-generate-image` —— 内核之上的 `generate_image` 工具。厂商端点配置放在内核服务上（一个配置面）；工具只拥有自己的 `timeoutMs`（默认 180000，按并行槽加重试设定）。
- `packages/client/ui-image2` —— keyed `generate_image` 工具卡（画廊、灯箱、下载），后续切片再加 Image2 组图模式。
- `packages/media/image2-mode`（待做，切片 3–5）—— `image2` Typert Remote、`image2/job` 会话事件、workspace 级历史/收藏。

组合：内核与工具都不进 `dsh-base`；都进 `dsh-web-app`，缺 `MONO_IMAGE_BASE_URL`/`MONO_IMAGE_API_KEY` 时加载成功、首次调用响亮失败。ACP/CLI 像 `vision.cordis.yml` 一样用 overlay 挂载这一对。

设计决策：

- **诚实的会话事件，绝不伪造 tool 流。** Workbench 的聊天模式用一条从未真正执行的合成 `image2Response` 工具调用作答。dsh 记录真实事件：工具路径走注册表自有的 `tool/call`/`tool/result` 对；Image2 路径写 `image2/job` start/progress/end 事件，而不是假扮工具管线。
- **模型可见 render 不含 image block。** 工具结果只渲染文本摘要（张数、尺寸、失败原因）。落盘图片以附件身份随会话走——image block 会跟随会话后续每个请求，毒化非视觉路由（见 2000px 尺寸准入 note）。规范值与 `presentationMeta` 只携带附件引用（`attachmentId`、`mediaType`、`width`、`height`、`bytes`）——绝无 `data:` URL。
- **模板绝不进入工具 schema。** Workbench Image2 模板在 UI 里编译为提示词文本加参考图；`templateId` 不进模型可见面，工具与模式的内核请求完全一致。
- **前台执行工具。** `execute()` 等到全部槽位结束：模型必须叙述结果。部分失败仍是 success 形状的值（images 加带原因的 `failedSlots`）；只有内核请求校验失败与厂商未配置才是 `isError`。
- **软取消。** `cancel()` 挡住下一次尝试或未启动的槽位；在飞的厂商请求跑完（大概率已计费）。调用方的 `AbortSignal` 硬中止并令运行 reject。result 轮询的瞬时失败继续轮询而不是重新提交 generate（绝不因轮询抖动烧掉一次已计费的尝试）。
- **有意的默认值不对称。** 工具默认 `aspectRatio` 为 `1:1`（Workbench 工具契约）；Image2 UI 默认 `9:16`（Workbench 组图器）。默认值归消费方；内核要求显式值。
- **规范值图片条目上的 `bytes`。** UI 需要完整的 `ImageAttachmentRef` 才能经 conversation 服务解析展示图，`bytes` 是唯一缺失的小事实。模型看到精确文件大小是收益，不是泄漏。
- **画廊住在 ui-tool 之外。** `ui-image2` 以 keyed `tool.call.toolview`（`image_to_prompt` 的 keyed 模式）注册，自带行外观；`ui-tool` 保持通用。跨插件值导入被禁止，因此 `ImageLightbox` 从 `ui-attachment` 移入 `ui-primitives` 基线库，conversation 服务的外向 `IConversation` 面增加 `resolveImage(sessionId, attachment)`，作为工具自有画廊的图片解析 sanctioned 路线。

## 备选方案

- **厂商调用内联在工具里（`image_to_prompt` 的形状）**：否决——Image2 模式需要同一个厂商入口但不经工具注册表，内核是两个消费方共享的服务；反推工具今天只有一个消费方，保留自己的内联厂商调用。
- **现在就把内核拆成 Service Definition / Provider / Consumer 三件套**：否决——只有一家厂商；shell 式 seam 拆分是第二家提供方到来时的晋升路径，不是前置条件。
- **流式聊天工具（经 tool 事件报进度）**：v1 否决——注册表每次调用结算一个结果；Image2 模式通过 `image2/job` 事件拥有实时进度，聊天工具保持单次前台结果。
- **在准入处缩放超限结果图**：否决——附件准入政策是权威；在厂商驱动里偷偷 resize 会把政策边界挪进驱动。

## 验收标准

- 内核单测钉住：请求校验、密钥/baseUrl 响亮失败、文档化厂商 body、全部文档化 URL/任务 id 拼写、含瞬时失败的轮询流、附件引用编码、并行变体、每槽重试、落盘失败隔离、软取消（在飞完成；未启动槽位被挡）、硬中止、整轮预算、进度快照。
- 工具测试钉住：schema（仅 prompt 必填、枚举）、HMR 释放、execute 分支、meta 小巧（无 `data:`）、会话附图自动参考、generic presentation。
- REAL Loader 组合经回环 MONO_IMAGE fixture 服务器启动工具并落盘真实附件（`loader.spec.ts`）。
- Keyless ACP 快照场景（`image-generation`）对 fixture 重放工具调用；固定 1×1 PNG 的 sha256 钉住 `tool/result.meta` 里的落盘附件 id。
- 工具卡渲染全部行状态、可重试画廊、灯箱、下载、失败槽位列表；畸形 meta 退化为裸行。
- 两个 host 包与一个 client 包在 `pnpm run build`、`pnpm run test:gui` 与工具目录/翻译/文档门禁下保持绿色。

## 风险

- **厂商契约漂移**：内核逐字镜像 Workbench `runSingleImageGeneration` 的字段拼写（`results[0].url`、`id`/`task_id`/`data.id`）。厂商一变两个消费方同时断——这正是单一内核的意义，但耦合现在是显式的。
- **前台工具时长**：慢厂商会把一次工具调用占满 `timeoutMs`；注册表的超时策略是唯一护栏。聊天表面没有中间进度（工具卡只渲染已结算结果）。
- **`ImageLightbox` 迁移**：把组件移入 `ui-primitives` 加宽了基线库表面；其焦点恢复契约现在被所有画廊消费方依赖。
- **待做切片**：Image2 模式（Remote、事件、历史、组图 UI）已设计但未在此实现；Agent Note 保持 `proposed`，待那些切片落地后移入 `implemented/`。
