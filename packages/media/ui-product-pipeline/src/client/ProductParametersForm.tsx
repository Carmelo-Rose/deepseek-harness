/**
 * Pending product facts and brand-scoped history, retained while the configuration dialog is open.
 * @module @deepseek-ai/dsh-ui-product-pipeline/client/ProductParametersForm
 */
import { useEffect, useId, useRef, useState } from 'react'
import { Button, Checkbox, StateDot } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ProductParameters, ProductParameterHistory, ProductParameterHistoryRequest } from '@deepseek-ai/dsh-product-pipeline/types'
import { EMPTY_PRODUCT_PARAMETERS, PRODUCT_PARAMETER_FIELDS } from '@deepseek-ai/dsh-product-pipeline/parameters'
import css from './ProductPipelinePanel.module.css'

/** Pending facts and page inclusion for one product; confirmation owns durable writes. */
export interface ProductParametersDraft {
  readonly relativePath: string
  readonly parameters: ProductParameters
  readonly enabled: boolean
  readonly ready: boolean
}

/** Form inputs; hidden editors continue loading and retain pending edits. */
export interface ProductParametersFormProps {
  readonly relativePath: string | null
  readonly brandFolder?: string | undefined
  readonly alwaysPresent?: boolean | undefined
  readonly initialEnabled?: boolean | undefined
  readonly visible: boolean
  readonly onBack: () => void
  readonly readHistory: (request: ProductParameterHistoryRequest) => Promise<readonly ProductParameterHistory[]>
  readonly onChange: (draft: ProductParametersDraft) => void
  readonly overflowField: typeof PRODUCT_PARAMETER_FIELDS[number] | null
  readonly disabled: boolean
  readonly t: TranslateNS<'productPipeline'>
}

interface PendingProduct {
  parameters: ProductParameters
  enabled: boolean
  history: readonly ProductParameterHistory[]
  ready: boolean
  failed: boolean
}

/**
 * Edit product facts or replace the editor with a brand-scoped copy/revision browser.
 * @param props - selected product, visibility, history reader and confirmation state.
 * @returns an editor retained across product and configuration-view switches.
 */
