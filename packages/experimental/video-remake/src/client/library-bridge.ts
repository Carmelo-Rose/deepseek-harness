/**
 * Weak-coupled bridge between `video-remake` and the optional `@deepseek-ai/dsh-client-ui-media-library`
 * client service (`ctx.mediaLibrary`). Avoids a package dependency while supplying hot asset snapshots,
 * file retrieval, slot-aware ranking, and silent background archiving on submission.
 * @module @deepseek-ai/dsh-video-remake/src/client/library-bridge
 */

import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { DraftMaterial, RemakeRole } from './draft.ts'

/** Minimal structural projection of a media library asset consumed by video-remake. */
export interface RemakeLibraryAsset {
  readonly id: string
  readonly sourceId: string
  readonly kind: 'image' | 'video' | 'audio' | 'file'
  readonly role: string
  readonly name: string
  readonly version: string
  readonly durationSeconds?: number | undefined
  readonly favorite: boolean
  readonly pinnedSubject: boolean
  readonly tags: readonly string[]
  readonly contentKey?: string | undefined
  readonly note?: string | undefined
  readonly createdAt: number
  readonly updatedAt: number
  readonly storage: {
    readonly kind: string
    readonly jobId?: string | undefined
  }
}

/** Options forwarded to the modal Media Library picker. */
export interface RemakePickerOptions {
  readonly title?: string | undefined
  readonly kinds?: readonly ('image' | 'video')[] | undefined
  readonly initialKind?: 'all' | 'image' | 'video' | undefined
  readonly multiple?: boolean | undefined
  readonly confirmLabel?: string | undefined
  readonly showOpenFullPage?: boolean | undefined
}

interface OptionalMediaLibraryService {
  readonly assets?: ObservableSnapshot<readonly RemakeLibraryAsset[]>
  readonly fetchFile?: (asset: RemakeLibraryAsset, signal?: AbortSignal) => Promise<File>
  readonly saveFiles?: (entries: readonly { readonly file: File; readonly role?: string }[]) => Promise<void>
  readonly openPanel?: () => void
  readonly openPicker?: (options?: RemakePickerOptions) => Promise<readonly RemakeLibraryAsset[] | undefined>
  readonly registerPanelPickerHandler?: (panelId: string, handler: () => void) => () => void
  readonly toggleFavoriteByKey?: (contentKey: string, next?: boolean) => Promise<boolean | undefined>
}

/** Bridge returned by {@link createRemakeLibraryBridge}. */
export interface RemakeLibraryBridge {
  /** Hot snapshot of personal media library assets (empty when the library plugin is absent). */
  readonly assets: ObservableSnapshot<readonly RemakeLibraryAsset[]>
  /** Download a library asset as a browser `File` tagged with its asset identity. */
  readonly fetchFile: (asset: RemakeLibraryAsset, signal?: AbortSignal) => Promise<File>
  /** Silently archive submitted materials into the Library (deduplicated). */
  readonly saveSubmittedMaterials: (materials: readonly DraftMaterial[]) => void
  /** Navigate to the full-page Media Library panel when available. */
  readonly openLibraryPanel: () => void
  /** Open the unified modal Media Library picker when available. */
  readonly openPicker: (options?: RemakePickerOptions) => Promise<readonly RemakeLibraryAsset[] | undefined>
  /** Register an activation interceptor so clicking Library in the sidebar stays inside Studio. */
  readonly registerStudioPicker: (panelId: string, handler: () => void) => () => void
  /** Toggle favorite / pinned status for one library asset when supported. */
  readonly toggleFavorite: (asset: RemakeLibraryAsset) => Promise<void>
}

const ROLE_MATCH: Record<RemakeRole, string> = {
  source: 'footage',
  product: 'product',
  person: 'model',
}

const assetIdByFile = new WeakMap<File, string>()

/**
 * Tag a browser `File` with the Library asset ID it originated from so slot matching never collides on filename.
 * @param file - browser `File` instance.
 * @param assetId - originating Library asset identifier.
 * @returns the same `File` instance for call-site chaining.
 */
export function tagLibraryFile(file: File, assetId: string): File {
  assetIdByFile.set(file, assetId)
  return file
}

