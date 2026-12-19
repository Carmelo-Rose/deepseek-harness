/**
 * Connected full-page media library. Owns the query the page displays and
 * calls the Host through the face registered with the main panel.
 * @module @deepseek-ai/dsh-client-ui-media-library/src/client/MediaLibraryPanel
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type {
  MediaAssetId,
  MediaAssetKind,
  MediaAssetRecord,
  MediaAssetRole,
  MediaBrowseRequest,
  MediaBrowseResult,
  MediaCollectionId,
  MediaCollectionRecord,
  MediaFolderEntry,
  MediaLibraryCounts,
  MediaLibraryView,
  MediaListQuery,
  MediaListResult,
  MediaListSort,
  MediaSourceInfo,
  MediaUpdateRequest,
} from '@deepseek-ai/dsh-media-library/types'
import { type LibraryComposerSubmitPayload } from './LibraryComposerIsland.tsx'
import { MediaLibraryPage } from './MediaLibraryPage.tsx'

const EMPTY_COUNTS: MediaLibraryCounts = {
  all: 0,
  favorites: 0,
  subjects: 0,
  uploads: 0,
  outputs: 0,
  byCollection: {},
}

/** Host calls the full-page media library uses. */
export interface MediaLibraryPanelFace {
  /**
   * List personal assets for the current filters.
   * @param query - view, filters, and page cursor.
   * @returns the page, or undefined when the Host call fails.
   */
  list: (query: MediaListQuery) => Promise<MediaListResult | undefined>
  /**
   * Browse one readonly shared directory.
   * @param request - source, relative path, and page cursor.
   * @returns the directory page, or undefined when the Host call fails.
   */
  browse: (request: MediaBrowseRequest) => Promise<MediaBrowseResult | undefined>
  /**
   * List registered sources, including shared directories.
   * @returns sources, or an empty list when the Host call fails.
   */
  sources: () => Promise<readonly MediaSourceInfo[]>
  /**
   * List personal collections.
   * @returns collections, or an empty list when the Host call fails.
   */
  collections: () => Promise<readonly MediaCollectionRecord[]>
  /**
   * Apply a metadata patch to one personal asset.
   * @param req - asset id and fields to replace.
   */
  update(req: MediaUpdateRequest): Promise<void>
  /**
   * Remove personal assets from the library index.
   * @param ids - asset ids to drop from the index.
   */
  remove(ids: readonly MediaAssetId[]): Promise<void>
  /**
   * Create a personal collection.
   * @param name - display name.
   */
  createCollection(name: string): Promise<void>
  /**
   * Copy one shared asset into the personal library.
   * @param asset - shared asset to import.
   */
  importAsset(asset: MediaAssetRecord): Promise<void>
  /**
   * Flip the favorite flag of one personal asset.
   * @param asset - asset whose favorite flag changes.
   */
  toggleFavorite(asset: MediaAssetRecord): Promise<void>
  /**
   * Upload browser files into the personal library.
   * @param files - files chosen or dropped on the page.
   * @param options - optional collection or subject-pinning target.
   */
  upload(
    files: readonly File[],
    options?: {
      readonly collectionId?: MediaCollectionId
      readonly favorite?: boolean
      readonly pinnedSubject?: boolean
    },
  ): Promise<void>
  /**
   * Download the selected personal assets as one ZIP.
   * @param ids - asset ids to pack.
   */
  downloadZip(ids: readonly MediaAssetId[]): void
  /**
   * Refresh the page when the Host library changes.
   * @param listener - called after a library change event.
   * @returns disposer for the subscription.
   */
  subscribe: (listener: () => void) => () => void
  /**
   * Submit a prompt and optional staged assets from the library composer island into a fresh session.
   * @param payload - prompt text and staged media assets.
   * @returns completion once submission starts.
   */
  submitComposer?: (payload: LibraryComposerSubmitPayload) => Promise<void>
}

/** Props composed by the main-panel registration. */
export type MediaLibraryPanelProps = PropsRuntime<'main'>
  & InjectFace<MediaLibraryPanelFace>
  & PropsLocale<'media-library'>

/**
 * Render the media library and keep it aligned with the Host index.
 * @param props - Host face and localized copy.
 * @returns the full-page library.
 */
