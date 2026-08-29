import { useCallback, useEffect, useState } from 'react'
import { IconDownloadOutline16, ImageLightbox } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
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

function GalleryImage({ image, index, loadImage, t }: {
  image: GeneratedImage
  index: number
  loadImage: GenerateImageFace['loadImage']
  t: TranslateNS<'image2'>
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
