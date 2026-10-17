/** Private fixed-master template creation and per-page review surface. */
import { useEffect, useRef, useState, type MutableRefObject, type PointerEvent } from 'react'
import { Button, ImageLightbox } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { ProductTemplateChoice } from '@deepseek-ai/dsh-product-pipeline/types'
import type {
  CreateTemplateDraft, SubmitTemplateDraft, TemplateDraft, TemplateLockedRect, TemplateReviewerChecks, UpdateTemplateDraft,
} from '@deepseek-ai/dsh-product-pipeline/template-authoring'
import css from './TemplateAuthoringPage.module.css'

/** Remote calls offered by the product-set Host. */
export interface TemplateAuthoringApi {
  readonly list: () => Promise<readonly TemplateDraft[]>
  readonly create: (request: CreateTemplateDraft) => Promise<TemplateDraft>
  readonly update: (request: UpdateTemplateDraft) => Promise<TemplateDraft>
  readonly submit: (request: SubmitTemplateDraft) => Promise<TemplateDraft>
  readonly preview: (request: { id: string; slot: string; sample?: number }) => Promise<TemplateDraft>
  readonly resume: (request: { id: string }) => Promise<TemplateDraft>
}

/** Creator view that leaves the normal product-set picker available behind it. */
export interface TemplateAuthoringPageProps {
  readonly api: TemplateAuthoringApi
  readonly capability: {
    readonly assetRoute: string
    readonly paidLimit: number
    readonly maxAssetBytes: number
    readonly paidEnabled: boolean
  }
  readonly templates: readonly ProductTemplateChoice[]
  readonly onClose: () => void
  readonly panelRef: MutableRefObject<HTMLDivElement | null>
  readonly t: TranslateNS<'productPipeline'>
}

const EMPTY_CHECKS: TemplateReviewerChecks = { pose: false, edges: false, text: false, logo: false, claims: false }
const EMPTY_SUBMISSION_CHECKS: SubmitTemplateDraft['confirmed'] = {
  pageCount: false, order: false, dimensions: false, textAndLogo: false, replacementRegions: false,
}
const DEFAULT_CREATE: CreateTemplateDraft = {
  name: { zh: '', en: '' }, description: { zh: '', en: '' },
  brand: { id: '', zh: '', en: '', order: 0 },
  category: { id: '', zh: '', en: '', order: 0 },
  photography: '', pageCount: 9,
}

