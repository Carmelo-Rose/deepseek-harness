/**
 * Lightweight in-memory drag token registry for `application/x-dsh-media-asset`
 * so large video assets are fetched only on drop, never on hover.
 * @module @deepseek-ai/dsh-client-ui-media-library/src/client/drag
 */

import { MEDIA_ASSET_DRAG_TYPE } from '@deepseek-ai/dsh-util-file-drag'
import type { MediaAssetRecord } from '@deepseek-ai/dsh-media-library/types'

const activeTokens = new Map<string, MediaAssetRecord>()
const dragListeners = new Set<(asset: MediaAssetRecord | undefined) => void>()
let activeDraggedAsset: MediaAssetRecord | undefined
let seq = 0

function notifyDragListeners(): void {
  for (const listener of dragListeners) listener(activeDraggedAsset)
}

/**
 * Read the currently active in-app media asset drag, if any.
 * @returns the active dragged media asset record, or undefined when idle.
 */
export function getActiveDraggedMediaAsset(): MediaAssetRecord | undefined {
  return activeDraggedAsset
}

/**
 * Subscribe to in-app media asset drag start and end transitions.
 * @param listener - invoked when the active dragged asset changes.
 * @returns disposer that unregisters the listener.
 */
export function subscribeActiveMediaDrag(
  listener: (asset: MediaAssetRecord | undefined) => void,
): () => void {
  dragListeners.add(listener)
  return () => {
    dragListeners.delete(listener)
  }
}

/**
 * Attach a lightweight media asset drag token to a dragstart DataTransfer.
 * @param transfer - browser DataTransfer.
 * @param asset - asset record being dragged.
 * @returns cleanup function to release the token on dragend.
 */
export function startMediaAssetDrag(transfer: DataTransfer, asset: MediaAssetRecord): () => void {
  const token = `ml-${++seq}-${Date.now()}`
  activeTokens.set(token, asset)
  activeDraggedAsset = asset
  notifyDragListeners()
  transfer.setData(MEDIA_ASSET_DRAG_TYPE, token)
  transfer.effectAllowed = 'copy'
  return () => {
    activeTokens.delete(token)
    if (activeDraggedAsset === asset) {
      activeDraggedAsset = undefined
      notifyDragListeners()
    }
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
