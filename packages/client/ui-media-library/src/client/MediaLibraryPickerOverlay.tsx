/**
 * Connected `shell.overlay` host for the unified modal Media Library picker.
 * Renders `MediaPickerModal` whenever `ctx.mediaLibrary.openPicker(...)` or a
 * contextual sidebar activation opens the Library over an active screen.
 * @module @deepseek-ai/dsh-client-ui-media-library/src/client/MediaLibraryPickerOverlay
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  MediaAssetId,
  MediaAssetKind,
  MediaAssetOrigin,
  MediaAssetRecord,
  MediaLibraryView,
} from '@deepseek-ai/dsh-media-library/types'
import { MediaPickerModal } from './MediaPickerModal.tsx'
import type { MediaPickerOptions } from './service.ts'

const UPLOAD_ORIGINS: ReadonlySet<MediaAssetOrigin> = new Set([
  'manual-upload',
  'shared-import',
  'chat-upload',
  'video-input',
])

const OUTPUT_ORIGINS: ReadonlySet<MediaAssetOrigin> = new Set([
  'image2-output',
  'image2-split',
  'tool-image-output',
  'video-output',
  'tool-video-output',
  'video-remake-delivery',
])

/** Active modal picker request managed by the plugin host. */
export interface ActivePickerRequest {
  readonly id: number
  readonly options: MediaPickerOptions
  readonly settle: (selection: readonly MediaAssetRecord[] | undefined) => void
}

/** Injected overlay actions for {@link MediaLibraryPickerOverlay}. */
export interface MediaLibraryPickerOverlayFace {
  readonly toggleFavorite: (asset: MediaAssetRecord) => Promise<void>
  readonly uploadFiles: (files: readonly File[]) => Promise<void>
  readonly openFullPage: () => void
  readonly hooks: {
    readonly request: ObservableSnapshot<ActivePickerRequest | null>
    readonly assets: ObservableSnapshot<readonly MediaAssetRecord[]>
  }
}

/** Props composed for the `media-library.picker` `shell.overlay` slot entry. */
export type MediaLibraryPickerOverlayProps = PropsRuntime<'shell.overlay'>
  & PropsLocale<'media-library'>
  & InjectFace<MediaLibraryPickerOverlayFace>

function matchesSearch(asset: MediaAssetRecord, normalized: string): boolean {
  if (normalized.length === 0) return true
  if (asset.name.toLowerCase().includes(normalized)) return true
  if (asset.note !== undefined && asset.note.toLowerCase().includes(normalized)) return true
  return asset.tags.some(tag => tag.toLowerCase().includes(normalized))
}

function matchesView(asset: MediaAssetRecord, view: MediaLibraryView): boolean {
  switch (view) {
    case 'all': return true
    case 'favorites':
    case 'subjects': return asset.favorite || asset.pinnedSubject
    case 'uploads': return UPLOAD_ORIGINS.has(asset.origin)
    case 'outputs': return OUTPUT_ORIGINS.has(asset.origin)
  }
}

