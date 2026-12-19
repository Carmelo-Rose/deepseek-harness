import {
  useCallback, useEffect, useId, useMemo, useRef, useState,
  type CSSProperties, type Dispatch, type ReactNode, type SetStateAction,
} from 'react'
import { createPortal } from 'react-dom'
import { zipSync } from 'fflate/browser'
import {
  Button, IconCloseOutlineRegular, IconDownloadOutlineRegular, IconLayersOutlineRegular,
  IconPanelLeftOutlineRegular, IconPaperclipOutlineRegular, IconRefreshOutlineRegular, Menu,
  useNearViewport, type MenuEntry, Modal,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { downloadImage, extensionOf, imageForArchive } from './download-image.ts'
import { Image2Lightbox } from './Image2Lightbox.tsx'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Image2JobSlot, Image2ModelSelection } from '@deepseek-ai/dsh-image2-mode/types'
import {
  claimGallerySelectionDock,
  clearGallerySelection,
  continueGallerySelection,
  gallerySelectionCanContinue,
  listGallerySelection,
  setGallerySelection,
  subscribeGallerySelection,
  unregisterGallerySelectionOwner,
  type GallerySelectionItem,
} from './gallery-selection.ts'
import type { GeneratedImage, GenerateImageGallery } from './meta.ts'
import { useImage2SplitFlow, type Image2SplitVerbs } from './Image2SplitFlow.tsx'
import type { SplitImage2Layers } from './Image2Layers.tsx'
import { IMAGE2_DEFAULT_MODEL, image2RatioShape } from './constants.ts'
import { image2ModelLabel } from './models.ts'
import { logUiAction, type UiActionRecorder } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import type { GenerateImageFace } from './slots.ts'
import css from './GenerateImageRow.module.css'

/**
 * Drop local keys that the global map used to carry and no longer does (clear /
 * unregister). Keep keys that were never published yet so a sibling gallery's
 * selection notify cannot wipe an in-flight local click before its effect runs.
 */
function retainAvailableSelectionKeys(
  current: ReadonlySet<string>,
  available: ReadonlySet<string>,
  previouslyAvailable: ReadonlySet<string>,
): ReadonlySet<string> {
  let changed = false
  const next = new Set<string>()
  for (const key of current) {
    if (available.has(key) || !previouslyAvailable.has(key)) next.add(key)
    else changed = true
  }
  return changed ? next : current
}

function useToggleSelectionKey(
  setLocalKeys: Dispatch<SetStateAction<ReadonlySet<string>>>,
): (key: string, next: boolean) => void {
  return useCallback((key: string, next: boolean): void => {
    setLocalKeys((prev) => {
      const copy = new Set(prev)
      if (next) copy.add(key)
      else copy.delete(key)
      return copy
    })
  }, [setLocalKeys])
}

/** Localized label for one failure's `errorSource`. */
function failureSourceLabel(source: 'vendor' | 'local', t: TranslateNS<'image2'>): string {
  return t(source === 'vendor' ? 'failure.source.vendor' : 'failure.source.local')
}

/** Expand/collapse control for a failure's raw vendor detail text. */
function FailureDetailToggle({ detail, t }: { detail: string; t: TranslateNS<'image2'> }) {
  const [expanded, setExpanded] = useState(false)
  return (
    <>
      <button
        type="button"
        className={css.failureDetailToggle}
        aria-expanded={expanded}
        onClick={() => { setExpanded(current => !current) }}
      >
        {t(expanded ? 'failure.detail.hide' : 'failure.detail.show')}
      </button>
      {expanded && <pre className={css.failureDetailText}>{detail}</pre>}
    </>
  )
}

/** One failure's source tag and, when the vendor left one, its raw-text disclosure. */
function FailureExtras({ errorSource, errorDetail, t }: {
  errorSource?: Image2JobSlot['errorSource']
  errorDetail?: string | undefined
  t: TranslateNS<'image2'>
}) {
  if (errorSource !== 'vendor' && errorSource !== 'local') return null
  return (
    <>
      <span className={css.failureSourceTag} data-source={errorSource}>
        {failureSourceLabel(errorSource, t)}
      </span>
      {errorDetail !== undefined && <FailureDetailToggle detail={errorDetail} t={t} />}
    </>
  )
}

/** Stable download filename for one gallery image. */
function filenameOf(image: GeneratedImage, index: number, t: TranslateNS<'image2'>): string {
  return image.name ?? `${t('gallery.image')}-${String(index + 1)}.${extensionOf(image.mediaType)}`
}

/**
 * Height:width ratio past which an image is read as long-form (a marketing
 * detail page rather than a picture): cropping one to a tile hides the whole
 * point of it, so long-form tiles scroll their full length instead.
 */
const LONG_FORM_RATIO = 1.9

/**
 * How far outside the viewport a tile starts loading. One screen of lead time
 * keeps ordinary scrolling ahead of the reader without asking a long gallery
 * for every picture at once.
 */
const PRELOAD_MARGIN = '600px'

/** One committed image with the tile's own URL, which opens the lightbox at once. */
interface OpenedImage {
  image: GeneratedImage
  index: number
  src: string
}

/** One lightbox frame: the version on screen, and whether it is full-resolution yet. */
interface LightboxFrame {
  url: string
  original: boolean
}

