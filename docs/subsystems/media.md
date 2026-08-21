# Media Generation

English | [中文](media.zh.md)

[`@deepseek-ai/dsh-image-generation`](../../packages/media/image-generation) owns the MONO_IMAGE vendor face for image generation: one shared `ctx.imageGeneration` kernel that both model-facing consumers compose over — the [`generate_image`](../../packages/media/tool-generate-image) tool and the Image2 composer mode. The kernel registers no prompt or schema of its own; vendor endpoint configuration lives on the service, not on consumers.

Source: [`packages/media/image-generation/src/index.ts`](../../packages/media/image-generation/src/index.ts)

## Public types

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

## Vendor contract and slot lifecycle

One request expands into `variants` parallel slots. Each slot submits `POST {baseUrl}{generatePath}` with `{ model, prompt, images, aspectRatio, replyType: "json" }`; a direct URL in the response (`results[0].url`/`url`/`imageUrl`/`data.url`) ends the attempt, otherwise the kernel polls `{baseUrl}{resultPath}?id=` with the task id (`id`/`task_id`/`data.id`) every `pollIntervalMs` under the upstream-fixed 120s per-attempt budget, with up to `maxAttempts` attempts per slot. A transient poll failure keeps polling — it never re-submits generate, because the in-flight submission is likely billable.

`cancel()` is a soft stop: it blocks the next attempt or unstarted slot while in-flight vendor requests complete. The caller's `AbortSignal` hard-aborts and rejects `result`. A whole run also ends at the service's `timeoutMs`.

Result bytes download with `redirect: 'error'` and commit through `ctx.attachments.saveImage` with their own retry loop, so a transient download failure never re-bills the vendor. Reference images arrive as http(s)/data URLs or already-admitted attachments; the kernel encodes attachments as data URLs itself.

## Boundaries and limitations

- An image whose intrinsic single side exceeds the attachment admission limit fails its slot with the admission error; the kernel never resizes behind the admission policy.
- The committed media type comes from the vendor response `content-type` (unknown types fall back to `image/png`); the attachment store verifies it against the decoded bytes.
- Identical vendor output across slots commits once per slot under the content-addressed store (same `attachmentId`), by design.
- A composition without `baseUrl` or an API key loads successfully; the first `generate` call fails loud.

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
