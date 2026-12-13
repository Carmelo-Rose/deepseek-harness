/** Original, composite, and individual PNG previews for one Image2 layer split. */
import { useEffect, useRef, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { EncodedImageAttachment, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { Image2GenerateImage, Image2LayerSplit } from '@deepseek-ai/dsh-image2-mode/types'
import { downloadPng } from './download-image.ts'
import type { GenerateImageFace } from './slots.ts'
import css from './Image2Layers.module.css'

/** Session-bound operation shared by the gallery and upload entry points. */
export type SplitImage2Layers = (source: Image2GenerateImage) => Promise<Image2LayerSplit>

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

type Preview = { readonly kind: 'pending' }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'ready'; readonly stack: Image2LayerSplit }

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
  const currentLayer = typeof view === 'number' ? stack.layers[view] : undefined
  useEffect(() => {
    let live = true
    void Promise.all([stack.source, ...stack.layers].map(ref => loadImage(ref, 'display'))).then(
      (next) => { if (live) setUrls(next) },
      () => { if (live) setLoadFailed(true) },
    )
    return () => { live = false }
  }, [stack, loadImage])
  const previewUrls = urls === null ? []
    : view === 'original' ? (urls[0] !== undefined ? [urls[0]] : [])
      : view === 'composite' ? urls.slice(1)
        : (urls[view + 1] !== undefined ? [urls[view + 1]] : [])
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
        <Button size="sm" variant="primary" disabled={currentLayer === undefined} onClick={() => {
          if (currentLayer !== undefined) void save(currentLayer)
        }}>
          {t('layers.download')}
        </Button>
        {downloadFailed && <p role="alert" className={css.status}>{t('layers.downloadFailed')}</p>}
      </div>
    </div>
  )
}

/**
 * Show the request or a committed stack in the shared layer dialog.
 * @param loadImage - Session-scoped attachment reader.
 * @param t - Image2 strings.
 * @returns actions to track a request or open a stored stack, plus the dialog.
 */
export function useImage2Layers(loadImage: GenerateImageFace['loadImage'], t: TranslateNS<'image2'>) {
  const [preview, setPreview] = useState<Preview | null>(null)
  const sequence = useRef(0)
  useEffect(() => () => { sequence.current += 1 }, [])

  const start = (task: () => Promise<Image2LayerSplit>): void => {
    const current = ++sequence.current
    setPreview({ kind: 'pending' })
    void task().then(
      (stack) => { if (sequence.current === current) setPreview({ kind: 'ready', stack }) },
      (error: unknown) => {
        if (sequence.current === current) {
          setPreview({ kind: 'failed', message: error instanceof Error ? error.message : '' })
        }
      },
    )
  }
  const open = (stack: Image2LayerSplit): void => {
    sequence.current += 1
    setPreview({ kind: 'ready', stack })
  }
  const dialog = preview === null ? null : (
    <Modal open onClose={() => {
      sequence.current += 1
      setPreview(null)
    }} title={t('layers.action')} closeLabel={t('layers.close')} className={css.dialog} contentClassName={css.content}>
      {preview.kind === 'pending'
        ? <p role="status" className={css.status}>{t('layers.pending')}</p>
        : preview.kind === 'failed'
          ? <p role="alert" className={css.status}>{preview.message || t('layers.failed')}</p>
          : <LayerViewer key={preview.stack.splitId} stack={preview.stack} loadImage={loadImage} t={t} />}
    </Modal>
  )
  return { start, open, dialog }
}

/**
 * Reopen a previously completed split recorded in the Session.
 * @param props - committed sources and layers with their Session-scoped image loader.
 * @returns a result card and layer dialog.
 */
export function Image2LayerResult({ stack, loadImage, t }: ViewerProps) {
  const { open, dialog } = useImage2Layers(loadImage, t)
  return (
    <div className={css.card} data-image2-layers={stack.splitId}>
      <span>{t('layers.summary', { count: stack.layers.length })}</span>
      <Button size="sm" variant="outline" onClick={() => { open(stack) }}>{t('layers.open')}</Button>
      {dialog}
    </div>
  )
}
