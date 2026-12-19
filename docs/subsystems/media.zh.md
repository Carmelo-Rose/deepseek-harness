# 媒体生成

[English](media.md) | 中文

可选的[商品检测服务](../../packages/media/product-compliance/README.zh.md)拥有 `ComplianceSource`、`ComplianceStartRequest`、`ComplianceReport` 和按 Agent 寻址的 `ctx.productCompliance` 方法。直接请求可选的 `userText` 将原始文字及已解析附件记录为用户消息，不启动聊天回合；省略时不额外创建消息。显式素材分组将原始上传路径和文案分配给各个商品。`report` 来源从本会话拥有的报告创建独立检测，保留原始本地素材及分组，并重新采集链接商品。素材覆盖只包含已提交部位，链接要求商品页面部位完整。新匹配参考记录通过 `ComplianceProduct.masterRecord.sizeDefaultUnit` 保存参考表未标单位尺寸的默认单位；旧报告缺少此字段时仍表示未知。报告保留识别结果用于定向补查，并区分可恢复失败与不可用或不支持的素材；检测排除店铺页头和平台界面。它保存所选素材快照、记录外部检测输入，并发布可回放的报告摘要；完成时不注入模型通知，也不唤醒聊天。[工具包](../../packages/media/tool-product-compliance/README.zh.md)提交检测和读取已保存问题，[Web 入口](../../packages/media/ui-product-compliance/README.zh.md)负责分组、证据与人工登录。登录画面及输入只临时传输，不进入会话历史。报告中检查表各行的结论见一份[Agent Note](../../.agents/notes/implemented/feature/2026-10-22-product-inspection-checklist-report.zh.md)。

[`@deepseek-ai/dsh-image-generation`](../../packages/media/image-generation) 拥有 MONO_IMAGE 厂商的图片生成入口：一个共享的 `ctx.imageGeneration` 内核，供两个面向模型的消费方组合——[`generate_image`](../../packages/media/tool-generate-image) 工具与 Image2 组图模式。内核自身不注册任何 prompt 或 schema；厂商端点配置放在服务上，不放在消费方。

[`@deepseek-ai/dsh-image2-mode`](../../packages/media/image2-mode) 是 Image2 Host Remote（`ctx.image2`）：`generate` 可在任务开始或内核结算时返回，进度走可忽略的 `image2/job-*` 会话事件，`retrySlot` 以同一个 job 身份重跑已结束任务的某一格（检查点合并回同一串事件和同一条历史记录，Web 端的 Node 因此原地补齐），历史是工作区级 storage-domain 表。请求可选的 `includeReferenceModels` 会在主任务旁调用四个隐藏参考模型，GPT Image 2/2.5 与主模型互换（Sunburst 使用 Image 2 参考）；每个模型单独记录状态与图片，历史重新生成会恢复该开关。`detectPanels` / `splitPanels` 把一张已存储的拼图裁成各个分镜：识别在缩小后的灰度副本上给出候选框、不提交任何东西，确认后的裁切把每个分镜提交为独立附件，并记录一条可忽略的 `image2/split` 事件。Web 客户端只通过 `@deepseek-ai/dsh-api-remotes/client` 调用。生成结果不进入模型上下文。当组合挂载了 [`dsh-entitlement-policy`](../../packages/interaction/entitlement-policy) 时，`generate` 与 `retrySlot` 会在调用内核前准入主模型、高清尺寸与槽位数；只有成功落盘的图片会扣额度。参考图片按对应模型计量，Nano Banana 2 还会扣 4K 额度。没有挂载策略的组合则不受限制也不计量地运行每一个选项。

来源：[`packages/media/image-generation/src/index.ts`](../../packages/media/image-generation/src/index.ts)

商品套图的 `ProductParameters` 用编号、品牌、名称、材质和尺寸五个字符串保存用户确认的事实。生成请求及 `productPipeline/job-*` 记录携带本次快照，历史由商品套图的 storage-domain 保存；读取和确认保存通过该服务的 Remote 接口完成，生图不自动消费最新历史。空白字段省略对应图片行，全部为空时省略帽子 V2 参数页。

商品套图模板是通过「商品套图」选择器选用的已安装模板包。其有序页面、本地参数卡、固定叠图及已验证素材由[商品套图包](../../packages/media/product-pipeline/README.zh.md)负责。新增固定母版模板遵循[仓库制作流程](../../.agents/skills/dsh-add-product-set-template/SKILL.md)；正式使用前必须通过实际运行样张与人工视觉验收。

## 公开类型

[`GrsaiModelStatusSnapshot`](../../packages/media/grsai-model-status/src/types.ts) 描述可选的 Host 级供应商维护观察、有效性和每日计划；[`GrsaiModelStatus`](../../packages/media/grsai-model-status/src/types.ts) 描述一条实际图片模型线路。Image2 的 `modelStatus()` 返回此观察，未挂载监控时返回 `null`。[监控包](../../packages/media/grsai-model-status/README.zh.md)拥有调度与生成准入。

[`@deepseek-ai/dsh-tool-generate-video`](../../packages/media/tool-generate-video/README.zh.md) 通过共享 GrsAI 适配提供 MiniMax H3 与 Wan 3.0。`VideoModelCatalog` 描述启用模型，不包含凭据。[`DirectVideoRequest`](../../packages/media/tool-generate-video/src/direct-types.ts) 标明目标 Session、选中模型、统一输出参数及带判别字段的 `DirectVideoInput`。`VideoJobDataV2` 以必需的 `video/generation-v2` 事件保存源素材角色和明确的成功输出；历史 `VideoJobData` 与帽子流程使用 `video/generation`。`OpenVideoJobs` 投影未完成参数用于重启恢复。`DirectVideoResult` 返回终态或 Session 缺失的拒绝结果；取消只确认本地停止，不取消服务商任务。直接任务不创建模型 Turn 或模型消息，普通工具结果仍对模型可见。

`DirectHatRemakeRequest` 提交一张作为依据的产品图，以及归接收 Agent 所有的原视频上传凭据。固定帽子模板输出 10 秒 480p 预览。`HatRemakeCheckpoint` 保存阶段、原视频起点、观察分析、参考帧编辑提示词、原声状态及尚未审核的口型状态。共享的 `videoPromptAnalysis` 服务使用视频反推模块配置的服务商；仅理解画面的模型必须把音频标为未分析。

Script-cut 任务默认使用 `pick`；`create` 可不带文案选择 `trim`。`probe` 返回说话区间、可选粗转写、文案重合度和流程建议；有人声但没有转写时建议询问用户。去停顿视图没有逐句 beats，重拍变体共用一个版本。每个变体返回保留的原片区间、带原因的剪除区间，以及保留区间合计时长（`length`）和输出文件时长（`rendered`）。

