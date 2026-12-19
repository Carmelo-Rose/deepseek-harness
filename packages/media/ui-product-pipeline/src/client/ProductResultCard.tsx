/** Explicit partial results and source-limited manual retries for product image jobs. */
import { createPortal } from 'react-dom'
import type { ProductColorOptions, ProductColors } from '@deepseek-ai/dsh-product-pipeline/types'
import { Swatches, type ReadColors } from './ProductColors.tsx'
import { useCallback, useEffect, useState } from 'react'
import { Button, ImageLightbox, useClipboardCopy } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ProductPipelineJobSettledEventData } from '@deepseek-ai/dsh-product-pipeline/types'
import { uiActionTarget, type UiActionRecorder } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import { productSetUserMessage } from './prompt.ts'
import type {} from './result-definition.ts'
import css from './ProductResultCard.module.css'

/** Current published directory and image entries, not a historical image archive. */
export interface ProductResultPreview {
  readonly directory: string
  readonly files: readonly string[]
}

/** Composer and published-file reads scoped to the receiving result. */
export interface ProductResultActions {
  readonly readColors?: ReadColors
  readonly redo?: (path: string, job: string, file: string, colors: ProductColors) => Promise<void>
  /**
   * Read the current published directory and image list.
   * @param relativePath - source-relative product folder.
   * @param signal - cancelled when the result leaves the page.
   * @returns current output; rejects when unavailable.
   */
  readonly readPreview: (relativePath: string, signal: AbortSignal) => Promise<ProductResultPreview>
  /**
   * Resolve a published image to its authenticated HTTP route.
   * @param relativePath - source-relative product folder.
   * @param file - published image entry.
   * @returns document-relative image URL.
   */
  readonly previewHref: (relativePath: string, file: string) => string
  /**
   * Insert the retry request into an empty composer without submitting it.
   * @param text - request limited to safe failed main-image sources.
   * @returns whether the draft was inserted or existing composer work was retained.
   */
  readonly prefillRetry: (text: string) => 'filled' | 'occupied'
  /** Local click log. */
  readonly recordUiAction?: UiActionRecorder
}

/**
 * Render the durable result and every failed source recorded by the job.
 * @param props - persistent outcome, translated copy, and a manual draft action.
 * @returns a result card whose retry request includes only safe failed main sources.
 */