/** One committed tile: image-first; direct actions on hover/focus or touch. */
function GalleryImage({
  image, index, sourceIndex, loadImage, t, onUseAsReference, onSplit, onRegenerate, allowLongForm = false,
  preserveImageRatio = false, selected = false, selectionActive = false, onSelectedChange, onOpen, onDownload, modelBadge, onSplitLayers,
}: {
  image: GeneratedImage
  /** Position used to open this tile in the lightbox. */
  index: number
  /**
   * Source-image position for the name and download.
   * Absent on a joint run, which keeps `index`.
   */
  sourceIndex?: number | undefined
  loadImage: GenerateImageFace['loadImage']
  t: TranslateNS<'image2'>
  /** Attach this image to the composer as a reference; absent hides the iterate FAB. */
  onUseAsReference?: (image: GeneratedImage) => void
  /** Open the panel-split confirmation for this image; absent hides the action. */
  onSplit?: (image: GeneratedImage) => void
  /** Open the layer split for this committed image. */
  onSplitLayers?: ((image: GeneratedImage) => void) | undefined
  /** Re-run this slot in place on the same prompt; absent hides the action. */
  onRegenerate?: (() => void) | undefined
  /** Long-form results use a scrollable preview. */
  allowLongForm?: boolean
  /** Size the preview to the committed image instead of the job's requested ratio. */
  preserveImageRatio?: boolean
  /** Whether this tile is in the gallery selection. */
  selected?: boolean
  /** True while any feed tile is selected — keeps every checkbox visible. */
  selectionActive?: boolean
  /** Toggle selection; absent hides the select control. */
  onSelectedChange?: (selected: boolean) => void
  /** Open this tile in the gallery-owned lightbox. */
  onOpen: (opened: OpenedImage) => void
  /** Called when the download control is used. */
  onDownload: () => void
  /** `{model} · {quality}` label shown alongside the dimensions; absent hides it. */
  modelBadge?: string | undefined
}) {
  const [src, setSrc] = useState<string | null>(null)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [layerConfirmOpen, setLayerConfirmOpen] = useState(false)
  const [layerOriginal, setLayerOriginal] = useState<string | null>(null)
  const [layerPreviewFailed, setLayerPreviewFailed] = useState(false)
  const { attach, reached } = useNearViewport(PRELOAD_MARGIN)

  useEffect(() => {
    if (!reached) return
    let live = true
    setError(false)
    setSrc(null)
    void loadImage(image, 'display')
      .then((url) => { if (live) setSrc(url) })
      .catch(() => { if (live) setError(true) })
    return () => { live = false }
  }, [attempt, image, loadImage, reached])

  useEffect(() => {
    if (!layerConfirmOpen) {
      setLayerOriginal(null)
      setLayerPreviewFailed(false)
      return
    }
    let live = true
    setLayerOriginal(null)
    setLayerPreviewFailed(false)
    void loadImage(image, 'original').then((url) => {
      if (live) setLayerOriginal(url)
    }, () => {
      if (live) setLayerPreviewFailed(true)
    })
    return () => { live = false }
  }, [image, layerConfirmOpen, loadImage])

  const named = sourceIndex ?? index
  const name = image.name ?? (sourceIndex === undefined
    ? t('gallery.image')
    : t('failure.slot', { index: sourceIndex + 1 }))
  const filename = filenameOf(image, named, t)

  // Saving a picture must hand over the stored image, not the version sized for
  // this tile, so the download resolves its own full-resolution read.
  const download = (): void => {
    onDownload()
    void loadImage(image, 'original').then(url => downloadImage(url, filename, image.mediaType)).catch(() => {
      // A failed read leaves the tile as it is; the durable transcript reports it.
    })
  }
  const longForm = allowLongForm && image.height >= image.width * LONG_FORM_RATIO
  const canIterate = onUseAsReference !== undefined
  const dimensions = t('gallery.dimensions', { width: image.width, height: image.height })

  const openLightbox = (): void => {
    if (src !== null) onOpen({ image, index, src })
  }
  const closeLayerConfirm = useCallback((): void => { setLayerConfirmOpen(false) }, [])
  const confirmLayerSplit = useCallback((): void => {
    if (layerOriginal === null || onSplitLayers === undefined) return
    onSplitLayers(image)
    setLayerConfirmOpen(false)
  }, [image, layerOriginal, onSplitLayers])

  if (error) {
    return (
      <button type="button" className={css.tileError} onClick={() => { setAttempt(attempt + 1) }}>
        {t('gallery.loadFailed')}
      </button>
    )
  }
  let tileBody
  if (longForm) {
    tileBody = (
      <div className={css.tileScroll} tabIndex={0} role="region" aria-label={name}>
        {src === null
          ? <span className={css.tileLoading}>{t('gallery.loading')}</span>
          : (
            <button
              type="button"
              className={css.tileLongOpen}
              data-image2-open="thumbnail"
              onClick={openLightbox}
              aria-label={t('gallery.openNamed', { name })}
            >
              <img
                className={css.tileLongImage}
                src={src}
                alt={name}
                decoding="async"
                onError={() => { setError(true) }}
              />
            </button>
          )}
      </div>
    )
  } else {
    tileBody = (
      <button
        type="button"
        className={css.tileButton}
        data-image2-open="thumbnail"
        disabled={src === null}
        aria-label={t('gallery.openNamed', { name })}
        onClick={openLightbox}
      >
        {src === null
          ? <span className={css.tileLoading}>{t('gallery.loading')}</span>
          : (
            <img
              className={css.tileImage}
              src={src}
              alt={name}
              draggable
              decoding="async"
              onError={() => { setError(true) }}
            />
          )}
      </button>
    )
  }
  let layerPreview
  if (layerOriginal !== null) {
    layerPreview = <img className={css.layerConfirmImage} src={layerOriginal} alt={t('layers.original')} />
  } else {
    layerPreview = (
      <span className={css.layerConfirmStatus} role={layerPreviewFailed ? 'alert' : 'status'}>
        {layerPreviewFailed ? t('layers.previewFailed') : t('layers.loading')}
      </span>
    )
  }
  return (
    <div
      ref={attach}
      className={css.tile}
      data-long={longForm || undefined}
      data-selected={selected || undefined}
      data-selecting={selectionActive || undefined}
      data-natural-ratio={preserveImageRatio || undefined}
      data-image2-tile="committed"
      style={preserveImageRatio ? {
        '--image2-tile-width': image.width,
        '--image2-tile-height': image.height,
        '--image2-tile-ratio': image.width / image.height,
      } as CSSProperties : undefined}
    >
      {onSelectedChange !== undefined && src !== null && (
        <label className={css.tileSelect} onClick={(event) => { event.stopPropagation() }}>
          <input
            type="checkbox"
            checked={selected}
            aria-label={t('gallery.selectNamed', { name })}
            onChange={(event) => { onSelectedChange(event.target.checked) }}
          />
        </label>
      )}
      {tileBody}
      {src !== null && (
        <>
          {/* Size (and, when known, model + quality) — hidden until hover/focus. */}
          <span className={css.tileDimensions} data-image2-meta="dimensions">
            {dimensions}
            {modelBadge !== undefined && <span className={css.tileModelBadge}>{modelBadge}</span>}
          </span>
          {/* Fine pointers reveal direct actions; coarse pointers keep them visible. */}
          <div className={css.tileChrome} data-image2-tile-chrome>
            {onRegenerate !== undefined && (
              <button
                type="button"
                className={css.tileAction}
                title={t('tile.regenerate')}
                aria-label={t('tile.regenerateNamed', { index: named + 1 })}
                data-image2-regenerate="slot"
                onClick={onRegenerate}
              >
                <IconRefreshOutlineRegular />
              </button>
            )}
            {canIterate && (
              <button
                type="button"
                className={css.tileAction}
                title={t('gallery.useAsReference')}
                aria-label={t('gallery.useAsReferenceNamed', { name })}
                onClick={() => { onUseAsReference(image) }}
              >
                <IconPaperclipOutlineRegular size={14} />
              </button>
            )}
            {onSplit !== undefined && (
              <button
                type="button"
                className={css.tileAction}
                title={t('split.action')}
                aria-label={t('split.actionNamed', { name })}
                data-image2-split-open
                onClick={() => { onSplit(image) }}
              >
                <IconPanelLeftOutlineRegular size={14} />
              </button>
            )}
            {onSplitLayers !== undefined && (
              <button type="button" className={css.tileAction}
                title={t('layers.action')} aria-label={t('layers.actionNamed', { name })}
                onClick={() => { setLayerConfirmOpen(true) }}>
                <IconLayersOutlineRegular size={14} />
              </button>
            )}
            <button
              type="button"
              className={css.tileAction}
              title={t('gallery.download')}
              aria-label={t('gallery.downloadNamed', { name })}
              onClick={download}
            >
              <IconDownloadOutlineRegular size={14} />
            </button>
          </div>
        </>
      )}
      <Modal
        open={layerConfirmOpen}
        onClose={closeLayerConfirm}
        title={t('layers.confirm.title')}
        description={t('layers.confirm.description')}
        closeLabel={t('layers.confirm.close')}
        className={css.layerConfirmDialog}
        footer={(
          <>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-image2-layer-cancel
              onClick={closeLayerConfirm}
            >
              {t('layers.confirm.cancel')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="primary"
              data-image2-layer-confirm
              disabled={layerOriginal === null}
              onClick={confirmLayerSplit}
            >
              {t('layers.confirm.submit')}
            </Button>
          </>
        )}
      >
        <div className={css.layerConfirmBody} aria-busy={layerOriginal === null && !layerPreviewFailed || undefined}>
          {layerPreview}
        </div>
      </Modal>
    </div>
  )
}

/** One committed tile with its own selection toggle bound to the entry key. */
function GalleryTile({
  entryKey, image, index, sourceIndex, loadImage, t, selected, selectionActive,
  onToggleSelected, onUseAsReference, onDownload, onOpen,
}: {
  entryKey: string
  image: GeneratedImage
  index: number
  sourceIndex?: number | undefined
  loadImage: GenerateImageFace['loadImage']
  t: TranslateNS<'image2'>
  selected: boolean
  selectionActive: boolean
  onToggleSelected: (key: string, next: boolean) => void
  onUseAsReference: (image: GeneratedImage) => void
  onDownload: () => void
  onOpen: (opened: OpenedImage) => void
}) {
  const onSelectedChange = useCallback((next: boolean): void => {
    onToggleSelected(entryKey, next)
  }, [entryKey, onToggleSelected])
  return (
    <GalleryImage
      image={image}
      index={index}
      sourceIndex={sourceIndex}
      loadImage={loadImage}
      allowLongForm
      selected={selected}
      selectionActive={selectionActive}
      onSelectedChange={onSelectedChange}
      onUseAsReference={onUseAsReference}
      onDownload={onDownload}
      onOpen={onOpen}
      t={t}
    />
  )
}

/** One committed slot tile with slot-bound selection and regenerate handlers. */
function SlotImageTile({
  slotIndex, image, selectionScope, preserveImageRatio, modelBadge, loadImage, t, selected, selectionActive,
  recordUiAction, onToggleSelected, onUseAsReference, onSplit, onSplitLayers, onDownload, onOpen, onRegenerate,
}: {
  slotIndex: number
  image: GeneratedImage
  selectionScope: string
  preserveImageRatio: boolean
  modelBadge?: string | undefined
  loadImage: GenerateImageFace['loadImage']
  t: TranslateNS<'image2'>
  selected: boolean
  selectionActive: boolean
  recordUiAction: UiActionRecorder
  onToggleSelected: (key: string, next: boolean) => void
  onUseAsReference: (image: GeneratedImage) => void
  onSplit: (image: GeneratedImage) => void
  onSplitLayers?: SplitImage2Layers | undefined
  onDownload: () => void
  onOpen: (opened: OpenedImage) => void
  onRegenerate: ((index: number) => void) | undefined
}) {
  const key = `${selectionScope}:${String(slotIndex)}`
  const onSelectedChange = useCallback((next: boolean): void => {
    onToggleSelected(key, next)
  }, [key, onToggleSelected])
  const regenerate = useCallback((): void => {
    recordUiAction('image2', 'regenerate', selectionScope)
    onRegenerate?.(slotIndex)
  }, [onRegenerate, recordUiAction, selectionScope, slotIndex])
  return (
    <GalleryImage
      image={image}
      index={slotIndex}
      loadImage={loadImage}
      allowLongForm={!preserveImageRatio}
      preserveImageRatio={preserveImageRatio}
      onUseAsReference={onUseAsReference}
      onSplit={onSplit}
      onSplitLayers={onSplitLayers}
      onDownload={onDownload}
      onRegenerate={onRegenerate === undefined ? undefined : regenerate}
      selected={selected}
      selectionActive={selectionActive}
      onSelectedChange={onSelectedChange}
      onOpen={onOpen}
      modelBadge={modelBadge}
      t={t}
    />
  )
}

/** One failed slot tile with its row-bound retry handler. */
function FailedSlotTile({ slot, selectionScope, recordUiAction, onRetry, t }: {
  slot: Image2JobSlot
  selectionScope: string
  recordUiAction: UiActionRecorder
  onRetry: ((index: number) => void) | undefined
  t: TranslateNS<'image2'>
}) {
  const retry = useCallback((index: number): void => {
    recordUiAction('image2', 'retry', selectionScope)
    onRetry?.(index)
  }, [onRetry, recordUiAction, selectionScope])
  const retryAllowed = onRetry !== undefined && slot.errorCode !== 'submission-outcome-unknown'
    && slot.error?.includes('接单结果未知') !== true
  return <FailedTile slot={slot} onRetry={retryAllowed ? retry : undefined} t={t} />
}

/** Download every selected image through the session-authorized loader. */
async function downloadSelected(
  images: readonly { image: GeneratedImage; index: number; loadImage: GenerateImageFace['loadImage'] }[],
  t: TranslateNS<'image2'>,
): Promise<void> {
  for (const entry of images) {
    const src = await entry.loadImage(entry.image, 'original')
    await downloadImage(src, filenameOf(entry.image, entry.image.sourceIndex ?? entry.index, t), entry.image.mediaType)
  }
}

/** Package selected images in one ZIP, converting WebP where possible. */
async function downloadSelectedZip(
  images: readonly { image: GeneratedImage; index: number; loadImage: GenerateImageFace['loadImage'] }[],
  t: TranslateNS<'image2'>,
): Promise<void> {
  const files: Record<string, Uint8Array> = {}
  for (const [index, entry] of images.entries()) {
    const src = await entry.loadImage(entry.image, 'original')
    const name = filenameOf(entry.image, entry.image.sourceIndex ?? entry.index, t).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    const file = await imageForArchive(src, name, entry.image.mediaType)
    files[`${String(index + 1)}-${file.filename}`] = new Uint8Array(await file.blob.arrayBuffer())
  }
  const zip = zipSync(files, { level: 0 })
  const url = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }))
  try {
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'images.zip'
    anchor.rel = 'noopener'
    anchor.click()
  } finally {
    setTimeout(() => { URL.revokeObjectURL(url) }, 60_000)
  }
}

