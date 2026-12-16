---
description: "Image2 组图模式 Host Remote（`ctx.image2`）：经共享 image-generation 内核生成与重新生成图片任务、把生成出来的拼图拆成分镜、写入可忽略的 job 会话事件，并保存工作区级历史与收藏的灵感模板。Web 组图器只通过 API remotes 客户端调用本包。"
kind: "package-reference"
---

# @deepseek-ai/dsh-image2-mode

[English](README.md) | 中文

Image2 组图模式 Host Remote（`ctx.image2`）：经共享 [`image-generation`](../image-generation/README.zh.md) 内核提供 `generate` / `regenerate`，以 `detectPanels` / `splitPanels` 把一张生成出来的拼图裁成各个分镜，写入可忽略的 `image2/job-start|progress|end` 与 `image2/split` 会话事件，并在 storage-domain 中保存工作区级历史与收藏的灵感模板。Web 组图器只通过 `@deepseek-ai/dsh-api-remotes/client` 调用本包。结果默认不进入模型上下文。

公开的请求、结果、失败与事件类型从包根和 `@deepseek-ai/dsh-image2-mode/types` 导出。

## 概述

使用 Image2 组图器 Remote（`ctx.image2`）从 Web 组图器经共享的 image-generation 内核生成、重新生成与重试图片任务，把一张生成出来的拼图裁成它所包含的各个分镜，并把好用的提示词沉淀成灵感模板。进度以可忽略的 `image2/job-*` 会话事件传递而非轮询，工作区级历史保存在 storage-domain。Web 组图器只通过 API remotes 客户端调用本包。Image2 结果不进入模型上下文，因此任务不会改变模型请求。 调用方可为每次任务选择获准的并行参考模型子集，重新生成沿用该子集。内核选择回复模式时，将主图槽位和获准的参考模型视为同一批次。

## 目录