/**
 * Read the originating Library asset ID associated with a slot `File`, if it came from the Library.
 * @param file - browser `File` instance in the remake draft.
 * @returns originating asset ID or undefined for local uploads.
 */
export function readLibraryFileId(file: File): string | undefined {
  return assetIdByFile.get(file)
}

/** Create a picker that only applies the most recently requested video. */
export function createLatestVideoPicker(
  fetchFile: (asset: RemakeLibraryAsset) => Promise<File>,
  replace: (file: File) => void,
): (asset: RemakeLibraryAsset) => Promise<void> {
  let request = 0
  return async (asset) => {
    const currentRequest = ++request
    try {
      const file = await fetchFile(asset)
      if (currentRequest === request) replace(file)
    } catch (error: unknown) {
      // Keep the draft unchanged when a library fetch fails.
      void error
    }
  }
}

/** Match a library asset to its assigned slot by the originating asset ID only. */
export function roleForLibraryAsset(materials: readonly DraftMaterial[], assetId: string): RemakeRole | undefined {
  for (const material of materials) {
    if (readLibraryFileId(material.file) === assetId) return material.role
  }
  return undefined
}

/** Empty fallback observable used when no library bridge is injected (e.g. unit tests). */
export const EMPTY_LIBRARY_ASSETS: ObservableSnapshot<readonly RemakeLibraryAsset[]> = {
  getSnapshot: () => [],
  subscribe: () => () => {},
}

/**
 * Create a resilient bridge to the optional client `mediaLibrary` service.
 * Tracks late service registration so load order does not matter.
 * @param ctx - plugin client context.
 * @returns observable library assets, file fetcher, and silent archiver.
 */
export function createRemakeLibraryBridge(ctx: Context): RemakeLibraryBridge {
  const store = createSnapshotStore<readonly RemakeLibraryAsset[]>([])
  let currentLib: OptionalMediaLibraryService | undefined
  let unsubAssets: (() => void) | undefined
  let activeStudioPicker: {
    readonly panelId: string
    readonly handler: () => void
    dispose?: (() => void) | undefined
  } | undefined

  const syncBinding = (): OptionalMediaLibraryService | undefined => {
    const nextLib = ctx.get('mediaLibrary') as OptionalMediaLibraryService | undefined
    if (nextLib === currentLib) return nextLib
    unsubAssets?.()
    unsubAssets = undefined
    if (activeStudioPicker !== undefined) {
      activeStudioPicker.dispose?.()
      activeStudioPicker.dispose = undefined
    }
    currentLib = nextLib
    if (nextLib?.assets !== undefined) {
      store.set(nextLib.assets.getSnapshot())
      unsubAssets = nextLib.assets.subscribe(() => {
        store.set(nextLib.assets?.getSnapshot() ?? [])
      })
    } else {
      store.set([])
    }
    if (activeStudioPicker !== undefined && nextLib?.registerPanelPickerHandler !== undefined) {
      activeStudioPicker.dispose = nextLib.registerPanelPickerHandler(
        activeStudioPicker.panelId,
        activeStudioPicker.handler,
      )
    }
    return nextLib
  }

  syncBinding()
  ctx.on('internal/service', (name) => {
    if (name === 'mediaLibrary') syncBinding()
  })
  ctx.effect(() => {
    syncBinding()
    return () => {
      unsubAssets?.()
      unsubAssets = undefined
      if (activeStudioPicker !== undefined) {
        activeStudioPicker.dispose?.()
        activeStudioPicker = undefined
      }
      currentLib = undefined
    }
  }, 'video-remake: media library bridge')

  return {
    assets: {
      getSnapshot: () => {
        syncBinding()
        return store.getSnapshot()
      },
      subscribe: (listener) => {
        syncBinding()
        return store.subscribe(listener)
      },
    },
    fetchFile: async (asset, signal) => {
      const lib = syncBinding()
      if (lib?.fetchFile === undefined) {
        throw new Error('video-remake: media library service is unavailable')
      }
      return tagLibraryFile(await lib.fetchFile(asset, signal), asset.id)
    },
    saveSubmittedMaterials: (materials) => {
      const lib = syncBinding()
      if (lib?.saveFiles === undefined || materials.length === 0) return
      const entries = materials.map(item => ({
        file: item.file,
        role: ROLE_MATCH[item.role],
      }))
      void lib.saveFiles(entries).catch((error: unknown) => {
        // Silent background indexing never interferes with a submitted remake order.
        void error
      })
    },
    openLibraryPanel: () => {
      syncBinding()?.openPanel?.()
    },
    openPicker: async (options) => {
      const lib = syncBinding()
      if (lib?.openPicker === undefined) return undefined
      return lib.openPicker(options)
    },
    registerStudioPicker: (panelId, handler) => {
      activeStudioPicker?.dispose?.()
      activeStudioPicker = { panelId, handler }
      const lib = syncBinding()
      if (lib?.registerPanelPickerHandler !== undefined) {
        activeStudioPicker.dispose = lib.registerPanelPickerHandler(panelId, handler)
      }
      return () => {
        if (activeStudioPicker?.panelId !== panelId || activeStudioPicker.handler !== handler) return
        activeStudioPicker.dispose?.()
        activeStudioPicker = undefined
      }
    },
    toggleFavorite: async (asset) => {
      const lib = syncBinding()
      if (lib?.toggleFavoriteByKey === undefined || asset.contentKey === undefined) return
      const next = !(asset.favorite || asset.pinnedSubject)
      try {
        await lib.toggleFavoriteByKey(asset.contentKey, next)
      } catch (error: unknown) {
        // Non-fatal UI toggle failure stays quiet when offline or unauthorized.
        void error
      }
    },
  }
}