/** Full-screen authoring page, scoped to one private draft. */
export function TemplateAuthoringPage({ api, capability, templates, onClose, panelRef, t }: TemplateAuthoringPageProps) {
  const [drafts, setDrafts] = useState<readonly TemplateDraft[]>([])
  const [draft, setDraft] = useState<TemplateDraft | null>(null)
  const [create, setCreate] = useState<CreateTemplateDraft>(DEFAULT_CREATE)
  const [replaceId, setReplaceId] = useState('')
  const [prefillFile, setPrefillFile] = useState<File | null>(null)
  const [prefillHints, setPrefillHints] = useState<readonly string[]>([])
  const [slot, setSlot] = useState('01')
  const [framing, setFraming] = useState('')
  const [rects, setRects] = useState<TemplateLockedRect[]>([])
  const [reviewerToken, setReviewerToken] = useState('')
  const [checks, setChecks] = useState<TemplateReviewerChecks>(EMPTY_CHECKS)
  const [submitChecks, setSubmitChecks] = useState<SubmitTemplateDraft['confirmed']>(EMPTY_SUBMISSION_CHECKS)
  const [reviewNote, setReviewNote] = useState('')
  const [tool, setTool] = useState<'add' | 'erase'>('add')
  const [layer, setLayer] = useState<'product' | 'hole'>('product')
  const [customHole, setCustomHole] = useState(false)
  const [runSample, setRunSample] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [zoom, setZoom] = useState<{ src: string; alt: string } | null>(null)
  const maskRef = useRef<HTMLCanvasElement | null>(null)
  const holeRef = useRef<HTMLCanvasElement | null>(null)
  const drawing = useRef(false)
  const page = draft?.pages.find(item => item.slot === slot)
  const sampleCount = draft === null ? 0 : (draft.sampleReady ? 1 : 0) + (draft.extraSamples ?? 0)
  const runs = page?.previews ?? []
  const language = t('template.language') === 'zh' ? 'zh' : 'en'
  const route = `/${capability.assetRoute.replace(/^\//u, '')}`
  const asset = (name: string): string => draft === null ? ''
    : `${route}?${new URLSearchParams({ id: draft.id, name }).toString()}&r=${draft.revision}`

  useEffect(() => {
    let alive = true
    void api.list().then((rows) => { if (alive) setDrafts(rows) }, (reason: unknown) => {
      if (alive) setError(reason instanceof Error ? reason.message : String(reason))
    })
    return () => { alive = false }
  }, [api])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || busy) return
      if (zoom !== null) setZoom(null)
      else onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [busy, onClose, zoom])

  useEffect(() => {
    let cancelled = false
    setFraming(page?.framing ?? '')
    setRects(page?.lockedRects ?? [])
    setChecks(page?.reviewerChecks ?? EMPTY_CHECKS)
    setReviewNote(page?.reviewNote ?? '')
    setCustomHole(page?.holeMask === 'custom')
    setLayer('product')
    const canvas = maskRef.current
    if (canvas === null || page?.width === undefined || page.height === undefined) return
    const load = (target: HTMLCanvasElement | null, name: string | null): void => {
      if (target === null || page.width === undefined || page.height === undefined) return
      target.width = page.width
      target.height = page.height
      const context = target.getContext('2d')
      if (context === null) return
      context.clearRect(0, 0, target.width, target.height)
      if (name !== null) {
        const image = new Image()
        image.onload = () => { if (!cancelled) context.drawImage(image, 0, 0, target.width, target.height) }
        image.src = asset(name)
      } else if (target === canvas) {
        context.fillStyle = '#ffffff'
        context.beginPath()
        context.ellipse(target.width / 2, target.height / 2, target.width * 0.27, target.height * 0.32, 0, 0, Math.PI * 2)
        context.fill()
      }
    }
    load(canvas, page.maskReady ? `mask-${slot}.png` : null)
    load(holeRef.current, page.maskReady && page.holeMask === 'custom' ? `hole-${slot}.png` : null)
    return () => { cancelled = true }
  }, [draft?.id, draft?.revision, slot, page?.width, page?.height, page?.maskReady, page?.holeMask])

  useEffect(() => { if (runSample > sampleCount) setRunSample(1) }, [runSample, sampleCount])

  const run = async (operation: () => Promise<TemplateDraft>, onSuccess?: (draft: TemplateDraft) => void): Promise<void> => {
    setBusy(true)
    setError(null)
    let succeeded: TemplateDraft | undefined
    try {
      const next = await operation()
      setDraft(next)
      setDrafts(rows => [next, ...rows.filter(row => row.id !== next.id)])
      succeeded = next
    } catch (reason: unknown) {
      const message = reason instanceof Error ? reason.message : String(reason)
      try {
        const latest = await api.list()
        setDrafts(latest)
        if (draft !== null) setDraft(latest.find(row => row.id === draft.id) ?? null)
        setError(message)
      } catch {
        setError(`${message} ${t('authoring.reloadRequired')}`)
      }
    } finally { setBusy(false) }
    if (succeeded !== undefined) onSuccess?.(succeeded)
  }

  const post = async (action: string, body: BodyInit, kind?: string, sample?: number): Promise<TemplateDraft> => {
    if (draft === null) throw new Error(t('authoring.select'))
    const query = new URLSearchParams({ id: draft.id, action, ...(kind === undefined ? {} : { kind }), slot,
      ...(sample === undefined ? {} : { sample: String(sample) }) })
    const response = await fetch(`${route}?${query}`, { method: 'POST', body,
      headers: { 'x-product-template-reviewer': reviewerToken,
        ...(body instanceof FormData ? {}
          : { 'content-type': kind === undefined ? 'application/json' : 'application/octet-stream' }) } })
    const data: unknown = await response.json()
    if (!response.ok) {
      const message = data !== null && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error : t('authoring.failed')
      throw new Error(message)
    }
    return data as TemplateDraft
  }

  const upload = (kind: 'source' | 'sample' | 'workbook' | 'master', file: File | undefined, sample?: number): void => {
    if (file === undefined) return
    if (file.size > capability.maxAssetBytes) {
      setError(t('authoring.upload.tooLarge', { mb: Math.floor(capability.maxAssetBytes / 1024 / 1024) }))
      return
    }
    const clearsSubmission = kind === 'source' || (kind === 'sample' && (sample ?? 1) === 1)
    void run(() => post('upload', file, kind, sample), clearsSubmission
      ? () => { setSubmitChecks(EMPTY_SUBMISSION_CHECKS) } : undefined)
  }

  const prefill = (file: File | undefined): void => {
    if (file === undefined) return
    if (file.size > capability.maxAssetBytes) {
      setError(t('authoring.upload.tooLarge', { mb: Math.floor(capability.maxAssetBytes / 1024 / 1024) }))
      return
    }
    setPrefillFile(file)
    setBusy(true)
    setError(null)
    void fetch(`${route}?action=prefill`, { method: 'POST', body: file }).then(async (response) => {
      const result = await response.json() as { hints?: string[]; fields?: Record<string, string>; error?: string }
      if (!response.ok) throw new Error(result.error ?? t('authoring.failed'))
      const fields = result.fields ?? {}
      setPrefillHints(result.hints ?? [])
      setCreate(value => ({ ...value,
        name: { zh: fields['模板中文名'] ?? value.name.zh, en: fields['模板英文名'] ?? value.name.en },
        description: { zh: fields['中文说明'] ?? value.description.zh, en: fields['英文说明'] ?? value.description.en },
        brand: { ...value.brand, id: fields['品牌ID'] ?? value.brand.id,
          zh: fields['品牌中文名'] ?? value.brand.zh, en: fields['品牌英文名'] ?? value.brand.en },
        category: { ...value.category, id: fields['类目ID'] ?? value.category.id,
          zh: fields['类目中文名'] ?? value.category.zh, en: fields['类目英文名'] ?? value.category.en },
        photography: fields['摄影风格'] ?? value.photography,
        pageCount: Number(fields['页数']) > 0 ? Number(fields['页数']) : value.pageCount,
      }))
    }).catch((reason: unknown) => { setError(reason instanceof Error ? reason.message : String(reason)) })
      .finally(() => { setBusy(false) })
  }

  const paint = (event: PointerEvent<HTMLCanvasElement>): void => {
    if (!drawing.current) return
    const canvas = customHole && layer === 'hole' ? holeRef.current : maskRef.current
    const context = canvas?.getContext('2d')
    if (canvas === null || context == null) return
    const bounds = canvas.getBoundingClientRect()
    const x = (event.clientX - bounds.left) * canvas.width / bounds.width
    const y = (event.clientY - bounds.top) * canvas.height / bounds.height
    context.globalCompositeOperation = tool === 'erase' ? 'destination-out' : 'source-over'
    context.fillStyle = '#ffffff'
    context.beginPath()
    context.arc(x, y, Math.max(8, canvas.width * 0.025), 0, Math.PI * 2)
    context.fill()
    context.globalCompositeOperation = 'source-over'
  }

  const enableCustomHole = (enabled: boolean): void => {
    setCustomHole(enabled)
    setLayer(enabled ? 'hole' : 'product')
    const product = maskRef.current
    const hole = holeRef.current
    const context = hole?.getContext('2d')
    if (!enabled || product === null || hole == null || context == null) return
    hole.width = product.width
    hole.height = product.height
    context.clearRect(0, 0, hole.width, hole.height)
    context.drawImage(product, 0, 0)
  }

  const saveMask = (): void => {
    const canvas = maskRef.current
    const hole = holeRef.current
    if (canvas === null) return
    const png = async (source: HTMLCanvasElement): Promise<Blob> => await new Promise<Blob>((resolve, reject) => {
      source.toBlob((value) => {
        if (value === null) reject(new Error(t('authoring.failed')))
        else resolve(value)
      }, 'image/png')
    })
    void run(async () => {
      const form = new FormData()
      form.append('mask', await png(canvas), 'mask.png')
      if (customHole && hole !== null) {
        // Union with the product layer: the Host rejects a hole that leaves any product pixel uncovered.
        const union = document.createElement('canvas')
        union.width = canvas.width
        union.height = canvas.height
        const context = union.getContext('2d')
        if (context === null) throw new Error(t('authoring.failed'))
        context.drawImage(hole, 0, 0)
        context.globalCompositeOperation = 'lighten'
        context.drawImage(canvas, 0, 0)
        form.append('hole', await png(union), 'hole.png')
      }
      return await post('upload', form, 'mask')
    })
  }

  const update = (): void => {
    if (draft === null || page === undefined) return
    void run(() => api.update({ id: draft.id, expectedRevision: draft.revision,
      name: draft.name, description: draft.description, brand: draft.brand, category: draft.category,
      photography: draft.photography, pages: draft.pages.map(item => item.slot === slot
        ? { slot, framing, lockedRects: rects } : { slot: item.slot, framing: item.framing, lockedRects: item.lockedRects }) }),
    () => { setSubmitChecks(EMPTY_SUBMISSION_CHECKS) })
  }

  const allPassed = draft?.pages.every(item => item.review === 'passed') === true
  return <div ref={panelRef} className={css.page} role="dialog" aria-label={t('authoring.title')} tabIndex={-1}>
    <header className={css.header}>
      <strong>{t('authoring.title')}</strong>
      <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>{t('authoring.back')}</Button>
    </header>
    <div className={css.body}>
      <aside className={css.sidebar}>
        <strong>{t('authoring.drafts')}</strong>
        {drafts.map(item => <button key={item.id} type="button" className={css.draft}
          data-selected={item.id === draft?.id || undefined} onClick={() => {
            setDraft(item)
            setSlot('01')
            setSubmitChecks(EMPTY_SUBMISSION_CHECKS)
          }}>
          {item.name[language]} · {t(`authoring.status.${item.status}`)}
        </button>)}
        <div className={css.create}>
          <strong>{t('authoring.new')}</strong>
          <label>{t('authoring.prefill')} <input type="file" accept=".xlsx" disabled={busy}
            onChange={(event) => { prefill(event.target.files?.[0]) }} /></label>
          {prefillHints.length > 0 && <details><summary>{t('authoring.workbook.hints')}</summary>
            <ul>{prefillHints.map((hint, index) => <li key={index}>{hint}</li>)}</ul>
          </details>}
          <input aria-label={t('authoring.name.zh')} placeholder={t('authoring.name.zh')} value={create.name.zh}
            onChange={(event) => { setCreate(value => ({ ...value, name: { ...value.name, zh: event.target.value } })) }} />
          <input aria-label={t('authoring.name.en')} placeholder={t('authoring.name.en')} value={create.name.en}
            onChange={(event) => { setCreate(value => ({ ...value, name: { ...value.name, en: event.target.value } })) }} />
          <input aria-label={t('authoring.description.zh')} placeholder={t('authoring.description.zh')} value={create.description.zh}
            onChange={(event) => { setCreate(value => ({ ...value, description: { ...value.description, zh: event.target.value } })) }} />
          <input aria-label={t('authoring.description.en')} placeholder={t('authoring.description.en')} value={create.description.en}
            onChange={(event) => { setCreate(value => ({ ...value, description: { ...value.description, en: event.target.value } })) }} />
          {(['brand', 'category'] as const).map(axis => <div key={axis} className={css.axis}>
            {(['id', 'zh', 'en'] as const).map(field => <input key={field}
              aria-label={t(`authoring.${axis}.${field}`)} placeholder={t(`authoring.${axis}.${field}`)}
              value={create[axis][field]} onChange={(event) => { setCreate(value => ({ ...value,
                [axis]: { ...value[axis], [field]: event.target.value } })) }} />)}
          </div>)}
          <input aria-label={t('authoring.photography')} placeholder={t('authoring.photography')}
            value={create.photography} onChange={(event) => { setCreate(value => ({ ...value, photography: event.target.value })) }} />
          <label>{t('authoring.count')} <input type="number" min={1} max={99} value={create.pageCount}
            onChange={(event) => { setCreate(value => ({ ...value, pageCount: Number(event.target.value) })) }} /></label>
          <label>{t('authoring.replaces')}<select value={replaceId} onChange={(event) => {
            const selected = templates.find(item => item.workflowId === event.target.value)
            const retained = drafts.find(item => item.workflowId === event.target.value && item.status === 'published')
            setReplaceId(event.target.value)
            if (selected !== undefined) setCreate(value => ({ ...value, brand: selected.brand, category: selected.category }))
            else if (retained !== undefined) setCreate(value => ({ ...value, brand: retained.brand, category: retained.category }))
          }}>
            <option value="">{t('authoring.replaces.none')}</option>
            {templates.map(item => <option key={item.workflowId} value={item.workflowId}>
              {item.name[language]} · {item.workflowId}
            </option>)}
            {drafts.filter(item => item.status === 'published'
              && !templates.some(choice => choice.workflowId === item.workflowId)).map(item =>
              <option key={item.workflowId} value={item.workflowId}>{item.name[language]} · {item.workflowId}</option>)}
          </select></label>
          <Button size="sm" variant="primary" disabled={busy} onClick={() => { void run(async () => {
            const created = await api.create({ ...create, ...(replaceId === '' ? {} : { replacesWorkflowId: replaceId }) })
            if (prefillFile === null) return created
            const query = new URLSearchParams({ id: created.id, action: 'upload', kind: 'workbook' })
            const response = await fetch(`${route}?${query}`, { method: 'POST', body: prefillFile })
            if (!response.ok) return created
            return await response.json() as TemplateDraft
          }) }}>
            {t('authoring.create')}
          </Button>
        </div>
      </aside>
      <main className={css.main}>
        {draft === null ? <p>{t('authoring.select')}</p> : <>
          <div className={css.summary}>
            <strong>{draft.name[language]}</strong>
            <span>{t('authoring.budget', { used: draft.paidSubmissions, max: draft.paidLimit })}</span>
            <span>{t('authoring.upload.limit', { mb: Math.floor(capability.maxAssetBytes / 1024 / 1024) })}</span>
            <span>{t('authoring.pageCount', { count: draft.pages.length })}</span>
          </div>
          <div className={css.uploads}>
            <label>{t('authoring.sample')} <input type="file" accept="image/png,image/jpeg" disabled={busy || draft.status === 'published'}
              onChange={(event) => { upload('sample', event.target.files?.[0]) }} /></label>
            <label>{t('authoring.workbook')} <input type="file" accept=".xlsx" disabled={busy || draft.status === 'published'}
              onChange={(event) => { upload('workbook', event.target.files?.[0]) }} /></label>
          </div>
          {draft.sampleReady && <div className={css.samples}>
            {Array.from({ length: sampleCount }, (_, index) => index + 1).map((number) => {
              const name = number === 1 ? 'sample.png' : `sample-${number}.png`
              const label = t('authoring.samples.label', { n: number })
              return <div key={number} className={css.sampleItem}>
                <button type="button" className={css.samplePreview}
                  onClick={() => { setZoom({ src: asset(name), alt: label }) }}>
                  <img src={asset(name)} alt={label} />
                </button>
                <span>{label}</span>
                {number > 1 && <label>{t('authoring.samples.replace', { n: number })}
                  <input type="file" accept="image/png,image/jpeg" disabled={busy || draft.status === 'published'}
                    onChange={(event) => { upload('sample', event.target.files?.[0], number) }} /></label>}
              </div>
            })}
            {sampleCount < 4 && <label>{t('authoring.samples.extra')}
              <input type="file" accept="image/png,image/jpeg" aria-label={t('authoring.samples.add')}
                disabled={busy || draft.status === 'published'}
                onChange={(event) => { upload('sample', event.target.files?.[0], sampleCount + 1) }} /></label>}
          </div>}
          {draft.workbookHints.length > 0 && <details><summary>{t('authoring.workbook.hints')}</summary>
            <ul>{draft.workbookHints.map((hint, index) => <li key={index}>{hint}</li>)}</ul>
          </details>}
          <nav className={css.slots} aria-label={t('authoring.pages')}>
            {draft.pages.map(item => <button key={item.slot} type="button" onClick={() => { setSlot(item.slot) }}
              data-selected={item.slot === slot || undefined}>{item.slot} · {t(`authoring.review.${item.review}`)}</button>)}
          </nav>
          <div className={css.submit}>
            <strong>{t('authoring.submit.title')}</strong>
            <div className={css.pageList}>{draft.pages.map(item => <span key={item.slot}>
              {item.slot} · {item.width ?? '—'} × {item.height ?? '—'} · {item.lockedRects.length} {t('authoring.fixedRegions')}
            </span>)}</div>
            {(['pageCount', 'order', 'dimensions', 'textAndLogo', 'replacementRegions'] as const).map(key => <label key={key}>
              <input type="checkbox" checked={submitChecks[key]} onChange={(event) => { setSubmitChecks(value => ({ ...value, [key]: event.target.checked })) }} />
              {t(`authoring.submit.${key}`)}</label>)}
            <Button size="sm" variant="outline" disabled={busy || !draft.sampleReady || draft.pages.some(item => !item.sourceReady)
              || Object.values(submitChecks).some(value => !value)} onClick={() => { void run(() => api.submit({
              id: draft.id, expectedRevision: draft.revision, confirmed: submitChecks,
            })) }}>{draft.confirmedAt === undefined ? t('authoring.submit') : t('authoring.resubmit')}</Button>
            {draft.confirmedAt !== undefined && <span role="status">{t('authoring.submitted')}</span>}
          </div>
          {page !== undefined && <>
            <div className={css.pageForm}>
              <label>{t('authoring.source')} <input type="file" accept="image/png,image/jpeg" disabled={busy || draft.status === 'published'}
                onChange={(event) => { upload('source', event.target.files?.[0]) }} /></label>
              <span>{page.width ?? '—'} × {page.height ?? '—'}</span>
              <label>{t('authoring.framing')} <textarea value={framing} disabled={busy || draft.status === 'published'}
                onChange={(event) => { setFraming(event.target.value) }} /></label>
              <strong>{t('authoring.locked')}</strong>
              {rects.map((rect, index) => <div key={index} className={css.rect}>
                {(['left', 'top', 'width', 'height'] as const).map(field => <label key={field}>{field}
                  <input type="number" min={field === 'width' || field === 'height' ? 1 : 0} value={rect[field]}
                    onChange={(event) => { setRects(values => values.map((value, at) => at === index
                      ? { ...value, [field]: Number(event.target.value) } : value)) }} /></label>)}
                <Button size="sm" variant="ghost" onClick={() => { setRects(values => values.filter((_, at) => at !== index)) }}>×</Button>
              </div>)}
              <Button size="sm" variant="outline" onClick={() => { setRects(values => [...values, { left: 0, top: 0, width: 100, height: 100 }]) }}>
                {t('authoring.locked.add')}
              </Button>
              <Button size="sm" variant="outline" disabled={busy || draft.status === 'published'} onClick={update}>
                {t('authoring.saveSpec')}
              </Button>
            </div>
            {page.sourceReady && <div className={css.comparison}>
              <div><strong>{t('authoring.original')}</strong><button type="button" onClick={() => {
                setZoom({ src: asset(`source-${slot}.png`), alt: t('authoring.original') })
              }}>
                <img src={asset(`source-${slot}.png`)} alt={t('authoring.original')} /></button></div>
              <div><strong>{t('authoring.mask')}</strong><div className={css.maskStack}>
                <img src={asset(`source-${slot}.png`)} alt="" />
                {(['product', 'hole'] as const).map(name => <canvas key={name} ref={name === 'product' ? maskRef : holeRef}
                  data-layer={name} hidden={name === 'hole' && !customHole}
                  data-inactive={(customHole && layer !== name) || undefined} onPointerDown={(event) => {
                    drawing.current = true
                    event.currentTarget.setPointerCapture(event.pointerId)
                    paint(event)
                  }} onPointerMove={paint} onPointerUp={() => { drawing.current = false }}
                  onPointerCancel={() => { drawing.current = false }} />)}
              </div>
              <label className={css.inline}><input type="checkbox" checked={customHole}
                onChange={(event) => { enableCustomHole(event.target.checked) }} />{t('authoring.mask.customHole')}</label>
              {customHole && <>
                <div className={css.actions}>
                  <Button size="sm" variant={layer === 'product' ? 'primary' : 'outline'}
                    onClick={() => { setLayer('product') }}>{t('authoring.mask.layer.product')}</Button>
                  <Button size="sm" variant={layer === 'hole' ? 'primary' : 'outline'}
                    onClick={() => { setLayer('hole') }}>{t('authoring.mask.layer.hole')}</Button>
                </div>
                <small>{t('authoring.mask.holeHint')}</small>
              </>}
              <div className={css.actions}>
                <Button size="sm" variant={tool === 'add' ? 'primary' : 'outline'} onClick={() => { setTool('add') }}>{t('authoring.mask.add')}</Button>
                <Button size="sm" variant={tool === 'erase' ? 'primary' : 'outline'} onClick={() => { setTool('erase') }}>{t('authoring.mask.erase')}</Button>
                <Button size="sm" variant="outline" disabled={busy || reviewerToken === '' || draft.confirmedAt === undefined}
                  onClick={saveMask}>{t('authoring.mask.save')}</Button>
              </div>
              </div>
              {page.maskReady && <div><strong>{t('authoring.master')}</strong><button type="button" onClick={() => {
                setZoom({ src: asset(`master-${slot}.jpg`), alt: t('authoring.master') })
              }}>
                <img src={asset(`master-${slot}.jpg`)} alt={t('authoring.master')} /></button>
              <span>{t(page.masterSource === 'reviewed' ? 'authoring.master.reviewed' : 'authoring.master.blurred')}</span>
              <label>{t('authoring.master.upload')} <input type="file" accept="image/png,image/jpeg"
                disabled={busy || reviewerToken === '' || draft.status === 'published'}
                onChange={(event) => { upload('master', event.target.files?.[0]) }} /></label></div>}
              {page.maskReady && <div><strong>{t('authoring.overlay')}</strong><button type="button" onClick={() => {
                setZoom({ src: asset(`overlay-${slot}.png`), alt: t('authoring.overlay') })
              }}>
                <img src={asset(`overlay-${slot}.png`)} alt={t('authoring.overlay')} /></button></div>}
            </div>}
            {runs.length > 0 && <section className={css.runs} aria-label={t('authoring.previews', { count: runs.length })}>
              <strong>{t('authoring.previews', { count: runs.length })}</strong>
              <div className={css.runGrid}>
                {runs.map((sample, index) => {
                  const name = `preview-${slot}-${index + 1}.png`
                  const label = t('authoring.previewRun', { run: index + 1, sample })
                  return <figure key={name}>
                    <button type="button" onClick={() => { setZoom({ src: asset(name), alt: label }) }}>
                      <img src={asset(name)} alt={label} />
                    </button>
                    <figcaption>{label}</figcaption>
                  </figure>
                })}
              </div>
            </section>}
            <div className={css.review}>
              {!capability.paidEnabled && <p role="status">{t('authoring.paidDisabled')}</p>}
              <label>{t('authoring.reviewer')} <input type="password" autoComplete="off" value={reviewerToken}
                onChange={(event) => { setReviewerToken(event.target.value) }} /></label>
              <small>{t('authoring.runs.hint')}</small>
              <div className={css.actions}>
                {draft.status === 'interrupted' && <Button size="sm" variant="outline" disabled={busy}
                  onClick={() => { void run(() => api.resume({ id: draft.id })) }}>{t('authoring.resume')}</Button>}
                {sampleCount > 1 && <label className={css.inline}>{t('authoring.generate.sample')}
                  <select value={runSample} onChange={(event) => { setRunSample(Number(event.target.value)) }}>
                    {Array.from({ length: sampleCount }, (_, index) => index + 1).map(number =>
                      <option key={number} value={number}>{t('authoring.samples.label', { n: number })}</option>)}
                  </select></label>}
                <Button size="sm" variant="outline" disabled={busy || !capability.paidEnabled
                  || (draft.status !== 'editing' && draft.status !== 'review') || !draft.sampleReady
                  || draft.confirmedAt === undefined || draft.pages.some(item => !item.maskReady)
                  || draft.paidSubmissions >= draft.paidLimit}
                onClick={() => { void run(() => api.preview({ id: draft.id, slot, ...(runSample === 1 ? {} : { sample: runSample }) })) }}>
                  {t(runs.length > 0 ? 'authoring.generate.again' : 'authoring.generate')}</Button>
              </div>
              {page.previewReady && <>
                {(['pose', 'edges', 'text', 'logo', 'claims'] as const).map(key => <label key={key}>
                  <input type="checkbox" checked={checks[key]} onChange={(event) => { setChecks(value => ({ ...value, [key]: event.target.checked })) }} />
                  {t(`authoring.check.${key}`)}</label>)}
                <textarea aria-label={t('authoring.note')} value={reviewNote} onChange={(event) => { setReviewNote(event.target.value) }} />
                <div className={css.actions}>
                  <Button size="sm" variant="outline" disabled={busy || reviewerToken === ''}
                    onClick={() => { void run(() => post('review', JSON.stringify({ slot, passed: false, note: reviewNote, checks }))) }}>
                    {t('authoring.reject')}
                  </Button>
                  <Button size="sm" variant="primary" disabled={busy || reviewerToken === '' || Object.values(checks).some(value => !value)}
                    onClick={() => { void run(() => post('review', JSON.stringify({ slot, passed: true, note: reviewNote, checks }))) }}>
                    {t('authoring.approve')}
                  </Button>
                </div>
              </>}
            </div>
          </>}
          <div className={css.publish}>
            <Button size="sm" variant="primary" disabled={busy || !allPassed || reviewerToken === '' || draft.status === 'published'}
              onClick={() => { void run(() => post('publish', '{}'), onClose) }}>{t('authoring.publish')}</Button>
            {draft.status === 'published' && <Button size="sm" variant="outline" disabled={busy || reviewerToken === ''}
              onClick={() => { void (async () => {
                setBusy(true)
                setError(null)
                let restored = false
                try {
                  const response = await fetch(`${route}?${new URLSearchParams({ id: draft.id, action: 'rollback' })}`, {
                    method: 'POST', headers: { 'content-type': 'application/json', 'x-product-template-reviewer': reviewerToken },
                    body: JSON.stringify({ workflowId: draft.workflowId }),
                  })
                  if (!response.ok) throw new Error(t('authoring.failed'))
                  restored = true
                } catch (reason: unknown) { setError(reason instanceof Error ? reason.message : String(reason)) }
                finally { setBusy(false) }
                if (restored) onClose()
              })() }}>{t('authoring.rollback')}</Button>}
          </div>
        </>}
      </main>
    </div>
    {error !== null && <div role="alert" className={css.error}>{error}</div>}
    {busy && <div role="status" className={css.busy}>{t('authoring.busy')}</div>}
    {zoom !== null && <ImageLightbox src={zoom.src} alt={zoom.alt}
      labels={{ dialog: zoom.alt, close: t('authoring.preview.close') }} onClose={() => { setZoom(null) }} />}
  </div>
}
