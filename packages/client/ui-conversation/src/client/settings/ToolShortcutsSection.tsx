/** Personal response style, optional features and composer tools. */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  IconCloseOutlineRegular, IconInfoOutlineRegular, IconPinFillRegular, IconPinOutlineRegular,
  IconImageOutlineRegular, IconImagePromptOutlineRegular, IconVideoPromptOutlineRegular,
  IconLayersOutlineRegular, IconShieldOutlineRegular, IconVideoGenerateOutlineRegular,
  IconChevronDownOutlineRegular, IconPlusOutlineRegular, IconArrowBigUpOutlineRegular, Menu, StateDot, StatusTag, Switch,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { BundleInfo } from '@deepseek-ai/dsh-api-remotes/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ComposerTool, ToolPreferencesSnapshot } from '../contract/composer-tools.ts'
import { featureBundles, type Feature, type preferenceFeatures } from './preference-features.ts'
import css from './ToolShortcutsSection.module.css'

/** Settings state and accepted preference actions. */
export interface ToolShortcutsInjected {
  /** Accepted pinned ids and the live registered tool roster. */
  hooks: {
    preference: ObservableSnapshot<ToolPreferencesSnapshot>
    tools: ObservableSnapshot<readonly ComposerTool[]>
  }
  /** Profile-scoped switches, when the host offers optional bundles. */
  features?: ReturnType<typeof preferenceFeatures>
  /** Persist one tool's pin state. */
  setPinned: (id: string, enabled: boolean) => void
  /** Remove the saved override and restore composition defaults. */
  reset: () => void
}

/** Props for the standalone shortcuts settings section. */
export type ToolShortcutsSectionProps =
  PropsRuntime<'settings.section'>
  & PropsRenderSlots<'settings.preferences.item'>
  & PropsLocale<'conversation'>
  & InjectFace<ToolShortcutsInjected>

const emoji: Record<string, string> = {
  image2: '🎨', 'image-to-prompt': '🖼️', 'video-to-prompt': '🎞️',
  'product-pipeline': '🛍️', 'product-compliance': '🛡️', 'generate-video': '🎬',
}
const previewIcons: Record<string, typeof IconImageOutlineRegular> = {
  image2: IconImageOutlineRegular, 'image-to-prompt': IconImagePromptOutlineRegular,
  'video-to-prompt': IconVideoPromptOutlineRegular, 'product-pipeline': IconLayersOutlineRegular,
  'product-compliance': IconShieldOutlineRegular, 'generate-video': IconVideoGenerateOutlineRegular,
}
const keys: readonly Feature[] = ['timeline', 'titles']

function FeatureKeyRow({ featureKey, row, label, disabled, t, onDetails, onToggle }: {
  featureKey: Feature
  row: BundleInfo
  label: string
  disabled: boolean
  t: ToolShortcutsSectionProps['t']
  onDetails: (key: Feature) => void
  onToggle: (key: Feature, enabled: boolean) => void
}) {
  const details = useCallback(() => { onDetails(featureKey) }, [onDetails, featureKey])
  const toggle = useCallback((enabled: boolean) => { onToggle(featureKey, enabled) }, [onToggle, featureKey])
  return <div className={css.row}>
    <button type="button" aria-label={t('shortcuts.details', { label })} aria-haspopup="dialog" onClick={details}>
      {row.meta?.icon && <img width={36} height={36} alt="" src={row.meta.icon} />}
      {label}<IconInfoOutlineRegular size={14} />
    </button>
    <Switch label={label} checked={row.enabled}
      disabled={disabled || !!row.readOnlyReason || row.availability === 'missing'} onChange={toggle} />
  </div>
}

/**
 * Show accepted profile settings and an interactive preview of registered tools.
 * @param props - settings hooks, actions, and localized copy.
 * @returns the personal preferences page.
 */
