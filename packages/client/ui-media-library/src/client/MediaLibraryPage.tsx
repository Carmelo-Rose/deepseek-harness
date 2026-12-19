/**
 * Minimalist full-page Media Library with airy header, animated sliding capsule tabs,
 * balanced borderless masonry (with optional 4:3 grid), drag-drop upload,
 * floating frosted batch bar, and immersive Lightbox + collapsible inspector.
 * @module @deepseek-ai/dsh-client-ui-media-library/src/client/MediaLibraryPage
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  IconChecklistOutlineRegular,
  IconChevronLeftOutlineRegular,
  IconCloseOutlineRegular,
  IconDownloadOutlineRegular,
  IconFolderCloseRegular,
  IconImageOutlineRegular,
  IconPlusOutlineRegular,
  IconSearchOutlineRegular,
  IconSlidersTwoOutlineRegular,
  IconSparkleRegular,
  IconTrashOutlineRegular,
  Menu,
  Tooltip,
  type MenuEntry,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  MediaAssetId,
  MediaAssetKind,
  MediaAssetRecord,
  MediaAssetRole,
  MediaCollectionId,
  MediaCollectionRecord,
  MediaFolderEntry,
  MediaLibraryCounts,
  MediaLibraryView,
  MediaListSort,
  MediaSourceInfo,
} from '@deepseek-ai/dsh-media-library/types'
import { clampAssetAspect } from './AssetCard.tsx'
import { getActiveDraggedMediaAsset } from './drag.ts'
import { GalleryCard, GalleryViewport } from './GalleryCard.tsx'
import { LayoutGlyph } from './LayoutGlyph.tsx'
import {
  LibraryComposerIsland,
  type LibraryComposerIslandHandle,
  type LibraryComposerSubmitPayload,
} from './LibraryComposerIsland.tsx'
import type { MediaLibraryMessageKey } from './locales.ts'
import { MediaAssetLightbox } from './MediaAssetLightbox.tsx'
import css from './MediaLibrary.module.css'
import {
  findAssetCardElement,
  prefersReducedMotion,
  supportsWebAnimations,
  type MorphRect,
} from './motion.ts'
import { StarGlyph } from './StarGlyph.tsx'

/** Pure props for `MediaLibraryPage`. */
export interface MediaLibraryPageProps {
  readonly view: MediaLibraryView
  readonly darkTheme?: boolean | undefined
  readonly activeCollectionId?: MediaCollectionId
  readonly activeSharedSourceId?: MediaSourceInfo['id']
  readonly sharedRelativePath?: string
  readonly sharedAvailable?: boolean
  readonly sharedFolders?: readonly MediaFolderEntry[]
  readonly sources: readonly MediaSourceInfo[]
  readonly collections: readonly MediaCollectionRecord[]
  readonly items: readonly MediaAssetRecord[]
  readonly counts: MediaLibraryCounts
  readonly loading: boolean
  readonly cursorExpired?: boolean | undefined
  readonly uploading?: boolean | undefined
  readonly hasMore: boolean
  readonly search: string
  readonly kindFilter: MediaAssetKind | 'all'
  readonly roleFilter: MediaAssetRole | 'all'
  readonly sort: MediaListSort
  readonly fit: 'contain' | 'cover'
  readonly multiSelect: boolean
  readonly selectedIds: ReadonlySet<MediaAssetId>
  readonly detailAsset?: MediaAssetRecord
  readonly t: (key: MediaLibraryMessageKey) => string
  readonly onViewChange: (view: MediaLibraryView) => void
  readonly onSelectCollection: (id: MediaCollectionId) => void
  readonly onCreateCollection: (name: string) => void
  readonly onSelectSharedSource: (sourceId: MediaSourceInfo['id'], relativePath?: string) => void
  readonly onSearchChange: (value: string) => void
  readonly onKindFilterChange: (value: MediaAssetKind | 'all') => void
  readonly onRoleFilterChange: (value: MediaAssetRole | 'all') => void
  readonly onSortChange: (value: MediaListSort) => void
  readonly onToggleFit: () => void
  readonly onToggleMultiSelect: () => void
  readonly onToggleSelectId: (id: MediaAssetId) => void
  readonly onClearSelection?: () => void
  readonly onUploadFiles: (files: readonly File[], options?: { readonly favorite?: boolean; readonly pinnedSubject?: boolean }) => void
  readonly onLoadMore: () => void
  readonly onRefreshExpired?: () => void
  readonly onOpenDetail: (asset: MediaAssetRecord | undefined) => void
  readonly onToggleFavorite: (asset: MediaAssetRecord) => void
  readonly onUseAsset?: (asset: MediaAssetRecord) => void
  readonly onImportAsset: (asset: MediaAssetRecord) => void
  readonly onUpdateAsset: (
    id: MediaAssetId,
    patch: {
      readonly name?: string
      readonly role?: MediaAssetRole
      readonly pinnedSubject?: boolean
      readonly note?: string
    },
  ) => void
  readonly onRemoveAssets: (ids: readonly MediaAssetId[]) => void
  readonly onDownloadZip: (ids: readonly MediaAssetId[]) => void
  readonly onComposerSubmit?: ((payload: LibraryComposerSubmitPayload) => void | Promise<void>) | undefined
}

const PRIMARY_VIEW_KEYS: readonly MediaLibraryView[] = ['all', 'favorites', 'uploads', 'outputs']
const MS_PER_DAY = 86_400_000
const SKELETON_COUNT = 8
const DEFAULT_ASPECT = 4 / 3

const SORT_LABEL_KEYS: Record<MediaListSort, MediaLibraryMessageKey> = {
  'newest': 'mediaLibrary.sort.newest',
  'oldest': 'mediaLibrary.sort.oldest',
  'name-asc': 'mediaLibrary.sort.nameAsc',
  'size-desc': 'mediaLibrary.sort.sizeDesc',
}

