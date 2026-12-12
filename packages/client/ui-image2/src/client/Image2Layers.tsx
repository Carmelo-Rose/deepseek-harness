/** Original, composite, and individual PNG previews for one Image2 layer split. */
import { useEffect, useRef, useState } from 'react'
import { Button, IconLayersOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { EncodedImageAttachment, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-store'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { Image2GenerateImage, Image2LayerSplit } from '@deepseek-ai/dsh-image2-mode/types'
import { downloadPng } from './download-image.ts'
import type { LayerSplitActivityItem } from './layer-activity.ts'
import type { GenerateImageFace } from './slots.ts'
import row from './GenerateImageRow.module.css'
import css from './Image2Layers.module.css'

/** Session-bound split shared by the result tile. The main page shows progress and the outcome. */
export type SplitImage2Layers = (source: Image2GenerateImage) => void

/**
 * Encode one browser-selected layer source for Host attachment admission.
 * @param file - a PNG, JPEG, or WebP file selected by the user.
 * @returns the original named upload.
 */
export function encodeLayerImage(file: File): Promise<EncodedImageAttachment> {
  const mediaType = file.type
  if (mediaType !== 'image/png' && mediaType !== 'image/jpeg' && mediaType !== 'image/webp') {
    return Promise.reject(new Error())
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => { reject(reader.error ?? new Error()) }
    reader.onload = () => {
      const result = reader.result
      const separator = typeof result === 'string' ? result.indexOf(',') : -1
      if (typeof result !== 'string' || separator < 0) {
        reject(new Error())
        return
      }
      resolve({ mediaType, name: file.name, data: result.slice(separator + 1) })
    }
    reader.readAsDataURL(file)
  })
}

type LayerView = 'original' | 'composite' | number

interface ViewerProps {
  readonly stack: Image2LayerSplit
  readonly loadImage: GenerateImageFace['loadImage']
  readonly t: TranslateNS<'image2'>
}

function layerLabel(index: number, t: TranslateNS<'image2'>): string {
  return index === 0 ? t('layers.background') : t('layers.foreground', { index })
}

function LayerViewer({ stack, loadImage, t }: ViewerProps) {
  const [view, setView] = useState<LayerView>('composite')
  const [urls, setUrls] = useState<readonly string[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [downloadFailed, setDownloadFailed] = useState(false)
  const selectedLayer = typeof view === 'number' ? stack.layers[view] : undefined
  useEffect(() => {
    let live = true
    void Promise.all([stack.source, ...stack.layers].map(ref => loadImage(ref, 'display'))).then(
      (next) => { if (live) setUrls(next) },
      () => { if (live) setLoadFailed(true) },
    )
    return () => { live = false }
  }, [stack, loadImage])
  const previewUrls = urls === null ? []
    : view === 'original' ? urls.slice(0, 1)
      : view === 'composite' ? urls.slice(1)
        : urls.slice(view + 1, view + 2)
  const currentLabel = typeof view === 'number' ? layerLabel(view, t) : (view === 'original' ? t('layers.original') : t('layers.composite'))
  const select = (next: LayerView): void => {
    setView(next)
    setDownloadFailed(false)
  }
  const save = async (layer: ImageAttachmentRef): Promise<void> => {
    setDownloadFailed(false)
    try {
      const url = await loadImage(layer, 'original')
      await downloadPng(url, layer.name ?? 'layer.png', layer.mediaType)
    } catch {
      setDownloadFailed(true)
    }
  }
  if (loadFailed) return <p role="alert" className={css.status}>{t('layers.previewFailed')}</p>
  return (
    <div className={css.viewer}>
      {urls === null ? <p role="status" className={css.status}>{t('layers.loading')}</p> : (
        <div className={css.canvas} role="img" aria-label={currentLabel}>
          {previewUrls.map((url, index) => <img key={index} src={url} alt="" />)}
        </div>
      )}
      <div className={css.controls}>
        <Button size="sm" variant={view === 'original' ? 'outline' : 'ghost'} aria-pressed={view === 'original'} onClick={() => { select('original') }}>
          {t('layers.original')}
        </Button>
        <Button size="sm" variant={view === 'composite' ? 'outline' : 'ghost'} aria-pressed={view === 'composite'} onClick={() => { select('composite') }}>
          {t('layers.composite')}
        </Button>
        {stack.layers.map((_, index) => (
          <Button
            key={index}
            size="sm"
            variant={view === index ? 'outline' : 'ghost'}
            aria-pressed={view === index}
            onClick={() => { select(index) }}
          >
            {layerLabel(index, t)}
          </Button>
        ))}
        <Button
          size="sm"
          variant="primary"
          disabled={selectedLayer === undefined}
          onClick={selectedLayer === undefined ? undefined : () => { void save(selectedLayer) }}
        >
          {t('layers.download')}
        </Button>
        {downloadFailed && <p role="alert" className={css.status}>{t('layers.downloadFailed')}</p>}
      </div>
    </div>
  )
}

/**
 * Show one committed stack on the main page: source, composite, and each layer.
 * @param props - committed sources and layers with their Session-scoped image loader.
 * @returns the layer result card.
 */
export function Image2LayerResult({ stack, loadImage, t }: ViewerProps) {
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => {
    card.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  return (
    <div ref={card} className={row.card} data-image2-layers={stack.splitId} data-state="ok">
      <div className={row.row}>
        <span className={row.icon}><IconLayersOutlineRegular size={14} /></span>
        <span className={row.title}>{t('layers.action')}</span>
        <span className={row.status} role="status">{t('layers.summary', { count: stack.layers.length })}</span>
      </div>
      <LayerViewer stack={stack} loadImage={loadImage} t={t} />
    </div>
  )
}

/**
 * Pending and failed layer splits on the main page, above the composer.
 * @param props - the Session's attempts, dismissal, and copy.
 * @returns nothing while no attempt is waiting or failed.
 */
export function Image2LayerActivity({
  useLayerSplits, dismiss, t,
}: {
  /** Attempts still waiting or failed for this Session. */
  readonly useLayerSplits: SnapshotSelectorHook<readonly LayerSplitActivityItem[]>
  /** Remove one failed attempt from the main page. */
  readonly dismiss: (id: number) => void
  readonly t: TranslateNS<'image2'>
}) {
  const items = useLayerSplits(current => current)
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (items.length === 0) return
    card.current?.scrollIntoView({ block: 'nearest' })
  }, [items])
  if (items.length === 0) return null
  return (
    <div ref={card} className={css.activity}>
      {items.map((item) => {
        const failed = item.phase === 'failed'
        return (
          <div key={item.id} className={row.card} data-image2-layer-activity={item.phase} data-state={failed ? 'failed' : 'running'}>
            <div className={row.row}>
              <span className={row.icon}><IconLayersOutlineRegular size={14} /></span>
              <span className={row.title}>{t('layers.action')}</span>
              <span className={failed ? row.error : row.status} role={failed ? 'alert' : 'status'}>
                {failed ? (item.message || t('layers.failed')) : t('layers.pending')}
              </span>
              {failed && (
                <Button size="sm" variant="ghost" onClick={() => { dismiss(item.id) }}>{t('layers.dismiss')}</Button>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