export function ToolShortcutsSection({ usePreference, useTools, features, setPinned, reset, renderSlot, t }: ToolShortcutsSectionProps) {
  const preference = usePreference(value => value)
  const tools = useTools(value => value).filter(tool => tool.focusedOnly !== true)
  const pinned = tools.filter(tool => preference.ids.includes(tool.id))
  const other = tools.filter(tool => !preference.ids.includes(tool.id))
  const [rows, setRows] = useState<BundleInfo[]>([])
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [restart, setRestart] = useState(false)
  const [more, setMore] = useState(false)
  const [detail, setDetail] = useState<Feature>()
  const [imageFailed, setImageFailed] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const disabled = preference.status !== 'ready' || !preference.writable || preference.busy || busy
  useEffect(() => {
    if (!features) return
    let active = true
    setBusy(true)
    void features.read().then((value) => { if (active) setRows(value) })
      .catch(() => { if (active) setFailed(true) })
      .finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [features])
  const rowFor = (key: Feature) => rows.find(row => row.name === featureBundles[key])
  async function update(changes: readonly (readonly [Feature, boolean])[], restore = false) {
    if (disabled) return
    if (!features) { if (restore) reset(); return }
    setBusy(true)
    setFailed(false)
    try {
      for (const [key, enabled] of changes) {
        const row = rowFor(key)
        if (!row || row.enabled === enabled || row.readOnlyReason || row.availability === 'missing') continue
        const result = await features.change(key, enabled)
        if (result === 'restart-required') setRestart(true)
        else if (result !== 'applied') throw /* plain-error: update throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('change not applied')
      }
      if (restore) reset()
    } catch { setFailed(true) }
    finally {
      try { setRows(await features.read()) } catch { setFailed(true) }
      setBusy(false)
    }
  }
  const openDetails = useCallback((key: Feature) => {
    setImageFailed(false)
    setDetail(key)
    dialog.current?.showModal()
  }, [])
  const toggleFeature = useCallback((key: Feature, enabled: boolean) => { void update([[key, enabled]]) }, [update])
  const closeMore = useCallback(() => { setMore(false) }, [])
  const selectMoreTool = useCallback((id: string) => { setMore(false); setPinned(id, true) }, [setPinned])
  return (
    <section className={css.section} aria-busy={preference.busy || busy}>
      <h2 className={css.title}>{t('shortcuts.title')}</h2>
      <div className={css.answers}>
        <h3>{t('shortcuts.answers')}</h3>
        <div className={css.card}>{renderSlot('settings.preferences.item', {})}</div>
      </div>
      <div className={css.group}>
        <header className={css.header}>
          <h3>{t('shortcuts.toolsTitle')}</h3>
          <button type="button" disabled={disabled} onClick={() => { void update([['timeline', false], ['titles', true]], true) }}>{t('shortcuts.restoreDefaults')}</button>
        </header>
        <div className={css.card}>
          {keys.map((key) => {
            const row = rowFor(key)
            if (!row) return null
            const label = t(`shortcuts.${key}`)
            return <FeatureKeyRow key={key} featureKey={key} row={row} label={label} disabled={disabled} t={t}
              onDetails={openDetails} onToggle={toggleFeature} />
          })}
          {failed && <button type="button" disabled={disabled} onClick={() => { void update([]) }}>{t('shortcuts.featureError')}</button>}
          {restart && <p role="status">{t('shortcuts.restart')}</p>}
          <div className={css.pinArea}>
            <header className={css.header}><span>{t('shortcuts.pinTitle')}</span><small aria-live="polite">{t('shortcuts.count', { count: pinned.length })}</small></header>
            {preference.status === 'loading' && <div role="status" aria-label={t('shortcuts.loading')}><StateDot state="ongoing" size={20} /></div>}
            {preference.status === 'unavailable' && <p role="alert">{t('shortcuts.unavailable')}</p>}
            {tools.length === 0 ? <p>{t('shortcuts.empty')}</p> : <ul className={css.tools}>
              {tools.map((tool) => {
                const selected = preference.ids.includes(tool.id)
                const Pin = selected ? IconPinFillRegular : IconPinOutlineRegular
                return <li key={tool.id}>
                  <button type="button" role="switch" aria-checked={selected} disabled={disabled}
                    aria-label={t(selected ? 'shortcuts.unpin' : 'shortcuts.pin', { label: tool.label })}
                    onClick={() => { setPinned(tool.id, !selected) }}>
                    <span aria-hidden="true">{emoji[tool.id] ?? '🧰'}</span><span>{tool.label}</span>
                    {tool.tag !== undefined && <StatusTag>{tool.tag}</StatusTag>}<Pin size={15} />
                  </button>
                </li>
              })}
            </ul>}
          </div>
        </div>
      </div>
      <div className={css.group}>
        <h3>{t('shortcuts.preview')}</h3>
        <div className={css.composer}>
          <div>{t('placeholder.default')}</div>
          <div className={css.preview}>
            <span aria-hidden="true"><IconPlusOutlineRegular size={16} /></span>
            {pinned.map((tool) => {
              const Icon = previewIcons[tool.id] ?? IconLayersOutlineRegular
              return <button key={tool.id} type="button" disabled={disabled}
                aria-label={t('shortcuts.unpin', { label: tool.label })} onClick={() => { setPinned(tool.id, false) }}>
                <Icon size={14} />{tool.label}
              </button>
            })}
            <Menu open={more && !disabled} onClose={closeMore} portal align="start"
              items={other.map(tool => ({ id: tool.id, label: tool.label }))}
              onSelect={selectMoreTool}
              anchor={<button type="button" disabled={disabled || !other.length} aria-expanded={more}
                title={other.length ? t('shortcuts.more') : t('shortcuts.allPinned')} onClick={() => { setMore(!more) }}>{t('shortcuts.more')}<IconChevronDownOutlineRegular size={12} /></button>} />
            <span aria-hidden="true"><IconArrowBigUpOutlineRegular size={16} /></span>
          </div>
        </div>
      </div>
      <dialog ref={dialog} className={css.dialog} aria-labelledby="preference-detail" onClose={() => { setDetail(undefined) }}
        onClick={(event) => { if (event.target === event.currentTarget) dialog.current?.close() }}>
        {detail && features && <div>
          <header className={css.header}><h3 id="preference-detail">{t(`shortcuts.${detail}`)}</h3>
            <button type="button" aria-label={t('details.close')} onClick={() => { dialog.current?.close() }}><IconCloseOutlineRegular size={18} /></button>
          </header>
          {imageFailed ? <p role="alert">{t('shortcuts.noPreview')}</p> : <img src={features.preview(detail)} alt={t(`shortcuts.${detail}`)} onError={() => { setImageFailed(true) }} />}
        </div>}
      </dialog>
    </section>
  )
}
