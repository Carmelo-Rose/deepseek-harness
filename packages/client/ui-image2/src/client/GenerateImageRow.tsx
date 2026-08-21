// generate_image toolview: a self-owned row (icon + title + prompt summary +
// slot-count status) whose settled body is the result gallery — one tile per
// committed attachment, click-to-preview through the shared lightbox, and a
// per-tile download. Meta carries attachment references only, never image
// bytes, so the row stays a small durable-log projection.

import { useCallback, useEffect, useState } from 'react'
import {
  IconDownloadOutline16, IconInspectOutline12, IconSparkle16, ImageLightbox, StateDot,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import { galleryOf, type GeneratedImage, type GenerateImageGallery } from './meta.ts'
import type { GenerateImageFace } from './slots.ts'
import css from './GenerateImageRow.module.css'

/** Full generate_image row props: the keyed toolview shares plus the image face. */
export type GenerateImageRowProps = ToolCallViewProps
  & InjectFace<GenerateImageFace>
  & PropsLocale<'image2'>

/** First line of the call's `prompt` argument for the collapsed summary. */
function promptSummary(argsRaw: string): string {
  try {
    const parsed = JSON.parse(argsRaw) as { prompt?: unknown }
    if (typeof parsed.prompt === 'string' && parsed.prompt !== '') {
      const newline = parsed.prompt.indexOf('\n')
      return newline === -1 ? parsed.prompt : parsed.prompt.slice(0, newline)
    }
  } catch {
    // Non-JSON args (mid-stream truncation): fall through to the raw string.
  }
  const newline = argsRaw.indexOf('\n')
  return newline === -1 ? argsRaw : argsRaw.slice(0, newline)
}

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

/** One gallery tile: retryable load, click-to-preview, hover download. */
function GalleryImage({ image, index, loadImage, t }: {
  image: GeneratedImage
  index: number
  loadImage: GenerateImageFace['loadImage']
  t: TranslateNS<'image2'>
}) {
  const [src, setSrc] = useState<string | null>(null)
  const [error, setError] = useState(false)
  const [open, setOpen] = useState(false)
  // Retry re-arms the one load effect below, so every attempt — first load or
  // retry — runs under the same liveness guard and the same reset.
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
  if (error) {
    return (
      <button type="button" className={css.tileError} onClick={() => { setAttempt(attempt + 1) }}>
        {t('gallery.loadFailed')}
      </button>
    )
  }
  return (
    <>
      <div className={css.tile}>
        <button
          type="button"
          className={css.tileButton}
          title={t('gallery.open')}
          aria-label={t('gallery.openNamed', { name })}
          onClick={() => { if (src !== null) setOpen(true) }}
        >
          {src === null
            ? <span className={css.tileLoading}>{t('gallery.loading')}</span>
            : <img className={css.tileImage} src={src} alt={name} />}
        </button>
        {src !== null && (
          <button
            type="button"
            className={css.tileDownload}
            title={t('gallery.download')}
            aria-label={t('gallery.downloadNamed', { name })}
            onClick={() => { downloadImage(src, filename) }}
          >
            <IconDownloadOutline16 size={14} />
          </button>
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

/** The settled body: committed-image tiles plus the failed-slot list. */
function Gallery({ gallery, loadImage, t }: {
  gallery: GenerateImageGallery
  loadImage: GenerateImageFace['loadImage']
  t: TranslateNS<'image2'>
}) {
  return (
    <div className={css.body}>
      {gallery.images.length > 0 && (
        <div className={css.tiles}>
          {gallery.images.map((image, index) => (
            <GalleryImage key={`${image.attachmentId}:${String(index)}`} image={image} index={index} loadImage={loadImage} t={t} />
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

/** Reading of the status pill derived from the call state and slot outcomes. */
type RowReading = 'running' | 'ok' | 'partial' | 'failed' | 'error' | 'stopped'

/**
 * Render one `generate_image` call: the summary row plus, once settled, the
 * committed-image gallery and failed-slot list.
 * @param props - Tool call lifecycle data, the image resolver face, and the image2 locale seat.
 * @returns The generate_image tool row.
 */
export function GenerateImageRow({ toolName, block, inspect, loadImage, t }: GenerateImageRowProps) {
  const running = !('kind' in block)
  const gallery = galleryOf(block)
  const stopped = !running && block.error?.code === 'interrupted'
  const reading: RowReading = running ? 'running'
    : stopped ? 'stopped'
      : block.isError ? 'error'
        : gallery === null ? 'ok'
          : gallery.images.length === 0 ? 'failed'
            : gallery.failedSlots.length > 0 ? 'partial'
              : 'ok'
  const argsRaw = running ? block.argsRaw : (block.call?.argsRaw ?? '')
  const status = reading === 'running' ? t('row.running')
    : reading === 'failed' ? t('row.failed')
      : reading === 'partial' ? t('row.partial')
        : reading === 'ok' && gallery !== null
          ? t('row.summary', {
            succeeded: gallery.images.length,
            variants: gallery.variants,
            ratio: gallery.aspectRatio,
          })
          : ''
  return (
    <div className={css.card} data-tool={toolName} data-state={reading}>
      <div className={css.row}>
        <span className={css.icon}>
          {reading === 'error' || reading === 'failed'
            ? <StateDot state="error" />
            : reading === 'stopped'
              ? <StateDot state="warning" />
              : <IconSparkle16 size={14} />}
        </span>
        <span className={css.title}>{t('row.title')}</span>
        <span className={css.separator} aria-hidden />
        <span className={reading === 'error' ? css.error : css.summary}>{promptSummary(argsRaw)}</span>
        {status !== '' && <span className={css.status}>{status}</span>}
        {inspect !== undefined && (
          <button type="button" className={css.inspect} aria-label="Inspect" onClick={inspect}>
            <IconInspectOutline12 />
          </button>
        )}
      </div>
      {gallery !== null && <Gallery gallery={gallery} loadImage={loadImage} t={t} />}
    </div>
  )
}