/** Single body host for the feed-wide selection dock (avoids duplicate portals). */
function selectionDockHost(): HTMLElement {
  const existing = document.getElementById('image2-selection-dock-host')
  if (existing !== null) return existing
  const host = document.createElement('div')
  host.id = 'image2-selection-dock-host'
  document.body.appendChild(host)
  return host
}

/** Single feed-wide selection dock (one portal, total count). */
function GlobalSelectionDock({ t }: { t: TranslateNS<'image2'> }) {
  const [tick, setTick] = useState(0)
  const [packing, setPacking] = useState(false)
  const [packFailed, setPackFailed] = useState(false)
  useEffect(() => subscribeGallerySelection(() => { setTick(value => value + 1) }), [])
  void tick
  const selected = listGallerySelection()
  if (selected.length === 0) return null
  const canContinue = gallerySelectionCanContinue()
  return createPortal(
    <div
      className={css.selectionDock}
      role="toolbar"
      aria-label={t('gallery.selected', { count: selected.length })}
      data-image2-selection-dock
      data-image2-selection-count={String(selected.length)}
    >
      <span className={css.selectionCount}>{t('gallery.selected', { count: selected.length })}</span>
      <button
        type="button"
        className={css.selectionAction}
        title={t('gallery.downloadSelected')}
        aria-label={t('gallery.downloadSelected')}
        onClick={() => { void downloadSelected(selected, t) }}
      >
        <IconDownloadOutlineRegular size={14} />
      </button>
      <button
        type="button"
        className={css.selectionAction}
        disabled={packing}
        title={t('gallery.downloadZip')}
        aria-label={t('gallery.downloadZip')}
        onClick={() => {
          setPacking(true)
          setPackFailed(false)
          void downloadSelectedZip(selected, t).catch(() => { setPackFailed(true) }).finally(() => { setPacking(false) })
        }}
      >
        <IconDownloadOutlineRegular size={14} />
        <span className={css.selectionActionLabel}>{t('gallery.downloadZip')}</span>
      </button>
      {packFailed && <span role="alert">{t('gallery.downloadZipFailed')}</span>}
      {canContinue && (
        <button
          type="button"
          className={css.selectionActionPrimary}
          title={t('gallery.continueSelected')}
          aria-label={t('gallery.continueSelected')}
          onClick={() => { continueGallerySelection() }}
        >
          <IconPaperclipOutlineRegular size={14} />
          <span className={css.selectionActionLabel}>{t('gallery.continueSelected')}</span>
        </button>
      )}
      <button
        type="button"
        className={css.selectionClear}
        title={t('gallery.clearSelection')}
        aria-label={t('gallery.clearSelection')}
        onClick={() => { clearGallerySelection() }}
      >
        <IconCloseOutlineRegular size={14} />
      </button>
    </div>,
    selectionDockHost(),
  )
}