```ts type-equiv
/** One validated generation request; consumers own the defaulting. */
interface ImageGenerationRequest {
  /** Generation prompt, 1..8000 characters, not blank. */
  readonly prompt: string
  /** Target aspect ratio. */
  readonly aspectRatio: AspectRatio
  /**
   * Parallel result slots: a {@link VariantCount} with shared references, or
   * any {@link SlotCount} with {@link slotReferenceImages}.
   */
  readonly variants: SlotCount
  /**
   * Reference images shared by every slot, at most {@link MAX_REFERENCE_IMAGES};
   * never deduplicated here. Omit when {@link slotReferenceImages} is set.
   */
  readonly referenceImages?: readonly ReferenceImage[]
  /**
   * Per-slot reference lists, one list per variant, each at most
   * {@link MAX_REFERENCE_IMAGES}. When set, {@link referenceImages} must be
   * omitted; slot `i` sends `slotReferenceImages[i]`.
   */
  readonly slotReferenceImages?: readonly (readonly ReferenceImage[])[]
  /** Vendor model override; defaults to the service config's `model`. */
  readonly model?: string
  /** Vendor reply mode for this request; omitted uses the service configuration. */
  readonly replyType?: ReplyType
  /** Maximum submissions per slot; omitted uses the service configuration. Accepted tasks are never re-submitted. */
  readonly maxAttempts?: number
  /**
   * High-definition output size. Omission selects the vendor default except
   * for Nano Banana 2.1, which defaults to 2K. `gpt-image-2-vip` has no
   * `imageSize` field, so the kernel converts this plus `aspectRatio` into that
   * model's required `WIDTHxHEIGHT` string; every other HD model receives
   * `imageSize` in the body directly.
   */
  readonly imageSize?: ImageSize
  /**
   * Vendor compute-quality tier. Omit to send no `quality` at all, which is
   * what selects the vendor's own default. Support is model-dependent; the
   * kernel forwards the value without checking the model.
   */
  readonly quality?: ImageQuality
  /**
   * Background treatment. Omit for an ordinary opaque scene; `transparent`
   * asks for an alpha background on a model that supports it.
   */
  readonly background?: ImageBackground
}
```

```ts type-equiv
/** Options for one run. */
interface ImageGenerationRunOptions {
  /** This generation runs alongside other image requests in the same job. In auto mode it uses async collection. */
  readonly partOfBatch?: boolean
  /** Keep querying an accepted task after a collection timeout until it settles or the caller aborts. */
  readonly keepCollectingAccepted?: boolean
  /** Hard cancellation; aborts in-flight vendor requests and rejects `result`. */
  readonly signal?: AbortSignal
  /** Progress callback; called with a fresh snapshot after every slot change, starting with the all-`generating` view. */
  readonly onUpdate?: (snapshot: ImageGenerationSnapshot) => void
  /**
   * Absolute epoch-millisecond deadline for generation and resume polling.
   * After expiry, resume makes one result query and bounds any image download
   * by a fresh configured timeout. Omission uses the run budget.
   */
  readonly deadline?: number
  /** Awaited before each vendor submission so consumers can durably record an in-flight attempt. */
  readonly onBeforeSubmit?: (slotIndex: number, attempt: number) => Promise<void>
  /**
   * Awaited after acceptance and before polling or downloading. A rejection
   * retains taskId and stops this slot without another submission.
   */
  readonly onTaskAccepted?: (checkpoint: ImageGenerationTaskCheckpoint) => Promise<void>
}
```

```ts type-equiv
/** Facts a durable consumer must commit before collecting an accepted task. */
interface ImageGenerationTaskCheckpoint {
  /** Zero-based variant slot. */
  readonly slotIndex: number
  /** Vendor-assigned task identifier. */
  readonly taskId: string
  /** Model used for this task. */
  readonly model: string
  /**
   * Original epoch-millisecond collection deadline. After expiry, resume
   * makes one result query and bounds any image download by a fresh configured
   * timeout.
   */
  readonly deadline: number
}
```

```ts type-equiv
/** One vendor task a previous process submitted and never collected. */
interface ImageGenerationResumeRequest {
  /** Vendor async task id the earlier attempt checkpointed. */
  readonly taskId: string
  /** Model that task was submitted with, echoed on the snapshot. */
  readonly model: string
}
```

```ts type-equiv
/** Handle over one started run. */
interface ImageGenerationRun {
  /**
   * Resolves with the terminal snapshot once every slot ended. Rejects with
   * the caller's abort reason on hard cancellation.
   */
  readonly result: Promise<ImageGenerationSnapshot>
  /**
   * Soft cancellation: blocks the next attempt or unstarted slot, while
   * in-flight vendor requests run to completion (they are likely billable).
   */
  cancel(): void
}
```

## 厂商契约与槽位生命周期

一次请求展开为 `variants` 个并行槽位。每个槽位携带提示词、参考图、模型、比例和已解析的 `replyType` 提交 `POST {baseUrl}{generatePath}`。默认策略对 4K、多槽位或 `partOfBatch` 使用 `async`，其他单张使用 `json`。单次请求可以覆盖配置的 `replyType` 或 `maxAttempts`。使用像素尺寸的模型把输出尺寸编码进 `aspectRatio`。响应直链结束收取。已接单的任务 ID 通过 `{baseUrl}{resultPath}?id=` 收取。瞬时轮询失败在时限内按上限退避。厂商确认 `failed` 或 `violation` 时立即结束收取。

轮询或下载已接单任务之前，内核等待 `onTaskAccepted` 完成，消费方可先持久提交检查点。检查点失败返回 `task-checkpoint-failed` 并保留任务 id。结果收集失败同样保留 id，供 `resume` 使用；附件提交成功才清除 id。查询鉴权拒绝会继续有限轮询，原时限内未恢复时返回 `query-auth-failed`，不据此确认任务失败。异步提交无法确认接单结果时返回 `submission-outcome-unknown`，不会自动重试。[包 README](../../packages/media/image-generation/README.zh.md)负责错误详情与恢复用法。

`cancel()` 是软停止：挡住下一次尝试或未启动的槽位，在飞的厂商请求跑完。调用方的 `AbortSignal` 硬中止并令 `result` reject。生图、轮询、响应体读取和下载共用配置的 `timeoutMs` 预算或调用方的绝对 `deadline`。向 `resume` 传入原时限可避免重启延长该预算。

结果字节以 `redirect: 'error'` 下载并经 `ctx.attachments.saveImage` 落盘，落盘自带重试循环，瞬时下载失败不会再次触发厂商计费。参考图以 http(s)/data URL 或已准入附件到达；内核自己把附件编码为 data URL。

## 边界与限制

- 单边超出附件准入限制的图片按准入错误判定该槽失败；内核绝不在准入政策背后偷偷 resize。
- 落盘媒体类型来自厂商响应的 `content-type`（未知类型回退 `image/png`）；附件存储会用解码字节校验。
- 多槽产出完全相同的厂商输出时，按内容寻址存储每个槽各自落盘（`attachmentId` 相同），这是有意行为。
- 缺 `baseUrl` 或密钥的组合加载成功；首次 `generate` 调用响亮失败。

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.zh.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxgrsaimodelstatus--grsaimodelstatusservice"></a>

### `ctx.grsaiModelStatus` — `GrsaiModelStatusService`

Host-wide scheduled catalog observations; unloading aborts and drains the current check.

```ts cordis-catalog
/**
 * Read the current observation without contacting the vendor. Failed or expired
 * observations become unknown and do not block generation.
 * @returns immutable model statuses and the daily schedule.
 */
snapshot(): GrsaiModelStatusSnapshot
```

Source: [`packages/media/grsai-model-status/src/index.ts`](../../packages/media/grsai-model-status/src/index.ts)

<a id="ctximage2--image2modeservice"></a>

### `ctx.image2` — `Image2ModeService`

Image2 Host Remote. Generation publishes ignorable Session events and can return either when the job starts or when the kernel result settles.

