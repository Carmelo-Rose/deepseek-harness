/**
 * Lightweight in-memory drag token registry for `application/x-dsh-media-asset`
 * so large video assets are fetched only on drop, never on hover.
 * @module @deepseek-ai/dsh-client-ui-media-library/src/client/drag
 */

import { MEDIA_ASSET_DRAG_TYPE } from '@deepseek-ai/dsh-util-file-drag'
import type { MediaAssetRecord } from '@deepseek-ai/dsh-media-library/types'

const activeTokens = new Map<string, MediaAssetRecord>()
let seq = 0

/**
 * Attach a lightweight media asset drag token to a dragstart DataTransfer.
 * @param transfer - browser DataTransfer.
 * @param asset - asset record being dragged.
 * @returns cleanup function to release the token on dragend.
 */
export function startMediaAssetDrag(transfer: DataTransfer, asset: MediaAssetRecord): () => void {
  const token = `ml-${++seq}-${Date.now()}`
  activeTokens.set(token, asset)
  transfer.setData(MEDIA_ASSET_DRAG_TYPE, token)
  transfer.effectAllowed = 'copy'
  return () => {
    activeTokens.delete(token)
  }
}

/**
 * Resolve a dragged media asset record from a drop DataTransfer.
 * @param transfer - browser DataTransfer.
 * @returns the asset record if present in the active drag map.
 */
export function readDraggedMediaAsset(transfer: DataTransfer): MediaAssetRecord | undefined {
  const token = transfer.getData(MEDIA_ASSET_DRAG_TYPE)
  if (token === '') return undefined
  return activeTokens.get(token)
}
