/**
 * Product-image budget and download path for `luopan_events`.
 *
 * The Douyin CDN serves the snapshot's `image` URLs as originals: the
 * `~tplv-*` thumbnail templates 404 and `?x-oss-process` is ignored, so there
 * is no smaller variant to ask for. The URL itself is the budget source
 * instead — its `_sx_<bytes>_www<width>-<height>` suffix states the exact
 * encoded size, so an oversized image is skipped before any request.
 *
 * Every failure degrades to one fewer image: the event rows are the result,
 * and the pictures are an addition to them.
 * @module @deepseek-ai/dsh-experimental-tool-luopan/images
 */

import type { Context } from '@deepseek-ai/cordis'
import { AttachmentId, isImageAdmissionError } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentRef, ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'

/**
 * What a result row has to carry to contribute an image: a ranking event and a
 * board row both do, and the selection needs nothing else from either.
 */
export interface ImageSource {
  /** Main product image URL; empty when the row carried none. */
  image: string
  /** Product the image belongs to. */
  productId: string
}

/** Encoded size and dimensions a Douyin CDN image URL states in its own path. */
export interface ImageUrlMeta {
  /** Exact encoded byte length. */
  bytes: number
  /** Encoded width in pixels. */
  width: number
  /** Encoded height in pixels. */
  height: number
}

/** One image the budget admitted, still to be downloaded. */
export interface ImageCandidate {
  /** Absolute CDN URL from the event row. */
  url: string
  /** Product the image belongs to, used for the attachment display name. */
  productId: string
  /** Size and dimensions parsed from the URL, absent when the URL states none. */
  meta?: ImageUrlMeta
}

/**
 * Durable image metadata carried on one `luopan_events` result.
 *
 * A type alias rather than an interface: this shape reaches `tool/result.meta`
 * through `presentationMeta`, whose contract is `JsonValue`, and only
 * object-literal types carry the implicit index signature `JsonValue` requires.
 */
export type LuopanImageMeta = {
  /** Branded attachment id from the durable store. */
  attachmentId: string
  /** Verified media type of the stored image. */
  mediaType: ImageMediaType
  /** Encoded byte length. */
  bytes: number
  /** Stored image width in pixels. */
  width: number
  /** Stored image height in pixels. */
  height: number
  /** Display name derived from the product id. */
  name: string
  /** Product the image belongs to, so the model can pair a picture with its row. */
  productId: string
}

/** Per-call image budget resolved from plugin configuration. */
export interface ImageBudget {
  /** Hard cap on images attached to one result. */
  maxImages: number
  /** Largest encoded image accepted, in bytes. */
  maxImageBytes: number
  /** Per-image download deadline in milliseconds. */
  imageTimeoutMs: number
}

/** The CDN states encoded size and dimensions in the URL's trailing segment. */
const IMAGE_URL_META = /_sx_(\d+)_www(\d+)-(\d+)$/

/** Magic-byte prefixes identifying the raster formats the attachment store accepts. */
const MAGIC: ReadonlyArray<{ mediaType: ImageMediaType; bytes: readonly number[]; offset: number }> = [
  { mediaType: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47], offset: 0 },
  { mediaType: 'image/jpeg', bytes: [0xff, 0xd8, 0xff], offset: 0 },
  { mediaType: 'image/gif', bytes: [0x47, 0x49, 0x46, 0x38], offset: 0 },
  { mediaType: 'image/webp', bytes: [0x57, 0x45, 0x42, 0x50], offset: 8 },
]

/** File extension used for the attachment display name of each stored format. */
const EXTENSION: Readonly<Record<ImageMediaType, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
}

/**
 * Read the encoded size and dimensions the CDN states in an image URL.
 * @param url - product image URL from a `ranking_event` row.
 * @returns the stated size and dimensions, or undefined when the URL carries no such suffix.
 */
export function parseImageUrlMeta(url: string): ImageUrlMeta | undefined {
  const match = IMAGE_URL_META.exec(url)
  if (match === null) return undefined
  return { bytes: Number(match[1]), width: Number(match[2]), height: Number(match[3]) }
}

/**
 * Choose which events contribute an image, spending the budget in result order.
 *
 * A URL that states a size over `maxImageBytes` is dropped without a request;
 * a URL that states none is admitted and re-checked against the same limit
 * after download.
 * @param events - the rows the result already carries, in output order.
 * @param budget - image count and size limits.
 * @returns the admitted candidates, at most `budget.maxImages` of them.
 */