```ts cordis-catalog
/**
 * Read vendor maintenance announcements when the deployment mounts its monitor.
 * @returns the latest observation, or null when monitoring is not configured.
 */
@Remote('modelStatus') modelStatus(): GrsaiModelStatusSnapshot | null

/**
 * List costume and pose rows for the character desk.
 * Portrait catalogs are not read. An unconfigured directory returns empty lists.
 * @returns the three allowed lists.
 */
@Remote('characterCatalog') async characterCatalog(): Promise<Image2CharacterCatalogResult>

/**
 * Read one catalog image for the character desk.
 * @param request - catalog kind and row id.
 * @returns the image data URL, or why it could not be read.
 */
@Remote('characterReference') async characterReference(request: Image2CharacterReferenceRequest): Promise<Image2CharacterReferenceResult>

/**
 * Generate for the in-workbench character desk through the configured image vendor.
 * The call does not open a conversation job, write a session event, or add a history card.
 * Successful images are always returned as JPEG data URLs for download and history.
 * @param request - prompt, ratio, count, and reference-image data URLs.
 * @returns the result images, or why none were produced.
 */
@Remote('characterGenerate') async characterGenerate(request: Image2CharacterGenerateRequest): Promise<Image2CharacterGenerateResult>

/**
 * Start one generation and publish its progress and terminal snapshot.
 * @param request - live Session, prompt, aspect ratio, variants, optional reference models, images, and per-slot masters.
 * @returns the terminal snapshot, or the opening snapshot when `returnOnStart` is set; a missing Session is rejected.
 *   An ordinary edit of several images opens one slot per source image when `variants` is 1 or already equals the source count:
 *   slot `i` sends only image `i`, and the job records `eachImage`.
 *   Any other `variants` is that many joint outputs of the same images.
 *   A prompt whose use of several images is ambiguous throws {@link IMAGE_REFERENCE_CLARIFY_USER_MESSAGE}
 *   before any job or charge.
 */
@Remote('generate') async generate(request: Image2GenerateRequest): Promise<Image2GenerateResult>

/**
 * Re-roll one already-recorded job: a fresh job id, its own Conversation
 * Node, and the same prompt, references, model, ratio, and slot count the
 * row holds, including whether to run the reference models. The original job
 * keeps its images, which is the whole point of a re-roll — the in-place fill
 * is `retrySlot`. The row's own model is judged against this account's
 * entitlements again, so a downgraded tenant cannot keep running a model off
 * an old row.
 * @param request - live Session and the job to replay.
 * @returns the new job's terminal snapshot, or the addressed miss.
 */
@Remote('regenerate') async regenerate(request: Image2RegenerateRequest): Promise<Image2RegenerateResult>

/**
 * Collect an unconfirmed accepted task or re-run a failed slot in place:
 * merged back into that job's own snapshot, session events, and history row,
 * so a hole in the grid fills instead of a second card appearing. Serialized
 * per job id, so two retries of one job never interleave checkpoints. An
 * optional `model` override runs a new attempt on a different model+quality
 * than the job's own (a downgrade retry away from an unstable model); the
 * merged slot then carries that override so the grid can show which model
 * actually produced it.
 * @param request - live Session, job identity, slot position, and optional model override.
 * @returns the merged terminal snapshot, or the addressed miss.
 */
@Remote('retrySlot') async retrySlot(request: Image2RetrySlotRequest): Promise<Image2RetrySlotResult>

/**
 * Soft-cancel one live job. In-flight vendor requests are not aborted.
 * @param request - Session and job identity.
 * @returns whether a live run accepted the stop, or `session-not-found`.
 */
@Remote('cancel') cancel(request: Image2CancelRequest): Promise<Image2CancelResult>

/**
 * List workspace-level history, newest first.
 * @param _request - empty; history is not scoped to a Session.
 * @returns immutable item snapshots.
 */
@Remote('list') list(_request: Image2ListRequest): Promise<Image2ListResult>

/**
 * Set or clear the favorite flag on one history row.
 * @param request - job identity and desired flag.
 * @returns the updated row or `job-not-found`.
 */
@Remote('setFavorite') setFavorite(request: Image2SetFavoriteRequest): Promise<Image2SetFavoriteResult>

/**
 * Delete one history row. Absence is successful.
 * @param request - job identity.
 * @returns the stable absent postcondition.
 */
@Remote('delete') delete(request: Image2DeleteRequest): Promise<Image2DeleteResult>

/**
 * List the saved inspiration templates, newest first, with the reader's card
 * arrangement. The arrangement is returned as stored: the Web client owns
 * the built-in template ids it also names, so only the client can tell a
 * retired built-in from a saved template.
 * @param _request - empty; saved templates are not scoped to a Session.
 * @returns immutable template snapshots and the stored arrangement.
 */
@Remote('listTemplates') listTemplates(_request: Image2ListTemplatesRequest): Promise<Image2ListTemplatesResult>

/**
 * Save one prompt as an inspiration template. The thumbnail is an image this
 * workspace already stored, so a template shows the picture its prompt made
 * without copying any bytes.
 * @param request - title, prompt, and the optional settings and thumbnail the card keeps.
 * @returns the stored template.
 */
@Remote('saveTemplate') async saveTemplate(request: Image2SaveTemplateRequest): Promise<Image2SaveTemplateResult>

/**
 * Rename one saved template.
 * @param request - template identity and the new title.
 * @returns the updated template or `template-not-found`.
 */
@Remote('renameTemplate') renameTemplate(request: Image2RenameTemplateRequest): Promise<Image2RenameTemplateResult>

/**
 * Delete one saved template and drop it from the stored arrangement, so a
 * deleted card cannot come back as a gap the next drag has to step over.
 * Absence is successful.
 * @param request - template identity.
 * @returns the stable absent postcondition.
 */
@Remote('deleteTemplate') deleteTemplate(request: Image2DeleteTemplateRequest): Promise<Image2DeleteTemplateResult>

/**
 * Replace the reader's card arrangement. The ids are stored without being
 * interpreted: the client decides what a built-in id means, and an id no
 * build knows simply never matches a card.
 * @param request - template ids in display order.
 * @returns the stored arrangement.
 */
@Remote('setTemplateOrder') async setTemplateOrder(request: Image2SetTemplateOrderRequest): Promise<Image2SetTemplateOrderResult>

/**
 * Propose the panels of one already-stored image, without committing
 * anything. A collage of several shots is one attachment until a reader asks
 * for the shots themselves; this is the question that asks.
 * @param request - live Session and the stored image to measure.
 * @returns the proposed boxes — empty when the picture carries no separator —
 * or `session-not-found`.
 */
@Remote('detectPanels') async detectPanels(request: Image2DetectPanelsRequest): Promise<Image2DetectPanelsResult>

/**
 * Cut confirmed panels out of one already-stored image and commit each as its
 * own attachment, so a panel is downloadable, re-usable as a reference, and
 * survives a reload exactly as a generated image does.
 * @param request - live Session, the stored image, and the boxes to cut.
 * @returns the committed panels in box order, or `session-not-found`.
 */
@Remote('splitPanels') async splitPanels(request: Image2SplitPanelsRequest): Promise<Image2SplitPanelsResult>

/**
 * Decompose an existing or uploaded image and commit one layer stack to the Session.
 * @param request - owning Session, the image to split, and an optional instruction.
 * @returns a start receipt when requested, the stack in back-to-front order, or a failure.
 */
@Remote('splitLayers') async splitLayers(request: Image2LayerSplitRequest): Promise<Image2LayerSplitResult>
```

Source: [`packages/media/image2-mode/src/index.ts`](../../packages/media/image2-mode/src/index.ts)

<a id="ctximagegeneration--imagegenerationservice"></a>

### `ctx.imageGeneration` — `ImageGenerationService`