/** Bind one gallery host to the global selection map and optionally host the dock. */
function useGallerySelectionHost(
  ownerId: string,
  localSelected: readonly GallerySelectionItem[],
  canContinue: boolean,
  continueWith: ((images: readonly GeneratedImage[]) => void) | undefined,
  t: TranslateNS<'image2'>,
): { dock: ReactNode; selectedKeys: ReadonlySet<string> } {
  const [globalKeys, setGlobalKeys] = useState<ReadonlySet<string>>(() => new Set())
  const [isDockHost, setIsDockHost] = useState(false)

  useEffect(() => {
    setIsDockHost(claimGallerySelectionDock(ownerId))
    return () => { unregisterGallerySelectionOwner(ownerId) }
  }, [ownerId])

  useEffect(() => {
    setGallerySelection(ownerId, localSelected, canContinue, continueWith)
  }, [ownerId, localSelected, canContinue, continueWith])

  useEffect(() => subscribeGallerySelection(() => {
    setGlobalKeys(new Set(listGallerySelection().map(item => item.key)))
    setIsDockHost(claimGallerySelectionDock(ownerId))
  }), [ownerId])

  useEffect(() => {
    setGlobalKeys(new Set(listGallerySelection().map(item => item.key)))
  }, [])

  return {
    dock: isDockHost ? <GlobalSelectionDock t={t} /> : null,
    selectedKeys: globalKeys,
  }
}