export function ProductParametersForm({
  relativePath, brandFolder, alwaysPresent = false, initialEnabled, visible, onBack, readHistory, onChange, overflowField, disabled, t,
}: ProductParametersFormProps) {
  const fieldId = useId()
  const cached = useRef(new Map<string, PendingProduct>())
  const [entry, setEntry] = useState<PendingProduct | null>(null)
  const [loadedPath, setLoadedPath] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const [mode, setMode] = useState<'copy' | 'history' | null>(null)
  const [copyRows, setCopyRows] = useState<readonly ProductParameterHistory[]>([])
  const [copyBrand, setCopyBrand] = useState<string | undefined>()
  const [copyLoading, setCopyLoading] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const [copyRetry, setCopyRetry] = useState(0)
  const [query, setQuery] = useState('')
  const current = loadedPath === relativePath ? entry : null
  const parameters = current?.parameters ?? EMPTY_PRODUCT_PARAMETERS
  const effectiveEnabled = alwaysPresent || (current?.enabled ?? true)
  const history = current?.history ?? []
  const locked = disabled || current?.ready !== true

  useEffect(() => {
    setMode(null)
    setQuery('')
    setLoadedPath(relativePath)
    if (relativePath === null) { setEntry(null); return }
    const saved = cached.current.get(relativePath)
    if (saved?.ready) { setEntry(saved); return }
    let cancelled = false
    const loading: PendingProduct = {
      parameters: EMPTY_PRODUCT_PARAMETERS, enabled: initialEnabled ?? true, history: [], ready: false, failed: false,
    }
    setEntry(loading)
    void readHistory({ relativePath, ...(brandFolder === undefined ? {} : { brandFolder }) }).then((rows) => {
      if (cancelled) return
      const next: PendingProduct = {
        parameters: rows[0]?.versions[0]?.parameters ?? EMPTY_PRODUCT_PARAMETERS,
        enabled: initialEnabled ?? true, history: rows, ready: true, failed: false,
      }
      cached.current.set(relativePath, next)
      setEntry(next)
    }, () => {
      if (cancelled) return
      setEntry({ ...loading, failed: true })
    })
    return () => { cancelled = true }
  }, [relativePath, brandFolder, initialEnabled, readHistory, retry])

  useEffect(() => {
    if (relativePath === null) return
    onChange({ relativePath, parameters, enabled: alwaysPresent || (current?.enabled ?? true), ready: current?.ready ?? false })
  }, [relativePath, parameters, current, alwaysPresent, onChange])

  useEffect(() => {
    if (mode !== 'copy' || relativePath === null) return
    let cancelled = false
    setCopyLoading(true)
    setCopyFailed(false)
    setCopyBrand(brandFolder)
    setCopyRows([])
    void readHistory(brandFolder === undefined ? {} : { brandFolder }).then((rows) => {
      if (cancelled) return
      setCopyRows(rows.filter(row => row.relativePath !== relativePath))
      setCopyLoading(false)
    }, () => {
      if (cancelled) return
      setCopyFailed(true)
      setCopyLoading(false)
    })
    return () => { cancelled = true }
  }, [mode, brandFolder, relativePath, readHistory, copyRetry])

  if (relativePath === null) return null

  const update = (next: ProductParameters, enabled = current?.enabled ?? true): void => {
    if (current === null) return
    const pending = { ...current, parameters: next, enabled }
    cached.current.set(relativePath, pending)
    setEntry(pending)
  }
  const scope = brandFolder === undefined ? t('parameters.scope.root') : brandFolder
  const copies = copyBrand === brandFolder
    ? copyRows.filter(row => row.relativePath.toLowerCase().includes(query.trim().toLowerCase())) : []
  return <section className={css.parameterEditor} aria-label={t('parameters.title')} hidden={!visible}>
    <div className={css.sectionHead}>
      <span className={css.parameterTitle}>{mode === null ? t('parameters.title') : t(mode === 'copy' ? 'parameters.copy' : 'parameters.history')}</span>
      <Button size="sm" variant="ghost" disabled={disabled} onClick={() => { if (mode === null) onBack(); else setMode(null) }}>
        {t(mode === null ? 'parameters.back.settings' : 'parameters.back.edit')}
      </Button>
    </div>
    {mode === null ? <>
      <div className={css.sectionHead}>
        <Checkbox checked={effectiveEnabled} disabled={alwaysPresent || locked} label={t('parameters.enabled')}
          onChange={(checked) => { update(parameters, checked) }} />
        <div className={css.parameterActions}>
          <Button size="sm" variant="ghost" disabled={locked} onClick={() => { setMode('copy') }}>{t('parameters.copy')}</Button>
          <Button size="sm" variant="ghost" disabled={locked} onClick={() => { setMode('history') }}>{t('parameters.history')}</Button>
        </div>
      </div>
      {current?.failed && <div role="alert" className={css.failure}>
        <span>{t('parameters.load.failed')}</span>
        <Button size="sm" variant="outline" onClick={() => { setRetry(value => value + 1) }}>{t('parameters.retry')}</Button>
      </div>}
      {current?.ready !== true && !current?.failed && <span className={css.parameterSpinner} role="status" aria-label={t('parameters.loading')}><StateDot state="ongoing" /></span>}
      <div className={css.parameterFields} hidden={!effectiveEnabled}>
        {PRODUCT_PARAMETER_FIELDS.map(field => <div key={field} className={css.parameterField} data-field={field}>
          <label htmlFor={`${fieldId}-${field}`}>{t(`parameters.field.${field}`)}</label>
          {field === 'material' || field === 'size'
            ? <textarea id={`${fieldId}-${field}`} className={css.parameterInput} value={parameters[field]} disabled={locked} rows={2}
              aria-invalid={overflowField === field || undefined}
              onChange={(event) => { update({ ...parameters, [field]: event.target.value }) }} />
            : <input id={`${fieldId}-${field}`} className={css.parameterInput} value={parameters[field]} disabled={locked} autoComplete="off"
              aria-invalid={overflowField === field || undefined}
              onChange={(event) => { update({ ...parameters, [field]: event.target.value }) }} />}
        </div>)}
      </div>
      <p className={css.note}>{t(alwaysPresent ? 'parameters.required.hint'
        : current?.enabled === false ? 'parameters.disabled.hint' : 'parameters.hint')}</p>
      {overflowField !== null && <p role="alert" className={css.note}>{t('parameters.overflow', { field: t(`parameters.field.${overflowField}`) })}</p>}
    </> : <>
      <p className={css.note}>{t('parameters.scope', { folder: scope })}</p>
      {mode === 'copy' ? <div className={css.parameterHistory} aria-label={t('parameters.copy')}>
        <input type="search" className={css.parameterInput} value={query} aria-label={t('parameters.search')}
          placeholder={t('parameters.search')} onChange={(event) => { setQuery(event.target.value) }} />
        {copyLoading && <span className={css.parameterSpinner} role="status" aria-label={t('parameters.loading')}><StateDot state="ongoing" /></span>}
        {copyFailed && <div role="alert" className={css.failure}>
          <span>{t('parameters.load.failed')}</span>
          <Button size="sm" variant="outline" onClick={() => { setCopyRetry(value => value + 1) }}>{t('parameters.retry')}</Button>
        </div>}
        {!copyLoading && !copyFailed && copies.length === 0 && <p className={css.note}>{t('parameters.history.empty')}</p>}
        {!copyLoading && !copyFailed && copies.map(row => <Button key={row.relativePath} size="sm" variant="outline" disabled={locked} onClick={() => {
          const source = row.versions[0]?.parameters
          if (source === undefined) return
          update({ ...source, code: parameters.code }, true)
          setMode(null)
        }}>{brandFolder === undefined ? row.relativePath : row.relativePath.slice(brandFolder.length + 1)}</Button>)}
      </div> : <div className={css.parameterHistory} aria-label={t('parameters.history')}>
        {(history[0]?.versions.length ?? 0) === 0 && <p className={css.note}>{t('parameters.history.empty')}</p>}
        {history[0]?.versions.map(version => <div key={version.id} className={css.parameterRevision}>
          <div className={css.sectionHead}>
            <time dateTime={new Date(version.confirmedAt).toISOString()}>{new Date(version.confirmedAt).toLocaleString(t('template.language') === 'zh' ? 'zh-CN' : 'en-US')}</time>
            <Button size="sm" variant="outline" disabled={locked} onClick={() => { update(version.parameters, true); setMode(null) }}>{t('parameters.restore')}</Button>
          </div>
          <dl className={css.parameterValues}>{PRODUCT_PARAMETER_FIELDS.map(field => <div key={field}>
            <dt>{t(`parameters.field.${field}`)}</dt><dd>{version.parameters[field] || t('parameters.blank')}</dd>
          </div>)}</dl>
        </div>)}
      </div>}
    </>}
  </section>
}