The image-generation kernel. One instance serves both model-facing and UI-facing consumers; every run is independent and keeps its state in the returned handle, so the service itself owns no mutable cross-run data.

```ts cordis-catalog
/**
 * Start one generation run.
 * @param request - validated request; consumers own defaulting (`generate_image` defaults `aspectRatio` to `1:1`, Image2 to `9:16`).
 * @param options - hard cancellation, progress, original deadline, and an awaited durable acceptance checkpoint.
 * @returns a handle: await `result` for the terminal snapshot, call `cancel()` for soft stop.
 * @throws the result rejects when an admission listener refuses the resolved vendor route, before any vendor submission.
 */
generate(request: ImageGenerationRequest, options: ImageGenerationRunOptions = {}): ImageGenerationRun

/**
 * Collect one vendor task an earlier process submitted but never collected:
 * poll its result and commit the image, without ever submitting a new
 * generate. The run has one slot; a task the vendor no longer answers ends
 * failed when its collection budget runs out unless continuous collection
 * was requested. An expired original deadline permits one bounded query per
 * collection attempt.
 * @param request - the checkpointed task id and the model it ran with.
 * @param options - hard cancellation, progress and the original deadline.
 *   An expired deadline permits one result query and an image download under
 *   a fresh configured timeout; no polling follows. Omit deadline to use the
 *   configured collection budget.
 * @returns a handle like {@link generate}'s; `cancel()` has nothing left to stop.
 */
resume(request: ImageGenerationResumeRequest, options: ImageGenerationRunOptions = {}): ImageGenerationRun

/**
 * Split one stored image into an opaque background and aligned transparent foregrounds.
 * Wait for the whole stack before saving any layers. Caller cancellation also ends result collection.
 * @param source - admitted source image to send to Nano Banana 3.
 * @param signal - optional cancellation for the request and attachment read.
 * @param prompt - caller instruction to wrap, or the pre-wrapping English vendor prompt.
 * @returns committed layers in back-to-front order and the provider that rendered them.
 */
async splitNanoLayers( source: ImageAttachmentRef, signal?: AbortSignal, prompt: { readonly instruction: string } | { readonly useLegacyPrompt: true } = { useLegacyPrompt: true }, ): Promise<{ readonly layers: readonly ImageAttachmentRef[] readonly provider: 'grsai' | 'google' }>
```

Types: [ImageAttachmentRef](attachment.zh.md)

Source: [`packages/media/image-generation/src/index.ts`](../../packages/media/image-generation/src/index.ts)

<a id="ctximagelogoremoval--imagelogoremoval"></a>

### `ctx.imageLogoRemoval` — `ImageLogoRemoval`

Optional processor for the fixed red corner logo on admitted images.

```ts cordis-catalog
/**
 * Remove the corner logo, or reject if it cannot be removed confidently.
 * @param input - verified attachment bytes and their media type.
 * @param signal - cancels queued or in-flight repair.
 * @returns encoded image bytes and their media type.
 */
remove(input: { readonly data: Uint8Array; readonly mediaType: ImageMediaType }, signal: AbortSignal): Promise<{ readonly data: Uint8Array readonly mediaType: 'image/png' | 'image/jpeg' }>
```

Types: [ImageMediaType](attachment.zh.md)

Source: [`packages/media/image-generation/src/index.ts`](../../packages/media/image-generation/src/index.ts)

<a id="ctxmedialibrary--medialibraryservice"></a>

### `ctx.mediaLibrary` — `MediaLibraryService`

Host service and Typert Remote for the unified media library.

```ts cordis-catalog
/**
 * Register an additional `MediaLibrarySource` provider (Phase 2/3 extension seam).
 * @param provider - source implementation.
 * @returns disposer that unregisters the source.
 */
registerSource(provider: MediaLibrarySource): () => void

/**
 * List all registered media library sources.
 * @returns info for the personal library and every registered source.
 */
@Remote async sources(): Promise<readonly MediaSourceInfo[]>

/**
 * Query indexed media assets with filtering, sorting, and cursor pagination.
 * @param query - filters, sort, and page request; defaults to the personal library's first page.
 * @returns the matching page together with navigation counts.
 */
@Remote async list(query?: MediaListQuery): Promise<MediaListResult>

/**
 * Browse directories and media files in a readonly shared directory source.
 * @param request - source, relative directory, filter, and optional cursor.
 * @returns folders and media items for the directory, marking expired cursors.
 */
@Remote async browse(request: MediaBrowseRequest): Promise<MediaBrowseResult>

/**
 * Fetch one asset record by source and ID.
 * @param request - source identifier and asset identifier.
 * @returns the asset record, or undefined when the source or asset is unknown.
 */
@Remote async get(request: MediaGetRequest): Promise<MediaAssetRecord | undefined>

/**
 * List all user collections in the personal library.
 * @returns collection records ordered by creation time.
 */
@Remote async listCollections(): Promise<readonly MediaCollectionRecord[]>

/**
 * Index an already-admitted attachment reference into the personal library in
 * `'auto'` mode (respecting dismissed suppression, notifying only on new inserts).
 * @param req - attachment descriptor, semantic role, origin, and session metadata.
 * @returns resolves after the upsert settles.
 */
async autoIndexAttachment(req: SaveFromAttachmentRequest): Promise<void>

/**
 * Save or deduplicate an existing attachment reference into the personal library.
 * @param req - attachment descriptor, semantic role, origin, and organization fields.
 * @returns the saved or existing record together with its deduplication flag.
 */
@Remote async saveFromAttachment(req: SaveFromAttachmentRequest): Promise<SaveAssetResult>

/**
 * Copy one readonly source asset into the personal library.
 * @param req - source and asset identifiers plus optional role, favorite, pinned, and collection overrides.
 * @returns the personal library record created for the imported content.
 */
@Remote async importFromSource(req: ImportFromSourceRequest): Promise<SaveAssetResult>

/**
 * Update mutable metadata on one personal library asset.
 * @param req - target asset id plus the fields to overwrite.
 * @returns the updated record, or undefined when the id is not indexed.
 */
@Remote async update(req: MediaUpdateRequest): Promise<MediaAssetRecord | undefined>

/**
 * Batch-update multiple personal library assets.
 * @param req - target asset ids plus shared flag, tag, and collection changes.
 * @returns the updated records, omitting ids that are not indexed.
 */
@Remote async batchUpdate(req: MediaBatchUpdateRequest): Promise<readonly MediaAssetRecord[]>

/**
 * Remove assets from the personal library index (non-destructive).
 * The client remote namespace reserves `remove` for unmounting a method.
 * @param req - identifiers of the assets to remove and dismiss from auto-backfill.
 * @returns how many records were removed.
 */
@Remote async removeAssets(req: MediaRemoveRequest): Promise<MediaRemoveResult>

/**
 * Toggle favorite state by content key.
 * @param req - deduplication content key and desired favorite state; omitted state flips the current value.
 * @returns whether a matching asset exists and, when found, its updated record.
 */
@Remote async toggleFavoriteByKey(req: MediaToggleFavoriteByKeyRequest): Promise<MediaToggleFavoriteByKeyResult>

/**
 * Create a new collection.
 * @param req - display name, trimmed, truncated to 80 characters, and non-blank.
 * @returns the persisted collection record.
 */
@Remote async createCollection(req: { readonly name: string }): Promise<MediaCollectionRecord>

/**
 * Rename an existing collection.
 * @param req - target collection id and new display name.
 * @returns the updated record, or undefined when the id is unknown.
 */
@Remote async renameCollection(req: { readonly id: MediaCollectionId; readonly name: string }): Promise<MediaCollectionRecord | undefined>

/**
 * Delete a collection and unlink it from all assets.
 * @param req - identifier of the collection to delete.
 * @returns whether the collection existed and was deleted.
 */
@Remote async deleteCollection(req: { readonly id: MediaCollectionId }): Promise<{ readonly deleted: boolean }>

/**
 * Run an idempotent backfill pass over recent sessions.
 * @returns counts of newly indexed assets and scanned sessions.
 */
@Remote async syncNow(): Promise<MediaSyncResult>
```