function viewCount(counts: MediaLibraryCounts, view: MediaLibraryView): number {
  switch (view) {
    case 'all': return counts.all
    case 'subjects': return counts.subjects
    case 'uploads': return counts.uploads
    case 'outputs': return counts.outputs
    case 'favorites': return counts.favorites
  }
}

interface AssetGroup {
  readonly key: string
  readonly labelKey?: MediaLibraryMessageKey
  readonly items: readonly MediaAssetRecord[]
}

function groupAssetsByTime(items: readonly MediaAssetRecord[], sort: MediaListSort): readonly AssetGroup[] {
  if (sort !== 'newest' && sort !== 'oldest') {
    return items.length === 0 ? [] : [{ key: 'flat', items }]
  }
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const weekCutoff = startOfToday - 6 * MS_PER_DAY

  const today: MediaAssetRecord[] = []
  const week: MediaAssetRecord[] = []
  const earlier: MediaAssetRecord[] = []

  for (const item of items) {
    if (item.createdAt >= startOfToday) today.push(item)
    else if (item.createdAt >= weekCutoff) week.push(item)
    else earlier.push(item)
  }

  const candidates: readonly AssetGroup[] = [
    { key: 'today', labelKey: 'mediaLibrary.group.today', items: today },
    { key: 'week', labelKey: 'mediaLibrary.group.week', items: week },
    { key: 'earlier', labelKey: 'mediaLibrary.group.earlier', items: earlier },
  ]
  const ordered = candidates.filter(group => group.items.length > 0)

  return sort === 'oldest' ? ordered.reverse() : ordered
}

function computeMasonryColumns(width: number): number {
  if (width >= 1040) return 4
  if (width >= 720) return 3
  if (width >= 360) return 2
  return 1
}

function resolveAssetAspect(
  asset: MediaAssetRecord,
  measured: Readonly<Record<string, number>>,
): number {
  const fromMeta = clampAssetAspect(asset.width, asset.height)
  if (fromMeta !== undefined) return fromMeta
  const fromProbe = measured[asset.id]
  if (fromProbe !== undefined) return fromProbe
  return DEFAULT_ASPECT
}

function distributeMasonryColumns(
  groupItems: readonly MediaAssetRecord[],
  colCount: number,
  measured: Readonly<Record<string, number>>,
): readonly (readonly { readonly asset: MediaAssetRecord; readonly aspect: number }[])[] {
  const cols: { readonly items: { readonly asset: MediaAssetRecord; readonly aspect: number }[]; height: number }[] =
    Array.from({ length: colCount }, () => ({ items: [], height: 0 }))

  for (const asset of groupItems) {
    const aspect = resolveAssetAspect(asset, measured)
    let shortest: typeof cols[number] | undefined
    for (const column of cols) {
      if (shortest === undefined || column.height < shortest.height) shortest = column
    }
    if (shortest === undefined) continue
    shortest.items.push({ asset, aspect })
    shortest.height += 1 / aspect
  }

  return cols.map(col => col.items)
}

function isTextEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target instanceof HTMLInputElement
    || target instanceof HTMLTextAreaElement
    || target instanceof HTMLSelectElement
    || target.isContentEditable
}