export function selectImageCandidates(events: readonly ImageSource[], budget: ImageBudget): ImageCandidate[] {
  const candidates: ImageCandidate[] = []
  for (const event of events) {
    if (candidates.length >= budget.maxImages) break
    if (event.image.length === 0) continue
    const meta = parseImageUrlMeta(event.image)
    if (meta !== undefined && meta.bytes > budget.maxImageBytes) continue
    candidates.push({ url: event.image, productId: event.productId, ...meta === undefined ? {} : { meta } })
  }
  return candidates
}

/**
 * Identify a downloaded image by its magic bytes rather than by the CDN's
 * declared content type, because the store verifies the bytes it is given.
 * @param data - the complete downloaded body.
 * @returns the matching media type, or undefined for a format the store does not accept.
 */
export function sniffImageMediaType(data: Uint8Array): ImageMediaType | undefined {
  for (const format of MAGIC) {
    if (format.bytes.every((byte, index) => data[format.offset + index] === byte)) return format.mediaType
  }
  return undefined
}

/**
 * Download one candidate under its own deadline.
 * @param candidate - the admitted image.
 * @param budget - size limit and per-image deadline.
 * @param signal - the tool call's cancellation signal.
 * @returns the body bytes, or undefined when the CDN refused, timed out, or served an oversized or unsupported image.
 */
async function downloadImage(
  candidate: ImageCandidate,
  budget: ImageBudget,
  signal: AbortSignal,
): Promise<Uint8Array | undefined> {
  let response: Response
  try {
    response = await fetch(candidate.url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(budget.imageTimeoutMs)]),
    })
  } catch (error: unknown) {
    // A caller cancellation ends the whole call; a CDN or deadline failure
    // costs this one picture and the text result stays complete.
    if (signal.aborted) throw error
    return undefined
  }
  if (!response.ok) return undefined
  const data = new Uint8Array(await response.arrayBuffer())
  if (data.byteLength > budget.maxImageBytes) return undefined
  return data
}

/**
 * Download and durably store the admitted product images.
 * @param ctx - Cordis context carrying the optional attachments service.
 * @param candidates - images the budget admitted, in result order.
 * @param budget - size limit and per-image deadline.
 * @param signal - the tool call's cancellation signal.
 * @returns metadata for the images that were stored, in candidate order.
 */
export async function attachProductImages(
  ctx: Context,
  candidates: readonly ImageCandidate[],
  budget: ImageBudget,
  signal: AbortSignal,
): Promise<LuopanImageMeta[]> {
  const attachments = ctx.get('attachments')
  if (attachments === undefined) return []
  const images: LuopanImageMeta[] = []
  for (const candidate of candidates) {
    const data = await downloadImage(candidate, budget, signal)
    if (data === undefined) continue
    const mediaType = sniffImageMediaType(data)
    if (mediaType === undefined) continue
    const name = `${candidate.productId}.${EXTENSION[mediaType]}`
    try {
      const ref = await attachments.saveImage({ data, mediaType, name })
      images.push({
        attachmentId: ref.attachmentId,
        mediaType: ref.mediaType,
        bytes: ref.bytes,
        width: ref.width,
        height: ref.height,
        name: ref.name ?? name,
        productId: candidate.productId,
      })
    } catch (error: unknown) {
      // Admission refusals (oversize, dimensions, unsupported) cost one
      // picture; a storage fault is a real failure and stays a tool error.
      if (isImageAdmissionError(error)) continue
      throw error
    }
  }
  return images
}

/**
 * Re-brand stored image metadata into the reference an image block carries.
 * @param image - one stored image from the result value.
 * @returns the branded attachment reference.
 */
export function imageRef(image: LuopanImageMeta): ImageAttachmentRef {
  return {
    attachmentId: AttachmentId(image.attachmentId),
    mediaType: image.mediaType,
    bytes: image.bytes,
    width: image.width,
    height: image.height,
    name: image.name,
  }
}

/**
 * Whether the calling route declares image input. An unresolved route (no
 * `llm` service or no calling agent) counts as text-only, so the board
 * degrades to text instead of failing.
 * @param ctx - Cordis context used to resolve the optional `llm` service.
 * @param exec - the tool-execution context supplying the calling agent.
 * @returns whether the route accepts image blocks.
 */
export async function routeAcceptsImages(ctx: Context, exec: ToolRunContext): Promise<boolean> {
  const agent = exec.agent
  const routed = agent?.session.requestHeader()?.config
  const provider = routed?.provider ?? agent?.options.provider
  const model = routed?.model ?? agent?.options.model
  const llm = ctx.get('llm')
  if (provider === undefined || model === undefined || llm === undefined) return false
  const info = await llm.resolveModelInfo(provider, model, exec.signal)
  return info.inputModalities?.includes('image') ?? false
}