Source: [`packages/media/media-library/src/index.ts`](../../packages/media/media-library/src/index.ts)

<a id="ctxmediaupload--mediauploadruntime"></a>

### `ctx.mediaUpload` — `MediaUploadRuntime`

Registry and dispatch for media upload.

The service owns no storage knowledge: it holds providers and forwards a request to the selected one.

```ts cordis-catalog
/**
 * Register one storage provider for the lifetime of the calling fiber.
 * A duplicate id is rejected so a misconfigured composition fails at load
 * rather than storing through whichever registration happened to win.
 * @param provider - the storage backend to contribute.
 * @returns a disposer that removes the registration.
 */
registerProvider(provider: MediaUploadProvider): () => void

/**
 * Store one file through the selected provider.
 * @param request - the bytes, media type, and lifetime.
 * @returns the stored object and its fetchable URL.
 */
async upload(request: MediaUploadRequest): Promise<UploadedMedia>
```

Source: [`packages/media/media-upload/src/index.ts`](../../packages/media/media-upload/src/index.ts)

<a id="ctxproductcompliance--productcompliance"></a>

### `ctx.productCompliance` — `ProductCompliance`

Shared business service for direct Web interactions and model-facing tools.

```ts cordis-catalog
/**
 * Probe configured roots on each request so a reconnected drive becomes available immediately.
 * @param agent - receiving Agent resolved by the Gateway.
 * @param _request - empty request.
 * @returns source labels, current availability, and intake limits.
 */
@Remote('capabilities') async capabilities(agent: Agent, _request: {}): Promise<ComplianceCapabilities>

/**
 * Browse one configured read-only source.
 * @param agent - receiving Agent.
 * @param request - source id and relative folder.
 * @returns directory entries without Host paths.
 */
@Remote('browse') async browse(agent: Agent, request: ComplianceBrowseRequest): Promise<ComplianceDirectory>

/**
 * Resolve selected materials or an owned report without invoking a model.
 * @param agent - receiving Agent.
 * @param request - selected source and operator-confirmed section overrides.
 * @param signal - caller cancellation.
 * @returns uninspected products retaining material paths and grouping; saved links require fresh collection.
 */
@Remote('prepare') async prepare(agent: Agent, request: ComplianceStartRequest, signal: AbortSignal): Promise<{ products: readonly ComplianceProduct[] }>

/**
 * Freeze intake and record optional direct-composer input without starting a chat turn.
 * @param agent - receiving Agent.
 * @param request - normalized source selection.
 * @param signal - preadmission cancellation.
 * @returns stable report and background job ids; completion updates the report without a model notice.
 */
@Remote('start') async start(agent: Agent, request: ComplianceStartRequest, signal: AbortSignal): Promise<ComplianceStarted>

/**
 * Read only a report owned by the receiving Session; optional filters do not call the model.
 * Running rows without a live execution or admission are exposed as interrupted.
 * @param agent - receiving Agent.
 * @param request - report and optional product/rule selectors.
 * @returns persisted evidence and coverage with the current execution state.
 */
@Remote('report') async report(agent: Agent, request: ComplianceQueryRequest): Promise<ComplianceReport>

/**
 * List reference rows for an owned product when an operator needs to select the correct record.
 * @param agent - receiving Agent.
 * @param request - owned report and product identifiers.
 * @returns the current reference version and rows suitable for operator selection.
 */
@Remote('masterChoices') async masterChoices(agent: Agent, request: { readonly reportId: ComplianceReportId; readonly productId: ComplianceProductId }): Promise<{ version: string rows: readonly { readonly row: number; readonly code: string; readonly name: string }[] }>

/**
 * Recheck one owned product against the explicitly selected reference row.
 * @param agent - receiving Agent.
 * @param request - owned report, product, selected row and reference version.
 * @returns completion after the updated report has been persisted and published.
 */
@Remote('selectMaster') async selectMaster(agent: Agent, request: { readonly reportId: ComplianceReportId readonly productId: ComplianceProductId readonly row: number readonly version: string }): Promise<void>

/**
 * List this Session's reports without exposing another Session's existence.
 * @param agent - receiving Agent.
 * @param _request - empty request.
 * @returns newest report summaries first.
 */
@Remote('list') async list(agent: Agent, _request: {}): Promise<readonly CompliancePublished[]>

/**
 * Cancel an owned batch and retain every committed result.
 * @param agent - receiving Agent.
 * @param request - owned report id.
 * @returns whether a live or waiting batch was cancelled.
 */
@Remote('cancel') async cancel(agent: Agent, request: ComplianceReportRequest): Promise<{ cancelled: boolean }>

/**
 * Continue eligible unfinished inspection, reusing successful image recognition and retained results.
 * @param agent - receiving Agent.
 * @param request - report and optional product to continue.
 * @returns the same report id and a new background execution id.
 */
@Remote('resume') async resume(agent: Agent, request: ComplianceResumeRequest): Promise<ComplianceStarted>

/**
 * Export a real Excel workbook from a report the caller may read.
 * A Session that neither owns the report nor holds a grant gets the same unavailable result as a missing report.
 * @param agent - receiving Agent.
 * @param request - report id.
 * @returns temporary workbook bytes and a display filename.
 */
@Remote('exportReport') async exportReport(agent: Agent, request: ComplianceReportRequest): Promise<{ data: Uint8Array; name: string }>

/**
 * List WeCom members and dsh accounts for one owned report.
 * With app credentials and demo mode off, WeCom names come from the app's visible department.
 * A failed read sets `wecomBlock` and returns no WeCom members. Credential values are omitted.
 * @param agent - receiving Agent.
 * @param request - owned report id.
 * @returns recipient labels and readiness. Credential values are omitted.
 */
@Remote('forwardOptions') async forwardOptions(agent: Agent, request: ComplianceReportRequest): Promise<ComplianceForwardOptions>

/**
 * Send the overview image, KPI text, and Excel file through the WeCom self-built app.
 * A repeat send of the same report to the same UserID waits for `confirmRepeat`.
 * @param agent - receiving Agent.
 * @param request - owned report, configured UserID, and repeat confirmation.
 * @returns after WeCom accepts all three messages, or after demo mode simulates that send.
 */
@Remote('forwardWecom') async forwardWecom(agent: Agent, request: ComplianceWecomForwardRequest): Promise<ComplianceWecomForwardResult>

/**
 * Grant a configured dsh account, or ask the gateway to copy this one report to the named logins.
 * The caller must already own the report. Gateway mode does not write an account grant.
 * @param agent - receiving Agent.
 * @param request - owned report, and either a configured account id or gateway logins.
 * @returns after the grant is stored, or one result per requested login. Gateway error text is omitted.
 */
@Remote('shareReport') async shareReport( agent: Agent, request: ComplianceShareRequest, ): Promise<{ shared: true; results?: readonly ComplianceSharePersonResult[] }>

/**
 * List reports granted to the account signed in on this Host.
 * @param agent - receiving Agent.
 * @param _request - empty request.
 * @returns overview counts. An unsigned-in caller receives an empty list.
 */
@Remote('sharedReports') async sharedReports(agent: Agent, _request: {}): Promise<{ reports: readonly ComplianceSharedListing[] }>

/**
 * Read one report for its owning Session or for a signed-in account that was granted access.
 * Knowing the report id is not access.
 * @param agent - receiving Agent.
 * @param request - report id.
 * @returns the saved report, including evidence the overview links to.
 */
@Remote('sharedReport') async sharedReport(agent: Agent, request: ComplianceReportRequest): Promise<ComplianceReport>

/**
 * Read original evidence for the owning Session or a granted account.
 * Any other Session gets the same unavailable result as a missing report.
 * @param agent - receiving Agent.
 * @param request - report and evidence asset ids.
 * @param signal - caller cancellation.
 * @returns immutable source bytes with their admitted media type.
 */
@Remote('asset') async asset( agent: Agent, request: ComplianceReportRequest & { readonly assetId: ComplianceAssetId }, signal: AbortSignal, ): Promise<{ data: Uint8Array; mediaType: string; name: string }>

/**
 * Acquire temporary control of this report's waiting browser.
 * @param agent - receiving Agent.
 * @param request - waiting report.
 * @returns a short-lived control lease.
 */
@Remote('takeControl') async takeControl(agent: Agent, request: ComplianceReportRequest): Promise<{ controlId: ComplianceControlId }>

/**
 * Read one transient login frame; the bytes never enter attachment storage.
 * @param agent - receiving Agent.
 * @param request - report and live control lease.
 * @returns temporary JPEG frame.
 */
@Remote('browserFrame') async browserFrame(agent: Agent, request: ComplianceControlRequest): Promise<ComplianceBrowserFrame>

/**
 * Forward one ephemeral input action without recording its contents or original errors.
 * @param agent - receiving Agent.
 * @param request - owned browser lease and input action.
 * @returns acknowledgement only.
 */
@Remote('browserInput') async browserInput( agent: Agent, request: ComplianceControlRequest & { readonly action: ComplianceBrowserAction }, ): Promise<{ ok: true }>

/**
 * Close the operator's control lease without signing out of Taobao.
 * @param agent - receiving Agent.
 * @param request - owned report and lease.
 * @returns acknowledgement only.
 */
@Remote('releaseControl') async releaseControl(agent: Agent, request: ComplianceControlRequest): Promise<{ ok: true }>

/**
 * Sign out of the tenant-private inspection browser after all batches release it.
 * @param agent - receiving Agent.
 * @param _request - empty request.
 * @returns acknowledgement after the profile has been removed.
 */
@Remote('logout') async logout(agent: Agent, _request: {}): Promise<{ ok: true }>

/**
 * Check the Taobao browser before a batch starts, so the operator signs in first instead of failing later.
 * @param agent - receiving Agent.
 * @param _request - empty request.
 * @returns signed-in state, or why the browser cannot be used.
 */
@Remote('account') async account(agent: Agent, _request: {}): Promise<ComplianceAccount>

/**
 * Open the Taobao login page under a short-lived control lease; no report is involved.
 * @param agent - receiving Agent.
 * @param _request - empty request.
 * @returns the control lease for frames and input.
 */
@Remote('loginOpen') async loginOpen(agent: Agent, _request: {}): Promise<{ controlId: ComplianceControlId }>

/**
 * Read one transient login frame.
 * @param agent - receiving Agent.
 * @param request - live login lease.
 * @returns temporary JPEG frame.
 */
@Remote('loginFrame') async loginFrame(agent: Agent, request: { readonly controlId: ComplianceControlId }): Promise<ComplianceBrowserFrame>

/**
 * Forward one login input action without recording its contents.
 * @param agent - receiving Agent.
 * @param request - live login lease and action.
 * @returns acknowledgement only.
 */
@Remote('loginInput') async loginInput( agent: Agent, request: { readonly controlId: ComplianceControlId; readonly action: ComplianceBrowserAction }, ): Promise<{ ok: true }>

/**
 * Close the login window and report the resulting account state.
 * @param agent - receiving Agent.
 * @param request - login lease to end.
 * @returns the account state after the window closed.
 */
@Remote('loginClose') async loginClose(agent: Agent, request: { readonly controlId: ComplianceControlId }): Promise<ComplianceAccount>
```

