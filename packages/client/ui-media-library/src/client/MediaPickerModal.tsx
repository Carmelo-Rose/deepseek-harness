/**
 * Reusable modal asset picker opened via `ctx.mediaLibrary.openPicker(...)`,
 * Studio slots, or contextual sidebar library activation inside conversations.
 * @module @deepseek-ai/dsh-client-ui-media-library/src/client/MediaPickerModal
 */

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import {
  IconCloseOutlineRegular,
  IconFullscreenOutlineRegular,
  IconSearchOutlineRegular,
  Modal,
  Tooltip,
  useVideoPoster,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  MediaAssetId,
  MediaAssetKind,
  MediaAssetRecord,
  MediaLibraryView,
} from '@deepseek-ai/dsh-media-library/types'
import { AssetCard } from './AssetCard.tsx'
import type { MediaLibraryMessageKey } from './locales/index.ts'
import css from './MediaLibrary.module.css'
import { mediaAssetContentUrl } from './upload.ts'

const PICKER_VIEWS: readonly MediaLibraryView[] = ['all', 'favorites', 'uploads', 'outputs']
const MemoizedPickerAssetCard = React.memo(AssetCard)

function PickerVideoPoster({ asset }: { readonly asset: MediaAssetRecord }): React.ReactElement {
  const poster = useVideoPoster(mediaAssetContentUrl(asset, 'thumb'))
  return <img ref={poster.ref} src={poster.src} alt="" draggable={false} />
}

/** Pure props for `MediaPickerModal`. */
export interface MediaPickerModalProps {
  readonly open: boolean
  readonly title?: string | undefined
  readonly confirmLabel?: string | undefined
  readonly multiple: boolean
  readonly items: readonly MediaAssetRecord[]
  readonly selectedIds: ReadonlySet<MediaAssetId>
  readonly selectedAssets?: readonly MediaAssetRecord[] | undefined
  readonly kindCounts?: Readonly<Partial<Record<MediaAssetKind | 'all', number>>> | undefined
  readonly search: string
  readonly loading: boolean
  readonly view?: MediaLibraryView | undefined
  readonly kindFilter?: MediaAssetKind | 'all' | undefined
  readonly allowedKinds?: readonly MediaAssetKind[] | undefined
  readonly uploading?: boolean | undefined
  readonly submitting?: boolean | undefined
  readonly t: (key: MediaLibraryMessageKey) => string
  readonly onSearchChange: (value: string) => void
  readonly onToggleSelect: (asset: MediaAssetRecord) => void
  readonly onConfirm: () => void
  readonly onCancel: () => void
  readonly onViewChange?: ((view: MediaLibraryView) => void) | undefined
  readonly onKindFilterChange?: ((kind: MediaAssetKind | 'all') => void) | undefined
  readonly onToggleFavorite?: ((asset: MediaAssetRecord) => void) | undefined
  readonly onUploadFiles?: ((files: readonly File[]) => void) | undefined
  readonly onOpenFullPage?: (() => void) | undefined
  readonly onClearSelection?: (() => void) | undefined
}

function UploadGlyph(): React.ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false">
      <path d="M8 10.8V2.8M8 2.8L4.8 6M8 2.8L11.2 6" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2.6 11.2v1.6a1.2 1.2 0 001.2 1.2h8.4a1.2 1.2 0 001.2-1.2v-1.6" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    </svg>
  )
}

function CollapseGlyph(): React.ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false">
      <path d="M13.6 6.2H9.8V2.4M9.8 6.2l4-4M2.4 9.8h3.8v3.8M6.2 9.8l-4 4" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Modal picker dialog for selecting one or more media library assets. */