/**
 * Gallery-owned lightbox that walks the committed image list.
 *
 * A frame opens on the version the tile already holds and is replaced by the
 * stored image when that read lands, so opening a picture is immediate and what
 * ends up on screen is the picture itself rather than its thumbnail.
 */
function useGalleryLightbox(
  images: readonly { image: GeneratedImage; index: number }[],
  loadImage: GenerateImageFace['loadImage'],
  t: TranslateNS<'image2'>,
) {
  const [cursor, setCursor] = useState<number | null>(null)
  const [frames, setFrames] = useState<ReadonlyMap<number, LightboxFrame>>(() => new Map())

  const show = useCallback((index: number, url: string, original: boolean) => {
    setFrames((prev) => {
      const current = prev.get(index)
      if (current !== undefined && (current.original || current.url === url) && !original) return prev
      const next = new Map(prev)
      next.set(index, { url, original })
      return next
    })
  }, [])

  const openAt = useCallback((opened: OpenedImage) => {
    show(opened.index, opened.src, false)
    const position = images.findIndex(entry => entry.index === opened.index)
    /* v8 ignore next -- tiles open only their own rendered index, so the lookup cannot miss; the fallback keeps a valid frame */
    setCursor(position >= 0 ? position : 0)
  }, [images, show])

  const close = useCallback(() => { setCursor(null) }, [])

  useEffect(() => {
    if (cursor === null) return
    const target = images[cursor]
    if (target === undefined) {
      setCursor(null)
      return
    }
    // Resolved again on every move rather than remembered: a cache hit costs a
    // microtask, and it re-reads a stored version the cache has since released.
    let live = true
    void loadImage(target.image, 'display')
      .then((src) => { if (live) show(target.index, src, false) })
      .catch(() => {
        // The stored read below decides whether this frame can be shown at all.
      })
    void loadImage(target.image, 'original')
      .then((src) => { if (live) show(target.index, src, true) })
      .catch(() => {
        // The displayed version stays on screen when the stored read fails.
      })
    return () => { live = false }
  }, [cursor, images, loadImage, show])

  const current = cursor === null ? undefined : images[cursor]
  const src = current === undefined ? undefined : frames.get(current.index)?.url
  const lightbox = <Image2Lightbox src={src} name={current?.image.name} t={t} cursor={cursor}
    total={images.length} onCursor={setCursor} onClose={close} />

  return { openAt, lightbox }
}