Types: [Agent](core.zh.md)

Source: [`packages/media/product-compliance/src/index.ts`](../../packages/media/product-compliance/src/index.ts)

<a id="ctxproductpipeline--productpipeline"></a>

### `ctx.productPipeline` — `ProductPipeline`

Product-set kernel. One instance serves Host callers and owns the in-process cutout scheduler plus folder gate. Each `run` still owns its staging directory.

```ts cordis-catalog
/**
 * Document-relative ZIP link for one product's published set.
 * @param relativePath - product path relative to `sourceRoot`.
 * @returns the download route with its query.
 */
downloadHref(relativePath: string): string

/**
 * Upload, download and original preview features for the browser panel.
 * @param _request - empty request.
 * @returns the ZIP route, upload controls when `uploadFolder` is set, and original preview when `sourceRoot` is set.
 */
@Remote('capabilities') capabilities(_request: ProductPipelineCapabilitiesRequest): ProductPipelineCapabilities

/**
 * Replace one product's `原图/` with a finished upload batch.
 * @param request - product code and the batch id its files were posted with.
 * @returns the product path to select, or a reason without Host paths.
 */
@Remote('commitUpload') async commitUpload(request: ProductPipelineUploadBatchRequest): Promise<ProductPipelineCommitUploadResult>

/**
 * Drop an abandoned upload batch; `原图/` is left as it was.
 * @param request - product code and batch id.
 */
@Remote('discardUpload') async discardUpload(request: ProductPipelineUploadBatchRequest): Promise<void>

/**
 * Read template starts. With `templateUsageTenantsDir`, each row is the sum across those homes.
 * Otherwise the row is this workspace only.
 * @param _request - empty usage request; tenant identity comes from configuration.
 * @returns rows ordered by descending starts, then template id; unavailable storage or a missing tenants directory rejects.
 */
@Remote('templateUsage') templateUsage(_request: ProductTemplateUsageRequest): Promise<readonly ProductTemplateUsage[]>

/**
 * List original photographs without preparing or classifying the product.
 * @param request - authorized product path and optional detail template.
 * @returns compact photographs and real output positions.
 */
@Remote('colorOptions') async colorOptions(request: ProductColorQuery): Promise<ProductColorOptions>

/**
 * Read confirmed revisions for one product or products within a brand folder.
 * @param request - optional product path and first-level brand folder or operations label.
 * @returns newest-first revisions; rejects unavailable storage, escaping paths or products outside the brand.
 */
@Remote('parameterHistory') parameterHistory(request: ProductParameterHistoryRequest): Promise<readonly ProductParameterHistory[]>

/**
 * Durably save changed operator facts before the composer draft is confirmed.
 * @param request - brand or operations product path and complete parameter snapshot.
 * @returns the new revision, or the latest revision when its facts are identical.
 */
@Remote('saveParameters') saveParameters(request: ProductParameterSaveRequest): Promise<ProductParameterVersion>

/**
 * Start one background product-set run and return after the job is admitted.
 * @param request - live Session and product folder/template inputs, copied before admission waits.
 * @returns a job id or a tagged request/session failure.
 */
@Remote('start') async start(request: ProductPipelineStartRequest): Promise<ProductPipelineStartResult>

/**
 * Abort one live product-set run owned by the requested Session.
 * @param request - Session and background job identities.
 * @returns whether a live run accepted the abort request.
 */
@Remote('cancel') async cancel(request: ProductPipelineCancelRequest): Promise<ProductPipelineCancelResult>

/**
 * List product folders containing an immediate `原图/` directory, grouped
 * by configured brand/business folders when present. Absolute browse-root
 * paths stay on the Host; callers receive only their last path segment.
 * `browseRoots` are not scanned for product folders; {@link listBrowseRoot}
 * reads one directory level when a row is opened.
 * @param request - selected business folder, optional search, and stable indexed-page cursor.
 * @returns candidates, browse folders, and browse-root labels, `invalid-request` for an unconfigured
 * folder, `root-unavailable` when a root is unreadable.
 */
@Remote('listCandidates') async listCandidates( request: ProductPipelineListCandidatesRequest, ): Promise<ProductPipelineListCandidatesResult>

/**
 * List the immediate children of one configured absolute browse root.
 * The caller names the root by its last path segment and a `/`-separated
 * path below it. Child names come back; the absolute path stays on the Host.
 * A listed file is not a product-folder run. A directory under
 * `【商品套图-原图-运营】` is a product folder for {@link run}; other
 * browse-root directories are only another level to list.
 * A directory at that operations root includes `hasPublishedOutput`.
 * @param request - root label and path below that root. An empty path lists the root.
 * @returns child names and kinds, `invalid-request` for an unknown root or an escaping path,
 * `root-unavailable` when that directory cannot be read.
 */
@Remote('listBrowseRoot') async listBrowseRoot( request: ProductPipelineListBrowseRootRequest, ): Promise<ProductPipelineListBrowseRootResult>

/**
 * List verified templates with localized labels, a thumbnail URL, and page-ordered sample image URLs.
 * When `templateNamesFile` is configured, its Chinese template names replace `name.zh` and its
 * shelf names appear as `shelfName`; the file is re-read on every call and bundles are untouched.
 * @param _request - empty catalog request.
 * @returns choices, or a template validation failure including an unusable names file.
 */
@Remote('listTemplates') async listTemplates(_request: ProductPipelineListTemplatesRequest): Promise<ProductPipelineListTemplatesResult>

/**
 * Prepare the product image directory, classify, write calibrated mains into `主图/`, SKU squares, paid
 * slots and layouts, then atomically publish into `detailRoot`.
 * Incomplete detail pages are attempted three times in this run before they
 * are listed as failed; `images/` is replaced only when the set is complete.
 * @param request - relative source folder, template id, optional main-stem filter, optional abort.
 * Detail-inclusive production starts commit a tenant/template counter before generation;
 * unavailable usage storage rejects before generation. Automatic page retries do not add starts.
 * @returns staging and publish result; `request.signal` already aborted rejects with that abort reason.
 */
async run(request: ProductPipelineRequest): Promise<ProductPipelineResult>
```

