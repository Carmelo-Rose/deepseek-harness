/**
 * Ephemeral cross-gallery selection for the Image2 results feed. Job cards do
 * not share a React parent, so selected tiles register here and exactly one
 * dock host renders the portal.
 *
 * State lives on `globalThis` so duplicate module instances (dev HMR / split
 * bundles) still share one map and one dock owner — otherwise each batch card
 * mounts its own 「已选 1 张」 bar.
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

interface GallerySelectionStore {
  items: Map<string, GallerySelectionItem>
  owners: Map<string, Owner>
  listeners: Set<Listener>
  dockOwner: string | null
}

const STORE_KEY = '__dshImage2GallerySelection__' as const

type GlobalWithStore = typeof globalThis & {
  [STORE_KEY]?: GallerySelectionStore
}

/** Process-wide store (survives duplicate ESM evaluations of this module). */
function store(): GallerySelectionStore {
  const global = globalThis as GlobalWithStore
  const existing = global[STORE_KEY]
  if (existing !== undefined) return existing
  const created: GallerySelectionStore = {
    items: new Map(),
    owners: new Map(),
    listeners: new Set(),
    dockOwner: null,
  }
  global[STORE_KEY] = created
  return created
}

function notify(): void {
  for (const listener of store().listeners) listener()
}

/**
 * Subscribe to selection changes.
 * @param listener - called after any mutation.
 * @returns disposer.
 */
export function subscribeGallerySelection(listener: Listener): () => void {
  const { listeners } = store()
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/**
 * Snapshot of every selected item in insertion order.
 * @returns the selected items in insertion order.
 */
export function listGallerySelection(): readonly GallerySelectionItem[] {
  return [...store().items.values()]
}

/**
 * Which gallery host currently owns the single portal dock.
 * @returns the owning gallery host id, or null when no host has claimed it.
 */
export function gallerySelectionDockOwner(): string | null {
  return store().dockOwner
}

/**
 * Claim the dock portal for one gallery host (first claim wins until release).
 * @param ownerId - gallery host id.
 * @returns true when this owner should render the dock.
 */
export function claimGallerySelectionDock(ownerId: string): boolean {
  const state = store()
  if (state.dockOwner === null) state.dockOwner = ownerId
  return state.dockOwner === ownerId
}

/**
 * Release the dock claim when the owning host unmounts.
 * @param ownerId - gallery host id.
 */
export function releaseGallerySelectionDock(ownerId: string): void {
  const state = store()
  if (state.dockOwner !== ownerId) return
  state.dockOwner = null
  const next = [...state.owners.keys()].find(owner => owner !== ownerId)
  if (next !== undefined) state.dockOwner = next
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
  const state = store()
  state.owners.set(ownerId, { canContinue, continueWith })
  for (const key of [...state.items.keys()]) {
    if (key.startsWith(`${ownerId}:`)) state.items.delete(key)
  }
  for (const item of next) state.items.set(item.key, item)
  notify()
}

/** Drop every selected item. */
export function clearGallerySelection(): void {
  store().items.clear()
  notify()
}

/**
 * True when any registered owner can continue-create.
 * @returns whether at least one registered owner has `canContinue` and a defined `continueWith`.
 */
export function gallerySelectionCanContinue(): boolean {
  for (const owner of store().owners.values()) {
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
  for (const owner of store().owners.values()) {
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
  const state = store()
  for (const key of [...state.items.keys()]) {
    if (key.startsWith(`${ownerId}:`)) state.items.delete(key)
  }
  state.owners.delete(ownerId)
  releaseGallerySelectionDock(ownerId)
  notify()
}
