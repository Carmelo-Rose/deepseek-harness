/** Draft colour choices scoped to the current product, deliverables and template. */
import { useCallback, useEffect, useState } from 'react'
import { Button, IconChevronLeftOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ProductColors, ProductColorOptions, ProductColorQuery, ProductPipelineRange, ProductTemplateChoice } from '@deepseek-ai/dsh-product-pipeline/types'
import css from './ProductColors.module.css'

/** Read photographs only for the active editor. */
export type ReadColors = (request: ProductColorQuery) => Promise<ProductColorOptions>

type T = TranslateNS<'productPipeline'>

/** @param props - original photographs and pending choice. @returns photo buttons with selected state. */
export function Swatches({ options, value, choose, automatic, label }: {
  options: ProductColorOptions['colors']
  value?: string | undefined
  choose: (id: string) => void
  automatic?: string
  label: string
}) {
  const colors = automatic ? [{ id: '', name: automatic, thumbnail: '' }, ...options] : options
  return <div className={css.strip} role="group" aria-label={label}>
    {colors.map(item => <button type="button" key={item.id} className={css.swatch}
      aria-pressed={(value ?? '') === item.id} aria-label={item.name} title={item.name} onClick={() => { choose(item.id) }}>
      {item.thumbnail && <img src={item.thumbnail} alt="" loading="lazy" />}
      {!item.thumbnail && <span>{item.name}</span>}
      {(value ?? '') === item.id && <b aria-hidden="true">✓</b>}
    </button>)}
  </div>
}

/** @param props - pending settings and a commit scoped to this editor. @returns the image choices and actions. */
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
  const [legacyPrimary, setLegacyPrimary] = useState(initial?.primary)
  const [overrides, setOverrides] = useState(new Map(initial?.overrides.map(item => [item.target, item.color])))
  const workflowId = template?.workflowId
  useEffect(() => {
    let active = true
    setFailed(false)
    setOptions(undefined)
    void read({ relativePath: path, ...(workflowId ? { workflowId } : {}) }).then((value) => {
      if (active) setOptions(value)
    }, () => { if (active) setFailed(true) })
    return () => { active = false }
  }, [path, workflowId, read, attempt])
  const reset = useCallback(() => { setOriginalVersion(undefined); setLegacyPrimary(undefined); setOverrides(new Map()) }, [])
  const retry = useCallback(() => { setAttempt(n => n + 1) }, [])
  const choose = useCallback((target: string, id: string) => {
    const next = new Map(overrides)
    if (id) next.set(target, id)
    else next.delete(target)
    setOverrides(next)
  }, [overrides])
  const rows: { target: string; name: string; thumbnail: string; multi: boolean }[] = []
  if (options) {
    if (range !== 'sku' && range !== 'images') {
      options.frames.forEach((frame, index) => {
        rows.push({ target: 'main:' + frame.stem, name: t('color.main', { name: index + 1 }), thumbnail: frame.thumbnail, multi: false })
      })
    }
    if (template) for (const page of options.pages) {
      const src = template.previews[page.index] ?? template.preview
      rows.push({ target: 'images:' + page.id, name: t('color.page', { id: page.id }),
        thumbnail: src.startsWith('api/product-pipeline/template-preview?') ? src + '&thumb=1' : src, multi: page.multi })
    }
  }
  const selected = rows.flatMap(({ target }) => {
    const color = overrides.get(target)
    return color ? [{ target, color }] : []
  })
  const wholePhotos = options?.colors.filter(color => options.frames.some(frame => frame.stem === color.name)) ?? []
  const stale = options && Boolean(legacyPrimary
    || (originalVersion && originalVersion !== options.version && overrides.size)
    || [...overrides].some(([target, id]) => {
      const row = rows.find(item => item.target === target)
      return !row || !(row.multi ? wholePhotos : options.colors).some(color => color.id === id)
    }))
  const done = useCallback(() => {
    if (options) save(selected.length ? { version: options.version, overrides: selected } : undefined)
  }, [options, save, selected])
  const autoLabel = t('color.auto')
  return <section className={css.editor}>
    <div className={css.bar}>
      <Button size="sm" variant="ghost" aria-label={t('color.back')} onClick={close}>
        <IconChevronLeftOutlineRegular size={14} />
      </Button>
      <strong>{t('color.title')}</strong>
      <Button size="sm" variant="ghost" onClick={reset}>{t('color.reset')}</Button>
    </div>
    <div className={css.scroll}>
      {!options && (failed ? <div role="alert">{t('color.error')}
        <Button size="sm" variant="ghost" onClick={retry}>{t('picker.retry')}</Button></div>
        : <p role="status">{t('color.loading')}</p>)}
      {options && rows.map(row => <SwatchRow key={row.target} target={row.target} name={row.name} thumbnail={row.thumbnail}
        options={row.multi ? wholePhotos : options.colors} value={overrides.get(row.target)} automatic={autoLabel}
        label={row.name} onChoose={choose} />)}
    </div>
    <div className={css.bar}>
      {stale && <span role="alert">{t('color.stale')}</span>}
      <Button variant="ghost" size="sm" onClick={close}>{t('panel.cancel')}</Button>
      <Button variant="primary" size="sm" disabled={!options || stale} onClick={done}>{t('color.done')}</Button>
    </div>
  </section>
}

/** One target row of swatches with its stable chooser. */
function SwatchRow({ target, name, thumbnail, options, value, automatic, label, onChoose }: {
  target: string
  name: string
  thumbnail: string
  options: ProductColorOptions['colors']
  value?: string | undefined
  automatic: string
  label: string
  onChoose: (target: string, id: string) => void
}) {
  const choose = useCallback((id: string) => { onChoose(target, id) }, [onChoose, target])
  return <div className={css.row}>
    <div className={css.target}>
      <img src={thumbnail} alt="" />
      <span>{name}</span>
    </div>
    <Swatches options={options} value={value} automatic={automatic} label={label} choose={choose} />
  </div>
}