/** Minimalist full-page Media Library view. */
export function MediaLibraryPage(props: MediaLibraryPageProps): React.ReactElement {
  const { t, items, sources, detailAsset } = props
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const pageRef = useRef<HTMLDivElement | null>(null)
  const [viewport] = useState(() => new GalleryViewport(pageRef))
  const containerRef = useRef<HTMLDivElement | null>(null)
  const galleryRef = useRef<HTMLDivElement | null>(null)
  const composerRef = useRef<LibraryComposerIslandHandle | null>(null)
  const tabsNavRef = useRef<HTMLElement | null>(null)
  const tabButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({})
  const dragDepthRef = useRef(0)
  const prevPageRectsRef = useRef<Map<string, MorphRect>>(new Map())
  const hasRenderedGalleryRef = useRef(false)
  const prevLayoutSigRef = useRef('')
  const activeFlipAnimsRef = useRef<Set<Animation>>(new Set())
  const batchPillRef = useRef<HTMLDivElement | null>(null)
  const batchRemoveBtnRef = useRef<HTMLButtonElement | null>(null)
  const batchCancelRemoveBtnRef = useRef<HTMLButtonElement | null>(null)
  const wasConfirmingRemoveRef = useRef(false)

  const [draggingFiles, setDraggingFiles] = useState(false)
  const [filterOpen, setFilterOpen] = useState(false)
  const [layoutMode, setLayoutMode] = useState<'masonry' | 'grid'>('masonry')
  const [containerWidth, setContainerWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1080))
  const [measuredRatios, setMeasuredRatios] = useState<Readonly<Record<string, number>>>({})
  const [confirmingSelection, setConfirmingSelection] = useState<ReadonlySet<MediaAssetId> | null>(null)
  const [sliderStyle, setSliderStyle] = useState<{ readonly left: number; readonly width: number }>({ left: 0, width: 0 })

  const sharedSources = useMemo(
    () => sources.filter(s => s.scope === 'shared-readonly'),
    [sources],
  )
  const activeSharedSourceId = props.activeSharedSourceId
  const isSharedMode = activeSharedSourceId !== undefined
  const activeSharedSource = useMemo(
    () => sharedSources.find(s => s.id === props.activeSharedSourceId),
    [props.activeSharedSourceId, sharedSources],
  )
  const isFavoritesView = !isSharedMode && props.activeCollectionId === undefined && (props.view === 'favorites' || props.view === 'subjects')
  const hasSelection = props.selectedIds.size > 0
  const confirmingRemove = hasSelection && !isSharedMode && confirmingSelection === props.selectedIds
  const selectionActive = props.multiSelect || hasSelection
  const hasActiveFilter = !isSharedMode && (props.kindFilter !== 'all' || props.sort !== 'newest' || props.roleFilter !== 'all')
  const hasSearch = props.search.trim().length > 0
  const hasAnyFilterOrSearch = hasSearch || hasActiveFilter

  let activeTabKey: string
  if (isSharedMode) activeTabKey = `shared:${props.activeSharedSourceId}`
  else if (props.activeCollectionId === undefined) activeTabKey = props.view
  else activeTabKey = ''

  const detailIndex = useMemo(
    () => detailAsset === undefined
      ? -1
      : items.findIndex(item => item.id === detailAsset.id && item.sourceId === detailAsset.sourceId),
    [detailAsset, items],
  )

  const measureTabSlider = useCallback(() => {
    const activeBtn = activeTabKey !== '' ? tabButtonRefs.current[activeTabKey] : null
    if (activeBtn !== null && activeBtn !== undefined) {
      setSliderStyle({ left: activeBtn.offsetLeft, width: activeBtn.offsetWidth })
    } else {
      setSliderStyle({ left: 0, width: 0 })
    }
  }, [activeTabKey])

  useLayoutEffect(() => {
    measureTabSlider()
  }, [measureTabSlider, props.counts, sharedSources.length, layoutMode])

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === containerRef.current) {
          setContainerWidth(entry.contentRect.width)
        } else if (entry.target === tabsNavRef.current) {
          measureTabSlider()
        }
      }
    })
    if (containerRef.current !== null) observer.observe(containerRef.current)
    if (tabsNavRef.current !== null) observer.observe(tabsNavRef.current)
    return () => { observer.disconnect() }
  }, [measureTabSlider])

  useEffect(() => {
    if (confirmingRemove) {
      batchCancelRemoveBtnRef.current?.focus()
    } else if (wasConfirmingRemoveRef.current) {
      batchRemoveBtnRef.current?.focus()
    }
    wasConfirmingRemoveRef.current = confirmingRemove
  }, [confirmingRemove])

  useEffect(() => {
    if (!confirmingRemove) return
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Node && batchPillRef.current?.contains(event.target) === true) return
      setConfirmingSelection(null)
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => { window.removeEventListener('pointerdown', onPointerDown) }
  }, [confirmingRemove])

  useEffect(() => {
    if (detailAsset !== undefined || filterOpen) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (isTextEditableTarget(event.target)) return
      if (event.key === '/') {
        event.preventDefault()
        searchInputRef.current?.focus()
      } else if (event.key === 'Escape' && confirmingRemove) {
        event.preventDefault()
        setConfirmingSelection(null)
      } else if (event.key === 'Escape' && selectionActive) {
        event.preventDefault()
        if (props.onClearSelection !== undefined) props.onClearSelection()
        else if (props.multiSelect) props.onToggleMultiSelect()
        else {
          for (const id of props.selectedIds) props.onToggleSelectId(id)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [
    detailAsset,
    filterOpen,
    confirmingRemove,
    selectionActive,
    props.multiSelect,
    props.onClearSelection,
    props.onToggleMultiSelect,
    props.onToggleSelectId,
    props.selectedIds,
  ])

  const handleMeasureAspect = useCallback((assetId: MediaAssetId, ratio: number) => {
    setMeasuredRatios(current => current[assetId] === ratio ? current : { ...current, [assetId]: ratio })
  }, [])

  const getCardElement = useCallback(
    (asset: MediaAssetRecord): HTMLElement | null =>
      findAssetCardElement(galleryRef.current, `${asset.sourceId}:${asset.id}`),
    [],
  )

  const handleUseAsset = useCallback((asset: MediaAssetRecord): void => {
    if (props.onUseAsset !== undefined) {
      props.onUseAsset(asset)
      return
    }
    const cardEl = getCardElement(asset)
    composerRef.current?.stageAsset(asset, cardEl)
  }, [getCardElement, props.onUseAsset])

  const handleUseLightboxAsset = useCallback((asset: MediaAssetRecord): void => {
    if (props.onUseAsset !== undefined) {
      props.onUseAsset(asset)
    } else {
      props.onOpenDetail(undefined)
      composerRef.current?.stageAsset(asset, getCardElement(asset))
    }
  }, [getCardElement, props.onOpenDetail, props.onUseAsset])

  const groups = useMemo(
    () => groupAssetsByTime(items, props.sort),
    [items, props.sort],
  )
  const masonryCols = computeMasonryColumns(containerWidth)

  const layoutSig = useMemo(() => {
    const itemKeys = items.map(item => `${item.sourceId}:${item.id}`).join(',')
    const ratioSig = Object.entries(measuredRatios)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, ratio]) => `${id}:${ratio}`)
      .join(',')
    return `${layoutMode}|${masonryCols}|${props.view}|${props.activeSharedSourceId ?? ''}|${props.activeCollectionId ?? ''}|${props.sort}|${itemKeys}|${ratioSig}`
  }, [layoutMode, masonryCols, props.view, props.activeSharedSourceId, props.activeCollectionId, props.sort, items, measuredRatios])

  useLayoutEffect(() => {
    if (props.loading && items.length === 0) return

    if (items.length === 0 || galleryRef.current === null) {
      prevPageRectsRef.current = new Map()
      prevLayoutSigRef.current = layoutSig
      return
    }

    if (layoutSig === prevLayoutSigRef.current) return
    prevLayoutSigRef.current = layoutSig

    for (const anim of activeFlipAnimsRef.current) {
      try {
        anim.cancel()
      } catch (error: unknown) {
        void error
      }
    }
    activeFlipAnimsRef.current.clear()

    const scrollLeft = pageRef.current?.scrollLeft ?? 0
    const scrollTop = pageRef.current?.scrollTop ?? 0
    const cards = galleryRef.current.querySelectorAll<HTMLElement>('[data-asset-key]')
    const nextPageRects = new Map<string, MorphRect>()
    const measurements: { readonly card: HTMLElement; readonly key: string; readonly rect: DOMRect }[] = []

    for (const card of cards) {
      const key = card.dataset.assetKey
      if (key === undefined) continue
      const rect = card.getBoundingClientRect()
      measurements.push({ card, key, rect })
      if (rect.width > 0 && rect.height > 0) {
        nextPageRects.set(key, {
          left: rect.left + scrollLeft,
          top: rect.top + scrollTop,
          width: rect.width,
          height: rect.height,
        })
      }
    }

    const canAnimate = !prefersReducedMotion() && supportsWebAnimations()
    const viewportHeight = typeof window !== 'undefined' ? window.innerHeight || 900 : 900
    const prevRects = prevPageRectsRef.current
    const isInitialReveal = !hasRenderedGalleryRef.current

    if (canAnimate) {
      let enterIdx = 0
      for (const { card, key, rect } of measurements) {
        const prev = isInitialReveal ? undefined : prevRects.get(key)
        if (prev !== undefined && rect.width > 0 && rect.height > 0) {
          const dx = (prev.left - scrollLeft) - rect.left
          const dy = (prev.top - scrollTop) - rect.top
          const sx = prev.width / rect.width
          const sy = prev.height / rect.height
          const moved = Math.abs(dx) > 1 || Math.abs(dy) > 1 || Math.abs(sx - 1) > 0.015 || Math.abs(sy - 1) > 0.015
          if (!moved || Math.abs(dy) > viewportHeight * 2) continue

          const sameAspect = Math.abs(sx - sy) < 0.04
          if (sameAspect) {
            card.style.transformOrigin = '0 0'
            const anim = card.animate(
              [
                { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})` },
                { transform: 'translate3d(0, 0, 0) scale(1, 1)' },
              ],
              { duration: 380, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
            )
            activeFlipAnimsRef.current.add(anim)
            const cleanup = (): void => {
              card.style.transformOrigin = ''
              activeFlipAnimsRef.current.delete(anim)
            }
            anim.onfinish = cleanup
            anim.oncancel = cleanup
          } else {
            const anim = card.animate(
              [
                { opacity: 0.72, transform: `translate3d(${dx}px, ${dy}px, 0) scale(0.97)` },
                { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
              ],
              { duration: 340, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
            )
            activeFlipAnimsRef.current.add(anim)
            const cleanup = (): void => {
              activeFlipAnimsRef.current.delete(anim)
            }
            anim.onfinish = cleanup
            anim.oncancel = cleanup
          }
        } else {
          const delay = Math.min(enterIdx * 28, 220)
          enterIdx += 1
          const anim = card.animate(
            [
              { opacity: 0, transform: 'translate3d(0, 12px, 0) scale(0.985)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            ],
            {
              duration: 320,
              delay,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              fill: 'backwards',
            },
          )
          activeFlipAnimsRef.current.add(anim)
          const cleanup = (): void => {
            activeFlipAnimsRef.current.delete(anim)
          }
          anim.onfinish = cleanup
          anim.oncancel = cleanup
        }
      }
    }

    hasRenderedGalleryRef.current = true
    prevPageRectsRef.current = nextPageRects
  }, [layoutSig, props.loading, items.length])

  useEffect(() => () => {
    for (const anim of activeFlipAnimsRef.current) {
      try {
        anim.cancel()
      } catch (error: unknown) {
        void error
      }
    }
    activeFlipAnimsRef.current.clear()
  }, [])

  const filterMenuItems = useMemo((): readonly MenuEntry[] => {
    const entries: MenuEntry[] = []
    if (!isSharedMode) {
      entries.push(
        { type: 'label', id: 'label-kind', text: t('mediaLibrary.filter.kind') },
        { id: 'kind:all', label: t('mediaLibrary.kind.all') },
        { id: 'kind:image', label: t('mediaLibrary.kind.image') },
        { id: 'kind:video', label: t('mediaLibrary.kind.video') },
        { id: 'kind:audio', label: t('mediaLibrary.kind.audio') },
        { id: 'kind:file', label: t('mediaLibrary.kind.file') },
        { type: 'separator', id: 'sep-sort' },
        { type: 'label', id: 'label-sort', text: t('mediaLibrary.filter.sort') },
        { id: 'sort:newest', label: t('mediaLibrary.sort.newest') },
        { id: 'sort:oldest', label: t('mediaLibrary.sort.oldest') },
        { id: 'sort:name-asc', label: t('mediaLibrary.sort.nameAsc') },
        { id: 'sort:size-desc', label: t('mediaLibrary.sort.sizeDesc') },
      )
    }
    if (layoutMode === 'grid') {
      if (entries.length > 0) entries.push({ type: 'separator', id: 'sep-display' })
      entries.push(
        { type: 'label', id: 'label-display', text: t('mediaLibrary.filter.display') },
        { id: 'fit:contain', label: t('mediaLibrary.fitContain') },
        { id: 'fit:cover', label: t('mediaLibrary.fitCover') },
      )
    }
    return entries
  }, [isSharedMode, layoutMode, t])

  const selectedFilterIds = useMemo((): readonly string[] => {
    const ids: string[] = []
    if (layoutMode === 'grid') ids.push(`fit:${props.fit}`)
    if (!isSharedMode) {
      ids.push(`kind:${props.kindFilter}`, `sort:${props.sort}`)
    }
    return ids
  }, [isSharedMode, layoutMode, props.fit, props.kindFilter, props.sort])

  const handleFilterSelect = useCallback((id: string): void => {
    if (id.startsWith('kind:')) {
      props.onKindFilterChange(id.slice(5) as MediaAssetKind | 'all')
    } else if (id.startsWith('sort:')) {
      props.onSortChange(id.slice(5) as MediaListSort)
    } else if (id === 'fit:cover' && props.fit !== 'cover') {
      props.onToggleFit()
    } else if (id === 'fit:contain' && props.fit !== 'contain') {
      props.onToggleFit()
    }
    setFilterOpen(false)
  }, [props.fit, props.onKindFilterChange, props.onSortChange, props.onToggleFit])
  const closeFilterMenu = useCallback((): void => { setFilterOpen(false) }, [])

  const handleDragEnter = (event: React.DragEvent): void => {
    if (isSharedMode || getActiveDraggedMediaAsset() !== undefined || !event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    dragDepthRef.current += 1
    setDraggingFiles(true)
  }

  const handleDragOver = (event: React.DragEvent): void => {
    if (isSharedMode || getActiveDraggedMediaAsset() !== undefined || !event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
  }

  const handleDragLeave = (event: React.DragEvent): void => {
    if (isSharedMode || getActiveDraggedMediaAsset() !== undefined || !event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setDraggingFiles(false)
  }

  const handleDrop = (event: React.DragEvent): void => {
    if (isSharedMode || getActiveDraggedMediaAsset() !== undefined) return
    event.preventDefault()
    dragDepthRef.current = 0
    setDraggingFiles(false)
    const files = [...event.dataTransfer.files]
    if (files.length > 0) props.onUploadFiles(files, isFavoritesView ? { favorite: true, pinnedSubject: true } : undefined)
  }

  const handleClearSelection = (): void => {
    if (props.onClearSelection !== undefined) props.onClearSelection()
    else if (props.multiSelect) props.onToggleMultiSelect()
    else {
      for (const id of props.selectedIds) props.onToggleSelectId(id)
    }
  }

  const resetAllFilters = (): void => {
    if (props.search.length > 0) props.onSearchChange('')
    if (props.kindFilter !== 'all') props.onKindFilterChange('all')
    if (props.roleFilter !== 'all') props.onRoleFilterChange('all')
    if (props.sort !== 'newest') props.onSortChange('newest')
  }

  const handleCardSelect = useCallback((asset: MediaAssetRecord): void => {
    props.onToggleSelectId(asset.id)
  }, [props.onToggleSelectId])
  const handleCardOpenDetail = useCallback((asset: MediaAssetRecord): void => {
    props.onOpenDetail(asset)
  }, [props.onOpenDetail])
  const closeDetail = useCallback((): void => {
    props.onOpenDetail(undefined)
  }, [props.onOpenDetail])
  const navigateDetail = useCallback((next: MediaAssetRecord): void => {
    props.onOpenDetail(next)
  }, [props.onOpenDetail])
  const removeDetailAsset = useCallback((id: MediaAssetId): void => {
    let adjacent
    if (detailIndex >= 0 && detailIndex + 1 < items.length) adjacent = items[detailIndex + 1]
    else if (detailIndex > 0) adjacent = items[detailIndex - 1]
    else adjacent = undefined
    props.onRemoveAssets([id])
    props.onOpenDetail(adjacent)
  }, [detailIndex, items, props.onOpenDetail, props.onRemoveAssets])

  const sharedSegments = useMemo(() => {
    const raw = props.sharedRelativePath ?? ''
    if (raw.length === 0) return []
    const parts = raw.split('/').filter(Boolean)
    return parts.map((label, idx) => ({
      label,
      path: parts.slice(0, idx + 1).join('/'),
    }))
  }, [props.sharedRelativePath])

  const parentSharedPath = sharedSegments.length <= 1
    ? ''
    : sharedSegments.at(-2)?.path ?? ''

  const uploadEmptyButton = (
    <button
      type="button"
      className={css.uploadBtn}
      onClick={() => { fileInputRef.current?.click() }}
    >
      <IconPlusOutlineRegular size={14} />
      <span>{t('mediaLibrary.upload')}</span>
    </button>
  )

  const galleryCard = (asset: MediaAssetRecord, mode: 'masonry' | 'grid', aspectRatio?: number): React.ReactElement => (
    <GalleryCard
      viewport={viewport}
      key={`${asset.sourceId}:${asset.id}`}
      asset={asset}
      fit={props.fit}
      layoutMode={mode}
      {...aspectRatio === undefined ? {} : { aspectRatio }}
      selected={props.selectedIds.has(asset.id)}
      selectionMode={selectionActive}
      previewDisabled={detailAsset !== undefined}
      t={t}
      onSelect={selectionActive ? handleCardSelect : undefined}
      onToggleSelect={!isSharedMode ? handleCardSelect : undefined}
      onOpenDetail={handleCardOpenDetail}
      onToggleFavorite={props.onToggleFavorite}
      {...mode === 'masonry' ? { onMeasureAspect: handleMeasureAspect } : {}}
      onUse={handleUseAsset}
      onImport={props.onImportAsset}
    />
  )

  const renderLibraryContent = (): React.ReactNode => {
    if (isSharedMode && props.sharedAvailable === false) {
      return (
        <div className={css.emptyState}>
          <div className={css.emptyIcon} aria-hidden="true">
            <IconFolderCloseRegular size={22} />
          </div>
          <div className={css.emptyTitle}>{t('mediaLibrary.sharedOffline')}</div>
        </div>
      )
    }
    if (props.loading && items.length === 0) {
      return (
        <div className={css.grid} aria-busy="true" aria-label={t('mediaLibrary.loading')}>
          {Array.from({ length: SKELETON_COUNT }, (_, idx) => (
            <div key={idx} className={css.skeletonCard} />
          ))}
        </div>
      )
    }
    if (items.length === 0 && (props.sharedFolders?.length ?? 0) === 0) {
      if (hasAnyFilterOrSearch) {
        return (
          <div className={css.emptyState}>
            <div className={css.emptyIcon} aria-hidden="true">
              <IconSearchOutlineRegular size={20} />
            </div>
            <div className={css.emptyTitle}>{t('mediaLibrary.empty.noMatch')}</div>
            <div className={css.emptyDesc}>{t('mediaLibrary.empty.noMatchHint')}</div>
            <button type="button" className={css.button} onClick={resetAllFilters}>
              {t('mediaLibrary.resetFilters')}
            </button>
          </div>
        )
      }
      if (isSharedMode) {
        return (
          <div className={css.emptyState}>
            <div className={css.emptyIcon} aria-hidden="true">
              <IconFolderCloseRegular size={20} />
            </div>
            <div className={css.emptyTitle}>{t('mediaLibrary.empty.sharedFolder')}</div>
          </div>
        )
      }
      if (isFavoritesView) {
        return (
          <div className={css.emptyState}>
            <div className={css.emptyIcon} aria-hidden="true">
              <StarGlyph filled={false} size={20} />
            </div>
            <div className={css.emptyTitle}>{t('mediaLibrary.empty.favorites')}</div>
            <div className={css.emptyDesc}>{t('mediaLibrary.empty.favoritesHint')}</div>
            {uploadEmptyButton}
          </div>
        )
      }
      if (props.view === 'outputs') {
        return (
          <div className={css.emptyState}>
            <div className={css.emptyIcon} aria-hidden="true">
              <IconSparkleRegular size={20} />
            </div>
            <div className={css.emptyTitle}>{t('mediaLibrary.empty.outputs')}</div>
            <div className={css.emptyDesc}>{t('mediaLibrary.empty.outputsHint')}</div>
          </div>
        )
      }
      return (
        <div className={css.emptyState}>
          <div className={css.emptyIcon} aria-hidden="true">
            <IconImageOutlineRegular size={20} />
          </div>
          <div className={css.emptyTitle}>{t('mediaLibrary.empty')}</div>
          <div className={css.emptyDesc}>{t('mediaLibrary.empty.hint')}</div>
          {uploadEmptyButton}
        </div>
      )
    }
    return (
      <div ref={galleryRef} className={css.groups}>
        {props.sharedFolders !== undefined && props.sharedFolders.length > 0 && (
          <section className={css.group}>
            <div className={css.grid}>
              {props.sharedFolders.map(folder => (
                <button
                  key={folder.relativePath}
                  type="button"
                  className={css.folderCard}
                  onClick={() => {
                    if (props.activeSharedSourceId !== undefined) {
                      props.onSelectSharedSource(props.activeSharedSourceId, folder.relativePath)
                    }
                  }}
                >
                  <IconFolderCloseRegular size={24} className={css.folderIcon} />
                  <span className={css.folderName}>{folder.name}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {groups.map(group => (
          <section key={group.key} className={css.group}>
            {group.labelKey !== undefined && (
              <h2 className={css.groupHeading}>{t(group.labelKey)}</h2>
            )}
            {layoutMode === 'masonry' ? (
              <div className={css.masonry}>
                {distributeMasonryColumns(group.items, masonryCols, measuredRatios).map((column, colIdx) => (
                  <div key={colIdx} className={css.masonryCol}>
                    {column.map(({ asset, aspect }) => galleryCard(asset, 'masonry', aspect))}
                  </div>
                ))}
              </div>
            ) : (
              <div className={css.grid}>
                {group.items.map(asset => galleryCard(asset, 'grid'))}
              </div>
            )}
          </section>
        ))}
      </div>
    )
  }

  return (
    <div
      ref={pageRef}
      className={css.page}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div ref={containerRef} className={css.container}>
        <header className={css.header}>
          <div className={css.titleGroup}>
            <h1 className={css.title}>{t('mediaLibrary.title')}</h1>
            {(!props.loading || items.length > 0) && (
              <span className={css.totalBadge}>{`${items.length} ${t('mediaLibrary.countSuffix')}`}</span>
            )}
          </div>

          <div className={css.headerActions}>
            <div className={clsx(css.searchWrap, props.search.length > 0 && css.searchHasValue)}>
              <IconSearchOutlineRegular size={14} className={css.searchIcon} />
              <input
                ref={searchInputRef}
                type="search"
                className={css.searchInput}
                placeholder={t('mediaLibrary.searchPlaceholder')}
                value={props.search}
                onChange={(e) => { props.onSearchChange(e.target.value) }}
              />
              <span className={css.searchShortcutHint} aria-hidden="true">/</span>
              {props.search.length > 0 && (
                <Tooltip label={t('mediaLibrary.clearSearch')} side="bottom" portal>
                  <button
                    type="button"
                    className={css.searchClear}
                    aria-label={t('mediaLibrary.clearSearch')}
                    onClick={() => { props.onSearchChange('') }}
                  >
                    <IconCloseOutlineRegular size={12} />
                  </button>
                </Tooltip>
              )}
            </div>

            <Tooltip
              label={layoutMode === 'masonry' ? t('mediaLibrary.layout.switchToGrid') : t('mediaLibrary.layout.switchToMasonry')}
              side="bottom"
              portal
            >
              <button
                type="button"
                className={css.iconActionBtn}
                aria-label={layoutMode === 'masonry' ? t('mediaLibrary.layout.switchToGrid') : t('mediaLibrary.layout.switchToMasonry')}
                onClick={() => { setLayoutMode(mode => mode === 'masonry' ? 'grid' : 'masonry') }}
              >
                <LayoutGlyph mode={layoutMode} size={16} />
              </button>
            </Tooltip>

            {!isSharedMode && items.length > 0 && (
              <Tooltip label={selectionActive ? t('mediaLibrary.exitMultiSelect') : t('mediaLibrary.multiSelect')} side="bottom" portal>
                <button
                  type="button"
                  className={clsx(css.iconActionBtn, selectionActive && css.iconActionBtnActive)}
                  aria-label={selectionActive ? t('mediaLibrary.exitMultiSelect') : t('mediaLibrary.multiSelect')}
                  aria-pressed={selectionActive}
                  onClick={props.onToggleMultiSelect}
                >
                  <IconChecklistOutlineRegular size={16} />
                </button>
              </Tooltip>
            )}

            {filterMenuItems.length > 0 && (
              <Menu
                open={filterOpen}
                onClose={closeFilterMenu}
                align="end"
                portal
                dense
                items={filterMenuItems}
                selectedIds={selectedFilterIds}
                onSelect={handleFilterSelect}
                anchor={(
                  <Tooltip label={t('mediaLibrary.filter.title')} side="bottom" portal disabled={filterOpen}>
                    <button
                      type="button"
                      className={clsx(css.iconActionBtn, (filterOpen || hasActiveFilter) && css.iconActionBtnActive)}
                      aria-label={t('mediaLibrary.filter.title')}
                      aria-expanded={filterOpen}
                      aria-haspopup="menu"
                      onClick={() => { setFilterOpen(open => !open) }}
                    >
                      <IconSlidersTwoOutlineRegular size={16} />
                      {hasActiveFilter && <span className={css.filterDot} aria-hidden="true" />}
                    </button>
                  </Tooltip>
                )}
              />
            )}

            {!isSharedMode && (
              <>
                <button
                  type="button"
                  className={css.uploadBtn}
                  disabled={props.uploading === true}
                  aria-label={props.uploading === true
                    ? t('mediaLibrary.uploading')
                    : t('mediaLibrary.upload')}
                  onClick={() => { fileInputRef.current?.click() }}
                >
                  <IconPlusOutlineRegular size={14} />
                  <span className={css.uploadBtnLabel}>
                    {props.uploading === true
                      ? t('mediaLibrary.uploading')
                      : t('mediaLibrary.upload')}
                  </span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  hidden
                  onChange={(e) => {
                    const files = [...(e.target.files ?? [])]
                    if (files.length > 0) props.onUploadFiles(files, isFavoritesView ? { favorite: true, pinnedSubject: true } : undefined)
                    e.target.value = ''
                  }}
                />
              </>
            )}
          </div>
        </header>

        <div className={css.controlsRow}>
          <div className={css.tabsScroll}>
            <nav ref={tabsNavRef} className={css.tabs} aria-label={t('mediaLibrary.title')}>
              {sliderStyle.width > 0 && (
                <div
                  className={css.tabSlider}
                  aria-hidden="true"
                  style={{
                    width: `${sliderStyle.width}px`,
                    transform: `translateX(${sliderStyle.left}px)`,
                  }}
                />
              )}
              {PRIMARY_VIEW_KEYS.map((v) => {
                const active = !isSharedMode && props.activeCollectionId === undefined && props.view === v
                const count = viewCount(props.counts, v)
                return (
                  <button
                    key={v}
                    ref={(node) => { tabButtonRefs.current[v] = node }}
                    type="button"
                    aria-pressed={active}
                    className={clsx(css.tab, active && css.tabActive)}
                    onClick={() => { props.onViewChange(v) }}
                  >
                    <span>{t(`mediaLibrary.nav.${v}`)}</span>
                    {count > 0 && (
                      <span className={css.tabCount} aria-hidden="true">{count}</span>
                    )}
                  </button>
                )
              })}
              {sharedSources.map((src) => {
                const active = props.activeSharedSourceId === src.id
                const tabKey = `shared:${src.id}`
                return (
                  <button
                    key={src.id}
                    ref={(node) => { tabButtonRefs.current[tabKey] = node }}
                    type="button"
                    aria-pressed={active}
                    className={clsx(css.tab, active && css.tabActive)}
                    onClick={() => { props.onSelectSharedSource(src.id, '') }}
                  >
                    {src.label}
                  </button>
                )
              })}
            </nav>
          </div>

          {hasActiveFilter && (
            <div className={css.activeFiltersRow}>
              {props.kindFilter !== 'all' && (
                <button
                  type="button"
                  className={css.filterChip}
                  onClick={() => { props.onKindFilterChange('all') }}
                >
                  <span>{`${t('mediaLibrary.filter.kind')} · ${t(`mediaLibrary.kind.${props.kindFilter}`)}`}</span>
                  <IconCloseOutlineRegular size={11} />
                </button>
              )}
              {props.sort !== 'newest' && (
                <button
                  type="button"
                  className={css.filterChip}
                  onClick={() => { props.onSortChange('newest') }}
                >
                  <span>{`${t('mediaLibrary.filter.sort')} · ${t(SORT_LABEL_KEYS[props.sort])}`}</span>
                  <IconCloseOutlineRegular size={11} />
                </button>
              )}
              {props.roleFilter !== 'all' && (
                <button
                  type="button"
                  className={css.filterChip}
                  onClick={() => { props.onRoleFilterChange('all') }}
                >
                  <span>{`${t('mediaLibrary.detail.role')} · ${t(`mediaLibrary.role.${props.roleFilter}`)}`}</span>
                  <IconCloseOutlineRegular size={11} />
                </button>
              )}
              <button
                type="button"
                className={css.resetFilterBtn}
                onClick={resetAllFilters}
              >
                {t('mediaLibrary.resetFilters')}
              </button>
            </div>
          )}
        </div>

        {activeSharedSourceId !== undefined && sharedSegments.length > 0 && (
          <div className={css.breadcrumbRow}>
            <button
              type="button"
              className={css.breadcrumbBack}
              onClick={() => { props.onSelectSharedSource(activeSharedSourceId, parentSharedPath) }}
            >
              <IconChevronLeftOutlineRegular size={13} />
              <span>{t('mediaLibrary.shared.back')}</span>
            </button>
            <button
              type="button"
              className={css.breadcrumbLink}
              onClick={() => { props.onSelectSharedSource(activeSharedSourceId, '') }}
            >
              {activeSharedSource?.label ?? t('mediaLibrary.nav.shared')}
            </button>
            {sharedSegments.map((seg, idx) => (
              <React.Fragment key={seg.path}>
                <span className={css.breadcrumbSep} aria-hidden="true">/</span>
                {idx === sharedSegments.length - 1 ? (
                  <span className={css.breadcrumbCurrent}>{seg.label}</span>
                ) : (
                  <button
                    type="button"
                    className={css.breadcrumbLink}
                    onClick={() => { props.onSelectSharedSource(activeSharedSourceId, seg.path) }}
                  >
                    {seg.label}
                  </button>
                )}
              </React.Fragment>
            ))}
          </div>
        )}

        {props.cursorExpired === true && (
          <div className={css.cursorExpiredNotice} role="status" aria-live="polite">
            <span>{t('mediaLibrary.cursorExpired')}</span>
            <button type="button" className={css.button} disabled={props.loading} onClick={props.onRefreshExpired}>
              {t('mediaLibrary.refresh')}
            </button>
          </div>
        )}

        {renderLibraryContent()}

        {props.hasMore && (
          <div className={css.loadMoreWrap}>
            <button type="button" className={css.button} onClick={props.onLoadMore}>
              {t('mediaLibrary.loadMore')}
            </button>
          </div>
        )}
      </div>

      {hasSelection && !isSharedMode && (
        <div className={css.batchDock}>
          <div
            ref={batchPillRef}
            className={clsx(css.batchPill, confirmingRemove && css.batchPillConfirming)}
            role="region"
            aria-label={t('mediaLibrary.multiSelect')}
          >
            <span className={css.batchCount}>
              {`${t('mediaLibrary.selectedCount')} ${props.selectedIds.size}`}
            </span>
            {confirmingRemove ? (
              <>
                <span className={css.batchConfirmHint} role="status" aria-live="polite">
                  {t('mediaLibrary.removeConfirmInlineHint')}
                </span>
                <div className={css.batchConfirmActions}>
                  <button
                    ref={batchCancelRemoveBtnRef}
                    type="button"
                    className={css.batchAction}
                    onClick={() => { setConfirmingSelection(null) }}
                  >
                    {t('mediaLibrary.cancel')}
                  </button>
                  <button
                    type="button"
                    className={clsx(css.batchAction, css.batchActionDangerSolid)}
                    onClick={() => {
                      const removing = [...props.selectedIds]
                      setConfirmingSelection(null)
                      props.onRemoveAssets(removing)
                      if (detailAsset !== undefined && removing.includes(detailAsset.id)) {
                        props.onOpenDetail(undefined)
                      }
                    }}
                  >
                    {t('mediaLibrary.removeConfirmAction')}
                  </button>
                </div>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className={css.batchAction}
                  onClick={() => { props.onDownloadZip([...props.selectedIds]) }}
                >
                  <IconDownloadOutlineRegular size={14} />
                  <span>{t('mediaLibrary.downloadZip')}</span>
                </button>
                <button
                  ref={batchRemoveBtnRef}
                  type="button"
                  className={clsx(css.batchAction, css.batchActionDanger)}
                  onClick={() => { setConfirmingSelection(props.selectedIds) }}
                >
                  <IconTrashOutlineRegular size={14} />
                  <span>{t('mediaLibrary.remove')}</span>
                </button>
                <Tooltip label={t('mediaLibrary.clearSelection')} side="top" portal>
                  <button
                    type="button"
                    className={css.batchAction}
                    aria-label={t('mediaLibrary.clearSelection')}
                    onClick={handleClearSelection}
                  >
                    <IconCloseOutlineRegular size={14} />
                  </button>
                </Tooltip>
              </>
            )}
          </div>
        </div>
      )}

      <LibraryComposerIsland
        composerRef={composerRef}
        galleryRef={galleryRef}
        scrollContainerRef={pageRef}
        hidden={hasSelection && !isSharedMode}
        externalDraggingFiles={draggingFiles}
        backdropVersion={layoutSig}
        darkTheme={props.darkTheme === true}
        t={t}
        onSubmit={props.onComposerSubmit}
      />

      {draggingFiles && (
        <div className={css.dropOverlay} aria-hidden="true">
          <div className={css.dropCard}>{t('mediaLibrary.dropHint')}</div>
        </div>
      )}

      {detailAsset !== undefined && (
        <MediaAssetLightbox
          asset={detailAsset}
          items={items}
          detailIndex={detailIndex}
          t={t}
          getCardElement={getCardElement}
          onClose={closeDetail}
          onNavigate={navigateDetail}
          onToggleFavorite={props.onToggleFavorite}
          onUpdateAsset={props.onUpdateAsset}
          onRemoveAsset={removeDetailAsset}
          onUseAsset={handleUseLightboxAsset}
          onImportAsset={props.onImportAsset}
        />
      )}
    </div>
  )
}
