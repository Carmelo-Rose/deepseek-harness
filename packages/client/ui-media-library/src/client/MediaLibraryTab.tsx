/**
 * Compact dockable right-sidebar tab for inserting or dragging media assets
 * into the active conversation or video-remake slots.
 * @module @deepseek-ai/dsh-client-ui-media-library/src/client/MediaLibraryTab
 */

import React from 'react'
import clsx from 'clsx'
import {
  IconCloseOutlineRegular,
  IconPlusOutlineRegular,
  IconSearchOutlineRegular,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { MediaAssetRecord, MediaLibraryView } from '@deepseek-ai/dsh-media-library/types'
import { AssetCard } from './AssetCard.tsx'
import type { MediaLibraryMessageKey } from './locales/index.ts'
import css from './MediaLibrary.module.css'

/** Pure props for `MediaLibraryTab`. */
export interface MediaLibraryTabProps {
  readonly view: MediaLibraryView
  readonly search: string
  readonly items: readonly MediaAssetRecord[]
  readonly loading: boolean
  readonly remakeMode?: 'product' | 'both' | null
  readonly t: (key: MediaLibraryMessageKey) => string
  readonly onViewChange: (view: MediaLibraryView) => void
  readonly onSearchChange: (value: string) => void
  readonly onUploadFiles: (files: readonly File[]) => void
  readonly onOpenFullPage: () => void
  readonly onInsert: (asset: MediaAssetRecord, targetSlot?: 'source' | 'product' | 'person') => void
  readonly onToggleFavorite: (asset: MediaAssetRecord) => void
}

/** Dockable right-sidebar Media Library tab. */
export function MediaLibraryTab(props: MediaLibraryTabProps): React.ReactElement {
  const { t, items } = props
  const fileInputRef = React.useRef<HTMLInputElement | null>(null)

  return (
    <div className={css.tabRoot}>
      <div className={css.compactHeader}>
        <div className={css.tabs}>
          {(['all', 'favorites'] as const).map(v => (
            <button
              key={v}
              type="button"
              aria-pressed={props.view === v}
              className={clsx(css.tab, props.view === v && css.tabActive)}
              onClick={() => { props.onViewChange(v) }}
            >
              {t(`mediaLibrary.nav.${v}`)}
            </button>
          ))}
        </div>
        <button type="button" className={css.iconBtn} onClick={props.onOpenFullPage}>
          {t('mediaLibrary.openFullPage')}
        </button>
      </div>
      <div className={css.compactSearchRow}>
        <div className={css.searchWrap}>
          <IconSearchOutlineRegular size={14} className={css.searchIcon} />
          <input
            type="search"
            className={css.searchInput}
            placeholder={t('mediaLibrary.searchPlaceholder')}
            value={props.search}
            onChange={(e) => { props.onSearchChange(e.target.value) }}
          />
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
        <button
          type="button"
          className={css.filterBtn}
          aria-label={t('mediaLibrary.upload')}
          onClick={() => { fileInputRef.current?.click() }}
        >
          <IconPlusOutlineRegular size={15} />
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])]
            if (files.length > 0) props.onUploadFiles(files)
            e.target.value = ''
          }}
        />
      </div>

      <div className={css.compactGridWrap}>
        {props.loading && items.length === 0 ? (
          <div className={css.empty}>{t('mediaLibrary.loading')}</div>
        ) : items.length === 0 ? (
          <div className={css.empty}>{t('mediaLibrary.empty')}</div>
        ) : (
          <div className={css.gridCompact}>
            {items.map(asset => (
              <AssetCard
                key={`${asset.sourceId}:${asset.id}`}
                asset={asset}
                fit="cover"
                compact
                remakeMode={props.remakeMode}
                t={t}
                onToggleFavorite={props.onToggleFavorite}
                onUse={props.onInsert}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