/**
 * Committed-image tiles plus the failed-slot list.
 * @param props - gallery view model, session-authorized loader, continue-create, and copy.
 */
export function ImageGallery({ gallery, loadImage, onUseAsReference, recordUiAction, t }: {
  gallery: GenerateImageGallery
  loadImage: GenerateImageFace['loadImage']
  /** Attach one or more committed images as composer references; enables selection continue. */
  onUseAsReference: (images: readonly GeneratedImage[]) => void
  /** Local click log. */
  recordUiAction?: UiActionRecorder
  t: TranslateNS<'image2'>
}) {
  const ownerId = useId()
  const [localKeys, setLocalKeys] = useState<ReadonlySet<string>>(() => new Set())
  const keyed = useMemo(() => gallery.images.map((image, index) => ({
    key: `${ownerId}:${image.attachmentId}:${String(index)}`,
    image,
    index,
  })), [gallery.images, ownerId])
  const navigable = useMemo(() => keyed.map(entry => ({ image: entry.image, index: entry.index })), [keyed])
  const { openAt, lightbox } = useGalleryLightbox(navigable, loadImage, t)
  const localSelected = useMemo((): GallerySelectionItem[] => keyed
    .filter(entry => localKeys.has(entry.key))
    .map(entry => ({
      key: entry.key,
      image: entry.image,
      index: entry.index,
      loadImage,
    })), [keyed, loadImage, localKeys])
  const continueWith = useCallback((images: readonly GeneratedImage[]) => {
    onUseAsReference(images)
  }, [onUseAsReference])
  // Same canContinue/continueWith pairing as Image2SlotGallery so a feed that
  // mixes job cards and tool cards keeps one continue-create semantics.
  const { dock, selectedKeys } = useGallerySelectionHost(ownerId, localSelected, true, continueWith, t)
  const previousSelectedKeys = useRef(selectedKeys)

  // Clear / unregister drop keys the global map used to carry; do not drop a
  // click that has not been published to the map yet (mixed-gallery race).
  useEffect(() => {
    const previouslyAvailable = previousSelectedKeys.current
    previousSelectedKeys.current = selectedKeys
    setLocalKeys(previous => retainAvailableSelectionKeys(previous, selectedKeys, previouslyAvailable))
  }, [selectedKeys])

  const toggleLocalKey = useToggleSelectionKey(setLocalKeys)
  const handleTileReference = useCallback((image: GeneratedImage): void => {
    logUiAction(recordUiAction, 'image2', 'reference')
    onUseAsReference([image])
  }, [onUseAsReference, recordUiAction])
  const handleTileDownload = useCallback((): void => {
    logUiAction(recordUiAction, 'image2', 'download')
  }, [recordUiAction])
  const handleTileOpen = useCallback((opened: OpenedImage): void => {
    logUiAction(recordUiAction, 'image2', 'open')
    openAt(opened)
  }, [openAt, recordUiAction])

  return (
    <div className={css.body}>
      {dock}
      {gallery.images.length > 0 && (
        <>
          <div className={css.tiles} data-single={gallery.images.length === 1 || undefined} style={{
            '--image2-tile-width': tileSize(gallery.aspectRatio).width,
            '--image2-tile-height': tileSize(gallery.aspectRatio).height,
          } as CSSProperties}>
            {keyed.map(entry => (
              <GalleryTile
                key={entry.key}
                entryKey={entry.key}
                image={entry.image}
                index={entry.index}
                sourceIndex={entry.image.sourceIndex}
                loadImage={loadImage}
                selected={localKeys.has(entry.key)}
                selectionActive={selectedKeys.size > 0}
                onToggleSelected={toggleLocalKey}
                onUseAsReference={handleTileReference}
                onDownload={handleTileDownload}
                onOpen={handleTileOpen}
                t={t}
              />
            ))}
          </div>
          {lightbox}
        </>
      )}
      {gallery.failedSlots.length > 0 && (
        <div className={css.failures}>
          <span className={css.failuresTitle}>{t('failure.title')}</span>
          {gallery.failedSlots.map(slot => (
            <div key={String(slot.index)} className={css.failure}>
              <span className={css.failureSlot}>{t('failure.slot', { index: slot.index + 1 })}</span>
              <div className={css.failureReason}>
                <span className={css.failureError}>{slot.notRun === true ? t('failure.notRun') : slot.error}</span>
                <FailureExtras errorSource={slot.errorSource} errorDetail={slot.errorDetail} t={t} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** Reference dimensions used to derive the gallery aspect ratio. */
const TILE_BOX = { width: 200, height: 240 } as const

/**
 * Fit one run's aspect ratio into the tile box, so a pending tile already has
 * the shape its image will arrive in and nothing reflows on completion.
 * @param aspectRatio - the run's ratio tag; an unknown tag falls back to square.
 * @returns tile width and height in CSS pixels.
 */
export function tileSize(aspectRatio: string): { width: number; height: number } {
  const [w, h] = image2RatioShape(aspectRatio)
  const scale = Math.min(TILE_BOX.width / w, TILE_BOX.height / h)
  return { width: Math.round(w * scale), height: Math.round(h * scale) }
}

/** One slot still working: the ring animation carries the wait. */
function PendingTile({ label }: { label: string }) {
  return (
    <div className={css.tilePending}>
      <span className={css.tileSpinner} aria-hidden />
      <span className={css.tilePendingLabel}>{label}</span>
    </div>
  )
}

/**
 * One slot that ended without an image, named in place of the picture. A
 * settled job also offers the re-run here, which fills this same tile rather
 * than opening a second job card.
 */
function FailedTile({ slot, onRetry, t }: {
  slot: Image2JobSlot
  onRetry: ((index: number) => void) | undefined
  t: TranslateNS<'image2'>
}) {
  const [requested, setRequested] = useState(false)
  const query = slot.taskId !== undefined && slot.errorCode !== 'vendor-task-failed' && slot.errorCode !== 'vendor-task-violation'
  return (
    <div className={css.tileFailed}>
      <span className={css.tileFailedSlot}>{t('failure.slot', { index: slot.index + 1 })}</span>
      <div className={css.tileFailedReason}>
        <span className={css.tileFailedError}>{slot.error ?? t('row.failed')}</span>
        <FailureExtras errorSource={slot.errorSource} errorDetail={slot.errorDetail} t={t} />
      </div>
      {onRetry !== undefined && (
        <button
          type="button"
          className={css.tileRetry}
          disabled={requested}
          aria-label={t(query ? 'tile.checkResultNamed' : 'tile.retryNamed', { index: slot.index + 1 })}
          onClick={() => {
            setRequested(true)
            onRetry(slot.index)
          }}
        >
          <IconRefreshOutlineRegular />
          {t(query ? 'tile.checkResult' : 'tile.retry')}
        </button>
      )}
    </div>
  )
}

/** Retry the failed slots of a retired Sunburst job with the standard model. */
function DowngradeBanner({ failedIndices, onDowngrade, t }: {
  failedIndices: readonly number[]
  onDowngrade: (indices: readonly number[], selection: Image2ModelSelection) => void
  t: TranslateNS<'image2'>
}) {
  const [open, setOpen] = useState(false)
  const selectDefault = useCallback((): void => {
    setOpen(false)
    onDowngrade(failedIndices, IMAGE2_DEFAULT_MODEL)
  }, [failedIndices, onDowngrade])
  const close = useCallback((): void => { setOpen(false) }, [])
  const items: MenuEntry[] = [{
    id: IMAGE2_DEFAULT_MODEL.model,
    label: image2ModelLabel(IMAGE2_DEFAULT_MODEL, t),
  }]
  return (
    <div className={css.downgradeBanner}>
      <span className={css.downgradeBannerText}>{t('downgrade.banner', { count: failedIndices.length })}</span>
      <Menu
        open={open}
        portal
        compact
        items={items}
        onSelect={selectDefault}
        onClose={close}
        anchor={(
          <button
            type="button"
            className={css.downgradeAction}
            aria-expanded={open}
            onClick={() => { setOpen(current => !current) }}
          >
            {t('downgrade.action')}
          </button>
        )}
      />
    </div>
  )
}

/**
 * Live slot tiles of one Image2 job: every slot holds its place at the run's
 * aspect ratio from the first frame, and each committed image replaces its own
 * pending tile as it lands.
 * @param props - job slots, the run's ratio, the image loader, and copy.
 */
export function Image2SlotGallery({
  slots, aspectRatio, loadImage, onRetry, onRegenerate, onUseAsReference, split, selectionScope,
  preserveImageRatio = false, jobModel, onDowngrade, splitLayers, recordUiAction = () => undefined, t,
}: {
  slots: readonly Image2JobSlot[]
  aspectRatio: string
  loadImage: GenerateImageFace['loadImage']
  /** Re-run one failed slot; absent while the job is still working. */
  onRetry: ((index: number) => void) | undefined
  /**
   * Re-run one slot that already produced an image, in place: the same prompt,
   * references, and model, a different roll. Absent while the job is still
   * working, and on a gallery with no job behind it (panel-split tiles).
   */
  onRegenerate?: ((index: number) => void) | undefined
  /** Attach one or more committed images to the composer as references. */
  onUseAsReference: (images: readonly GeneratedImage[]) => void
  /** Host verbs behind the panel split, offered on every committed tile. */
  split: Image2SplitVerbs
  /** Decompose one committed image into aligned raster layers. */
  splitLayers?: SplitImage2Layers | undefined
  /** Stable id for this job card in the feed-wide selection map. */
  selectionScope: string
  /** Display each committed image at its own ratio. */
  preserveImageRatio?: boolean
  /**
   * The job's own model + quality selection; labels every tile that has no
   * per-slot override. Absent for a gallery with no model concept of its own
   * (panel-split tiles are crops of an already-generated picture) — no tile
   * gets a badge and the downgrade banner never offers.
   */
  jobModel?: Image2ModelSelection
  /**
   * Re-run every currently-failed slot on a different model (a downgrade
   * retry); absent while the job is still working, same as `onRetry`.
   */
  onDowngrade?: ((indices: readonly number[], selection: Image2ModelSelection) => void) | undefined
  /** Local click log. `selectionScope` is the job or split id sent as `target`. */
  recordUiAction?: UiActionRecorder
  t: TranslateNS<'image2'>
}) {
  const { width, height } = tileSize(preserveImageRatio ? '' : aspectRatio)
  const sizing = {
    '--image2-tile-width': width,
    '--image2-tile-height': height,
  } as CSSProperties
  const [localKeys, setLocalKeys] = useState<ReadonlySet<string>>(() => new Set())
  const committed = useMemo(() => slots.flatMap(slot => slot.image === undefined
    ? []
    : [{
      key: `${selectionScope}:${String(slot.index)}`,
      index: slot.index,
      image: slot.image,
    }]), [selectionScope, slots])
  const { openAt, lightbox } = useGalleryLightbox(committed, loadImage, t)
  const { begin: beginSplit, dialog: splitDialog } = useImage2SplitFlow(split, loadImage, t)
  const localSelected = useMemo((): GallerySelectionItem[] => committed
    .filter(entry => localKeys.has(entry.key))
    .map(entry => ({
      key: entry.key,
      image: entry.image,
      index: entry.index,
      loadImage,
    })), [committed, loadImage, localKeys])
  const continueWith = useCallback((images: readonly GeneratedImage[]) => {
    onUseAsReference(images)
  }, [onUseAsReference])
  const { dock, selectedKeys } = useGallerySelectionHost(
    selectionScope,
    localSelected,
    true,
    continueWith,
    t,
  )
  const previousSelectedKeys = useRef(selectedKeys)

  useEffect(() => {
    const previouslyAvailable = previousSelectedKeys.current
    previousSelectedKeys.current = selectedKeys
    setLocalKeys(previous => retainAvailableSelectionKeys(previous, selectedKeys, previouslyAvailable))
  }, [selectedKeys])

  // A slot's own override wins; otherwise the job's model, when this gallery
  // has one at all (panel-split tiles are crops with no model of their own).
  const modelBadgeFor = (slot: Image2JobSlot): string | undefined => {
    const selection = slot.model ?? jobModel
    return selection === undefined ? undefined : image2ModelLabel(selection, t)
  }
  const failedIndices = useMemo(
    () => slots.filter(slot => slot.status === 'failed' && slot.errorCode !== 'submission-outcome-unknown'
      && slot.error?.includes('接单结果未知') !== true
      && (slot.taskId === undefined || slot.errorCode === 'vendor-task-failed' || slot.errorCode === 'vendor-task-violation')).map(slot => slot.index),
    [slots],
  )
  const showDowngrade = jobModel?.model === 'gpt-image-2.5-sunburst' && jobModel.background !== 'transparent'
    && onDowngrade !== undefined && failedIndices.length > 0
  const toggleLocalKey = useToggleSelectionKey(setLocalKeys)
  const handleSlotReference = useCallback((image: GeneratedImage): void => {
    recordUiAction('image2', 'reference', selectionScope)
    onUseAsReference([image])
  }, [onUseAsReference, recordUiAction, selectionScope])
  const handleSlotSplit = useCallback((image: GeneratedImage): void => {
    recordUiAction('image2', 'storyboard', selectionScope)
    beginSplit(image)
  }, [beginSplit, recordUiAction, selectionScope])
  const handleSlotDownload = useCallback((): void => {
    recordUiAction('image2', 'download', selectionScope)
  }, [recordUiAction, selectionScope])
  const handleSlotOpen = useCallback((opened: OpenedImage): void => {
    recordUiAction('image2', 'open', selectionScope)
    openAt(opened)
  }, [openAt, recordUiAction, selectionScope])

  return (
    <div className={css.body}>
      {dock}
      {showDowngrade && (
        <DowngradeBanner failedIndices={failedIndices} onDowngrade={onDowngrade} t={t} />
      )}
      <div className={css.tiles} data-single={slots.length === 1 || undefined} style={sizing}>
        {slots.map((slot) => {
          if (slot.image !== undefined) {
            return (
              <SlotImageTile
                key={slot.index}
                slotIndex={slot.index}
                image={slot.image}
                selectionScope={selectionScope}
                preserveImageRatio={preserveImageRatio}
                modelBadge={modelBadgeFor(slot)}
                loadImage={loadImage}
                selected={localKeys.has(`${selectionScope}:${String(slot.index)}`)}
                selectionActive={selectedKeys.size > 0}
                recordUiAction={recordUiAction}
                onToggleSelected={toggleLocalKey}
                onUseAsReference={handleSlotReference}
                onSplit={handleSlotSplit}
                onSplitLayers={splitLayers}
                onDownload={handleSlotDownload}
                onOpen={handleSlotOpen}
                onRegenerate={onRegenerate}
                t={t}
              />
            )
          }
          if (slot.status === 'failed') {
            return (
              <FailedSlotTile
                key={`${String(slot.index)}:${slot.errorCode ?? ''}:${slot.taskId ?? ''}`}
                slot={slot}
                selectionScope={selectionScope}
                recordUiAction={recordUiAction}
                onRetry={onRetry}
                t={t}
              />
            )
          }
          let label: string
          if (slot.taskId !== undefined) label = t('tile.collecting')
          else if (slot.status === 'retrying') label = t('tile.retrying')
          else label = t('tile.generating')
          return (
            <PendingTile
              key={slot.index}
              label={label}
            />
          )
        })}
      </div>
      {lightbox}
      {splitDialog}
    </div>
  )
}
