/**
 * Projection of one settled `generate_image` tool-result meta into the gallery
 * view model. Meta crosses the wire (session event → browser), so the read is
 * a defensive narrow parse, never a cast.
 */
import type { ImageAttachmentRef, ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type { ToolCallBlock } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { Image2JobSnapshot } from '@deepseek-ai/dsh-image2-mode/types'

/** One committed image exactly as the tool's presentationMeta wrote it. */
export type GeneratedImage = ImageAttachmentRef

/** One failed slot exactly as the tool's presentationMeta wrote it. */
export interface GeneratedSlotFailure {
  /** Zero-based slot position. */
  index: number
  /** Last failure reason of the slot. */
  error: string
  /** Whether `error` traces to the vendor's own response or to this service's own code/config/I-O. */
  errorSource?: 'vendor' | 'local'
  /** The vendor's own raw rejection text, present only when its response body carried one. */
  errorDetail?: string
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

/** Narrow one meta image entry; an invalid entry drops out of the gallery. */
function readImage(value: unknown): GeneratedImage | undefined {
  if (!isRecord(value)) return undefined
  const { attachmentId, mediaType, bytes, width, height, name } = value
  if (typeof attachmentId !== 'string' || attachmentId === '') return undefined
  if (typeof mediaType !== 'string' || !IMAGE_MEDIA_TYPES.has(mediaType)) return undefined
  if (typeof bytes !== 'number' || typeof width !== 'number' || typeof height !== 'number') return undefined
  return {
    attachmentId: attachmentId as GeneratedImage['attachmentId'],
    mediaType: mediaType as ImageMediaType,
    bytes,
    width,
    height,
    ...(typeof name === 'string' && name !== '' ? { name } : {}),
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
 * while running, on a meta-free result, or when meta carries no image and no
 * slot failure.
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
      failedSlots.push({
        index: slot.index,
        error: slot.error,
        ...slot.errorSource === undefined ? {} : { errorSource: slot.errorSource },
        ...slot.errorDetail === undefined ? {} : { errorDetail: slot.errorDetail },
      })
    }
  }
  if (images.length === 0 && failedSlots.length === 0) return null
  return { aspectRatio, variants: snapshot.slots.length, images, failedSlots }
}
