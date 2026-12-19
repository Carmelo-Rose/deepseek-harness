/**
 * Shared opaque reference codec for cross-session Media Library `@` mentions.
 * @module @deepseek-ai/dsh-client-ui-media-library/src/client/asset-ref-codec
 */

import type { ReferenceCodec } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { MediaAssetId, MediaAssetRecord } from '@deepseek-ai/dsh-media-library/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Dependencies for resolving a media reference during clipboard projection and submit serialization. */
export interface AssetRefCodecDeps {
  /** Resolve the current asset record for an id. */
  findById(assetId: MediaAssetId): MediaAssetRecord | undefined
  /** Wait for an in-flight attachment staging operation. */
  waitIfPendingAttach(sessionId: SessionId, assetId: MediaAssetId): Promise<boolean>
  /** Error message when the referenced asset no longer exists. */
  missingError(): string
  /** Error message when submit races an in-flight download. */
  loadingError(): string
}

/**
 * Encode one session/asset pair as the opaque reference stored in chips and drafts.
 * @param sessionId - owning session id.
 * @param assetId - selected media asset id.
 * @returns opaque reference string.
 */
export function encodeAssetRef(sessionId: SessionId, assetId: MediaAssetId): string {
  return JSON.stringify({ sessionId, assetId })
}

/**
 * Decode an opaque media reference, rejecting malformed payloads.
 * @param ref - opaque reference string.
 * @returns decoded ids or undefined when invalid.
 */
export function decodeAssetRef(ref: string): { readonly sessionId: SessionId; readonly assetId: MediaAssetId } | undefined {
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

/**
 * Build the reference codec shared by media-library trigger sources.
 * @param deps - asset lookup, pending-attach wait, and localized errors.
 * @returns reference codec for chips and drafts.
 */
export function createAssetRefCodec(deps: AssetRefCodecDeps): ReferenceCodec {
  return {
    clipboardText: (ref) => {
      const decoded = decodeAssetRef(ref)
      const asset = decoded === undefined ? undefined : deps.findById(decoded.assetId)
      return asset === undefined ? '@' : `@${asset.name}`
    },
    serialize: async (ref) => {
      const decoded = decodeAssetRef(ref)
      if (decoded === undefined) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(deps.missingError())
      const wasPending = await deps.waitIfPendingAttach(decoded.sessionId, decoded.assetId)
      if (wasPending) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(deps.loadingError())
      const asset = deps.findById(decoded.assetId)
      if (asset === undefined) throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(deps.missingError())
      return `@${asset.name}`
    },
  }
}