Source: [`packages/media/product-pipeline/src/index.ts`](../../packages/media/product-pipeline/src/index.ts)

<a id="ctxscriptcut--scriptcutruntime"></a>

### `ctx.scriptCut` — `ScriptCutRuntime`

Local task owner; one live calculation or version mutation per task. Completed versions survive restart, while unfinished stages become interrupted.

```ts cordis-catalog
/**
 * Create a task and import its video into persistent local storage.
 * @param request - video, optional workflow, and script and product roles required by pick mode.
 * @param owner - session owning the task and background stages.
 * @param signal - cancellation during intake.
 * @returns the new task id.
 */
async create(request: ScriptCutCreateRequest, owner: Agent, signal: AbortSignal): Promise<ScriptCutTaskId>

/**
 * Detect source speech and compare rough transcription with the task's script.
 * @param id - imported task whose source is analyzed.
 * @param owner - owning session.
 * @param signal - cancellation while probing.
 * @returns speech intervals and a workflow recommendation; unavailable transcription with speech recommends asking.
 */
async probe(id: ScriptCutTaskId, owner: SessionId, signal: AbortSignal): Promise<ScriptCutProbe>

/**
 * Trim source pauses and retakes into a fresh immutable candidate with original audio.
 * @param id - imported task or an existing trim task.
 * @param baseVersion - current published version fence.
 * @param request - optional calculator overrides; omitted values retain its defaults.
 * @param owner - owning agent and background job owner.
 * @returns background handle and the new candidate directory.
 */
async trim(id: ScriptCutTaskId, baseVersion: number, request: ScriptCutTrimRequest, owner: Agent): Promise<ScriptCutStarted>

/**
 * Index the imported source and measure the draft sentences in the background.
 * @param id - task to prepare or retry.
 * @param owner - owning agent.
 * @returns background handle and draft directory.
 */
async prepare(id: ScriptCutTaskId, owner: Agent): Promise<ScriptCutStarted>

/**
 * Render a selected EDL into a fresh candidate without changing the current video.
 * @param id - owning task.
 * @param baseVersion - current version fence.
 * @param beatsJson - sentence selections; task metadata is copied from the base EDL.
 * @param beatId - required when editing an existing version; other sentences must remain equal.
 * @param owner - owning agent.
 * @param observedStates - additional visible states for first-version selection; existing role descriptions remain equal.
 * @returns background handle and isolated candidate directory.
 */
async render( id: ScriptCutTaskId, baseVersion: number, beatsJson: string, beatId: number | undefined, owner: Agent, observedStates?: Readonly<Record<string, string>>, ): Promise<ScriptCutStarted>

/**
 * Return the task's exact draft or candidate documents and timestamped image paths.
 * @param id - owning task.
 * @param owner - owning session.
 * @param version - published version or candidate; omitted selects the pick draft or the latest trim candidate/result.
 * @returns pick documents and source observations, or trim segments and cut-point images; unrelated fields are empty.
 */
async inspect(id: ScriptCutTaskId, owner: SessionId, version?: number): Promise<ScriptCutInspection>

/**
 * Generate a timestamped filmstrip through the trusted calculator without a shell command.
 * @param id - task whose imported source is inspected.
 * @param start - source interval start in seconds.
 * @param end - source interval end in seconds.
 * @param owner - owning session.
 * @param signal - cancellation while extracting images.
 * @returns the generated image path for read_image.
 */
async timeline(id: ScriptCutTaskId, start: number, end: number, owner: SessionId, signal: AbortSignal): Promise<string>

/**
 * Save model-authored source observations in the imported source's index.
 * @param id - task whose persistent source owns the shot log.
 * @param markdown - timestamped actions and explicitly missing material.
 * @param owner - owning session.
 * @returns the saved shot-log path.
 */
async writeShotlog(id: ScriptCutTaskId, markdown: string, owner: SessionId): Promise<string>

/**
 * Publish a machine-checked candidate after visual review of its available check images.
 * @param id - owning task.
 * @param version - candidate version actually inspected by the model.
 * @param review - findings from trim cut-point images, or pick sentence images and multi-sentence cut-point images;
 *   every sentence with a must-fix keyword timing in `selfcheck.json` needs its own `#N 不修：<reason>` line.
 * @param owner - owning session.
 * @returns the newly published review data.
 * @throws when output files or visual review are missing, or a pick must-fix timing lacks its explanation; the candidate stays in review.
 */
async publish(id: ScriptCutTaskId, version: number, review: string, owner: SessionId): Promise<ScriptCutView>