export function ProductResultCard({ node, readColors, redo, prefillRetry, readPreview, previewHref, recordUiAction = () => undefined, t }:
  Pick<PropsRuntime<'conversation.chat.node', 'product-pipeline-result'>, 'node'>
  & PropsLocale<'productPipeline'> & ProductResultActions) {
  const result: ProductPipelineJobSettledEventData = node.data
  const [feedback, setFeedback] = useState<'filled' | 'occupied' | undefined>()
  const [preview, setPreview] = useState<ProductResultPreview>()
  const [unavailable, setUnavailable] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [cursor, setCursor] = useState<number | null>(null)
  const [dialog, setDialog] = useState<Element | null>(null)
  const closePreview = useCallback(() => { setDialog(null); setCursor(null) }, [])
  const openPreview = useCallback((): void => {
    recordUiAction('product-pipeline', 'preview', uiActionTarget(result.jobId))
    setCursor(0)
  }, [recordUiAction, result.jobId])
  const retryPreview = useCallback((): void => { setAttempt(value => value + 1) }, [])
  const hasOutput = result.publishedFiles.length > 0
  useEffect(() => {
    const abort = new AbortController()
    setPreview(undefined)
    setUnavailable(false)
    setCursor(null)
    if (hasOutput) {
      void readPreview(result.relativePath, abort.signal).then((value) => {
        if (!abort.signal.aborted) setPreview(value)
      }, () => {
        if (!abort.signal.aborted) setUnavailable(true)
      })
    }
    return () => { abort.abort() }
  }, [hasOutput, result.jobId, result.relativePath, readPreview, attempt])
  const files = preview?.files.filter(file => result.publishedFiles.includes(file)) ?? []
  const file = cursor === null ? undefined : files[cursor]
  const { copied, onCopy } = useClipboardCopy(preview?.directory ?? '')
  const failures = result.main?.failed ?? []
  const retryStems = failures.filter(frame => frame.retryable).map(frame => frame.stem)
  const selected = result.branches.filter(branch => branch.status !== 'not-selected')
  const legacyFailures = result.main === undefined
    ? result.branches.find(branch => branch.branch === 'main')?.failedSources ?? [] : []
  const retry = useCallback((): void => {
    recordUiAction('product-pipeline', 'retry', uiActionTarget(result.jobId))
    const text = productSetUserMessage(result.relativePath, [
      t('prompt.range', { label: t('range.main'), range: 'main' }),
      ...(result.hasColors ? [t('color.retry', { id: result.jobId })] : []),
      t('result.retry.sources', { sources: JSON.stringify(retryStems) }),
    ].join('\n'))
    setFeedback(prefillRetry(text))
  }, [prefillRetry, recordUiAction, result.hasColors, result.jobId, result.relativePath, retryStems, t])
  // Only a failed directory read marks the card unavailable. An image error stays in the lightbox.
  // React portal focus bubbles to this card. Keep the extra controls inside the lightbox focus cycle.
  return <section onFocusCapture={(event) => {
    if (cursor !== null) setDialog(event.target.closest('[role="dialog"]'))
  }} className={css.card} aria-label={t('result.title')} data-product-result={result.jobId}>
    <div className={css.location}>
      <code className={css.path}>{preview?.directory ?? result.relativePath}</code>
      {hasOutput && <div className={css.controls}>
        <Button variant="ghost" size="sm" disabled={preview === undefined} onClick={onCopy}>
          {copied ? t('result.copied') : t('result.copy')}
        </Button>
        <Button variant="outline" size="sm" disabled={unavailable || files.length === 0} onClick={openPreview}>
          {preview === undefined && !unavailable ? t('result.preview.loading') : t('result.preview')}
        </Button>
      </div>}
    </div>
    {hasOutput && unavailable && <div className={css.notice} role="status">
      <span>{t('result.preview.failed')}</span>
      <Button variant="ghost" size="sm" onClick={retryPreview}>{t('picker.retry')}</Button>
    </div>}
    {preview !== undefined && files.length === 0 && <p className={css.hint} role="status">{t('result.preview.empty')}</p>}
    {result.overall !== 'succeeded' && <details className={css.details}>
      <summary className={css.status} data-outcome={result.overall}>{t(`result.${result.overall}`)}</summary>
      {result.main !== undefined && <p className={css.summary}>
        {t('result.main.count', { completed: result.main.completed, total: result.main.planned })}
      </p>}
      <ul className={css.branches}>{selected.map(branch => <li key={branch.branch}>
        {t(`result.branch.${branch.branch}`)}{t('result.separator')}{t(branch.status === 'succeeded'
          ? 'result.branch.succeeded' : 'result.branch.failed')}
      </li>)}</ul>
      {failures.length > 0 && <ul className={css.failures} aria-label={t('result.failures')}>
        {failures.map(frame => <li key={frame.stem} className={css.failure}>
          <span className={css.file}>{frame.name}</span>
          <span>{frame.attempts === null ? t('result.attempts.unknown') : t('result.attempts', { count: frame.attempts })}</span>
          <span className={css.reason}>{t(`result.reason.${frame.reasonCode}`)}</span>
        </li>)}
      </ul>}
      {legacyFailures.length > 0 && <ul className={css.failures} aria-label={t('result.failures')}>
        {legacyFailures.map(name => <li key={name} className={css.failure}><span className={css.file}>{name}</span></li>)}
      </ul>}
      {failures.some(frame => !frame.retryable) && <p className={css.hint}>{t('result.verify')}</p>}
      {retryStems.length > 0 && <div className={css.actions}>
        <Button variant="outline" size="sm" onClick={retry}>{t('result.retry')}</Button>
        <span className={css.hint}>{t('result.retry.hint')}</span>
      </div>}
      {feedback !== undefined && <p className={css.hint} role="status">{t(`result.prefill.${feedback}`)}</p>}
    </details>}
    {file && dialog && redo && readColors && createPortal(
      <Redo key={file} file={file} result={result} read={readColors} redo={redo} t={t} />, dialog)}
    {file !== undefined && cursor !== null && <ImageLightbox
      src={previewHref(result.relativePath, file) + '&display=1'} alt={file}
      labels={{
        dialog: t('result.preview'), close: t('template.preview.close'),
        ...(files.length > 1 ? {
          prev: t('template.preview.prev'), next: t('template.preview.next'),
          position: t('template.preview.position', { n: cursor + 1, total: files.length }),
        } : {}),
      }}
      onClose={closePreview}
      {...(files.length > 1 ? {
        onPrev: () => { setCursor((cursor - 1 + files.length) % files.length) },
        onNext: () => { setCursor((cursor + 1) % files.length) },
        thumbnails: files.map((entry, index) => ({
          src: `${previewHref(result.relativePath, entry)}&thumb=1`, label: t('template.preview.thumb', { n: index + 1 }),
        })),
        thumbnailIndex: cursor, onSelectThumbnail: setCursor,
      } : {})}
    />}
  </section>
}