/**
 * Resolve preview URL for one library asset (images use `thumb`; videos stream `original` / delivery preview).
 * @param asset - library asset record.
 * @returns relative URL usable inside `<img>` or `<video>`.
 */
export function remakeAssetThumbUrl(asset: RemakeLibraryAsset): string {
  if (asset.storage.kind === 'video-remake-gateway' && asset.storage.jobId !== undefined) {
    return `/api/video-remake/jobs/${encodeURIComponent(asset.storage.jobId)}/preview`
  }
  const params = new URLSearchParams({
    source: asset.sourceId,
    id: asset.id,
    variant: asset.kind === 'image' ? 'thumb' : 'original',
    v: asset.version,
  })
  return `/api/media-library/content?${params.toString()}`
}

/**
 * Format duration seconds into compact `m:ss` text.
 * @param seconds - duration in seconds.
 * @returns formatted duration or undefined when absent/invalid.
 */
export function formatTrayDuration(seconds: number | undefined): string | undefined {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return undefined
  const total = Math.round(seconds)
  const mins = Math.floor(total / 60)
  const secs = total % 60
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

/**
 * Filter and rank library assets for a specific video-remake material slot:
 * 1) `source` keeps only videos; `product`/`person` keep only images.
 * 2) Favorites ("常用") come first.
 * 3) Role-matching assets (`footage` / `product` / `model`) rank above generic items.
 * 4) Newest assets break ties.
 * @param assets - library assets snapshot.
 * @param role - target material slot.
 * @param query - optional search text matching name, note, or tags.
 * @returns sorted list of matching candidates.
 */
export function rankLibraryAssetsForSlot(
  assets: readonly RemakeLibraryAsset[],
  role: RemakeRole,
  query = '',
): readonly RemakeLibraryAsset[] {
  const expectedKind = role === 'source' ? 'video' : 'image'
  const preferredRole = ROLE_MATCH[role]
  const normalized = query.trim().toLowerCase()

  const filtered = assets.filter((asset) => {
    if (asset.kind !== expectedKind) return false
    if (normalized.length === 0) return true
    if (asset.name.toLowerCase().includes(normalized)) return true
    if (asset.note !== undefined && asset.note.toLowerCase().includes(normalized)) return true
    return asset.tags.some(tag => tag.toLowerCase().includes(normalized))
  })

  return [...filtered].sort((a, b) => {
    const aFreq = a.favorite || a.pinnedSubject ? 1 : 0
    const bFreq = b.favorite || b.pinnedSubject ? 1 : 0
    if (aFreq !== bFreq) return bFreq - aFreq

    const aRole = a.role === preferredRole ? 1 : 0
    const bRole = b.role === preferredRole ? 1 : 0
    if (aRole !== bRole) return bRole - aRole

    return b.createdAt - a.createdAt || a.id.localeCompare(b.id)
  })
}

/** Media-type filter supported by the video-remake large-canvas Library dock. */
export type RemakeWallFilter = 'all' | 'video' | 'image'

/**
 * Rank Library images and videos for the video-remake quick-pick canvas:
 * favorites ("常用") first, then newest first, with optional kind/text filtering.
 * @param assets - library assets snapshot.
 * @param filter - media kind filter (`all`, `video`, or `image`).
 * @param query - optional search text matching name, note, or tags.
 * @returns sorted list of matching video and image assets.
 */
export function rankLibraryAssetsForWall(
  assets: readonly RemakeLibraryAsset[],
  filter: RemakeWallFilter,
  query = '',
): readonly RemakeLibraryAsset[] {
  const normalized = query.trim().toLowerCase()

  const filtered = assets.filter((asset) => {
    if (asset.kind !== 'video' && asset.kind !== 'image') return false
    if (filter !== 'all' && asset.kind !== filter) return false
    if (normalized.length === 0) return true
    if (asset.name.toLowerCase().includes(normalized)) return true
    if (asset.note !== undefined && asset.note.toLowerCase().includes(normalized)) return true
    return asset.tags.some(tag => tag.toLowerCase().includes(normalized))
  })

  return [...filtered].sort((a, b) => {
    const aFreq = a.favorite || a.pinnedSubject ? 1 : 0
    const bFreq = b.favorite || b.pinnedSubject ? 1 : 0
    if (aFreq !== bFreq) return bFreq - aFreq
    return b.createdAt - a.createdAt || a.id.localeCompare(b.id)
  })
}

/** Curated asset pool and filter counts displayed on the Studio quick-pick wall. */
export interface StudioWallSelection {
  readonly items: readonly RemakeLibraryAsset[]
  readonly counts: { readonly all: number; readonly videos: number; readonly images: number }
  readonly usingFallbackRecent: boolean
  readonly supplementedKind: 'video' | 'image' | null
}

function matchesWallQuery(asset: RemakeLibraryAsset, normalized: string): boolean {
  if (normalized.length === 0) return true
  if (asset.name.toLowerCase().includes(normalized)) return true
  if (asset.note !== undefined && asset.note.toLowerCase().includes(normalized)) return true
  return asset.tags.some(tag => tag.toLowerCase().includes(normalized))
}

/**
 * Curate the Studio quick-pick wall so it complements (rather than duplicates) the full Library modal:
 * - Without search: shows starred ("常用") assets; if starred items omit either videos or images,
 *   auto-supplements with recent assets of that missing kind; falls back to the 8 newest assets when nothing is starred.
 * - With search: searches across all Library videos/images (starred first, newest tie-break).
 * @param assets - personal Library assets snapshot.
 * @param filter - active kind tab (`all`, `video`, or `image`).
 * @param query - optional search text.
 * @returns filtered items, tab counts, and fallback/supplement flags.
 */
export function selectStudioWallAssets(
  assets: readonly RemakeLibraryAsset[],
  filter: RemakeWallFilter,
  query = '',
): StudioWallSelection {
  const media = assets.filter(asset => asset.kind === 'video' || asset.kind === 'image')
  const normalized = query.trim().toLowerCase()

  let pool: readonly RemakeLibraryAsset[]
  let usingFallbackRecent = false
  let supplementedKind: 'video' | 'image' | null = null

  if (normalized.length > 0) {
    pool = [...media]
      .filter(asset => matchesWallQuery(asset, normalized))
      .sort((a, b) => {
        const aFreq = a.favorite || a.pinnedSubject ? 1 : 0
        const bFreq = b.favorite || b.pinnedSubject ? 1 : 0
        if (aFreq !== bFreq) return bFreq - aFreq
        return b.createdAt - a.createdAt || a.id.localeCompare(b.id)
      })
  } else {
    const starred = media
      .filter(asset => asset.favorite || asset.pinnedSubject)
      .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
    if (starred.length > 0) {
      const hasStarredVideo = starred.some(asset => asset.kind === 'video')
      const hasStarredImage = starred.some(asset => asset.kind === 'image')
      if (!hasStarredVideo) {
        const recentVideos = media
          .filter(asset => asset.kind === 'video')
          .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
          .slice(0, 4)
        if (recentVideos.length > 0) {
          supplementedKind = 'video'
          pool = [...starred, ...recentVideos].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
        } else {
          pool = starred
        }
      } else if (!hasStarredImage) {
        const recentImages = media
          .filter(asset => asset.kind === 'image')
          .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
          .slice(0, 6)
        if (recentImages.length > 0) {
          supplementedKind = 'image'
          pool = [...starred, ...recentImages].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
        } else {
          pool = starred
        }
      } else {
        pool = starred
      }
    } else {
      usingFallbackRecent = true
      pool = [...media]
        .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
        .slice(0, 8)
    }
  }

  let videos = 0
  let images = 0
  for (const asset of pool) {
    if (asset.kind === 'video') videos += 1
    else if (asset.kind === 'image') images += 1
  }

  const items = filter === 'all' ? pool : pool.filter(asset => asset.kind === filter)
  return {
    items,
    counts: { all: videos + images, videos, images },
    usingFallbackRecent,
    supplementedKind,
  }
}

/** Dual-track asset curation powering the Studio's separated video and image shelves. */
export interface StudioDualTrackSelection {
  readonly videos: readonly RemakeLibraryAsset[]
  readonly images: readonly RemakeLibraryAsset[]
  readonly videosSupplemented: boolean
  readonly imagesSupplemented: boolean
}

/**
 * Curate the Studio's dual-track shelves so original videos and reference images stay separated:
 * - With search: searches across all Library videos and images (starred first, newest tie-break).
 * - Without search: each track prefers starred ("常用") assets and falls back to the newest assets
 *   of that kind (up to 4 videos / 8 images) when none of that kind are starred.
 * @param assets - personal Library assets snapshot.
 * @param query - optional search text.
 * @returns curated video and image tracks with fallback indicators.
 */
export function selectStudioDualTracks(
  assets: readonly RemakeLibraryAsset[],
  query = '',
): StudioDualTrackSelection {
  const normalized = query.trim().toLowerCase()
  const byNewest = (a: RemakeLibraryAsset, b: RemakeLibraryAsset): number =>
    b.createdAt - a.createdAt || a.id.localeCompare(b.id)
  const byStarThenNewest = (a: RemakeLibraryAsset, b: RemakeLibraryAsset): number => {
    const aFreq = a.favorite || a.pinnedSubject ? 1 : 0
    const bFreq = b.favorite || b.pinnedSubject ? 1 : 0
    if (aFreq !== bFreq) return bFreq - aFreq
    return byNewest(a, b)
  }

  const allVideos = assets.filter(asset => asset.kind === 'video')
  const allImages = assets.filter(asset => asset.kind === 'image')

  if (normalized.length > 0) {
    return {
      videos: allVideos.filter(asset => matchesWallQuery(asset, normalized)).sort(byStarThenNewest),
      images: allImages.filter(asset => matchesWallQuery(asset, normalized)).sort(byStarThenNewest),
      videosSupplemented: false,
      imagesSupplemented: false,
    }
  }

  const starredVideos = allVideos.filter(asset => asset.favorite || asset.pinnedSubject).sort(byNewest)
  const starredImages = allImages.filter(asset => asset.favorite || asset.pinnedSubject).sort(byNewest)

  const videosSupplemented = starredVideos.length === 0 && allVideos.length > 0
  const imagesSupplemented = starredImages.length === 0 && allImages.length > 0

  return {
    videos: starredVideos.length > 0 ? starredVideos : [...allVideos].sort(byNewest).slice(0, 4),
    images: starredImages.length > 0 ? starredImages : [...allImages].sort(byNewest).slice(0, 8),
    videosSupplemented,
    imagesSupplemented,
  }
}
