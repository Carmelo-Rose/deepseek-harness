/** Defensive browser-side parsing of generate_video presentation metadata. */

import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { ToolCallBlock } from '@deepseek-ai/dsh-client-ui-conversation/client'

/** Settled video view model. */
export interface GeneratedVideo {
  aspectRatio: 'landscape' | 'portrait'
  resolution: string
  duration: number
  file: FileAttachmentRef
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Parse a successful tool result into a playable video descriptor.
 * @param block - live or settled `generate_video` call block.
 * @returns playable metadata, or `null` until a complete valid result exists.
 */
export function videoOf(block: ToolCallBlock): GeneratedVideo | null {
  if (!('kind' in block) || !isRecord(block.meta)) return null
  const { aspectRatio, resolution, duration, files } = block.meta
  if (aspectRatio !== 'landscape' && aspectRatio !== 'portrait') return null
  if (typeof resolution !== 'string' || typeof duration !== 'number' || !Number.isFinite(duration)) return null
  if (!Array.isArray(files) || !isRecord(files[0])) return null
  const { attachmentId, name, bytes } = files[0]
  if (typeof attachmentId !== 'string' || attachmentId === '') return null
  if (typeof name !== 'string' || name === '') return null
  if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 0) return null
  return {
    aspectRatio,
    resolution,
    duration,
    file: { attachmentId: attachmentId as FileAttachmentRef['attachmentId'], name, bytes },
  }
}
