/** Original and composited PNG previews for one Image2 layer split. */
import { useCallback, useEffect, useState } from 'react'
import {
  Button, IconDownloadOutlineRegular, IconEyeOffOutlineRegular, IconEyeOutlineRegular,
  IconLayersOutlineRegular, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Image2GenerateImage, Image2LayerSplit } from '@deepseek-ai/dsh-image2-mode/types'
import { downloadPng, savePngBlob } from './download-image.ts'
import type { GenerateImageFace } from './slots.ts'
import row from './GenerateImageRow.module.css'
import css from './Image2Layers.module.css'

/** Session-bound split shared by the result tile. The main page shows progress and the outcome. */
export type SplitImage2Layers = (source: Image2GenerateImage) => void

type LayerView = 'original' | 'composite'

interface ViewerProps {
  readonly stack: Image2LayerSplit
  readonly loadImage: GenerateImageFace['loadImage']
  readonly t: TranslateNS<'image2'>
}

function layerLabel(index: number, t: TranslateNS<'image2'>): string {
  return index === 0 ? t('layers.background') : t('layers.foreground', { index })
}

async function visibleLayersPng(
  stack: Image2LayerSplit,
  visible: readonly boolean[],
  loadImage: GenerateImageFace['loadImage'],
): Promise<Blob> {
  const bitmaps: ImageBitmap[] = []
  try {
    for (const [index, layer] of stack.layers.entries()) {
      if (!visible[index]) continue
      const imageUrl = await loadImage(layer, 'original')
      const response = await fetch(imageUrl)
      if (!response.ok) throw /* plain-error: visibleLayersPng throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Layer image could not be loaded')
      bitmaps.push(await createImageBitmap(await response.blob()))
    }
    const first = bitmaps[0]
    if (first === undefined) throw /* plain-error: visibleLayersPng throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('No visible layers')
    const canvas = document.createElement('canvas')
    canvas.width = first.width
    canvas.height = first.height
    const context = canvas.getContext('2d')
    if (context === null) throw /* plain-error: visibleLayersPng throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Canvas is unavailable')
    for (const bitmap of bitmaps) context.drawImage(bitmap, 0, 0)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob === null) reject(/* plain-error: visibleLayersPng constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('PNG encoding failed'))
        else resolve(blob)
      }, 'image/png')
    })
  } finally {
    for (const bitmap of bitmaps) bitmap.close()
  }
}

function LayerViewer({ stack, loadImage, t }: ViewerProps) {
  const [view, setView] = useState<LayerView>('composite')
  const [urls, setUrls] = useState<readonly string[] | null>(null)
  const [visible, setVisible] = useState<readonly boolean[]>(() => stack.layers.map(() => true))
  const [loadFailed, setLoadFailed] = useState(false)
  const [downloadFailed, setDownloadFailed] = useState(false)
  const visibleCount = visible.filter(Boolean).length
  useEffect(() => {
    let live = true
    setLoadFailed(false)
    void Promise.all([stack.source, ...stack.layers].map(ref => loadImage(ref, 'display'))).then(
      (next) => { if (live) setUrls(next) },
      () => { if (live) setLoadFailed(true) },
    )
    return () => { live = false }
  }, [stack, loadImage])
  const showComposite = useCallback((): void => { setView('composite') }, [])
  const showOriginal = useCallback((): void => { setView('original') }, [])
  const showAll = useCallback((): void => {
    setView('composite')
    setVisible(stack.layers.map(() => true))
  }, [stack.layers])
  const toggleLayer = useCallback((index: number): void => {
    setView('composite')
    setVisible(current => current.map((item, itemIndex) => itemIndex === index ? !item : item))
  }, [])
  const save = useCallback(async (layer: ImageAttachmentRef): Promise<void> => {
    setDownloadFailed(false)
    try {
      const url = await loadImage(layer, 'original')
      await downloadPng(url, layer.name ?? 'layer.png', layer.mediaType)
    } catch {
      setDownloadFailed(true)
    }
  }, [loadImage])
  const saveComposite = useCallback(async (): Promise<void> => {
    setDownloadFailed(false)
    if (visibleCount === 0) return
    try {
      savePngBlob(await visibleLayersPng(stack, visible, loadImage), t('layers.compositeFilename'))
    } catch {
      setDownloadFailed(true)
    }
  }, [loadImage, stack, t, visible, visibleCount])
  const downloadComposite = useCallback((): void => { void saveComposite() }, [saveComposite])
  let previewUrls: readonly string[]
  if (urls === null) previewUrls = []
  else if (view === 'original') previewUrls = urls.slice(0, 1)
  else previewUrls = urls.slice(1).filter((_, index) => visible[index])
  const currentLabel = view === 'original' ? t('layers.original') : t('layers.composite')
  let preview
  if (loadFailed) preview = <p role="alert" className={css.status}>{t('layers.previewFailed')}</p>
  else if (urls === null) preview = <p role="status" className={css.status}>{t('layers.loading')}</p>
  else {
    preview = (
      <div className={css.canvas} role="img" aria-label={currentLabel}>
        {previewUrls.map((url, index) => <img key={index} src={url} alt="" />)}
      </div>
    )
  }
  return (
    <div className={css.result}>
      <div className={css.previewColumn}>
        {preview}
        <div className={css.previewFooter}>
          <div className={css.viewSwitch}>
            <Button size="sm" variant={view === 'composite' ? 'outline' : 'ghost'}
              aria-pressed={view === 'composite'} onClick={showComposite}>
              {t('layers.composite')}
            </Button>
            <Button size="sm" variant={view === 'original' ? 'outline' : 'ghost'}
              aria-pressed={view === 'original'} onClick={showOriginal}>
              {t('layers.original')}
            </Button>
          </div>
          <span className={css.visibleSummary} role="status">
            {t('layers.visibleSummary', { visible: visibleCount, count: stack.layers.length })}
          </span>
        </div>
      </div>
      <div className={css.layerPanel}>
        <div className={css.layerHeader}>
          <span className={css.layerHeading}>{t('layers.listTitle')}</span>
          <Button size="sm" variant="ghost" disabled={visibleCount === stack.layers.length} onClick={showAll}>
            {t('layers.showAll')}
          </Button>
        </div>
        <ul className={css.layerList}>
          {stack.layers.map((layer, index) => {
            const label = layerLabel(index, t)
            const isVisible = visible[index] ?? false
            const visibilityLabel = isVisible ? t('layers.hideLayer', { name: label }) : t('layers.showLayer', { name: label })
            const imageUrl = urls?.[index + 1]
            return (
              <LayerRow key={`${layer.attachmentId}:${index}`} layer={layer} index={index} label={label}
                isVisible={isVisible} visibilityLabel={visibilityLabel}
                downloadLabel={t('layers.downloadLayerNamed', { name: label })}
                imageUrl={imageUrl} toggleLayer={toggleLayer} save={save} />
            )
          }).reverse()}
        </ul>
        <Button
          size="sm"
          variant="primary"
          className={css.downloadComposite}
          disabled={visibleCount === 0}
          onClick={downloadComposite}
          icon={<IconDownloadOutlineRegular size={16} aria-hidden="true" />}
        >
          {t('layers.downloadComposite')}
        </Button>
        {downloadFailed && <p role="alert" className={css.status}>{t('layers.downloadFailed')}</p>}
      </div>
    </div>
  )
}

function LayerRow({ layer, index, label, isVisible, visibilityLabel, downloadLabel, imageUrl, toggleLayer, save }: {
  layer: ImageAttachmentRef
  index: number
  label: string
  isVisible: boolean
  visibilityLabel: string
  downloadLabel: string
  imageUrl: string | undefined
  toggleLayer: (index: number) => void
  save: (layer: ImageAttachmentRef) => Promise<void>
}) {
  const toggleVisibility = useCallback((): void => { toggleLayer(index) }, [index, toggleLayer])
  const download = useCallback((): void => { void save(layer) }, [layer, save])
  return (
    <li className={css.layerRow} data-visible={isVisible}>
      <Tooltip portal label={visibilityLabel} side="left" delayMs={500}>
        <Button
          size="sm"
          variant="ghost"
          className={css.iconButton}
          aria-label={visibilityLabel}
          aria-pressed={isVisible}
          onClick={toggleVisibility}
          icon={isVisible
            ? <IconEyeOutlineRegular size={16} aria-hidden="true" />
            : <IconEyeOffOutlineRegular size={16} aria-hidden="true" />}
        />
      </Tooltip>
      <span className={css.thumbnail}>
        {imageUrl !== undefined && <img src={imageUrl} alt="" />}
      </span>
      <span className={css.layerName}>{label}</span>
      <Tooltip portal label={downloadLabel} side="left" delayMs={500}>
        <Button
          size="sm"
          variant="ghost"
          className={css.iconButton}
          aria-label={downloadLabel}
          onClick={download}
          icon={<IconDownloadOutlineRegular size={16} aria-hidden="true" />}
        />
      </Tooltip>
    </li>
  )
}

/**
 * Show one committed stack on the main page: source, composite, and each layer.
 * @param props - committed sources and layers with their Session-scoped image loader.
 * @returns the layer result card.
 */
export function Image2LayerResult({ stack, loadImage, t }: ViewerProps) {
  return (
    <div className={`${row.card} ${css.frame}`} data-image2-layers={stack.splitId} data-state="ok">
      <div className={row.row}>
        <span className={row.icon}><IconLayersOutlineRegular size={14} /></span>
        <span className={row.title}>{t('layers.action')}</span>
        <span className={row.status} role="status">{t('layers.summary', { count: stack.layers.length })}</span>
      </div>
      <LayerViewer key={stack.splitId} stack={stack} loadImage={loadImage} t={t} />
    </div>
  )
}
