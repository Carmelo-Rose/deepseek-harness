/**
 * Ephemeral cross-gallery selection for the Image2 results feed. Job cards do
 * not share a React parent, so selected tiles register here and exactly one
 * dock host renders the portal.
 */
import type { GeneratedImage } from './meta.ts'
import type { GenerateImageFace } from './slots.ts'

/** One selected committed image, addressable across job cards. */
export interface GallerySelectionItem {
  /** Stable id (`ownerId:local`). */
  key: string
  image: GeneratedImage
  index: number
  loadImage: GenerateImageFace['loadImage']
}

type Owner = {
  canContinue: boolean
  continueWith: ((images: readonly GeneratedImage[]) => void) | undefined
}

type Listener = () => void

const items = new Map<string, GallerySelectionItem>()
const owners = new Map<string, Owner>()
const listeners = new Set<Listener>()
let dockOwner: string | null = null

function notify(): void {
  for (const listener of listeners) listener()
}

/**
 * Subscribe to selection changes.
 * @param listener - called after any mutation.
 * @returns disposer.
 */
export function subscribeGallerySelection(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Snapshot of every selected item in insertion order. */
export function listGallerySelection(): readonly GallerySelectionItem[] {
  return [...items.values()]
}

/** Which gallery host currently owns the single portal dock. */
export function gallerySelectionDockOwner(): string | null {
  return dockOwner
}

/**
 * Claim the dock portal for one gallery host (first claim wins until release).
 * @param ownerId - gallery host id.
 * @returns true when this owner should render the dock.
 */
export function claimGallerySelectionDock(ownerId: string): boolean {
  if (dockOwner === null) dockOwner = ownerId
  return dockOwner === ownerId
}

/**
 * Release the dock claim when the owning host unmounts.
 * @param ownerId - gallery host id.
 */
export function releaseGallerySelectionDock(ownerId: string): void {
  if (dockOwner !== ownerId) return
  dockOwner = null
  const next = owners.keys().next().value
  if (next !== undefined) dockOwner = next
}

/**
 * Replace one gallery's contribution to the global selection.
 * @param ownerId - gallery host id.
 * @param next - selected items owned by this gallery (keys already scoped).
 * @param canContinue - whether continue-create is available for this gallery.
 * @param continueWith - attach selected images; any capable owner may run it.
 */
export function setGallerySelection(
  ownerId: string,
  next: readonly GallerySelectionItem[],
  canContinue: boolean,
  continueWith: ((images: readonly GeneratedImage[]) => void) | undefined,
): void {
  owners.set(ownerId, { canContinue, continueWith })
  for (const key of [...items.keys()]) {
    if (key.startsWith(`${ownerId}:`)) items.delete(key)
  }
  for (const item of next) items.set(item.key, item)
  notify()
}

/** Drop every selected item. */
export function clearGallerySelection(): void {
  items.clear()
  notify()
}

/** True when any registered owner can continue-create. */
export function gallerySelectionCanContinue(): boolean {
  for (const owner of owners.values()) {
    if (owner.canContinue && owner.continueWith !== undefined) return true
  }
  return false
}

/**
 * Continue-create with every selected image through the first capable owner.
 * @returns true when a continuer ran.
 */
export function continueGallerySelection(): boolean {
  const selected = listGallerySelection()
  if (selected.length === 0) return false
  for (const owner of owners.values()) {
    if (!owner.canContinue || owner.continueWith === undefined) continue
    owner.continueWith(selected.map(item => item.image))
    clearGallerySelection()
    return true
  }
  return false
}

/**
 * Unregister one gallery host on unmount.
 * @param ownerId - gallery host id.
 */
export function unregisterGallerySelectionOwner(ownerId: string): void {
  for (const key of [...items.keys()]) {
    if (key.startsWith(`${ownerId}:`)) items.delete(key)
  }
  owners.delete(ownerId)
  releaseGallerySelectionDock(ownerId)
  notify()
}
