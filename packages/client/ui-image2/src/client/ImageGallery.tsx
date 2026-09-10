import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import {
  IconDownloadOutline16, IconEllipsisOutline16, IconFullscreenOutline16, IconPaperclipOutline16,
  IconRefreshOutline14, ImageLightbox, Menu,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { Image2JobSlot } from '@deepseek-ai/dsh-image2-mode/types'
import type { GeneratedImage, GenerateImageGallery } from './meta.ts'
import type { GenerateImageFace } from './slots.ts'
import css from './GenerateImageRow.module.css'

/** Extension implied by one image's verified media type. */
function extensionOf(mediaType: string): string {
  return mediaType === 'image/jpeg' ? 'jpg' : mediaType.slice('image/'.length)
}

/** Trigger one browser download of an already-resolved image URL. */
function downloadImage(src: string, filename: string): void {
  const anchor = document.createElement('a')
  anchor.href = src
  anchor.download = filename
  anchor.rel = 'noopener'
  anchor.click()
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

/** One committed image with a resolved preview URL for the shared lightbox. */
interface OpenedImage {
  image: GeneratedImage
  index: number
  src: string
}

/** One committed tile: primary iterate/download CTA; open/download in overflow. */
function GalleryImage({
  image, index, loadImage, t, onUseAsReference, allowLongForm = false,
  selected = false, onSelectedChange, onOpen,
}: {
  image: GeneratedImage
  index: number
  loadImage: GenerateImageFace['loadImage']
  t: TranslateNS<'image2'>
  /** Attach this image to the composer as a reference; absent hides the iterate CTA. */
  onUseAsReference?: (image: GeneratedImage) => void
  /** Long-form results use a scrollable preview. */
  allowLongForm?: boolean
  /** Whether this tile is in the gallery selection. */
  selected?: boolean
  /** Toggle selection; absent hides the select control. */
  onSelectedChange?: (selected: boolean) => void
  /** Open this tile in the gallery-owned lightbox (⋯ menu only). */
  onOpen: (opened: OpenedImage) => void
}) {
  const [src, setSrc] = useState<string | null>(null)
  const [error, setError] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const closeMenu = useCallback(() => { setMenuOpen(false) }, [])

  useEffect(() => {
    let live = true
    setError(false)
    setSrc(null)
    void loadImage(image).then((url) => { if (live) setSrc(url) }).catch(() => { if (live) setError(true) })
    return () => { live = false }
  }, [image, loadImage, attempt])

  const name = image.name ?? t('gallery.image')
  const filename = filenameOf(image, index, t)
  const longForm = allowLongForm && image.height >= image.width * LONG_FORM_RATIO
  const canIterate = onUseAsReference !== undefined
  const overflowItems = useMemo(() => canIterate
    ? [
      { id: 'open', label: t('gallery.open'), icon: <IconFullscreenOutline16 size={14} /> },
      { id: 'download', label: t('gallery.download'), icon: <IconDownloadOutline16 size={14} /> },
    ]
    : [
      { id: 'open', label: t('gallery.open'), icon: <IconFullscreenOutline16 size={14} /> },
    ], [canIterate, t])

  if (error) {
    return (
      <button type="button" className={css.tileError} onClick={() => { setAttempt(attempt + 1) }}>
        {t('gallery.loadFailed')}
      </button>
    )
  }
  return (
    <div className={css.tile} data-long={longForm || undefined} data-selected={selected || undefined}>
      {onSelectedChange !== undefined && src !== null && (
        <label className={css.tileSelect}>
          <input
            type="checkbox"
            checked={selected}
            aria-label={t('gallery.selectNamed', { name })}
            onChange={(event) => { onSelectedChange(event.target.checked) }}
          />
        </label>
      )}
      {longForm
        ? (
          <div className={css.tileScroll} tabIndex={0} role="region" aria-label={t('gallery.number', { index: index + 1 })}>
            {src === null
              ? <span className={css.tileLoading}>{t('gallery.loading')}</span>
              : <img className={css.tileLongImage} src={src} alt={name} onError={() => { setError(true) }} />}
          </div>
        )
        : (
          <div className={css.tileFrame} role="img" aria-label={t('gallery.number', { index: index + 1 })}>
            {src === null
              ? <span className={css.tileLoading}>{t('gallery.loading')}</span>
              : <img className={css.tileImage} src={src} alt={name} onError={() => { setError(true) }} />}
          </div>
        )}
      {src !== null && (
        <div className={css.tileFooter}>
          <div className={css.tileCaption}>
            <span>{t('gallery.number', { index: index + 1 })}</span>
            <span>{t('gallery.dimensions', { width: image.width, height: image.height })}</span>
          </div>
          <div className={css.tileActions}>
            {canIterate
              ? (
                <button
                  type="button"
                  className={css.tileActionPrimary}
                  title={t('gallery.useAsReference')}
                  aria-label={t('gallery.useAsReferenceNamed', { name })}
                  onClick={() => { onUseAsReference(image) }}
                >
                  <IconPaperclipOutline16 size={14} />
                  {t('gallery.continue')}
                </button>
              )
              : (
                <button
                  type="button"
                  className={css.tileActionPrimary}
                  title={t('gallery.download')}
                  aria-label={t('gallery.downloadNamed', { name })}
                  onClick={() => { downloadImage(src, filename) }}
                >
                  <IconDownloadOutline16 size={14} />
                  {t('gallery.download')}
                </button>
              )}
            <Menu
              open={menuOpen}
              onClose={closeMenu}
              items={overflowItems}
              onSelect={(id) => {
                closeMenu()
                if (id === 'open') onOpen({ image, index, src })
                else if (id === 'download') downloadImage(src, filename)
              }}
              align="end"
              portal
              dense
              selection="fill"
              anchor={(
                <button
                  type="button"
                  className={css.tileActionMore}
                  title={t('gallery.more')}
                  aria-label={t('gallery.moreNamed', { name })}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  onClick={() => { setMenuOpen(value => !value) }}
                >
                  <IconEllipsisOutline16 size={14} />
                </button>
              )}
            />
          </div>
        </div>
      )}
    </div>
  )
}

/** Download every selected image through the session-authorized loader. */
async function downloadSelected(
  images: readonly { image: GeneratedImage; index: number }[],
  loadImage: GenerateImageFace['loadImage'],
  t: TranslateNS<'image2'>,
): Promise<void> {
  for (const entry of images) {
    const src = await loadImage(entry.image)
    downloadImage(src, filenameOf(entry.image, entry.index, t))
  }
}

/**
 * Fixed selection dock. An inline bar above the tile grid scrolls out of the
 * conversation viewport; this body portal stays visible for the whole selection.
 */
function SelectionBar({
  count, canContinue, onDownload, onContinue, onClear, t,
}: {
  count: number
  canContinue: boolean
  onDownload: () => void
  onContinue: (() => void) | undefined
  onClear: () => void
  t: TranslateNS<'image2'>
}) {
  return createPortal(
    <div className={css.selectionDock} role="toolbar" aria-label={t('gallery.selected', { count })} data-image2-selection-dock>
      <span className={css.selectionCount}>{t('gallery.selected', { count })}</span>
      <button type="button" className={css.selectionAction} onClick={onDownload}>
        <IconDownloadOutline16 size={14} />
        {t('gallery.downloadSelected')}
      </button>
      {canContinue && onContinue !== undefined && (
        <button type="button" className={css.selectionActionPrimary} onClick={onContinue}>
          <IconPaperclipOutline16 size={14} />
          {t('gallery.continueSelected')}
        </button>
      )}
      <button type="button" className={css.selectionClear} onClick={onClear}>
        {t('gallery.clearSelection')}
      </button>
    </div>,
    document.body,
  )
}

/** Gallery-owned lightbox that walks the committed image list. */
function useGalleryLightbox(
  images: readonly { image: GeneratedImage; index: number }[],
  loadImage: GenerateImageFace['loadImage'],
  t: TranslateNS<'image2'>,
) {
  const [cursor, setCursor] = useState<number | null>(null)
  const [srcs, setSrcs] = useState<ReadonlyMap<number, string>>(() => new Map())

  const openAt = useCallback((opened: OpenedImage) => {
    setSrcs((prev) => {
      const next = new Map(prev)
      next.set(opened.index, opened.src)
      return next
    })
    const position = images.findIndex(entry => entry.index === opened.index)
    setCursor(position >= 0 ? position : 0)
  }, [images])

  const close = useCallback(() => { setCursor(null) }, [])

  useEffect(() => {
    if (cursor === null) return
    const target = images[cursor]
    if (target === undefined) {
      setCursor(null)
      return
    }
    if (srcs.has(target.index)) return
    let live = true
    void loadImage(target.image).then((src) => {
      if (!live) return
      setSrcs((prev) => {
        const next = new Map(prev)
        next.set(target.index, src)
        return next
      })
    })
    return () => { live = false }
  }, [cursor, images, loadImage, srcs])

  const current = cursor === null ? undefined : images[cursor]
  const src = current === undefined ? undefined : srcs.get(current.index)
  const lightbox = current !== undefined && src !== undefined
    ? (
      <ImageLightbox
        src={src}
        alt={current.image.name ?? t('gallery.image')}
        labels={{
          dialog: t('lightbox.dialog'),
          close: t('lightbox.close'),
          prev: t('lightbox.prev'),
          next: t('lightbox.next'),
        }}
        onClose={close}
        onPrev={cursor !== null && cursor > 0 ? () => { setCursor(cursor - 1) } : undefined}
        onNext={cursor !== null && cursor < images.length - 1 ? () => { setCursor(cursor + 1) } : undefined}
      />
    )
    : null

  return { openAt, lightbox }
}

/**
 * Committed-image tiles plus the failed-slot list.
 * @param props - gallery view model, session-authorized loader, and copy.
 */
export function ImageGallery({ gallery, loadImage, t }: {
  gallery: GenerateImageGallery
  loadImage: GenerateImageFace['loadImage']
  t: TranslateNS<'image2'>
}) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  const keyed = useMemo(() => gallery.images.map((image, index) => ({
    key: `${image.attachmentId}:${String(index)}`,
    image,
    index,
  })), [gallery.images])
  const navigable = useMemo(() => keyed.map(entry => ({ image: entry.image, index: entry.index })), [keyed])
  const { openAt, lightbox } = useGalleryLightbox(navigable, loadImage, t)
  const selectedEntries = keyed.filter(entry => selected.has(entry.key))
  return (
    <div className={css.body}>
      {gallery.images.length > 0 && (
        <>
          {selectedEntries.length > 0 && (
            <SelectionBar
              count={selectedEntries.length}
              canContinue={false}
              onDownload={() => {
                void downloadSelected(selectedEntries, loadImage, t)
              }}
              onContinue={undefined}
              onClear={() => { setSelected(new Set()) }}
              t={t}
            />
          )}
          <div className={css.tiles} data-single={gallery.images.length === 1 || undefined} style={{
            '--image2-tile-width': tileSize(gallery.aspectRatio).width,
            '--image2-tile-height': tileSize(gallery.aspectRatio).height,
          } as CSSProperties}>
            {keyed.map(entry => (
              <GalleryImage
                key={entry.key}
                image={entry.image}
                index={entry.index}
                loadImage={loadImage}
                allowLongForm
                selected={selected.has(entry.key)}
                onSelectedChange={(next) => {
                  setSelected((prev) => {
                    const copy = new Set(prev)
                    if (next) copy.add(entry.key)
                    else copy.delete(entry.key)
                    return copy
                  })
                }}
                onOpen={openAt}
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
              <span className={css.failureError}>{slot.error}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** Reference dimensions used to derive the gallery aspect ratio. */
const TILE_BOX = { width: 200, height: 240 } as const

/** Width:height pairs of the aspect ratios a run can be started with. */
const TILE_RATIOS: Record<string, readonly [number, number]> = {
  '1:1': [1, 1],
  '3:4': [3, 4],
  '9:16': [9, 16],
  '4:3': [4, 3],
  '16:9': [16, 9],
}

/**
 * Fit one run's aspect ratio into the tile box, so a pending tile already has
 * the shape its image will arrive in and nothing reflows on completion.
 * @param aspectRatio - the run's ratio tag; an unknown tag falls back to square.
 * @returns tile width and height in CSS pixels.
 */
export function tileSize(aspectRatio: string): { width: number; height: number } {
  const [w, h] = TILE_RATIOS[aspectRatio] ?? [1, 1]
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
  return (
    <div className={css.tileFailed}>
      <span className={css.tileFailedSlot}>{t('failure.slot', { index: slot.index + 1 })}</span>
      <span className={css.tileFailedError}>{slot.error ?? t('row.failed')}</span>
      {onRetry !== undefined && (
        <button
          type="button"
          className={css.tileRetry}
          disabled={requested}
          aria-label={t('tile.retryNamed', { index: slot.index + 1 })}
          onClick={() => {
            setRequested(true)
            onRetry(slot.index)
          }}
        >
          <IconRefreshOutline14 />
          {t('tile.retry')}
        </button>
      )}
    </div>
  )
}

/**
 * Live slot tiles of one Image2 job: every slot holds its place at the run's
 * aspect ratio from the first frame, and each committed image replaces its own
 * pending tile as it lands.
 * @param props - job slots, the run's ratio, the image loader, and copy.
 */
export function Image2SlotGallery({ slots, aspectRatio, loadImage, onRetry, onUseAsReference, t }: {
  slots: readonly Image2JobSlot[]
  aspectRatio: string
  loadImage: GenerateImageFace['loadImage']
  /** Re-run one failed slot; absent while the job is still working. */
  onRetry: ((index: number) => void) | undefined
  /** Attach one or more committed images to the composer as references. */
  onUseAsReference: (images: readonly GeneratedImage[]) => void
  t: TranslateNS<'image2'>
}) {
  const { width, height } = tileSize(aspectRatio)
  const sizing = {
    '--image2-tile-width': width,
    '--image2-tile-height': height,
  } as CSSProperties
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set())
  const committed = useMemo(() => slots.flatMap(slot => slot.image === undefined
    ? []
    : [{ index: slot.index, image: slot.image }]), [slots])
  const { openAt, lightbox } = useGalleryLightbox(committed, loadImage, t)
  const selectedEntries = committed.filter(entry => selected.has(entry.index))
  return (
    <div className={css.body}>
      {selectedEntries.length > 0 && (
        <SelectionBar
          count={selectedEntries.length}
          canContinue
          onDownload={() => {
            void downloadSelected(selectedEntries, loadImage, t)
          }}
          onContinue={() => {
            onUseAsReference(selectedEntries.map(entry => entry.image))
            setSelected(new Set())
          }}
          onClear={() => { setSelected(new Set()) }}
          t={t}
        />
      )}
      <div className={css.tiles} data-single={slots.length === 1 || undefined} style={sizing}>
        {slots.map(slot => slot.image !== undefined
          ? (
            <GalleryImage
              key={slot.index}
              image={slot.image}
              index={slot.index}
              loadImage={loadImage}
              allowLongForm
              onUseAsReference={(image) => { onUseAsReference([image]) }}
              selected={selected.has(slot.index)}
              onSelectedChange={(next) => {
                setSelected((prev) => {
                  const copy = new Set(prev)
                  if (next) copy.add(slot.index)
                  else copy.delete(slot.index)
                  return copy
                })
              }}
              onOpen={openAt}
              t={t}
            />
          )
          : slot.status === 'failed'
            ? <FailedTile key={slot.index} slot={slot} onRetry={onRetry} t={t} />
            : (
              <PendingTile
                key={slot.index}
                label={slot.status === 'retrying' ? t('tile.retrying') : t('tile.generating')}
              />
            ))}
      </div>
      {lightbox}
    </div>
  )
}