function Redo({ file, result, read, redo, t }: PropsLocale<'productPipeline'> & {
  file: string
  result: ProductPipelineJobSettledEventData
  read: ReadColors
  redo: NonNullable<ProductResultActions['redo']>
}) {
  const [view, setView] = useState<'closed' | 'menu' | 'loading' | 'choose' | 'sending' | 'sent' | 'failed' | 'error'>('closed')
  const [options, setOptions] = useState<ProductColorOptions>()
  const [color, setColor] = useState('')
  const page = /_(\d{2})\.(?:jpg|png)$/u.exec(file)?.[1]
  const sku = /^SKU\/SKU([1-9]\d*)\.png$/u.exec(file)?.[1]
  let target: string | undefined
  if (file.startsWith('主图/')) target = 'main:' + file.slice(3, -4)
  else if (sku) target = 'sku:' + sku
  else if (page) target = 'images:' + page
  else target = undefined
  const load = useCallback((): void => {
    setView('loading')
    void read({ relativePath: result.relativePath }).then((value) => {
      setOptions(value)
      setView('choose')
    }, () => { setView('error') })
  }, [read, result.relativePath])
  const submitRedo = useCallback((): void => {
    if (options === undefined || target === undefined) return
    setView('sending')
    void redo(result.relativePath, result.jobId, file, { version: options.version, overrides: [{ target, color }] })
      .then(() => { setView('sent') }, () => { setView('failed') })
  }, [color, file, options, redo, result.jobId, result.relativePath, target])
  if (!target) return null
  return <div className={css.redo}>
    <button type="button" aria-label={t('color.more')} aria-expanded={view !== 'closed'}
      disabled={view === 'sending' || view === 'loading'}
      onClick={() => { setView(view === 'closed' ? 'menu' : 'closed') }}>⋯</button>
    {view !== 'closed' && <div className={css.choices} onMouseDown={(event) => { event.stopPropagation() }}>
      {view === 'menu' && <Button variant="ghost" size="sm" onClick={load}>{t('color.redo')}</Button>}
      {view === 'loading' && <span role="status">{t('color.loading')}</span>}
      {view === 'error' && <Button size="sm" variant="ghost" onClick={load}>{t('picker.retry')}</Button>}
      {view === 'choose' && options && <>
        <strong>{t('color.redo')}</strong>
        <Swatches options={target.startsWith('sku:') || target.startsWith('images:') ? options.colors.filter(item => options.frames.some(frame => frame.stem === item.name)) : options.colors}
          value={color} choose={setColor} label={t('color.redo')} />
        <Button variant="primary" size="sm" disabled={!color} onClick={submitRedo}>{t('color.submit')}</Button>
      </>}
      {view === 'sending' && <span role="status">{t('color.submit')}…</span>}
      {view === 'sent' && <span role="status">{t('color.sent')}</span>}
      {view === 'failed' && <span role="alert">{t('color.failed')}</span>}
    </div>}
  </div>
}
