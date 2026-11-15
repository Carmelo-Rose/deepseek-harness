import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { Image2ReferenceModelResult } from '@deepseek-ai/dsh-image2-mode/types'
import { image2FailureReasonKey } from './failure-copy.ts'
import { downloadImage, extensionOf } from './ImageGallery.tsx'
import { Image2Lightbox } from './Image2Lightbox.tsx'
import type { GenerateImageFace } from './slots.ts'
import css from './ReferenceModelResults.module.css'

/** One expandable list of the reference-model results recorded by this job. */
export function ReferenceModelResults({ models, loadImage, onUseAsReference, t }: {
  models: readonly Image2ReferenceModelResult[]
  loadImage: GenerateImageFace['loadImage']
  /** Attach one successful reference image and re-enter generate mode. */
  onUseAsReference?: (images: readonly ImageAttachmentRef[]) => void
  t: TranslateNS<'image2'>
}) {
  const [expanded, setExpanded] = useState(false)
  const navigable = useMemo(
    () => models.flatMap(result => result.image === undefined ? [] : [{ image: result.image }]),
    [models],
  )
  const { openAt, lightbox } = useReferenceLightbox(navigable, loadImage, t)
  if (models.length === 0) return null
  return (
    <details
      className={css.results}
      data-image2-reference-models
      onToggle={(event) => { setExpanded(event.currentTarget.open) }}
    >
      <summary className={css.summary}>{summaryOf(models, t)}</summary>
      <div className={css.body}>
        <div className={css.list} data-image2-reference-row>
          {models.map((result) => {
            const reasonKey = image2FailureReasonKey(result.error)
            return (
              <section key={result.model} className={css.model} data-image2-reference-model={result.model}>
                <header className={css.header}>
                  <strong>{t(`referenceModels.model.${result.model}`)}</strong>
                  <span data-status={result.status}>{t(`referenceModels.status.${result.status}`)}</span>
                </header>
                {result.error !== undefined && (
                  <p className={css.error}>{reasonKey === 'stored' ? result.error : t(reasonKey)}</p>
                )}
                {expanded && result.image !== undefined && (
                  <ReferenceImage
                    image={result.image}
                    loadImage={loadImage}
                    t={t}
                    onOpen={(src) => {
                      const index = navigable.findIndex(entry => entry.image === result.image)
                      if (index >= 0) openAt(index, src)
                    }}
                  />
                )}
                {onUseAsReference !== undefined && (
                  <button
                    type="button"
                    className={css.continue}
                    disabled={result.status !== 'succeeded' || result.image === undefined}
                    data-image2-reference-continue={result.model}
                    onClick={() => {
                      if (result.image === undefined) return
                      onUseAsReference([result.image])
                    }}
                  >
                    {t('referenceModels.continue')}
                  </button>
                )}
              </section>
            )
          })}
        </div>
      </div>
      {lightbox}
    </details>
  )
}

function summaryOf(
  models: readonly Image2ReferenceModelResult[],
  t: TranslateNS<'image2'>,
): string {
  if (models.some(model => model.status === 'generating')) {
    return t('referenceModels.summary.generating')
  }
  const ok = models.filter(model => model.status === 'succeeded').length
  const failed = models.filter(model => model.status === 'failed').length
  if (failed > 0) return t('referenceModels.summary.withFailed', { ok, failed, total: models.length })
  return t('referenceModels.summary.done', { ok, total: models.length })
}

/**
 * Same ImageLightbox entry the main gallery / history use: open on the
 * already-loaded display URL, then replace with the stored original when it
 * lands. Prev/next walk the reference images that actually produced a picture.
 */
function useReferenceLightbox(
  images: readonly { image: ImageAttachmentRef }[],
  loadImage: GenerateImageFace['loadImage'],
  t: TranslateNS<'image2'>,
) {
  const [cursor, setCursor] = useState<number | null>(null)
  const [src, setSrc] = useState<string | null>(null)

  const openAt = useCallback((index: number, displaySrc: string) => {
    setCursor(index)
    setSrc(displaySrc)
  }, [])

  const close = useCallback(() => {
    setCursor(null)
    setSrc(null)
  }, [])

  useEffect(() => {
    if (cursor === null) return
    const target = images[cursor]
    if (target === undefined) {
      setCursor(null)
      setSrc(null)
      return
    }
    let live = true
    // Match the main gallery: show the display URL quickly on navigate, then
    // replace with the stored original when that read lands.
    void loadImage(target.image, 'display').then((url) => {
      if (live) setSrc(url)
    }, () => {
      // openAt already put a display URL on screen for the first open.
    })
    void loadImage(target.image, 'original').then((url) => {
      if (live) setSrc(url)
    }, () => {
      // Keep the display URL already on screen when the stored read fails.
    })
    return () => { live = false }
  }, [cursor, images, loadImage])

  const current = cursor === null ? undefined : images[cursor]
  const download = (): void => {
    if (current === undefined) return
    const filename = current.image.name ?? `${t('gallery.image')}.${extensionOf(current.image.mediaType)}`
    void loadImage(current.image, 'original').then((url) => { downloadImage(url, filename) }, () => {
      // A failed read leaves the preview open.
    })
  }
  const lightbox = <Image2Lightbox src={src} name={current?.image.name} t={t} cursor={cursor}
    total={images.length} onCursor={setCursor} onClose={close}
    {...current === undefined ? {} : { onDownload: download }} />

  return { openAt, lightbox }
}

function ReferenceImage({ image, loadImage, t, onOpen }: {
  image: ImageAttachmentRef
  loadImage: GenerateImageFace['loadImage']
  t: TranslateNS<'image2'>
  onOpen: (src: string) => void
}) {
  const [src, setSrc] = useState<string>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    setSrc(undefined)
    setFailed(false)
    void loadImage(image, 'display').then((url) => {
      if (live) setSrc(url)
    }, () => {
      if (live) setFailed(true)
    })
    return () => { live = false }
  }, [image, loadImage])
  if (failed) {
    return (
      <div className={css.thumb}>
        <p className={css.imageError}>{t('gallery.loadFailed')}</p>
      </div>
    )
  }
  if (src === undefined) {
    return (
      <div className={css.thumb}>
        <span className={css.loading}>{t('gallery.loading')}</span>
      </div>
    )
  }
  const name = image.name ?? t('gallery.image')
  return (
    <div className={css.thumb}>
      <button
        type="button"
        className={css.open}
        data-image2-open="reference-thumbnail"
        aria-label={t('gallery.openNamed', { name })}
        onClick={() => { onOpen(src) }}
      >
        <img className={css.image} src={src} alt={name} decoding="async" />
      </button>
    </div>
  )
}
