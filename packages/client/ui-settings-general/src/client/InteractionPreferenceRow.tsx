/** The tenant's answer presentation preference in the Preferences section. */
import { useCallback, useState } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { IconChevronDownOutlineRegular, Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './InteractionPreferenceRow.module.css'

/** Values shared by the settings form and the Host prompt provider. */
export type InteractionPreference = 'default' | 'concise' | 'minimal'

/** The fields the row reads from the system-prompt settings namespace. */
export interface InteractionPreferenceSettings {
  /** Missing or unrecognized older values use the default experience. */
  interactionPreference?: InteractionPreference
}

/** Accepted Host preference and write action projected into the row. */
export interface InteractionPreferenceInjected {
  hooks: { preference: ObservableSnapshot<ConfigFormSnapshot<InteractionPreferenceSettings>> }
  setPreference(value: InteractionPreference): Promise<void>
}

type Props = PropsRuntime<'settings.preferences.item'> & PropsLocale<'settings'> & InjectFace<InteractionPreferenceInjected>

/** Render the shared Host preference and keep the last accepted value on write failures.
 * @param props - the accepted setting, localized copy, and Host write action.
 * @returns the Preferences section row.
 */
export function InteractionPreferenceRow({ t, usePreference, setPreference }: Props) {
  const preference = usePreference(snapshot => snapshot)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const selected = preference.value?.interactionPreference
  const current = selected === 'minimal' || selected === 'concise' ? selected : 'default'
  const disabled = busy || preference.status !== 'ready' || !preference.writable
  const closeMenu = useCallback(() => { setOpen(false) }, [])
  const selectPreference = useCallback((id: string) => {
    setOpen(false)
    if (id !== 'default' && id !== 'concise' && id !== 'minimal') return
    setFailed(false)
    setBusy(true)
    void setPreference(id).catch(() => { setFailed(true) }).finally(() => { setBusy(false) })
  }, [setPreference])
  return <div className={css.row}>
    <div className={css.copy}>
      <div className={css.title}>{t('interactionPreference.title')}</div>
      {failed ? <div className={css.error} role="alert">{t('interactionPreference.error')}</div> : null}
    </div>
    <Menu
      open={open}
      onClose={closeMenu}
      items={[
        { id: 'minimal', label: t('interactionPreference.minimal') },
        { id: 'concise', label: t('interactionPreference.concise') },
        { id: 'default', label: t('interactionPreference.default') },
      ]}
      selectedId={current}
      onSelect={selectPreference}
      align="end"
      portal
      anchor={(
        <button
          type="button"
          className={css.selector}
          aria-label={t('interactionPreference.title')}
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={disabled}
          onClick={() => { setOpen(value => !value) }}
        >
          {t(`interactionPreference.${current}`)}
          <IconChevronDownOutlineRegular className={css.chevron} />
        </button>
      )}
    />
  </div>
}
