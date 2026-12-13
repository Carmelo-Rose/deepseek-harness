/**
 * Cross-session `@` input-trigger source for the Media Library.
 * Surfaces frequent ("常用") items first and recent items after them across
 * ordinary chat, video generation, reverse-prompt, and script-cut composers.
 * Image2 owns its own `@subject` source (`image2`) and is skipped here.
 * @module @deepseek-ai/dsh-client-ui-media-library/src/client/library-mention-source
 */

import type { InputTriggerCandidate, InputTriggerSource, PickOutcome } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { MediaAssetId, MediaAssetRecord } from '@deepseek-ai/dsh-media-library/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { formatMediaDuration } from './AssetCard.tsx'
import { mediaAssetContentUrl } from './upload.ts'

/** Trigger source id for cross-session media library `@` mentions. */
export const MEDIA_LIBRARY_MENTION_SOURCE = 'media-library-mention'

const IMAGE2_TOOL_ID = 'image2'
const VIDEO_GENERATION_TOOL_ID = 'generate-video'

/** Dependencies injected into {@link createLibraryMentionSource}. */
export interface LibraryMentionSourceDeps {
  /** Active composer tool focus for this session (`null` in ordinary chat). */
  toolFocus(sessionId: SessionId): string | null
  /** Hot snapshot of personal media library assets (newest first). */
  assets(): readonly MediaAssetRecord[]
  /** Begin staging an asset onto the session's composer attachment rail. */
  attachAsset(sessionId: SessionId, asset: MediaAssetRecord): void
  /**
   * Wait for an in-flight attach when submit fired immediately after pick.
   * Returns `true` if staging had not completed before submit started.
   */
  waitIfPendingAttach(sessionId: SessionId, assetId: MediaAssetId): Promise<boolean>
  /** Section heading for frequent ("常用") items. */
  frequentGroup(): string
  /** Section heading for recent items. */
  recentGroup(): string
  /** Description shown when picking attaches the asset directly to the message. */
  attachHint(): string
  /** Description shown in video generation mode. */
  videoHint(): string
  /** Error message when submit races an in-flight download. */
  loadingError(): string
  /** Error message when the referenced asset no longer exists. */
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
  } catch (error: unknown) {
    // Reject malformed opaque reference strings without throwing in clipboard/serialize paths.
    void error
    return undefined
  }
}

function matchesQuery(asset: MediaAssetRecord, query: string): boolean {
  const normalized = query.trim().toLowerCase()
  if (normalized.length === 0) return true
  if (asset.name.toLowerCase().includes(normalized)) return true
  if (asset.note !== undefined && asset.note.toLowerCase().includes(normalized)) return true
  return asset.tags.some(tag => tag.toLowerCase().includes(normalized))
}

function describeCandidate(asset: MediaAssetRecord, baseHint: string): string {
  if (asset.kind === 'video' || asset.kind === 'audio') {
    const duration = formatMediaDuration(asset.durationSeconds)
    if (duration !== undefined) return `${duration} · ${baseHint}`
  }
  return baseHint
}

/**
 * Create the cross-entry `@` input-trigger source backed by the user's Library.
 * @param deps - tool focus reader, hot asset snapshot, attachment stager, and copy.
 * @returns input-trigger source registered via `ctx.inputTriggers.registerSource`.
 */
export function createLibraryMentionSource(deps: LibraryMentionSourceDeps): InputTriggerSource {
  const findById = (assetId: MediaAssetId): MediaAssetRecord | undefined =>
    deps.assets().find(item => item.id === assetId)

  return {
    trigger: '@',
    name: MEDIA_LIBRARY_MENTION_SOURCE,
    showGroupTitle: false,
    order: -5,
    candidates(session, { query }): Promise<readonly InputTriggerCandidate[]> {
      const focus = deps.toolFocus(session.sessionId)
      if (focus === IMAGE2_TOOL_ID) return Promise.resolve([])

      const isVideoMode = focus === VIDEO_GENERATION_TOOL_ID
      const eligible = deps.assets().filter((asset) => {
        if (isVideoMode && asset.kind !== 'image' && asset.kind !== 'video') return false
        return matchesQuery(asset, query)
      })

      const frequentItems: MediaAssetRecord[] = []
      const recentItems: MediaAssetRecord[] = []
      for (const asset of eligible) {
        if (asset.favorite || asset.pinnedSubject) frequentItems.push(asset)
        else recentItems.push(asset)
      }

      const hasQuery = query.trim().length > 0
      let pickedFrequent: readonly MediaAssetRecord[]
      let pickedRecent: readonly MediaAssetRecord[]
      if (isVideoMode) {
        pickedFrequent = hasQuery ? frequentItems.slice(0, 12) : frequentItems
        const recentCap = hasQuery ? Math.max(0, 12 - pickedFrequent.length) : 6
        pickedRecent = recentItems.slice(0, recentCap)
      } else if (hasQuery) {
        pickedFrequent = frequentItems.slice(0, 10)
        pickedRecent = recentItems.slice(0, Math.max(0, 10 - pickedFrequent.length))
      } else {
        pickedFrequent = frequentItems.slice(0, 5)
        pickedRecent = frequentItems.length === 0 ? recentItems.slice(0, 3) : []
      }

      const hint = isVideoMode ? deps.videoHint() : deps.attachHint()
      const frequentSection = deps.frequentGroup()
      const recentSection = deps.recentGroup()
      const toCandidate = (asset: MediaAssetRecord, section: string): InputTriggerCandidate => ({
        name: asset.name,
        description: describeCandidate(asset, hint),
        ...asset.kind === 'image'
          ? { thumbnailUrl: mediaAssetContentUrl(asset, 'thumb') }
          : { icon: 'file' as const },
        section,
        value: String(asset.id),
      })

      return Promise.resolve([
        ...pickedFrequent.map(asset => toCandidate(asset, frequentSection)),
        ...pickedRecent.map(asset => toCandidate(asset, recentSection)),
      ])
    },
    onPick({ candidate, session }): PickOutcome {
      const focus = deps.toolFocus(session.sessionId)
      if (focus === IMAGE2_TOOL_ID || candidate.value === undefined) return undefined
      const asset = findById(candidate.value as MediaAssetId)
      if (asset === undefined) return undefined

      deps.attachAsset(session.sessionId, asset)

      if (focus === VIDEO_GENERATION_TOOL_ID) {
        return {
          insert: {
            source: MEDIA_LIBRARY_MENTION_SOURCE,
            ref: encodeRef(session.sessionId, asset.id),
            label: asset.name,
            ...asset.kind === 'image'
              ? { thumbnailUrl: mediaAssetContentUrl(asset, 'thumb') }
              : { appearance: 'file' as const },
            clipboardText: `@${asset.name}`,
          },
        }
      }

      // In ordinary chat and non-mention modes, attach directly to the rail and strip the `@token`.
      return { text: '' }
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
