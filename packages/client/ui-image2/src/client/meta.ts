/**
 * Projection of one settled `generate_image` tool-result meta into the gallery
 * view model. Meta crosses the wire (session event → browser), so the read is
 * a defensive narrow parse, never a cast.
 */
import type { ImageAttachmentRef, ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type { ToolCallBlock } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { Image2JobSnapshot } from '@deepseek-ai/dsh-image2-mode/types'
import { imageGenerationSlotFailure } from '@deepseek-ai/dsh-image-generation/slot-result'
import type { ImageGenerationSlotFailure } from '@deepseek-ai/dsh-image-generation/slot-result'

/**
 * One committed image as the tool's presentationMeta wrote it.
 * `sourceIndex` is the source image. Absence means a joint run, whose tile
 * keeps the compacted array position.
 */
export interface GeneratedImage extends ImageAttachmentRef {
  readonly sourceIndex?: number
}

/**
 * One failed slot as the tool's presentationMeta wrote it.
 * `notRun` marks a source image the each-image edit did not call. The gallery
 * shows it on the existing failure row.
 */
export interface GeneratedSlotFailure extends ImageGenerationSlotFailure {
  readonly notRun?: boolean
}

/** Narrowed gallery view of a settled result's meta. */
export interface GenerateImageGallery {
  /** Aspect ratio tag used by the run. */
  aspectRatio: string
  /** Variant count the run used. */
  variants: number
  /** Committed images in slot order. */
  images: readonly GeneratedImage[]
  /** Slots that ended without an image. */
  failedSlots: readonly GeneratedSlotFailure[]
}

const IMAGE_MEDIA_TYPES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

/** True when `value` is a plain non-null object record. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Zero-based source position, when the meta entry carries one. */
function readSourceIndex(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined
}

/**
 * Read a gallery or layer attachment from a stored event.
 * @param value - untrusted image metadata.
 * @returns the image reference, or undefined for an invalid entry.
 */
export function readImage(value: unknown): GeneratedImage | undefined {
  if (!isRecord(value)) return undefined
  const { attachmentId, mediaType, bytes, width, height, name, sourceIndex } = value
  if (typeof attachmentId !== 'string' || attachmentId === '') return undefined
  if (typeof mediaType !== 'string' || !IMAGE_MEDIA_TYPES.has(mediaType)) return undefined
  if (typeof bytes !== 'number' || typeof width !== 'number' || typeof height !== 'number') return undefined
  const source = readSourceIndex(sourceIndex)
  return {
    attachmentId: attachmentId as GeneratedImage['attachmentId'],
    mediaType: mediaType as ImageMediaType,
    bytes,
    width,
    height,
    ...(typeof name === 'string' && name !== '' ? { name } : {}),
    ...(source === undefined ? {} : { sourceIndex: source }),
  }
}

/** Narrow one meta failed-slot entry; an invalid entry drops out. */
function readFailure(value: unknown): GeneratedSlotFailure | undefined {
  if (!isRecord(value)) return undefined
  const { index, error, errorSource, errorDetail } = value
  if (typeof index !== 'number' || typeof error !== 'string') return undefined
  return {
    index,
    error,
    ...errorSource === 'vendor' || errorSource === 'local' ? { errorSource } : {},
    ...typeof errorDetail === 'string' ? { errorDetail } : {},
  }
}

/**
 * Read the gallery out of one settled `generate_image` call.
 * @param block - running or settled call node.
 * @returns the gallery when the call settled with a well-formed meta; null
 * while running, on a meta-free result, or when meta carries no image, no
 * slot failure, and no source image that was not called.
 */
export function galleryOf(block: ToolCallBlock): GenerateImageGallery | null {
  if (!('kind' in block)) return null
  const meta = block.meta
  if (!isRecord(meta)) return null
  const rawImages = Array.isArray(meta.images) ? meta.images : []
  const images = rawImages.map(readImage).filter((image): image is GeneratedImage => image !== undefined)
  const rawFailures = Array.isArray(meta.failedSlots) ? meta.failedSlots : []
  const failedSlots = rawFailures.map(readFailure)
    .filter((failure): failure is GeneratedSlotFailure => failure !== undefined)
  const seen = new Set(failedSlots.map(slot => slot.index))
  const rawSources = Array.isArray(meta.sources) ? meta.sources : []
  for (const source of rawSources) {
    if (!isRecord(source) || source.state !== 'not-run') continue
    const sourceIndex = readSourceIndex(source.sourceIndex)
    if (sourceIndex === undefined || seen.has(sourceIndex)) continue
    seen.add(sourceIndex)
    failedSlots.push({ index: sourceIndex, error: '', notRun: true })
  }
  if (images.length === 0 && failedSlots.length === 0) return null
  return {
    aspectRatio: typeof meta.aspectRatio === 'string' ? meta.aspectRatio : '',
    variants: typeof meta.variants === 'number' ? meta.variants : images.length + failedSlots.length,
    images,
    failedSlots,
  }
}

/**
 * Project a kernel/Image2 snapshot into the same gallery view the tool row uses.
 * @param snapshot - job checkpoint.
 * @param aspectRatio - request aspect ratio for the summary line.
 * @returns the gallery when the snapshot contains media; null for an empty run.
 */
export function galleryFromSnapshot(
  snapshot: Image2JobSnapshot,
  aspectRatio: string,
): GenerateImageGallery | null {
  const images: GeneratedImage[] = []
  const failedSlots: GeneratedSlotFailure[] = []
  for (const slot of snapshot.slots) {
    if (slot.image !== undefined) images.push(slot.image)
    else if (slot.status === 'failed' && slot.error !== undefined) {
      const source = slot.errorSource === 'vendor' || slot.errorSource === 'local' ? slot.errorSource : undefined
      failedSlots.push(imageGenerationSlotFailure(slot.index, slot.error, source, slot.errorDetail))
    }
  }
  if (images.length === 0 && failedSlots.length === 0) return null
  return { aspectRatio, variants: snapshot.slots.length, images, failedSlots }
}
