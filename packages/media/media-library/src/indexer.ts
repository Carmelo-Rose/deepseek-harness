/**
 * Real-time session event indexing and idempotent startup backfill for the
 * personal media library.
 * @module @deepseek-ai/dsh-media-library/src/indexer
 */

import type { FileAttachmentRef, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ResolvedMediaLibraryConfig } from './config.ts'
import type { PersonalLibrarySource, UpsertPersonalAssetInput } from './personal-source.ts'
import { kindFromMediaType, mediaTypeFromFilename } from './source.ts'
import type { MediaAssetOrigin, MediaAssetOriginMeta, MediaAssetRole } from './types.ts'

/** Minimal shape of a session event consumed by the media library indexer. */
export interface IndexableSessionEvent {
  readonly type: string
  readonly timestamp?: number | undefined
  readonly time?: number | undefined
  readonly data?: unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function asImageRef(value: unknown): ImageAttachmentRef | undefined {
  if (!isRecord(value)) return undefined
  if (typeof value.attachmentId !== 'string' || value.attachmentId.length === 0) return undefined
  if (
    value.mediaType !== 'image/png'
    && value.mediaType !== 'image/jpeg'
    && value.mediaType !== 'image/webp'
    && value.mediaType !== 'image/gif'
  ) return undefined
  if (typeof value.bytes !== 'number' || typeof value.width !== 'number' || typeof value.height !== 'number') return undefined
  return {
    attachmentId: value.attachmentId as ImageAttachmentRef['attachmentId'],
    mediaType: value.mediaType,
    bytes: value.bytes,
    width: value.width,
    height: value.height,
    ...typeof value.name === 'string' && value.name.length > 0 ? { name: value.name } : {},
  }
}

function asFileRef(value: unknown): FileAttachmentRef | undefined {
  if (!isRecord(value)) return undefined
  if (typeof value.attachmentId !== 'string' || value.attachmentId.length === 0) return undefined
  if (typeof value.bytes !== 'number') return undefined
  return {
    attachmentId: value.attachmentId as FileAttachmentRef['attachmentId'],
    bytes: value.bytes,
    name: typeof value.name === 'string' && value.name.length > 0 ? value.name : 'file',
  }
}

function originMetaFrom(options: {
  readonly sessionId?: SessionId | undefined
  readonly jobId?: string | undefined
  readonly prompt?: string | undefined
  readonly model?: string | undefined
  readonly aspectRatio?: string | undefined
  readonly resolution?: string | undefined
  readonly durationSeconds?: number | undefined
}): MediaAssetOriginMeta {
  return {
    ...options.sessionId === undefined ? {} : { sessionId: options.sessionId },
    ...options.jobId === undefined ? {} : { jobId: options.jobId },
    ...options.prompt === undefined ? {} : { prompt: options.prompt },
    ...options.model === undefined ? {} : { model: options.model },
    ...options.aspectRatio === undefined ? {} : { aspectRatio: options.aspectRatio },
    ...options.resolution === undefined ? {} : { resolution: options.resolution },
    ...options.durationSeconds === undefined ? {} : { durationSeconds: options.durationSeconds },
  }
}

function imageUpsert(
  ref: ImageAttachmentRef,
  origin: MediaAssetOrigin,
  role: MediaAssetRole,
  options: {
    readonly name?: string | undefined
    readonly favorite?: boolean | undefined
    readonly createdAt?: number | undefined
    readonly sessionId?: SessionId | undefined
    readonly jobId?: string | undefined
    readonly prompt?: string | undefined
    readonly model?: string | undefined
    readonly aspectRatio?: string | undefined
  } = {},
): UpsertPersonalAssetInput {
  return {
    kind: 'image',
    role,
    origin,
    name: options.name ?? ref.name ?? `image-${ref.attachmentId.slice(0, 8)}`,
    mediaType: ref.mediaType,
    bytes: ref.bytes,
    width: ref.width,
    height: ref.height,
    contentKey: `img:${ref.attachmentId}`,
    version: ref.attachmentId,
    storage: { kind: 'image-attachment', ref },
    ...options.favorite === undefined ? {} : { favorite: options.favorite },
    ...options.createdAt === undefined ? {} : { createdAt: options.createdAt },
    originMeta: originMetaFrom(options),
  }
}

function fileUpsert(
  ref: FileAttachmentRef,
  mediaType: string,
  origin: MediaAssetOrigin,
  role: MediaAssetRole,
  options: {
    readonly name?: string | undefined
    readonly createdAt?: number | undefined
    readonly sessionId?: SessionId | undefined
    readonly jobId?: string | undefined
    readonly prompt?: string | undefined
    readonly model?: string | undefined
    readonly aspectRatio?: string | undefined
    readonly resolution?: string | undefined
    readonly durationSeconds?: number | undefined
  } = {},
): UpsertPersonalAssetInput {
  return {
    kind: kindFromMediaType(mediaType),
    role,
    origin,
    name: options.name ?? ref.name,
    mediaType,
    bytes: ref.bytes,
    ...options.durationSeconds === undefined ? {} : { durationSeconds: options.durationSeconds },
    contentKey: `file:${ref.attachmentId}`,
    version: ref.attachmentId,
    storage: { kind: 'file-attachment', ref, mediaType },
    ...options.createdAt === undefined ? {} : { createdAt: options.createdAt },
    originMeta: originMetaFrom(options),
  }
}

/**
 * Extract zero or more personal-library upsert candidates from one session event.
 * @param sessionId - owning session ID.
 * @param event - session event record.
 * @param config - resolved media library configuration.
 * @returns list of upsert inputs to apply in auto mode.
 */
export function extractMediaFromSessionEvent(
  sessionId: SessionId,
  event: IndexableSessionEvent,
  config: ResolvedMediaLibraryConfig,
): readonly UpsertPersonalAssetInput[] {
  const data = event.data
  if (!isRecord(data)) return []
  let createdAt: number | undefined
  if (typeof event.timestamp === 'number') createdAt = event.timestamp
  else if (typeof event.time === 'number') createdAt = event.time

  if (event.type === 'user/message') {
    const content = Array.isArray(data.content) ? data.content : []
    const out: UpsertPersonalAssetInput[] = []
    for (const part of content) {
      if (!isRecord(part)) continue
      if (part.type === 'image') {
        const ref = asImageRef(part.attachment)
        if (ref !== undefined) {
          out.push(imageUpsert(ref, 'chat-upload', 'general', { sessionId, createdAt }))
        }
      } else if (part.type === 'file') {
        const ref = asFileRef(part.attachment)
        if (ref === undefined) continue
        const inferred = mediaTypeFromFilename(ref.name)
        const mediaType = inferred?.mediaType ?? 'application/octet-stream'
        const kind = inferred?.kind ?? 'file'
        if (kind === 'image' || kind === 'video' || kind === 'audio' || config.autoIndexChatDocuments) {
          out.push(fileUpsert(ref, mediaType, 'chat-upload', kind === 'video' ? 'footage' : 'general', {
            sessionId,
            createdAt,
          }))
        }
      }
    }
    return out
  }

  if (
    event.type === 'image2/job-start'
    || event.type === 'image2/job-progress'
    || event.type === 'image2/job-end'
    || event.type === 'image2/job-updated'
    || event.type === 'image2/job-finished'
    || event.type === 'image2/job-completed'
  ) {
    const snapshot = isRecord(data.snapshot) ? data.snapshot : data
    const slots = Array.isArray(snapshot.slots) ? snapshot.slots : []
    const prompt = typeof data.prompt === 'string' ? data.prompt : undefined
    const jobId = typeof data.jobId === 'string' ? data.jobId : undefined
    const model = typeof snapshot.model === 'string' ? snapshot.model : undefined
    const aspectRatio = typeof data.aspectRatio === 'string' ? data.aspectRatio : undefined
    const out: UpsertPersonalAssetInput[] = []
    for (const slot of slots) {
      if (!isRecord(slot) || slot.status !== 'succeeded') continue
      const ref = asImageRef(slot.image)
      if (ref !== undefined) {
        out.push(imageUpsert(ref, 'image2-output', 'output', {
          sessionId,
          jobId,
          prompt,
          model,
          aspectRatio,
          createdAt,
        }))
      }
    }
    return out
  }

  if (event.type === 'image2/split' || event.type === 'image2/split-completed') {
    const panels = Array.isArray(data.panels) ? data.panels : []
    const out: UpsertPersonalAssetInput[] = []
    for (const panel of panels) {
      const ref = asImageRef(isRecord(panel) ? panel.image ?? panel : panel)
      if (ref !== undefined) {
        out.push(imageUpsert(ref, 'image2-split', 'output', { sessionId, createdAt }))
      }
    }
    return out
  }

  if (event.type === 'image2/layers') {
    const layers = Array.isArray(data.layers) ? data.layers : []
    const out: UpsertPersonalAssetInput[] = []
    for (const layer of layers) {
      const ref = asImageRef(layer)
      if (ref !== undefined) {
        out.push(imageUpsert(ref, 'image2-split', 'output', { sessionId, createdAt }))
      }
    }
    return out
  }

  if (event.type === 'video/generation-v2' || event.type === 'video/generation') {
    const out: UpsertPersonalAssetInput[] = []
    const jobId = typeof data.jobId === 'string' ? data.jobId : undefined
    const prompt = typeof data.prompt === 'string' ? data.prompt : undefined
    const model = typeof data.model === 'string' ? data.model : undefined
    const aspectRatio = typeof data.aspectRatio === 'string' ? data.aspectRatio : undefined
    const resolution = typeof data.resolution === 'string' ? data.resolution : undefined
    let durationSeconds: number | undefined
    if (typeof data.durationSeconds === 'number') durationSeconds = data.durationSeconds
    else if (typeof data.duration === 'number') durationSeconds = data.duration

    const rawContent: unknown = data.content
    const contentParts: readonly unknown[] = Array.isArray(rawContent) ? rawContent : []
    const explicitOutputRef = data.status === 'succeeded' ? asFileRef(data.video ?? data.output) : undefined
    let fallbackOutputRef: FileAttachmentRef | undefined
    if (event.type === 'video/generation' && data.status === 'succeeded' && explicitOutputRef === undefined) {
      for (let i = contentParts.length - 1; i >= 0; i--) {
        const part = contentParts[i]
        if (!isRecord(part) || part.type !== 'file') continue
        const ref = asFileRef(part.attachment)
        if (ref !== undefined && !ref.name.endsWith('native.mp4')) {
          fallbackOutputRef = ref
          break
        }
      }
    }
    const finalVideoRef = explicitOutputRef ?? fallbackOutputRef
    const outputAttachmentId = finalVideoRef?.attachmentId

    // Only index the final delivered video attachment; never intermediate unmixed native.mp4.
    if (data.status === 'succeeded' && finalVideoRef !== undefined) {
      const name = finalVideoRef.name
      if (!name.endsWith('native.mp4')) {
        out.push(fileUpsert(finalVideoRef, 'video/mp4', 'video-output', 'output', {
          name,
          sessionId,
          jobId,
          prompt,
          model,
          aspectRatio,
          resolution,
          durationSeconds,
          createdAt,
        }))
      }
    }

    const inputImages = Array.isArray(data.images) ? data.images : []
    for (const img of inputImages) {
      const ref = asImageRef(img)
      if (ref !== undefined) {
        out.push(imageUpsert(ref, 'video-input', 'reference', { sessionId, jobId, createdAt }))
      }
    }

    for (const part of contentParts) {
      if (!isRecord(part)) continue
      if (part.type === 'image') {
        const ref = asImageRef(part.attachment)
        if (ref !== undefined) {
          out.push(imageUpsert(ref, 'video-input', 'reference', { sessionId, jobId, createdAt }))
        }
      } else if (part.type === 'file') {
        const ref = asFileRef(part.attachment)
        if (ref === undefined || ref.attachmentId === outputAttachmentId) continue
        const rawName = ref.name
        if (rawName.endsWith('native.mp4')) continue
        const inferred = mediaTypeFromFilename(ref.name)
        const mediaType = inferred?.mediaType ?? 'video/mp4'
        out.push(fileUpsert(ref, mediaType, 'video-input', 'footage', { sessionId, jobId, createdAt }))
      }
    }
    return out
  }

  if (event.type === 'plugin:video-remake/status-v1') {
    if (data.stage !== 'delivered') return []
    const jobId = typeof data.jobId === 'string' ? data.jobId : undefined
    const filename = typeof data.filename === 'string' ? data.filename : undefined
    const directory = typeof data.directory === 'string' ? data.directory : ''
    let mode: 'both' | 'person' | 'product'
    if (data.mode === 'both' || data.mode === 'person') mode = data.mode
    else mode = 'product'
    if (jobId === undefined || filename === undefined) return []
    return [{
      kind: 'video',
      role: 'output',
      origin: 'video-remake-delivery',
      name: filename,
      mediaType: 'video/mp4',
      bytes: typeof data.bytes === 'number' ? data.bytes : 0,
      contentKey: `remake:${jobId}`,
      version: jobId,
      storage: {
        kind: 'video-remake-gateway',
        jobId,
        filename,
        directory,
        mode,
      },
      originMeta: { sessionId, jobId },
      ...createdAt === undefined ? {} : { createdAt },
    }]
  }

  return []
}

/**
 * Index one batch of extracted upsert candidates into the personal source.
 * @param source - personal library source.
 * @param inputs - candidate inputs.
 * @returns count of newly inserted records.
 */
export async function applyAutoIndexBatch(
  source: PersonalLibrarySource,
  inputs: readonly UpsertPersonalAssetInput[],
): Promise<number> {
  let added = 0
  for (const input of inputs) {
    const res = await source.upsert(input, 'auto')
    if (res !== undefined && !res.deduplicated) added++
  }
  return added
}
