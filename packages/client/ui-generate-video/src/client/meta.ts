/** Defensive browser-side parsing of generate_video presentation metadata. */

import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { ToolCallBlock } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { VideoModelId, VideoResolution } from '@deepseek-ai/dsh-tool-generate-video/types'

/** Settled video view model. */
export interface GeneratedVideo {
  aspectRatio: '16:9' | '9:16' | '21:9' | '4:3' | '1:1' | '3:4'
  model: VideoModelId | null
  resolution: VideoResolution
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
  if (!('kind' in block) || block.isError || !isRecord(block.meta)) return null
  const { resolution, duration, files, model } = block.meta
  const rawAspectRatio = block.meta.aspectRatio
  let aspectRatio: unknown
  if (rawAspectRatio === 'landscape') aspectRatio = '16:9'
  else if (rawAspectRatio === 'portrait') aspectRatio = '9:16'
  else aspectRatio = rawAspectRatio
  if (aspectRatio !== '16:9' && aspectRatio !== '9:16' && aspectRatio !== '21:9' && aspectRatio !== '4:3' && aspectRatio !== '1:1' && aspectRatio !== '3:4') return null
  if (resolution !== '480p' && resolution !== '720p' && resolution !== '768p' && resolution !== '1080p') return null
  if (typeof duration !== 'number' || !Number.isInteger(duration) || duration < 1 || duration > 15) return null
  if (model !== undefined && (typeof model !== 'string' || model.length === 0)) return null
  if (model === undefined && (resolution === '720p' || (resolution === '1080p' && duration > 10))) return null
  if (!Array.isArray(files) || files.length === 0) return null
  const candidate: unknown = isHatRemake(block) ? files.at(-1) : files[0]
  if (!isRecord(candidate)) return null
  const { attachmentId, name, bytes } = candidate
  if (typeof attachmentId !== 'string' || attachmentId === '') return null
  if (typeof name !== 'string' || name === '') return null
  if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 0) return null
  return {
    aspectRatio,
    model: model === undefined ? null : model as VideoModelId,
    resolution,
    duration,
    file: { attachmentId: attachmentId as FileAttachmentRef['attachmentId'], name, bytes },
  }
}

/**
 * Identify hat previews across running arguments and settled metadata.
 * @param block - live or settled `generate_video` call block.
 * @returns whether the call belongs to the hat-reference workflow.
 */
export function isHatRemake(block: ToolCallBlock): boolean {
  if (!('kind' in block)) {
    try {
      const args: unknown = JSON.parse(block.phase === 'start' ? block.argsRaw : '')
      return isRecord(args) && args.templateId === 'hat-reference-v1'
    } catch (error) {
      if (error instanceof SyntaxError) return false
      throw error
    }
  }
  if (!isRecord(block.meta) || !isRecord(block.meta.remake)) return false
  return block.meta.remake.templateId === 'hat-reference-v1'
}