export function MediaLibraryPanel(props: MediaLibraryPanelProps) {
  const { t } = props
  const darkTheme = props.useTheme(snapshot => snapshot.active.colorScheme) === 'dark'
  const [view, setView] = useState<MediaLibraryView>('all')
  const [collectionId, setCollectionId] = useState<MediaCollectionId | undefined>(undefined)
  const [sharedSourceId, setSharedSourceId] = useState<MediaSourceInfo['id'] | undefined>(undefined)
  const [sharedPath, setSharedPath] = useState('')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [kind, setKind] = useState<MediaAssetKind | 'all'>('all')
  const [role, setRole] = useState<MediaAssetRole | 'all'>('all')
  const [sort, setSort] = useState<MediaListSort>('newest')
  const [fit, setFit] = useState<'contain' | 'cover'>('contain')
  const [uploading, setUploading] = useState(false)
  const [multiSelect, setMultiSelect] = useState(false)
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<MediaAssetId>>(() => new Set())
  const [detail, setDetail] = useState<MediaAssetRecord | undefined>(undefined)
  const [items, setItems] = useState<readonly MediaAssetRecord[]>([])
  const [folders, setFolders] = useState<readonly MediaFolderEntry[]>([])
  const [sources, setSources] = useState<readonly MediaSourceInfo[]>([])
  const [collections, setCollections] = useState<readonly MediaCollectionRecord[]>([])
  const [counts, setCounts] = useState<MediaLibraryCounts>(EMPTY_COUNTS)
  const [cursor, setCursor] = useState<string | undefined>(undefined)
  const [cursorExpired, setCursorExpired] = useState(false)
  const [sharedAvailable, setSharedAvailable] = useState(true)
  const [loading, setLoading] = useState(true)
  const requestId = useRef(0)
  const cursorRef = useRef<string | undefined>(undefined)
  cursorRef.current = cursor
  const hostRef = useRef(props)
  hostRef.current = props

  useEffect(() => {
    const timer = setTimeout(() => { setDebouncedSearch(search) }, 200)
    return () => { clearTimeout(timer) }
  }, [search])

  const reload = async (append: boolean): Promise<void> => {
    const token = ++requestId.current
    setLoading(true)
    if (!append) setCursorExpired(false)
    try {
      const pageCursor = append ? cursorRef.current : undefined
      const queryText = debouncedSearch.trim()
      let listed: Promise<MediaListResult | undefined>
      if (sharedSourceId !== undefined && append) listed = Promise.resolve(undefined)
      else {
        listed = props.list({
          view,
          ...collectionId === undefined ? {} : { collectionId },
          ...queryText.length === 0 ? {} : { query: queryText },
          ...kind === 'all' ? {} : { kinds: [kind] },
          ...role === 'all' ? {} : { roles: [role] },
          sort,
          ...pageCursor === undefined ? {} : { cursor: pageCursor },
          limit: 80,
        })
      }
      let browsed: Promise<MediaBrowseResult | undefined>
      if (sharedSourceId === undefined) browsed = Promise.resolve(undefined)
      else {
        browsed = props.browse({
          sourceId: sharedSourceId,
          ...sharedPath.length === 0 ? {} : { relativePath: sharedPath },
          ...queryText.length === 0 ? {} : { query: queryText },
          ...pageCursor === undefined ? {} : { cursor: pageCursor },
          limit: 80,
        })
      }
      const [listResult, browseResult, nextSources, nextCollections] = await Promise.all([
        listed,
        browsed,
        append ? Promise.resolve(sources) : props.sources(),
        append ? Promise.resolve(collections) : props.collections(),
      ])
      if (token !== requestId.current) return
      const page = sharedSourceId === undefined ? listResult : browseResult
      setSources(nextSources)
      setCollections(nextCollections)
      if (listResult !== undefined) setCounts(listResult.counts)
      if (browseResult !== undefined) {
        setSharedAvailable(browseResult.available)
        if (!append) setFolders(browseResult.folders)
      } else if (!append) {
        setFolders([])
        setSharedAvailable(true)
      }
      if (page?.cursorExpired === true) {
        setCursorExpired(true)
        setCursor(undefined)
        return
      }
      if (page !== undefined) {
        setItems(current => append ? [...current, ...page.items] : page.items)
        setCursor(page.nextCursor)
      } else if (sharedSourceId !== undefined) {
        setItems([])
        setFolders([])
        setCursor(undefined)
        setSharedAvailable(false)
      }
    } finally {
      if (token === requestId.current) setLoading(false)
    }
  }

  const reloadRef = useRef(reload)
  reloadRef.current = reload

  useEffect(() => {
    setCursor(undefined)
    setSelectedIds(new Set())
    void reloadRef.current(false)
  }, [
    view,
    collectionId,
    sharedSourceId,
    sharedPath,
    debouncedSearch,
    kind,
    role,
    sort,
    props.list,
    props.browse,
    props.sources,
    props.collections,
  ])

  useEffect(() => props.subscribe(() => { void reloadRef.current(false) }), [props.subscribe])

  const changeView = useCallback((next: MediaLibraryView): void => {
    setView(next)
    setCollectionId(undefined)
    setSharedSourceId(undefined)
    setSharedPath('')
  }, [])
  const selectCollection = useCallback((id: MediaCollectionId): void => {
    setCollectionId(id)
    setSharedSourceId(undefined)
    setSharedPath('')
  }, [])
  const createCollectionHandler = useCallback((name: string): void => {
    void hostRef.current.createCollection(name)
  }, [])
  const selectSharedSource = useCallback((sourceId: MediaSourceInfo['id'], relativePath?: string): void => {
    setSharedSourceId(sourceId)
    setSharedPath(relativePath ?? '')
    setCollectionId(undefined)
  }, [])
  const toggleFit = useCallback((): void => {
    setFit(current => current === 'cover' ? 'contain' : 'cover')
  }, [])
  const toggleMultiSelect = useCallback((): void => {
    setMultiSelect(current => !current)
    setSelectedIds(new Set())
  }, [])
  const toggleSelectId = useCallback((id: MediaAssetId): void => {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  const clearSelection = useCallback((): void => {
    setMultiSelect(false)
    setSelectedIds(new Set())
  }, [])
  const uploadFiles = useCallback((files: readonly File[], options?: {
    readonly favorite?: boolean
    readonly pinnedSubject?: boolean
  }): void => {
    setUploading(true)
    void hostRef.current.upload(files, {
      ...collectionId === undefined ? {} : { collectionId },
      ...options?.favorite === undefined ? {} : { favorite: options.favorite },
      ...options?.pinnedSubject === undefined ? {} : { pinnedSubject: options.pinnedSubject },
    }).finally(() => {
      setUploading(false)
    })
  }, [collectionId])
  const loadMore = useCallback((): void => { void reload(true) }, [reload])
  const refreshExpired = useCallback((): void => { void reload(false) }, [reload])
  const toggleFavoriteHandler = useCallback((asset: MediaAssetRecord): void => {
    void hostRef.current.toggleFavorite(asset)
    const next = !(asset.favorite || asset.pinnedSubject)
    setDetail(current => current?.id === asset.id ? { ...current, favorite: next, pinnedSubject: next } : current)
  }, [])
  const importAssetHandler = useCallback((asset: MediaAssetRecord): void => {
    void hostRef.current.importAsset(asset)
  }, [])
  const updateAssetHandler = useCallback((id: MediaAssetId, patch: {
    readonly name?: string
    readonly role?: MediaAssetRole
    readonly pinnedSubject?: boolean
    readonly note?: string
  }): void => {
    void hostRef.current.update({ id, ...patch })
    setDetail(current => current?.id === id ? { ...current, ...patch } : current)
  }, [])
  const removeAssets = useCallback((ids: readonly MediaAssetId[]): void => {
    void hostRef.current.remove(ids)
    setDetail(undefined)
    setMultiSelect(false)
    setSelectedIds(new Set())
  }, [])
  const downloadZipHandler = useCallback((ids: readonly MediaAssetId[]): void => {
    hostRef.current.downloadZip(ids)
  }, [])

  return (
    <MediaLibraryPage
      view={view}
      darkTheme={darkTheme}
      {...collectionId === undefined ? {} : { activeCollectionId: collectionId }}
      {...sharedSourceId === undefined ? {} : { activeSharedSourceId: sharedSourceId }}
      sharedRelativePath={sharedPath}
      sharedAvailable={sharedAvailable}
      sharedFolders={folders}
      sources={sources}
      collections={collections}
      items={items}
      counts={counts}
      loading={loading}
      cursorExpired={cursorExpired}
      uploading={uploading}
      hasMore={cursor !== undefined}
      search={search}
      kindFilter={kind}
      roleFilter={role}
      sort={sort}
      fit={fit}
      multiSelect={multiSelect}
      selectedIds={selectedIds}
      {...detail === undefined ? {} : { detailAsset: detail }}
      t={t}
      onViewChange={changeView}
      onSelectCollection={selectCollection}
      onCreateCollection={createCollectionHandler}
      onSelectSharedSource={selectSharedSource}
      onSearchChange={setSearch}
      onKindFilterChange={setKind}
      onRoleFilterChange={setRole}
      onSortChange={setSort}
      onToggleFit={toggleFit}
      onToggleMultiSelect={toggleMultiSelect}
      onToggleSelectId={toggleSelectId}
      onClearSelection={clearSelection}
      onUploadFiles={uploadFiles}
      onLoadMore={loadMore}
      onRefreshExpired={refreshExpired}
      onOpenDetail={setDetail}
      onToggleFavorite={toggleFavoriteHandler}
      onImportAsset={importAssetHandler}
      onUpdateAsset={updateAssetHandler}
      onRemoveAssets={removeAssets}
      onDownloadZip={downloadZipHandler}
      onComposerSubmit={props.submitComposer}
    />
  )
}