export function MediaPickerModal(props: MediaPickerModalProps): React.ReactElement | null {
  const {
    t,
    items,
    view = 'all',
    kindFilter = 'all',
    allowedKinds,
    uploading = false,
    submitting = false,
  } = props
  const uploadInputRef = useRef<HTMLInputElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const tabsRef = useRef<HTMLDivElement | null>(null)
  const tabButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({})

  const [expanded, setExpanded] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [tabSlider, setTabSlider] = useState<{ left: number; width: number }>({ left: 0, width: 0 })

  const heading = props.title ?? t('mediaLibrary.title')
  const confirmBaseLabel = props.confirmLabel ?? t('mediaLibrary.confirmSelect')
  const kindChoices: readonly (MediaAssetKind | 'all')[] = allowedKinds === undefined || allowedKinds.length === 0
    ? ['all', 'image', 'video']
    : ['all', ...allowedKinds]

  useEffect(() => {
    if (!props.open) {
      setExpanded(false)
      setSearchOpen(false)
    }
  }, [props.open])

  useEffect(() => {
    if (props.search.length > 0) setSearchOpen(true)
  }, [props.search])

  const syncTabSlider = useCallback(() => {
    const activeButton = tabButtonRefs.current[view]
    if (activeButton === null || activeButton === undefined) return
    setTabSlider({ left: activeButton.offsetLeft, width: activeButton.offsetWidth })
  }, [view])

  useLayoutEffect(() => {
    if (props.open && props.onViewChange !== undefined) syncTabSlider()
  }, [props.open, props.onViewChange, syncTabSlider])

  useEffect(() => {
    const el = tabsRef.current
    if (!props.open || el === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => { syncTabSlider() })
    observer.observe(el)
    return () => { observer.disconnect() }
  }, [props.open, syncTabSlider])

  const selectedThumbs = (props.selectedAssets ?? items.filter(asset => props.selectedIds.has(asset.id))).slice(0, 4)
  const showSearchInput = searchOpen || props.search.length > 0

  return (
    <Modal
      headless
      open={props.open}
      backdropBlur={false}
      onClose={props.onCancel}
      title={heading}
      className={clsx(css.pickerModal, expanded && css.pickerModalExpanded)}
    >
      <div className={css.pickerHeader}>
        <div className={css.pickerHeaderLeft}>
          <h2 className={css.pickerTitle}>{heading}</h2>
          {props.onViewChange !== undefined && (
            <>
              <span className={css.pickerVDivider} aria-hidden="true" />
              <div ref={tabsRef} className={css.pickerTabs} role="tablist" aria-label={heading}>
                <span
                  className={css.pickerTabSlider}
                  aria-hidden="true"
                  style={{
                    width: `${tabSlider.width}px`,
                    transform: `translateX(${tabSlider.left}px)`,
                    opacity: tabSlider.width > 0 ? 1 : 0,
                  }}
                />
                {PICKER_VIEWS.map((candidate) => {
                  const active = view === candidate
                  return (
                    <button
                      key={candidate}
                      ref={(node) => { tabButtonRefs.current[candidate] = node }}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={clsx(css.pickerTab, active && css.pickerTabActive)}
                      onClick={() => { props.onViewChange?.(candidate) }}
                    >
                      {t(`mediaLibrary.nav.${candidate}`)}
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </div>

        <div className={css.pickerHeaderRight}>
          <div className={clsx(css.pickerSearchBox, showSearchInput && css.pickerSearchBoxOpen)}>
            <button
              type="button"
              className={css.pickerSearchIconBtn}
              aria-label={t('mediaLibrary.searchPlaceholder')}
              onClick={() => {
                setSearchOpen(true)
                requestAnimationFrame(() => { searchInputRef.current?.focus() })
              }}
            >
              <IconSearchOutlineRegular size={14} />
            </button>
            {showSearchInput && (
              <>
                <input
                  ref={searchInputRef}
                  type="search"
                  className={css.pickerSearchInput}
                  placeholder={t('mediaLibrary.searchPlaceholder')}
                  value={props.search}
                  onChange={(e) => { props.onSearchChange(e.target.value) }}
                  onBlur={() => {
                    if (props.search.trim().length === 0) setSearchOpen(false)
                  }}
                />
                {props.search.length > 0 && (
                  <button
                    type="button"
                    className={css.searchClear}
                    aria-label={t('mediaLibrary.clearSearch')}
                    onMouseDown={(e) => { e.preventDefault() }}
                    onClick={() => {
                      props.onSearchChange('')
                      searchInputRef.current?.focus()
                    }}
                  >
                    <IconCloseOutlineRegular size={11} />
                  </button>
                )}
              </>
            )}
          </div>

          {props.onUploadFiles !== undefined && (
            <>
              <input
                ref={uploadInputRef}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])]
                  if (files.length > 0) props.onUploadFiles?.(files)
                  e.target.value = ''
                }}
              />
              <Tooltip label={uploading ? t('mediaLibrary.uploading') : t('mediaLibrary.upload')} side="bottom" portal>
                <button
                  type="button"
                  className={css.pickerIconBtn}
                  disabled={uploading}
                  aria-label={uploading ? t('mediaLibrary.uploading') : t('mediaLibrary.upload')}
                  onClick={() => { uploadInputRef.current?.click() }}
                >
                  <UploadGlyph />
                </button>
              </Tooltip>
            </>
          )}

          <Tooltip label={expanded ? t('mediaLibrary.picker.restore') : t('mediaLibrary.picker.expand')} side="bottom" portal>
            <button
              type="button"
              className={css.pickerIconBtn}
              aria-label={expanded ? t('mediaLibrary.picker.restore') : t('mediaLibrary.picker.expand')}
              aria-pressed={expanded}
              onClick={() => { setExpanded(prev => !prev) }}
            >
              {expanded ? <CollapseGlyph /> : <IconFullscreenOutlineRegular size={14} />}
            </button>
          </Tooltip>

          <button
            type="button"
            className={css.pickerIconBtn}
            aria-label={t('mediaLibrary.cancel')}
            onClick={props.onCancel}
          >
            <IconCloseOutlineRegular size={14} />
          </button>
        </div>
      </div>

      {props.onKindFilterChange !== undefined && kindChoices.length > 2 && (
        <div className={css.pickerFilterStrip}>
          <div className={css.pickerFilterLinks} role="group" aria-label={t('mediaLibrary.filter.kind')}>
            {kindChoices.map((candidate) => {
              const active = kindFilter === candidate
              const label = candidate === 'all'
                ? t('mediaLibrary.picker.allKinds')
                : t(`mediaLibrary.kind.${candidate}`)
              const count = props.kindCounts?.[candidate]
              return (
                <button
                  key={candidate}
                  type="button"
                  aria-pressed={active}
                  className={clsx(css.pickerFilterLink, active && css.pickerFilterLinkActive)}
                  onClick={() => { props.onKindFilterChange?.(candidate) }}
                >
                  <span>{label}</span>
                  {count !== undefined && <span className={css.pickerFilterCount}>{count}</span>}
                </button>
              )
            })}
          </div>
          {props.multiple && <span className={css.pickerHint}>{t('mediaLibrary.picker.multiHint')}</span>}
        </div>
      )}

      <div className={css.pickerGridWrap}>
        {props.loading && items.length === 0 ? (
          <div className={css.empty}>{t('mediaLibrary.loading')}</div>
        ) : items.length === 0 ? (
          <div className={css.empty}>{t('mediaLibrary.empty')}</div>
        ) : (
          <div className={css.pickerGrid}>
            {items.map(asset => (
              <MemoizedPickerAssetCard
                key={`${asset.sourceId}:${asset.id}`}
                asset={asset}
                fit="cover"
                selected={props.selectedIds.has(asset.id)}
                selectionMode={false}
                t={t}
                onSelect={props.onToggleSelect}
                onToggleSelect={props.onToggleSelect}
                {...props.onToggleFavorite === undefined ? {} : { onToggleFavorite: props.onToggleFavorite }}
              />
            ))}
          </div>
        )}
      </div>

      <div className={css.pickerFooter}>
        <div className={css.pickerFooterLeft}>
          {props.selectedIds.size === 0 ? (
            <span className={css.pickerFooterMuted}>{t('mediaLibrary.picker.emptySelectionHint')}</span>
          ) : (
            <>
              {selectedThumbs.length > 0 && (
                <div className={css.pickerMiniStack} aria-hidden="true">
                  {selectedThumbs.map((asset) => {
                    const thumbUrl = mediaAssetContentUrl(asset, 'thumb')
                    if (asset.kind === 'video' && asset.storage.kind !== 'video-remake-gateway') {
                      return <PickerVideoPoster key={asset.id} asset={asset} />
                    }
                    return asset.storage.kind === 'video-remake-gateway' ? (
                      <video key={asset.id} src={thumbUrl} muted playsInline preload="none" />
                    ) : <img key={asset.id} src={thumbUrl} alt="" draggable={false} />
                  })}
                </div>
              )}
              <span className={css.batchCount}>
                {`${t('mediaLibrary.selectedCount')} ${props.selectedIds.size} ${t('mediaLibrary.countSuffix')}`}
              </span>
              {props.onClearSelection !== undefined && (
                <button
                  type="button"
                  className={css.pickerTextBtn}
                  onClick={props.onClearSelection}
                >
                  {t('mediaLibrary.picker.clear')}
                </button>
              )}
            </>
          )}
        </div>
        <button
          type="button"
          aria-label={confirmBaseLabel}
          className={clsx(css.button, css.buttonPrimary, css.pickerConfirmBtn)}
          disabled={props.selectedIds.size === 0 || submitting}
          onClick={props.onConfirm}
        >
          <span>{confirmBaseLabel}</span>
          {props.selectedIds.size > 0 && (
            <span className={css.pickerConfirmCount} aria-hidden="true">{props.selectedIds.size}</span>
          )}
        </button>
      </div>
    </Modal>
  )
}
