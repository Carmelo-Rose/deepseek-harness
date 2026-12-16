/** Draft colour choices scoped to the current product, deliverables and template. */
import { useEffect, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { ProductColors, ProductColorOptions, ProductColorQuery, ProductPipelineRange, ProductTemplateChoice } from '@deepseek-ai/dsh-product-pipeline/types'
import css from './ProductColors.module.css'

/** Read grouped photographs only for the active editor. */
export type ReadColors = (request: ProductColorQuery) => Promise<ProductColorOptions>

type T = TranslateNS<'productPipeline'>

/** @param props - representative photographs and pending choice. @returns photo buttons with selected state. */
export function Swatches({ options, value, choose, automatic, t }: {
  options: ProductColorOptions
  value?: string | undefined
  choose: (id: string) => void
  automatic?: string
  t: T
}) {
  const colors = automatic ? [{ id: '', name: automatic, thumbnail: '' }, ...options.colors] : options.colors
  return <div className={css.strip} aria-label={t('color.title')}>
    {colors.map(item => <button type="button" key={item.id} className={css.swatch}
      aria-pressed={(value ?? '') === item.id} title={item.name} onClick={() => { choose(item.id) }}>
      {item.thumbnail && <img src={item.thumbnail} alt="" />}
      <span>{item.name}</span>
      {(value ?? '') === item.id && <b aria-hidden="true">✓</b>}
    </button>)}
  </div>
}

/** @param props - pending settings and a commit scoped to this editor. @returns the right pane and its actions. */
export function ColorEditor({ read, path, range, template, initial, close, save, t }: {
  read: ReadColors
  path: string
  range: ProductPipelineRange
  template: ProductTemplateChoice | undefined
  initial: ProductColors | undefined
  close: () => void
  save: (value: ProductColors | undefined) => void
  t: T
}) {
  const [options, setOptions] = useState<ProductColorOptions>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [originalVersion, setOriginalVersion] = useState(initial?.version)
  const [primary, setPrimary] = useState(initial?.primary)
  const [overrides, setOverrides] = useState(new Map(initial?.overrides.map(item => [item.target, item.color])))
  const [open, setOpen] = useState('')
  const workflowId = template?.workflowId
  useEffect(() => {
    let active = true
    setFailed(false)
    void read({ relativePath: path, ...(workflowId ? { workflowId } : {}) }).then((value) => {
      if (active) setOptions(value)
    }, () => { if (active) setFailed(true) })
    return () => { active = false }
  }, [path, workflowId, read, attempt])
  const reset = () => { setOriginalVersion(undefined); setPrimary(undefined); setOverrides(new Map()); setOpen('') }
  const rows: { target: string; name: string; thumbnail: string; multi: boolean }[] = []
  if (options) {
    if (range !== 'sku' && range !== 'images') {
      for (const frame of options.frames) {
        if (primary && frame.angle !== frame.stem && !overrides.has('main:' + frame.stem)) continue
        rows.push({ target: 'main:' + frame.stem, name: t('color.main', { name: frame.stem }), thumbnail: frame.thumbnail, multi: false })
      }
    }
    if (template) for (const page of options.pages) {
      const src = template.previews[page.index] ?? template.preview
      rows.push({ target: 'images:' + page.id, name: t('color.page', { id: page.id }),
        thumbnail: src.startsWith('api/product-pipeline/template-preview?') ? src + '&thumb=1' : src, multi: page.multi })
    }
    if (range !== 'main' && range !== 'images') options.colors.forEach((item, index) => {
      rows.push({ target: `sku:${index + 1}`, name: `SKU ${index + 1}`, thumbnail: item.thumbnail, multi: true })
    })
  }
  const selected = rows.flatMap(({ target }) => {
    const color = overrides.get(target)
    return color ? [{ target, color }] : []
  })
  const chosen = options?.colors.find(item => item.id === primary)
  const stale = options && ((originalVersion && originalVersion !== options.version && (primary || overrides.size))
    || (primary && !chosen) || selected.some(item => !options.colors.some(color => color.id === item.color)))
  return <section className={css.editor}>
    <div className={css.bar}>
      <Button size="sm" variant="ghost" onClick={close}>{t('picker.back')}</Button>
      <strong>{t('color.title')}</strong>
      <Button size="sm" variant="ghost" onClick={reset}>{t('color.reset')}</Button>
    </div>
    <div className={css.scroll}>
      {!options && (failed ? <div role="alert">{t('color.error')}
        <Button size="sm" variant="ghost" onClick={() => { setAttempt(n => n + 1) }}>{t('picker.retry')}</Button></div>
        : <p role="status">{t('color.loading')}</p>)}
      {options && <>
        <strong>{t('color.primary')}</strong>
        <Swatches t={t} options={options} value={primary} automatic={t('color.auto')}
          choose={(id) => { setPrimary(id || undefined); setOpen('') }} />
        <p className={css.hint}>{t('color.help')}</p>
        <strong>{t('color.single')}</strong>
        {rows.map((row) => {
          const choice = options.colors.find(item => item.id === overrides.get(row.target))
          const label = t(row.multi ? 'color.original' : 'color.follow')
          return <div key={row.target}>
            <div className={css.row}>
              <img src={row.thumbnail} alt="" />
              <span title={row.name}>{row.name}</span>
              <button type="button" aria-expanded={open === row.target}
                onClick={() => { setOpen(open === row.target ? '' : row.target) }}>
                {choice && <img src={choice.thumbnail} alt="" />}<span>{choice?.name ?? label}</span>⌄
              </button>
            </div>
            {open === row.target && <Swatches options={options} t={t} value={choice?.id} automatic={label}
              choose={(id) => {
                const next = new Map(overrides)
                if (id) next.set(row.target, id)
                else next.delete(row.target)
                setOverrides(next)
                setOpen('')
              }} />}
          </div>
        })}
      </>}
    </div>
    <div className={css.bar}>
      <span role="status">{stale ? t('color.stale') : t('color.summary', {
        name: chosen?.name ?? t('color.auto'), count: selected.length,
      })}</span>
      <Button variant="ghost" size="sm" onClick={close}>{t('panel.cancel')}</Button>
      <Button variant="primary" size="sm" disabled={!options || Boolean(stale)} onClick={() => {
        if (options) save(primary || selected.length ? { version: options.version, primary, overrides: selected } : undefined)
      }}>{t('color.done')}</Button>
    </div>
  </section>
}
