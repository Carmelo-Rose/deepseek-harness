/**
 * Five-field product facts and Host-backed history; revisions enter the form as pending edits.
 * @module @deepseek-ai/dsh-ui-product-pipeline/client/ProductParametersForm
 */
import { useEffect, useState } from 'react'
import { Button, StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { ProductParameters, ProductParameterHistory } from '@deepseek-ai/dsh-product-pipeline/types'
import { EMPTY_PRODUCT_PARAMETERS, PRODUCT_PARAMETER_FIELDS } from '@deepseek-ai/dsh-product-pipeline/parameters'
import css from './ProductPipelinePanel.module.css'

/** Pending facts are valid only for the named product after its latest revision loads. */
export interface ProductParametersDraft {
  readonly relativePath: string
  readonly parameters: ProductParameters
  readonly ready: boolean
}

/** Form inputs; the parent owns confirmation and durable writes. */
export interface ProductParametersFormProps {
  readonly relativePath: string
  readonly readHistory: (relativePath?: string) => Promise<readonly ProductParameterHistory[]>
  readonly onChange: (draft: ProductParametersDraft) => void
  readonly overflowField: typeof PRODUCT_PARAMETER_FIELDS[number] | null
  readonly disabled: boolean
  readonly t: TranslateNS<'productPipeline'>
}

/**
 * Load the selected product's latest facts and offer explicit copy and restore actions.
 * @param props - product, history reader, pending-state callback and localized labels.
 * @returns the parameter form and inline revision browser.
 */
export function ProductParametersForm({ relativePath, readHistory, onChange, overflowField, disabled, t }: ProductParametersFormProps) {
  const [parameters, setParameters] = useState<ProductParameters>(EMPTY_PRODUCT_PARAMETERS)
  const [history, setHistory] = useState<readonly ProductParameterHistory[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const [mode, setMode] = useState<'copy' | 'history' | null>(null)
  const [copyRows, setCopyRows] = useState<readonly ProductParameterHistory[]>([])
  const [copyLoading, setCopyLoading] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const [copyRetry, setCopyRetry] = useState(0)
  const [query, setQuery] = useState('')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setFailed(false)
    onChange({ relativePath, parameters: EMPTY_PRODUCT_PARAMETERS, ready: false })
    void readHistory(relativePath).then((rows) => {
      if (cancelled) return
      const next = rows[0]?.versions[0]?.parameters ?? EMPTY_PRODUCT_PARAMETERS
      setHistory(rows)
      setParameters(next)
      setLoading(false)
      onChange({ relativePath, parameters: next, ready: true })
    }, () => {
      if (cancelled) return
      setLoading(false)
      setFailed(true)
    })
    return () => { cancelled = true }
  }, [relativePath, readHistory, onChange, retry])

  useEffect(() => {
    if (mode !== 'copy') return
    let cancelled = false
    setCopyLoading(true)
    setCopyFailed(false)
    void readHistory().then((rows) => {
      if (cancelled) return
      setCopyRows(rows.filter(row => row.relativePath !== relativePath))
      setCopyLoading(false)
    }, () => {
      if (cancelled) return
      setCopyFailed(true)
      setCopyLoading(false)
    })
    return () => { cancelled = true }
  }, [mode, relativePath, readHistory, copyRetry])

  const update = (next: ProductParameters): void => {
    setParameters(next)
    onChange({ relativePath, parameters: next, ready: true })
  }
  const locked = disabled || loading || failed
  return <section className={css.section} aria-label={t('parameters.title')}>
    <div className={css.sectionHead}>
      <span className={css.sectionTitle}>{t('parameters.title')}</span>
      <div className={css.parameterActions}>
        <Button size="sm" variant="ghost" disabled={locked} onClick={() => { setMode(mode === 'copy' ? null : 'copy') }}>{t('parameters.copy')}</Button>
        <Button size="sm" variant="ghost" disabled={locked} onClick={() => { setMode(mode === 'history' ? null : 'history') }}>{t('parameters.history')}</Button>
      </div>
    </div>
    <p className={css.note}>{t('parameters.hint')}</p>
    {failed && <div role="alert" className={css.failure}>
      <span>{t('parameters.load.failed')}</span>
      <Button size="sm" variant="outline" onClick={() => { setRetry(value => value + 1) }}>{t('parameters.retry')}</Button>
    </div>}
    {loading && <span className={css.parameterSpinner} role="status" aria-label={t('parameters.loading')}><StateDot state="ongoing" /></span>}
    <div className={css.parameterFields}>
      {PRODUCT_PARAMETER_FIELDS.map(field => <label key={field} className={css.parameterField}>
        <span>{t(`parameters.field.${field}`)}</span>
        {field === 'material' || field === 'size'
          ? <textarea className={css.parameterInput} value={parameters[field]} disabled={locked} rows={3}
            aria-invalid={overflowField === field || undefined}
            onChange={(event) => { update({ ...parameters, [field]: event.target.value }) }} />
          : <input className={css.parameterInput} value={parameters[field]} disabled={locked} autoComplete="off"
            aria-invalid={overflowField === field || undefined}
            onChange={(event) => { update({ ...parameters, [field]: event.target.value }) }} />}
      </label>)}
    </div>
    {overflowField !== null && <p role="alert" className={css.note}>{t('parameters.overflow', { field: t(`parameters.field.${overflowField}`) })}</p>}
    {mode === 'copy' && <div className={css.parameterHistory} aria-label={t('parameters.copy')}>
      <input type="search" className={css.parameterInput} value={query} aria-label={t('parameters.search')}
        placeholder={t('parameters.search')} onChange={(event) => { setQuery(event.target.value) }} />
      {copyLoading && <span className={css.parameterSpinner} role="status" aria-label={t('parameters.loading')}><StateDot state="ongoing" /></span>}
      {copyFailed && <div role="alert">
        <span>{t('parameters.load.failed')}</span>
        <Button size="sm" variant="outline" onClick={() => { setCopyRetry(value => value + 1) }}>{t('parameters.retry')}</Button>
      </div>}
      {!copyLoading && !copyFailed && copyRows.filter(row => row.relativePath.toLowerCase().includes(query.trim().toLowerCase())).length === 0 && <p className={css.note}>{t('parameters.history.empty')}</p>}
      {!copyLoading && !copyFailed && copyRows.filter(row => row.relativePath.toLowerCase().includes(query.trim().toLowerCase())).map(row => <Button key={row.relativePath} size="sm" variant="outline" disabled={locked} onClick={() => {
        const source = row.versions[0]?.parameters
        if (source === undefined) return
        update({ ...source, code: parameters.code })
        setMode(null)
      }}>{row.relativePath}</Button>)}
    </div>}
    {mode === 'history' && <div className={css.parameterHistory} aria-label={t('parameters.history')}>
      {(history[0]?.versions.length ?? 0) === 0 && <p className={css.note}>{t('parameters.history.empty')}</p>}
      {history[0]?.versions.map(version => <div key={version.id} className={css.parameterRevision}>
        <div className={css.sectionHead}>
          <time dateTime={new Date(version.confirmedAt).toISOString()}>{new Date(version.confirmedAt).toLocaleString(t('template.language') === 'zh' ? 'zh-CN' : 'en-US')}</time>
          <Button size="sm" variant="outline" disabled={locked} onClick={() => { update(version.parameters); setMode(null) }}>{t('parameters.restore')}</Button>
        </div>
        <dl className={css.parameterValues}>{PRODUCT_PARAMETER_FIELDS.map(field => <div key={field}>
          <dt>{t(`parameters.field.${field}`)}</dt><dd>{version.parameters[field] || t('parameters.blank')}</dd>
        </div>)}</dl>
      </div>)}
    </div>}
  </section>
}