/** Connected `shell.overlay` modal picker rendering {@link MediaPickerModal}. */
export function MediaLibraryPickerOverlay({
  useRequest,
  useAssets,
  toggleFavorite,
  uploadFiles,
  openFullPage,
  t,
}: MediaLibraryPickerOverlayProps): React.ReactElement | null {
  const request = useRequest(value => value)
  const assets = useAssets(value => value)

  const [view, setView] = useState<MediaLibraryView>('all')
  const [kindFilter, setKindFilter] = useState<MediaAssetKind | 'all'>('all')
  const [search, setSearch] = useState('')
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<MediaAssetId>>(() => new Set())
  const [uploading, setUploading] = useState(false)

  useEffect(() => {
    if (request === null) return
    setView(request.options.initialView ?? 'all')
    setKindFilter(request.options.initialKind ?? 'all')
    setSearch('')
    setSelectedIds(new Set())
    setUploading(false)
  }, [request?.id, request])

  const allowedKinds = request?.options.kinds
  const multiple = request?.options.multiple !== false
  const maxSelect = request?.options.maxSelect
  const allowSharedReadonly = request?.options.allowSharedReadonly !== false
  const preferredRoles = request?.options.preferredRoles

  const { filteredItems, kindCounts } = useMemo(() => {
    if (request === null) {
      return {
        filteredItems: [] as readonly MediaAssetRecord[],
        kindCounts: { all: 0, image: 0, video: 0 } as const,
      }
    }
    const allowedSet = allowedKinds !== undefined && allowedKinds.length > 0 ? new Set(allowedKinds) : undefined
    const preferredSet = preferredRoles !== undefined && preferredRoles.length > 0 ? new Set(preferredRoles) : undefined
    const normalized = search.trim().toLowerCase()

    const baseVisible = assets.filter((asset) => {
      if (!allowSharedReadonly && asset.scope === 'shared-readonly') return false
      if (allowedSet !== undefined && !allowedSet.has(asset.kind)) return false
      if (!matchesView(asset, view)) return false
      return matchesSearch(asset, normalized)
    })

    let images = 0
    let videos = 0
    for (const asset of baseVisible) {
      if (asset.kind === 'image') images += 1
      else if (asset.kind === 'video') videos += 1
    }

    const visible = kindFilter === 'all'
      ? baseVisible
      : baseVisible.filter(asset => asset.kind === kindFilter)

    const sorted = [...visible].sort((a, b) => {
      if (view === 'favorites') {
        const aFav = a.favorite || a.pinnedSubject ? 1 : 0
        const bFav = b.favorite || b.pinnedSubject ? 1 : 0
        if (aFav !== bFav) return bFav - aFav
      }
      if (preferredSet !== undefined) {
        const aPref = preferredSet.has(a.role) ? 1 : 0
        const bPref = preferredSet.has(b.role) ? 1 : 0
        if (aPref !== bPref) return bPref - aPref
      }
      return b.createdAt - a.createdAt || a.id.localeCompare(b.id)
    })

    return {
      filteredItems: sorted,
      kindCounts: { all: baseVisible.length, image: images, video: videos } as const,
    }
  }, [allowSharedReadonly, allowedKinds, assets, kindFilter, preferredRoles, request, search, view])

  const selectedAssets = useMemo(
    () => assets.filter(asset => selectedIds.has(asset.id)),
    [assets, selectedIds],
  )

  const handleToggleSelect = useCallback((asset: MediaAssetRecord): void => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(asset.id)) {
        next.delete(asset.id)
        return next
      }
      if (!multiple) {
        next.clear()
        next.add(asset.id)
        return next
      }
      if (maxSelect !== undefined && next.size >= maxSelect) {
        return prev
      }
      next.add(asset.id)
      return next
    })
  }, [maxSelect, multiple])

  const handleToggleFavorite = useCallback((asset: MediaAssetRecord): void => {
    void toggleFavorite(asset)
  }, [toggleFavorite])

  const handleUploadFiles = useCallback((files: readonly File[]): void => {
    setUploading(true)
    void uploadFiles(files).finally(() => {
      setUploading(false)
    })
  }, [uploadFiles])

  const handleClearSelection = useCallback((): void => {
    setSelectedIds(new Set())
  }, [])

  const handleConfirm = useCallback((): void => {
    request?.settle(selectedAssets)
  }, [request, selectedAssets])

  const handleCancel = useCallback((): void => {
    request?.settle(undefined)
  }, [request])

  const handleOpenFullPage = useCallback((): void => {
    if (request === null) return
    const customFullPage = request.options.onOpenFullPage
    request.settle(undefined)
    if (customFullPage !== undefined) customFullPage()
    else openFullPage()
  }, [openFullPage, request])

  if (request === null) return null

  return (
    <MediaPickerModal
      open
      title={request.options.title}
      confirmLabel={request.options.confirmLabel}
      multiple={multiple}
      items={filteredItems}
      selectedIds={selectedIds}
      selectedAssets={selectedAssets}
      kindCounts={kindCounts}
      search={search}
      loading={false}
      view={view}
      kindFilter={kindFilter}
      allowedKinds={allowedKinds}
      uploading={uploading}
      t={t}
      onSearchChange={setSearch}
      onViewChange={setView}
      onKindFilterChange={setKindFilter}
      onToggleSelect={handleToggleSelect}
      onToggleFavorite={handleToggleFavorite}
      onUploadFiles={handleUploadFiles}
      onClearSelection={handleClearSelection}
      onOpenFullPage={request.options.showOpenFullPage ? handleOpenFullPage : undefined}
      onConfirm={handleConfirm}
      onCancel={handleCancel}
    />
  )
}
