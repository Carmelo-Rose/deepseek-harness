/**
 * `@` input-trigger source that exposes cross-session Subject Library images
 * while the video-generation composer mode is focused. Selecting a subject
 * inserts a thumbnail chip and stages the subject image onto the session's
 * draft attachment rail so direct video generation includes it automatically.
 * @module @deepseek-ai/dsh-client-ui-media-library/src/client/video-subject-source
 */

import type { InputTriggerCandidate, InputTriggerSource, PickOutcome } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { MediaAssetId, MediaAssetRecord } from '@deepseek-ai/dsh-media-library/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { mediaAssetContentUrl } from './upload.ts'

/** Trigger source id for cross-session subjects cited inside video generation. */
export const MEDIA_LIBRARY_VIDEO_SUBJECT_SOURCE = 'media-library-video-subject'

/** Composer focus id owned by `@deepseek-ai/dsh-client-ui-generate-video`. */
export const VIDEO_GENERATION_TOOL_ID = 'generate-video'

/** Dependencies injected into {@link createVideoSubjectSource}. */
export interface VideoSubjectSourceDeps {
  /** Whether video generation is currently focused in this session. */
  isVideoFocused(sessionId: SessionId): boolean
  /** Current cross-session subject records. */
  subjects(): readonly MediaAssetRecord[]
  /** Begin staging a subject image onto the session's composer rail. */
  attachSubject(sessionId: SessionId, asset: MediaAssetRecord): void
  /**
   * Wait for an in-flight attach when submit fired immediately after pick.
   * Returns `true` if staging had not completed before submit started (so
   * submit must abort and let the user send once the rail holds the draft).
   */
  waitIfPendingAttach(sessionId: SessionId, assetId: MediaAssetId): Promise<boolean>
  /** Section heading shown above subject rows in the `@` menu. */
  group(): string
  /** Secondary hint shown under each subject name. */
  hint(): string
  /** Error message when submit races an in-flight subject download. */
  loadingError(): string
  /** Error message when the referenced subject no longer exists. */
  missingError(): string
}

function encodeRef(sessionId: SessionId, assetId: MediaAssetId): string {
  return JSON.stringify({ sessionId, assetId })
}

function decodeRef(ref: string): { readonly sessionId: SessionId; readonly assetId: MediaAssetId } | undefined {
  try {
    const parsed = JSON.parse(ref) as { readonly sessionId?: unknown; readonly assetId?: unknown }
    if (typeof parsed.sessionId !== 'string' || typeof parsed.assetId !== 'string') return undefined
    return {
      sessionId: parsed.sessionId as SessionId,
      assetId: parsed.assetId as MediaAssetId,
    }
  } catch {
    // Reject malformed opaque reference strings without throwing in clipboard/serialize paths.
    return undefined
  }
}

function matchesQuery(name: string, query: string): boolean {
  const normalized = query.trim().toLowerCase()
  return normalized.length === 0 || name.toLowerCase().includes(normalized)
}

/**
 * Create the `@` trigger source for cross-session subjects in video generation.
 * @param deps - focus check, subject list, draft-attachment staging, and copy.
 * @returns input-trigger source registered via `ctx.inputTriggers.registerSource`.
 */
export function createVideoSubjectSource(deps: VideoSubjectSourceDeps): InputTriggerSource {
  const findById = (assetId: MediaAssetId): MediaAssetRecord | undefined =>
    deps.subjects().find(item => item.kind === 'image' && item.id === assetId)

  return {
    trigger: '@',
    name: MEDIA_LIBRARY_VIDEO_SUBJECT_SOURCE,
    showGroupTitle: false,
    order: -10,
    candidates(session, { query }): Promise<readonly InputTriggerCandidate[]> {
      if (!deps.isVideoFocused(session.sessionId)) return Promise.resolve([])
      const rows: InputTriggerCandidate[] = []
      for (const asset of deps.subjects()) {
        if (asset.kind !== 'image') continue
        if (!matchesQuery(asset.name, query)) continue
        rows.push({
          name: asset.name,
          description: deps.hint(),
          thumbnailUrl: mediaAssetContentUrl(asset, 'thumb'),
          section: deps.group(),
          value: String(asset.id),
        })
      }
      return Promise.resolve(rows)
    },
    onPick({ candidate, session }): PickOutcome {
      if (!deps.isVideoFocused(session.sessionId) || candidate.value === undefined) return undefined
      const asset = findById(candidate.value as MediaAssetId)
      if (asset === undefined) return undefined
      deps.attachSubject(session.sessionId, asset)
      return {
        insert: {
          source: MEDIA_LIBRARY_VIDEO_SUBJECT_SOURCE,
          ref: encodeRef(session.sessionId, asset.id),
          label: asset.name,
          thumbnailUrl: mediaAssetContentUrl(asset, 'thumb'),
          clipboardText: `@${asset.name}`,
        },
      }
    },
    codec: {
      clipboardText: (ref) => {
        const decoded = decodeRef(ref)
        const asset = decoded === undefined ? undefined : findById(decoded.assetId)
        return asset === undefined ? '@' : `@${asset.name}`
      },
      serialize: async (ref) => {
        const decoded = decodeRef(ref)
        if (decoded === undefined) throw new Error(deps.missingError())
        const wasPending = await deps.waitIfPendingAttach(decoded.sessionId, decoded.assetId)
        if (wasPending) throw new Error(deps.loadingError())
        const asset = findById(decoded.assetId)
        if (asset === undefined) throw new Error(deps.missingError())
        return `@${asset.name}`
      },
    },
  }
}