/**
 * Restore a published version by moving the current pointer; no version files are overwritten.
 * @param id - owning task.
 * @param version - published target.
 * @param baseVersion - current version fence.
 * @param owner - owning session.
 * @returns restored review data.
 */
async restore(id: ScriptCutTaskId, version: number, baseVersion: number, owner: SessionId): Promise<ScriptCutView>

/**
 * Stop a task's calculation and wait for managed subprocess cleanup.
 * @param id - task to stop.
 * @param owner - owning session.
 * @returns resolves after cleanup; published video is retained.
 */
async stop(id: ScriptCutTaskId, owner: SessionId): Promise<void>

/**
 * List the local operator's reusable sources; review access remains session-owned.
 * @param owner - session allowed to reopen its own results.
 * @returns newest source summaries with creation time and owning session, capped by recentLimit.
 */
async recent(owner: SessionId): Promise<ScriptCutRecent[]>

/**
 * Read published review data and task progress without changing version selection.
 * @param id - owning task.
 * @param owner - owning session.
 * @param version - optional published comparison version.
 * @returns progress, available versions and media routes with pick sentences or trim variants and removed intervals.
 */
async view(id: ScriptCutTaskId, owner: SessionId, version?: number): Promise<ScriptCutView>
```

Types: [Agent](core.zh.md) · [SessionId](core.zh.md)

Source: [`packages/media/script-cut/src/index.ts`](../../packages/media/script-cut/src/index.ts)

<a id="ctxvideogeneration--videogenerationservice"></a>

### `ctx.videoGeneration` — `VideoGenerationService`

Shared direct-video service; jobs remain alive when the browser changes chats.

```ts cordis-catalog
/**
 * Read enabled model capabilities without exposing credentials.
 * @returns the configured catalog and credential availability.
 */
@Remote('models') models(): VideoModelCatalog

/**
 * Generate directly without an LLM turn, logging status and the durable output.
 * @param request - selected settings, reference uploads, and destination Session.
 * @returns terminal job data, or a missing-Session refusal.
 */
@Remote({ resources: { session: request => request.sessionId } }) async generate(request: DirectVideoRequest): Promise<DirectVideoResult>

/**
 * Run the hat-reference template with an upload owned by the receiving Agent.
 * The preview preserves original audio; lip sync and visual consistency need human review.
 * @param agent - ordinary Agent selected by the Remote's Session scope.
 * @param request - product image, staged source-video receipt, and optional notes.
 * @returns the terminal durable preview checkpoint; failures never resubmit automatically.
 */
@Remote('remake') async remake(agent: Agent, request: DirectHatRemakeRequest): Promise<DirectVideoResult>

/**
 * Stop local waiting and download without cancelling the provider's task.
 * @param request - job and owning Session identities.
 * @returns whether the live run accepted the stop, or an ownership refusal.
 */
@Remote({ resources: { session: request => request.sessionId } }) cancel(request: CancelVideoRequest): Promise<CancelVideoResult>
```

Types: [Agent](core.zh.md)

Source: [`packages/media/tool-generate-video/src/direct.ts`](../../packages/media/tool-generate-video/src/direct.ts)

<a id="ctxvideopromptanalysis--videopromptanalysisservice"></a>

### `ctx.videoPromptAnalysis` — `VideoPromptAnalysisService`

Two consumers share the deployment's configured video-analysis endpoint.

```ts cordis-catalog
/**
 * Analyze a video using the reverse-prompt tool's instruction and timeout.
 * @param videoUrl - request-local public or inline video URL.
 * @param focus - optional user emphasis.
 * @param signal - caller cancellation.
 * @returns the vendor's trimmed bilingual analysis, or a provider rejection.
 */
analyze(videoUrl: string, focus: string | undefined, signal: AbortSignal): Promise<string>

/**
 * Return a JSON plan grounded in the source clip and authoritative product photo.
 * @param video - ten-second MP4 clip bytes, checked against the shared inline limit.
 * @param productUrl - request-local authoritative hat image URL.
 * @param notes - optional user preferences within the fixed replacement scope.
 * @param signal - caller cancellation.
 * @returns vendor JSON text; the workflow validates it before paid generation.
 */
planHat(video: Uint8Array, productUrl: string, notes: string, signal: AbortSignal): Promise<string>
```

Source: [`packages/media/tool-video-to-prompt/src/analysis-service.ts`](../../packages/media/tool-video-to-prompt/src/analysis-service.ts)

<a id="ctxvideoresolve--videoresolveruntime"></a>

### `ctx.videoResolve` — `VideoResolveRuntime`

Registry and URL-based dispatch for share-page video resolution.

The service owns no platform knowledge: it holds providers, asks each whether it claims a URL, and forwards the request to the first that does.

```ts cordis-catalog
/**
 * Register one platform provider for the lifetime of the calling fiber.
 * A duplicate id is rejected so a misconfigured composition fails at load
 * rather than resolving through whichever registration happened to win.
 * @param provider - the platform resolver to contribute.
 * @returns a disposer that removes the registration.
 */
registerProvider(provider: VideoResolveProvider): () => void

/**
 * Whether any registered provider claims `url`.
 * @param url - candidate share-page URL.
 * @returns true when {@link resolve} would dispatch rather than fail.
 */
canResolve(url: string): boolean

/**
 * Resolve one share-page URL to video bytes through its owning provider.
 * @param request - the URL, byte cap, and cancellation signal.
 * @returns the resolved video content and its metadata.
 */
async resolve(request: VideoResolveRequest): Promise<ResolvedVideo>
```

Source: [`packages/media/video-resolve/src/index.ts`](../../packages/media/video-resolve/src/index.ts)

<a id="grsai-model-status-events"></a>

### `grsai-model-status/*` events

<a id="grsai-model-statuschanged--emit"></a>

#### `grsai-model-status/changed` — emit

The observed vendor catalog changed or its scheduled check failed.

```ts cordis-catalog
/**
 * The observed vendor catalog changed or its scheduled check failed.
 * @mode emit
 */
'grsai-model-status/changed': () => void
```

Source: [`packages/media/grsai-model-status/src/types.ts`](../../packages/media/grsai-model-status/src/types.ts)

<a id="image-generation-events"></a>

### `image-generation/*` events

<a id="image-generationadmit--waterfall"></a>

#### `image-generation/admit` — waterfall

Admit a new generation before reference-image loading or vendor submission. A rejected admission sends no generation request; resume is unaffected.

```ts cordis-catalog
/**
 * Admit a new generation before reference-image loading or vendor submission.
 * A rejected admission sends no generation request; resume is unaffected.
 * @mode waterfall
 * @param model - resolved vendor model name.
 * @param baseUrl - configured vendor base URL.
 * @param next - delegates admission to remaining listeners.
 */
'image-generation/admit': (model: string, baseUrl: string, next: () => Promise<void>) => Promise<void>
```

Source: [`packages/media/image-generation/src/index.ts`](../../packages/media/image-generation/src/index.ts)

<a id="media-library-events"></a>

### `media-library/*` events

<a id="media-librarychanged--emit"></a>

#### `media-library/changed` — emit

Emitted after personal media library records, collections, or registered sources change.

```ts cordis-catalog
/**
 * Emitted after personal media library records, collections, or registered sources change.
 * @mode emit
 * @param payload - monotonic revision and change reason.
 */
'media-library/changed'(payload: MediaLibraryChangedEvent): void
```

Source: [`packages/media/media-library/src/types.ts`](../../packages/media/media-library/src/types.ts)
<!-- END GENERATED cordis-surface -->
