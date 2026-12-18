/** User settings for pinned composer shortcuts. */

import { Button, StateDot, StatusTag, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ComposerTool } from '../contract/composer-tools.ts'
import type { ToolPreferencesSnapshot } from '../contract/composer-tools.ts'
import css from './ToolShortcutsSection.module.css'

/** Settings state and accepted preference actions. */
export interface ToolShortcutsInjected {
  /** Accepted pinned ids and the live registered tool roster. */
  hooks: {
    preference: ObservableSnapshot<ToolPreferencesSnapshot>
    tools: ObservableSnapshot<readonly ComposerTool[]>
  }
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

/**
 * Render each currently registered tool against its accepted pin setting.
 * @param props - settings hooks, actions, and localized copy.
 * @returns the shortcut settings section.
 */
export function ToolShortcutsSection({ usePreference, useTools, setPinned, reset, renderSlot, t }: ToolShortcutsSectionProps) {
  const preference = usePreference(value => value)
  const tools = useTools(value => value).filter(tool => tool.focusedOnly !== true)
  const disabled = preference.status !== 'ready' || !preference.writable || preference.busy
  return (
    <section className={css.section} aria-busy={preference.busy}>
      <header className={css.header}>
        <h2 className={css.title}>{t('shortcuts.title')}</h2>
      </header>
      <div>{renderSlot('settings.preferences.item', {})}</div>
      <header className={css.header}>
        <h3 className={css.subtitle}>{t('shortcuts.toolsTitle')}</h3>
        <p className={css.description}>{t('shortcuts.description')}</p>
      </header>
      {preference.status === 'loading' && (
        <div className={css.loading} role="status" aria-label={t('shortcuts.loading')}>
          <StateDot state="ongoing" size={20} />
        </div>
      )}
      {preference.status === 'unavailable' && (
        <p className={css.unavailable} role="alert">{t('shortcuts.unavailable')}</p>
      )}
      {tools.length === 0 ? <p className={css.empty}>{t('shortcuts.empty')}</p> : (
        <ul className={css.tools}>
          {tools.map((tool) => {
            const pinned = preference.ids.includes(tool.id)
            return (
              <li key={tool.id} className={css.tool}>
                <span className={css.toolLabel}>
                  <span className={css.toolName}>{tool.label}</span>
                  {tool.tag !== undefined && <StatusTag>{tool.tag}</StatusTag>}
                </span>
                <Switch
                  checked={pinned}
                  label={t(pinned ? 'shortcuts.unpin' : 'shortcuts.pin', { label: tool.label })}
                  disabled={disabled}
                  onChange={(enabled) => { setPinned(tool.id, enabled) }}
                />
              </li>
            )
          })}
        </ul>
      )}
      <div className={css.actions}>
        <Button variant="outline" size="sm" disabled={disabled} onClick={() => { reset() }}>
          {t('shortcuts.restoreDefaults')}
        </Button>
      </div>
    </section>
  )
}