- [Remote](#remote)
- [分镜拆分](#panel-split)
- [会话事件](#session-events)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="remote"></a>
## Remote

`modelStatus()` 返回最新的 [`grsai-model-status`](../grsai-model-status/README.zh.md) 观察，不访问供应商；未挂载此可选监控时返回 `null`。观察覆盖实际供应商线路，包括不同清晰度对应的变体；数据属于 Host，不持久化到 Session 事件。

`characterCatalog`、`characterReference` 和 `characterGenerate` 只给包罗工作台里的人物生图台使用。它们读取已配置的服装和姿势目录，把提示词和参考图交给生图内核，并返回图片 data URL。`characterGenerate` 成功时一律返回 JPEG data URL。它们不创建对话任务，不写会话事件，也不增加历史卡片。人像目录不会被读取。比例只接受 `1:1`、`3:4`、`9:16`、`4:3`、`16:9`，张数只接受 1、2、4。调用使用内核已配置的模型。

| 方法 | 请求 | 成功 `value` | 拒绝 `error.code` |
|---|---|---|---|
| `characterCatalog` | `{}` | `{ costumes, standardPoses, upperPoses }` | `character-desk-failed` |
| `characterReference` | `{ kind, id }` | `{ image }` | `character-desk-failed` |
| `characterGenerate` | `{ prompt, aspectRatio, variants, images }` | `{ images, model }` | `character-desk-failed` |
| `generate` | `{ sessionId, prompt, generationPrompt?, model?, includeReferenceModels?, referenceModels?, returnOnStart?, aspectRatio, variants, slotMasterCount?, images?, inspiration? }` | `{ jobId, snapshot }` | `session-not-found` |
| `regenerate` | `{ sessionId, jobId }` | `{ jobId, snapshot }`（新任务） | `session-not-found`、`job-not-found` |
| `retrySlot` | `{ sessionId, jobId, index, model? }` | `{ jobId, snapshot }`（合并后） | `session-not-found`、`job-not-found`、`slot-not-found` |
| `cancel` | `{ sessionId, jobId }` | `{ cancelled }` | `session-not-found` |
| `list` | `{}` | `{ items }`（新到旧） | — |
| `setFavorite` | `{ jobId, favorite }` | 历史行 | `job-not-found` |
| `delete` | `{ jobId }` | `{ absent: true }` | — |
| `detectPanels` | `{ sessionId, image }` | `{ boxes }`（无可拆分时为空） | `session-not-found` |
| `splitPanels` | `{ sessionId, image, boxes }` | `{ splitId, panels }` | `session-not-found` |
| `listTemplates` | `{}` | `{ items, order }`（新到旧） | — |
| `saveTemplate` | `{ title, prompt, model?, aspectRatio?, thumbnail? }` | 保存后的模板 | — |
| `renameTemplate` | `{ id, title }` | 更新后的模板 | `template-not-found` |
| `deleteTemplate` | `{ id }` | `{ absent: true }` | — |
| `setTemplateOrder` | `{ ids }` | `{ ids }` | — |

重试带有未确认供应商任务 id 的槽位时，会用原 id 查询，不会重新提交生成；这次查询忽略模型覆盖。结果仍未确认时，保留任务 id 供之后查询。供应商明确失败后可以重新生成。

对于内置的 `tpl-miniso-logo` 灵感模板，`generate` 逐张处理已接收的原图。`logoOperation: remove-logo` 使用 Host 的 `imageLogoRemoval` 服务，默认操作 `miniso-logo` 叠加固定红色字标。附件限制仍适用，每个 Image2 任务最多保存八张结果。设置 `returnOnStart` 时，响应返回第一个任务，后续事件各自携带任务 ID。成功图片和逐张失败信息保留在 Image2 历史中。`regenerate` 对原参考图重复已保存的操作。

对于内置灵感模板 `tpl-transparent`，Host 将新请求解析为 4K 透明出图，并跳过参考对照。具有 Image2 生图权限的账号默认使用 Nano Banana 3。此路径使用已配置的 Nano Banana 3 和 4K 每日额度与常规张数上限。其他模型仍按普通模型和分辨率权限准入。原生供应商配置见 [image-generation README](../image-generation/README.zh.md)。

Profile 关闭和 Session 释放会停止本地工作，并在关闭资源前等待写入。已接单任务保留持久化 id，重启后继续收取；释放 Session 时可由历史恢复任务接续。持久写入失败会报错；提交结果未确认且没有 id 时，需核查供应商。

多张图的普通修改，例如两张图配「换不同的背景」，在 `variants` 为 1 或已经等于原图数时，开一个任务，每张原图一个槽位。槽位 `i` 只发送第 `i` 张图和同一条提示词，所以只有一个会话节点和一条历史行。历史行和任务事件记录 `eachImage`，`variants` 用这个槽位数，`variants` 为 1 时可以是 3 或 5。`image2.variants` 权益不约束这个原图数，因为它不是用户选的；每日额度仍按每个槽位计。`variants` 为 2、4、6 或 8 且不等于原图数时，这个数就是联合输出张数：每张原图都是同一份共享参考，任务开这么多个槽位。`retrySlot` 用该槽位自己的原图重跑，`regenerate` 重放整套对应关系。「参考三图合成一张海报」和「合成海报分别出两版」仍是一次联合参考；`variants` 仍是这次参考的输出张数。单独「分别出两版」，或「改背景，分别出两版」，在任何任务开始前抛出错误。一张图作用到另一张图上的提示词，例如「把图1的衣服换到图2的模特身上」「将图片1的款式替换成图片2的款式」「把产品放到这个背景里」，和以前一样仍是一次联合参考。提示词同时要求普通修改和合成、把跨图要求或共同参考和「每张」「分别」写在一起，或开着参考模型逐图修改时，任何任务开始前就抛出错误。参考模型这种情况单独有一句提示，会点名这个开关。组图器沿现有提交错误显示这句话。Image2 在这条发送路径上不打开 `ask_user_question`。带内置模板 `inspiration`、`slotMasterCount`，或去掉首尾空白后 `generationPrompt` 仍与 `prompt` 不同（`@主体` 编译）的请求保持原有读法。保存的模板只是用户写过的提示词，按现在直接输入同样文字的方式读。

`generate` 默认等到内核 `result` 结算。设置 `returnOnStart: true` 时，会话收到任务开始事件后即返回任务 id 和初始快照；Host 继续运行，并通过会话事件流发布结果。任务开始前被拒绝时，请求失败。服务卸载时会中止并等待这些后台任务；挂载会话投影时，未结束的任务由重启恢复处理。`regenerate` 重掷一次已记录的任务：提示词、编译后的提示词、参考图、模型、比例、张数、`includeReferenceModels` 开关与参考模型清单全部取自该任务的历史行而非组图器当前设置，并以新的 `jobId` 开一张新卡片、写一条新历史行，读者正在看的那批图原样留着。该行自己的模型会再次按本组合的权益判定，因此降级后的账号不能靠旧历史行继续跑已不可用的模型。`retrySlot` 用同一个 `jobId` 重跑明确失败的槽位，或查询未确认的已接单任务：它的检查点合并回该任务自己的 progress/end 事件与历史行，且按 job 串行，两次重试不会交错。`retrySlot` 上可选的 `model` 只覆盖这一格用的模型 + 清晰度——用于从不稳定的模型降级重试——校验规则和 `generate` 的 `model` 一样，选到目标模型接不住的档位会响亮失败；重跑不会改变整个任务自己的 `model`/`imageSize`，只有跑在覆盖模型上的那一格会带上自己的 `model` 字段。软 `cancel` 挡住未开始的槽；在飞厂商请求不 abort。缺少 `baseUrl` 或 API 密钥时，首次 generate 由内核响亮失败。参考图经附件准入后传入内核。

历史行在提交前持久写入。供应商接单后的 `taskId` 在收取结果前保存；收取超时后继续查询，服务重启后即使会话尚未打开，也会从历史继续收取。成功图片按固定的单图计费标识去重记账。提交结果未知且没有任务 id 时，槽位拒绝重试，需先核查供应商。部分原生透明图线路不提供任务 id，响应中断后无法自动取回。原任务仍有结果未确认时也拒绝 `regenerate`。已结束的旧历史槽位若有任务 id，可以用 `retrySlot` 查询原任务。

每个槽位结束时若带 `error`，还会带一个 `errorSource: 'vendor' | 'local' | 'quota'`——`vendor` 表示 MONO_IMAGE 厂商自己返回的 HTTP 级拒绝、连不上厂商端点、或处理超时；`local` 表示这个服务自己的配置、代码或下游 I/O（落盘结果图）出了问题；`quota` 表示每日额度拒绝——以及厂商响应体里带了原始拒绝文本时才有的 `errorDetail`。厂商失败和本地失败的分类由内核（`@deepseek-ai/dsh-image-generation`）做出，Remote 原样透传。额度拒绝不论余额为零还是不够本次张数，都把每个失败槽位的 `error` 设为 `生成失败：服务商报错，请稍后再试`，并把 `errorSource` 设为 `quota`。这句话不含上限，也不含剩余次数。会话事件省略 `errorSource: 'quota'`。历史行保留它，这样灵感模板计数才能把这次拒绝和一句相同的厂商失败区分开。更早的历史行如果 `error` 含有 `今日额度` 且没有 `errorSource`，仍然算拒绝。

`prompt` 是用户写下的内容，也是任务卡和历史展示的内容；`generationPrompt` 是厂商实际收到的内容（Image2 UI 在调用前把 `@主体` chip 编译成 `参考图N（名称）`）。两者相同时省略它。`model` 是 UI 上的模型 + 清晰度组合，不是厂商模型 id；每个模型只接受其能力表开放的清晰度档位：

| UI 模型 | 清晰度 | 厂商 `model` | `imageSize` |
|---|---|---|---|
| GPT Image 2.5 | 标准 | `gpt-image-2.5` | 省略 |
| GPT Image 2.5 Sunburst | 高清 2K / 4K | `gpt-image-2.5-sunburst` | `2K` / `4K` |
| GPT Image 2.6 | 高清 1K（界面：标准） | `gpt-image-2.6` | `1K` |
| GPT Image 2.6 Sunburst | 高清 2K / 4K | `gpt-image-2.6-sunburst` | `2K` / `4K` |
| Nano Banana 2.1 | 高清 2K / 4K | `nano-banana-2.1` | `2K` / `4K` |
| Nano Banana 3 | 高清 2K / 高清 4K | `nano-banana-3` | `2K` / `4K` |

默认模型为 GPT Image 2.5 标准档。GPT Image 2.5 Sunburst 支持透明背景，默认高算力。GPT Image 2.6 的 1K 档在输入框显示「标准」，请求发送 `imageSize: '1K'`。GPT Image 2.6 Sunburst 在选中时默认 2K，支持 `auto`、`low`、`medium` 和 `high` 算力档，内核以 `宽x高` 发送尺寸。Nano Banana 3 也支持透明背景。历史记录保留原模型和尺寸。复用 GPT Image 2 标准档时改用 GPT Image 2.5，高清档改用同尺寸、同背景的 2.5 Sunburst。GPT Image 2.6 Flare 改用同尺寸的 2.6 Sunburst。旧 Nano Banana 2.1 标准和 Nano Banana 3 1K 选择改用 2K。`retrySlot` 复用已记录的提示词、比例和参考图，也可用可选的 `model` 为该槽位指定模型。

`includeReferenceModels` 默认关闭。开启后，Host 按 `referenceModels` 指定的子集与主任务并行生成。省略子集表示生成全部获准的对照图，空清单表示跳过。可用参考模型为 GPT Image 2.5、GPT Image 2.6、Nano Banana Fast、Nano Banana 2 Lite、Nano Banana 2.1 和 Nano Banana 3。主模型及 GPT Image 2.6 的各变体会排除自身所属的参考系列。旧参考模型仍可在历史结果中查看。参考图共用编译后的提示词、比例和参考图，按槽位分配母版时使用第一个槽位的参考图。GPT Image 2.6 对照使用 1K，Nano Banana 2.1 与 Nano Banana 3 对照使用 2K。每个参考结果有独立状态，按各自的模型和尺寸权益准入。同尺寸的主图槽位和对照图共用可用尺寸额度，仅对已提交的图片计量。

```yaml
- id: image2-mode
  name: '@deepseek-ai/dsh-image2-mode'
```

服务注入 `storageDomain`、`sessions`、`imageGeneration`、`attachments`。历史在 `image2_history` 域的 `jobs` 表，按 job id 键控；读者收藏的模板在自己的 `image2_templates` 域（版本 1）——`templates` 表按模板 id 键控，卡片排序放在该域的 global 槽。两个域刻意分开：模板比它被存下来的那次生成活得更久，删掉那次历史行不该把模板一起带走。模板的 `thumbnail` 是一条已落盘的附件引用，因此卡片能显示它的提示词做出来的那张图而不复制任何字节；服务原样保存排序，供 Web 客户端按 id 匹配卡片。版本 3 历史 schema 接受可选的 `includeReferenceModels` 开关、`referenceModels` 自选清单、各模型结果和可选的 `inspiration`；旧记录缺少这些字段仍可读取。`generate` 接受可选的 `inspiration`（`id`、取值为 `builtin` 或 `saved` 的 `origin`，以及可选的 `name`）。真正发给内核且带有该字段的生成，会在调用内核之前把一次使用写入 json 存储目录里的 `image_inspiration_template_usage.json`——与 `product_template_usage.json` 同一目录，已发布的 profile 把它放在租户主目录下的 `storages/`。之后供应商或本地失败仍然计入。一次任务只计一次，包含同时跑参考模型或一次出多张的任务。额度拒绝、`retrySlot`、分镜识别和分镜拆分不计。文件内容是 `{ "version": 1, "entries": [ { "id", "origin", "name", "count", "updatedAt" } ] }`，`updatedAt` 为 ISO-8601。发送方没有提供名称时 `name` 为空，之后的计数不会用空名称覆盖已知名称。写入对文件加锁并原子替换；与 storage-domain 的单元写入不同，这里不做 fsync。首次打开时，历史行在已经存有 `inspiration`，或 `prompt` 与恰好一个内置或已保存模板完全相同时计入。匹配不到、匹配到多个模板、或从未离开额度拒绝检查点的行会被跳过。`image_inspiration_template_usage.backfill.json` 记下这次扫描已经完成，重启时不再重复计入这些行。`regenerate` 会沿用该行的 `inspiration`，新任务真正发出时再计一次。Session 事件不携带模板 id。历史 schema 声明 `invalidRecords: 'backup-and-skip'`，仍携带退役选择的行在后端可挪开文档时会被移到一边；且不声明 `compatibleVersions`，因此更旧版本的介质会被拒绝而不是迁移。

<a id="panel-split"></a>
## 分镜拆分

生成出来的图常常是一张拼图：几个画面拼在同一张画布上，之间隔着一条单色的窄缝。`detectPanels` 读出这个版式并给出候选框；`splitPanels` 裁切调用方确认过的框，并把每个分镜提交为独立附件，于是分镜的下载、当参考图继续生成、回放都与一张生成图完全一致。识别本身从不直接裁切——像素读出来的版式可能错得让人一眼就看出来，所以两步是两个操作，只有第二步才会真的产生东西。

识别是几何的、不是语义的：把存储的图缩成灰度副本（长边 1024），沿着"每一行都平坦且同色"的分隔带递归切分并交替轴向，于是 `1+3`、`2×2`、一列条带都无需声明网格就能读出。完全不画这种带的拼图——分镜直接对接，或只隔一条一像素宽、过了编码器就再也抓不住平坦性的线——会走第二条路来读：读"画面整行一起变"的那些行，因为分镜的边就是这样变的，而照片内部没有任何东西会这样变；只有当带两侧的行各自携带不同画面时这条带才算数，所以一张照片内部的浅色条仍然是画面。贴边的带按留白裁掉而不作为切点，完全没有画面的块被丢弃，读出的分镜少于两个或多于 `IMAGE2_MAX_PANELS`（16，位于默认 `maxImagesPerMessage` 之下）时报告为"无可拆分"。纯函数识别器（`detectImage2Panels`）与该上限都从包根导出。

`splitPanels` 会明确拒绝——按调用方缺陷而非业务失败——数量在 `1..16` 之外的框，以及不是整像素且不完全落在源图内的框。分镜沿用源图的编码族（动图 GIF 得到一张静态 PNG），并按源图自己的显示名编号（`collage.png` → `collage-01.png`），没有名字时回落到 `panel-NN`。

<a id="session-events"></a>
## 会话事件

每次提交的拆分记录为一条 `image2/split`：branded `splitId`、源图引用、使用的框，以及同序的已提交分镜。它在全部分镜存好之后只写一次，于是重新打开 Session 的读者是从日志重建同一张卡片，而不是依赖浏览器留下的东西。每条 `image2/job-*` 携带 branded `jobId`、整轮 snapshot 检查点以及请求回显（prompt、可选的编译后 `generationPrompt`、`model` 选择、可选的 `includeReferenceModels` 与 `referenceModels`、比例和张数）。GPT Image 2 使用可选的 `modelV2` 字段，Nano Banana 2.1 使用可选的 `modelV3` 字段，GPT Image 2.6 使用可选的 `modelV4` 字段；原有 `model`、`modelV2` 与 `modelV3` 的字面量集合保持不变，旧读取方可以忽略扩展字段。Nano Banana 3 使用任务或重试槽位上的可选字段 `modelV6`。可选的参考模型检查点在相同事件流中保留各模型状态和已提交图片。含 GPT Image 2.6 参考的任务写入 `referenceModelsV4`。含 Nano Banana 2.1 参考且不含 GPT Image 2.6 的任务写入 `referenceModelsV3`。含 GPT Image 2.5 参考且不含这两个 id 的任务写入 `referenceModelsV2`。其余任务沿用 `referenceModels`。含 Nano Banana 3 对照的任务将完整结果写入 `snapshot.referenceModelsV5`，旧字段仍保留可识别的部分。显式选择 Nano Banana 3 时，完整选择写入事件顶层的 `referenceModelsV2`，旧字段仍保留兼容子集。当前读取方优先使用完整字段。较旧事件没有这些可选字段时仍可读取。每条信封带 `ignorable: true`。不提升 `SESSION_FORMAT_VERSION`。start/end 立即发布；progress 供 animation-frame Conversation Node 使用。该事件族不进入模型请求。

## 拆分图片图层

在图片生成的灵感模板中选择「拆分图层」，输入框会填入默认可编辑的拆分说明，上传一张图片后发送。也可以在已有成图上点击「拆分图层」并确认，该入口使用同一份默认说明。两个入口都通过 `splitLayers` 提交一张源图；可选 `instruction` 缺省时使用默认说明，空白字符串会被拒绝。Host 将说明包上固定的整画布 PNG 输出要求后调用 Nano Banana 3，核对 4K 权益，检查透明度并保存对齐的图层。会话中的同一张卡片显示原图、处理状态、重试操作或完成的图层组。可逐层切换显隐、对照原图，也可下载单层或可见图层的合成 PNG。重新打开会话时，可忽略的 `image2/layer-task` 和 `image2/layers` 事件会恢复卡片，不会重新提交。新任务会记下所用说明；没有该字段的旧任务重试时仍发送原先的英文拆分指令。若 Host 已丢失运行中的任务，可手动重试。旧版图层组仍可独立打开。「拆分分镜」用于将拼图裁成分镜。

<a id="model-experience"></a>
## 模型体验

无。Remote 只写可忽略的会话事件和 Host 拥有的历史 sidecar；不注册工具、prompt 或面向模型的上下文。

#### KV Cache 影响

独立。Image2 任务不触碰模型请求前缀。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- **硬中止可能没有 end 事件** — 在 start 之后用内核 `AbortSignal` reject，可能留下 start/progress 而无 `image2/job-end`；Image2 UI 使用软取消。
- **逐图读法** — 多张图的普通修改在张数为 1 或已经等于原图数时，让每张原图占同一个任务的一个槽位。其他张数是同样这些原图的这么多张联合输出。暂不支持每张原图出多个版本。明确的合成、海报、共同参考，以及一张图作用到另一张图上的提示词，仍是联合参考。没有修改要求也没有版本要求的提示词仍是联合参考。没有明确合成或共同参考的版本要求，沿同一提交错误拒绝。Image2 发送时不能打开 `ask_user_question`；冲突的提示词沿现有提交错误拒绝。
- **GIF 是已存储的结果，不是请求字段** — 内核对每个模型都已接受 `image/gif` 结果。Image2 不发送 `output_format`、`frame_count` 或 `frame_duration_ms`。GPT Image 2.6 的 1K 走普通非像素请求体：厂商模型 `gpt-image-2.6`、比例标签，以及 `imageSize: '1K'`。本仓库没有该 id 必须使用像素尺寸的已确认记录。
- **历史不是 Session 投影** — 删除 Session 不会级联清理 `image2_history` 行。
- **拆分不进历史、也不可撤销** — `image2_history` 只存生成任务，因此拆分只能从会话事件恢复，不会出现在历史抽屉里，也不提供删除已提交分镜的入口。
- **修正在客户端做，不在本包做** — `detectPanels` 与 `splitPanels` 只按拿到的框行事，从不征询人的意见；提交前拖动、缩放、新增、重新均分或改指比例，都落在 `ui-image2` 画在图片上的确认层里。
- **同一张未中断照片里裁出的两块不会被拆分** — 第二遍识别只在画面"整行一起变"的地方切，所以拼图若没有画出来的缝、只是从一张连续图像里裁出来的版式，会读成"无可拆分"。
- **附件被删后模板会失去配图** — 保存的模板只是指向一张它并不拥有的已落盘图片，配图没了的卡片仍然能应用提示词，只是画成一个空框。
- **改过的提示词无法识别** — 没有存下 `inspiration` 的历史行，只有在 `prompt` 与恰好一个内置或已保存模板完全相同时才计入。改过的提示词，或内置模板与已保存模板共用的同一段提示词，会被跳过。
- **更旧的历史介质会被拒绝** — 预发布策略：`image2_history` 域各版本之间没有迁移路径，重新打开该域前必须先删除或清洗版本 3 之前的介质（或仍携带 Seedream / flare / nano-banana-2 等退役 UI 模型的行）；在声明 `invalidRecords: 'backup-and-skip'` 且后端支持时，单条坏记录可被挪开而不拖垮启动。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

历史行位于 `image2_history` 域的 `jobs` 表，且有意的不是 Session 投影。None 模型体验短式须保持恰好三个非空行，以通过包 README 门禁。

不发布运行时不变式伴生入口；任务事件是可忽略的信息性记录，私有强类型 writer 拥有历史行变更，领域 schema 在重新打开时校验行；不存在第二个权威。

</details>
