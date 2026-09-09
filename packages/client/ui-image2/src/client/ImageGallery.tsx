import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import {
  IconDownloadOutline16, IconFullscreenOutline16, IconPaperclipOutline16, IconRefreshOutline14,
  ImageLightbox,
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

/**
 * Height:width ratio past which an image is read as long-form (a marketing
 * detail page rather than a picture): cropping one to a tile hides the whole
 * point of it, so long-form tiles scroll their full length instead.
 */
const LONG_FORM_RATIO = 1.9

function GalleryImage({ image, index, loadImage, t, onUseAsReference, allowLongForm = false }: {
  image: GeneratedImage
  index: number
  loadImage: GenerateImageFace['loadImage']
  t: TranslateNS<'image2'>
  /** Attach this image to the composer as a reference; absent hides the action. */
  onUseAsReference?: (image: GeneratedImage) => void
  /** Long-form results use a scrollable preview. */
  allowLongForm?: boolean
}) {
  const [src, setSrc] = useState<string | null>(null)
  const [error, setError] = useState(false)
  const [open, setOpen] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const close = useCallback(() => { setOpen(false) }, [])

  useEffect(() => {
    let live = true
    setError(false)
    setSrc(null)
    void loadImage(image).then((url) => { if (live) setSrc(url) }).catch(() => { if (live) setError(true) })
    return () => { live = false }
  }, [image, loadImage, attempt])

  const name = image.name ?? t('gallery.image')
  const filename = image.name ?? `${t('gallery.image')}-${String(index + 1)}.${extensionOf(image.mediaType)}`
  const longForm = allowLongForm && image.height >= image.width * LONG_FORM_RATIO
  if (error) {
    return (
      <button type="button" className={css.tileError} onClick={() => { setAttempt(attempt + 1) }}>
        {t('gallery.loadFailed')}
      </button>
    )
  }
  return (
    <>
      <div className={css.tile} data-long={longForm || undefined}>
        {/* Long-form: a scroll frame rather than a button, because reading the
            page is the gesture here — opening the original gets its own
            control in the action row below. */}
        {longForm
          ? (
            <div className={css.tileScroll} tabIndex={0} role="region" aria-label={t('gallery.number', { index: index + 1 })}>
              {src === null
                ? <span className={css.tileLoading}>{t('gallery.loading')}</span>
                : <img className={css.tileLongImage} src={src} alt={name} onError={() => { setError(true) }} />}
            </div>
          )
          : (
            <button
              type="button"
              className={css.tileButton}
              disabled={src === null}
              title={t('gallery.open')}
              aria-label={t('gallery.openNamed', { name })}
              onClick={() => { if (src !== null) setOpen(true) }}
            >
              {src === null
                ? <span className={css.tileLoading}>{t('gallery.loading')}</span>
                : <img className={css.tileImage} src={src} alt={name} onError={() => { setError(true) }} />}
            </button>
          )}
        {src !== null && (
          <div className={css.tileFooter}>
            <div className={css.tileCaption}>
              <span>{t('gallery.number', { index: index + 1 })}</span>
              <span>{t('gallery.dimensions', { width: image.width, height: image.height })}</span>
            </div>
            <div className={css.tileActions}>
              <button
                type="button"
                className={css.tileAction}
                title={t('gallery.open')}
                aria-label={longForm ? t('gallery.openNamed', { name }) : t('gallery.open')}
                onClick={() => { setOpen(true) }}
              >
                <IconFullscreenOutline16 size={14} />
                {t('gallery.open')}
              </button>
              {onUseAsReference !== undefined && (
                <button
                  type="button"
                  className={css.tileAction}
                  title={t('gallery.useAsReference')}
                  aria-label={t('gallery.useAsReferenceNamed', { name })}
                  onClick={() => { onUseAsReference(image) }}
                >
                  <IconPaperclipOutline16 size={14} />
                  {t('gallery.continue')}
                </button>
              )}
              <button
                type="button"
                className={css.tileAction}
                title={t('gallery.download')}
                aria-label={t('gallery.downloadNamed', { name })}
                onClick={() => { downloadImage(src, filename) }}
              >
                <IconDownloadOutline16 size={14} />
                {t('gallery.download')}
              </button>
            </div>
          </div>
        )}
      </div>
      {open && src !== null && (
        <ImageLightbox
          src={src}
          alt={name}
          labels={{ dialog: t('lightbox.dialog'), close: t('lightbox.close') }}
          onClose={close}
        />
      )}
    </>
  )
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
  return (
    <div className={css.body}>
      {gallery.images.length > 0 && (
        <div className={css.tiles} data-single={gallery.images.length === 1 || undefined} style={{
          '--image2-tile-width': tileSize(gallery.aspectRatio).width,
          '--image2-tile-height': tileSize(gallery.aspectRatio).height,
        } as CSSProperties}>
          {gallery.images.map((image, index) => (
            <GalleryImage key={`${image.attachmentId}:${String(index)}`} image={image} index={index} loadImage={loadImage} allowLongForm t={t} />
          ))}
        </div>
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
  /** Attach one committed image to the composer as a reference. */
  onUseAsReference: (image: GeneratedImage) => void
  t: TranslateNS<'image2'>
}) {
  const { width, height } = tileSize(aspectRatio)
  const sizing = {
    '--image2-tile-width': width,
    '--image2-tile-height': height,
  } as CSSProperties
  return (
    <div className={css.body}>
      <div className={css.tiles} data-single={slots.length === 1 || undefined} style={sizing}>
        {slots.map(slot => slot.image !== undefined
          ? (
            <GalleryImage
              key={slot.index}
              image={slot.image}
              index={slot.index}
              loadImage={loadImage}
              allowLongForm
              onUseAsReference={onUseAsReference}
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
    </div>
  )
}
