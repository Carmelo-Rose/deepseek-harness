# 媒体生成

[English](media.md) | 中文

[`@deepseek-ai/dsh-image-generation`](../../packages/media/image-generation) 拥有 MONO_IMAGE 厂商的图片生成入口：一个共享的 `ctx.imageGeneration` 内核，供两个面向模型的消费方组合——[`generate_image`](../../packages/media/tool-generate-image) 工具与 Image2 组图模式。内核自身不注册任何 prompt 或 schema；厂商端点配置放在服务上，不放在消费方。

来源：[`packages/media/image-generation/src/index.ts`](../../packages/media/image-generation/src/index.ts)

## 公开类型

```ts type-equiv
/** One validated generation request; consumers own the defaulting. */
interface ImageGenerationRequest {
  /** Generation prompt, 1..8000 characters, not blank. */
  readonly prompt: string
  /** Target aspect ratio. */
  readonly aspectRatio: AspectRatio
  /** Parallel result slots. */
  readonly variants: VariantCount
  /** Reference images, at most {@link MAX_REFERENCE_IMAGES}; never deduplicated here. */
  readonly referenceImages?: readonly ReferenceImage[]
  /** Vendor model override; defaults to the service config's `model`. */
  readonly model?: string
}
```

```ts type-equiv
/** Options for one run. */
interface ImageGenerationRunOptions {
  /** Hard cancellation; aborts in-flight vendor requests and rejects `result`. */
  readonly signal?: AbortSignal
  /** Progress callback; called with a fresh snapshot after every slot change, starting with the all-`generating` view. */
  readonly onUpdate?: (snapshot: ImageGenerationSnapshot) => void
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

一次请求展开为 `variants` 个并行槽位。每个槽位以 `{ model, prompt, images, aspectRatio, replyType: "json" }` 提交 `POST {baseUrl}{generatePath}`；响应中的直链 URL（`results[0].url`/`url`/`imageUrl`/`data.url`）结束本次尝试，否则内核以任务 id（`id`/`task_id`/`data.id`）按 `pollIntervalMs` 在上游固定的 120s 单次预算内轮询 `{baseUrl}{resultPath}?id=`，每槽最多 `maxAttempts` 次尝试。轮询的瞬时失败继续轮询——绝不重新提交 generate，因为已提交的请求大概率已计费。

`cancel()` 是软停止：挡住下一次尝试或未启动的槽位，在飞的厂商请求跑完。调用方的 `AbortSignal` 硬中止并令 `result` reject。整轮运行同样受服务的 `timeoutMs` 约束。

结果字节以 `redirect: 'error'` 下载并经 `ctx.attachments.saveImage` 落盘，落盘自带重试循环，瞬时下载失败不会再次触发厂商计费。参考图以 http(s)/data URL 或已准入附件到达；内核自己把附件编码为 data URL。

## 边界与限制

- 单边超出附件准入限制的图片按准入错误判定该槽失败；内核绝不在准入政策背后偷偷 resize。
- 落盘媒体类型来自厂商响应的 `content-type`（未知类型回退 `image/png`）；附件存储会用解码字节校验。
- 多槽产出完全相同的厂商输出时，按内容寻址存储每个槽各自落盘（`attachmentId` 相同），这是有意行为。
- 缺 `baseUrl` 或密钥的组合加载成功；首次 `generate` 调用响亮失败。

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — this section is byte-identical in both language sides of the page. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctximagegeneration--imagegenerationservice"></a>

### `ctx.imageGeneration` — `ImageGenerationService`

The image-generation kernel. One instance serves both model-facing and UI-facing consumers; every run is independent and keeps its state in the returned handle, so the service itself owns no mutable cross-run data.

```ts cordis-catalog
/**
 * Start one generation run.
 * @param request - validated request; consumers own defaulting (`generate_image` defaults `aspectRatio` to `1:1`, Image2 to `9:16`).
 * @param options - hard cancellation and progress observation.
 * @returns a handle: await `result` for the terminal snapshot, call `cancel()` for soft stop.
 */
generate(request: ImageGenerationRequest, options: ImageGenerationRunOptions = {}): ImageGenerationRun
```

Source: [`packages/media/image-generation/src/index.ts:350`](../../packages/media/image-generation/src/index.ts)
<!-- END GENERATED cordis-surface -->
