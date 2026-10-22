/** The tenant's answer presentation preference in General Settings. */
import { useState } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import css from './InteractionPreferenceRow.module.css'

/** Values shared by the settings form and the Host prompt provider. */
export type InteractionPreference = 'default' | 'concise'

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

type Props = PropsRuntime<'settings.general.item'> & PropsLocale<'settings'> & InjectFace<InteractionPreferenceInjected>

/** Render the shared Host preference and keep the last accepted value on write failures.
 * @param props - the accepted setting, localized copy, and Host write action.
 * @returns the General Settings preference row.
 */
export function InteractionPreferenceRow({ t, usePreference, setPreference }: Props) {
  const preference = usePreference(snapshot => snapshot)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const current = preference.value?.interactionPreference === 'concise' ? 'concise' : 'default'
  return <div className={css.row}>
    <div className={css.copy}>
      <label className={css.title} htmlFor="interaction-preference">{t('interactionPreference.title')}</label>
      <div className={css.description}>{t('interactionPreference.description')}</div>
      {failed ? <div className={css.error} role="alert">{t('interactionPreference.error')}</div> : null}
    </div>
    <select id="interaction-preference" className={css.select} aria-label={t('interactionPreference.title')}
      value={current} disabled={busy || preference.status !== 'ready' || !preference.writable}
      onChange={(event) => {
        const value = event.target.value
        if (value !== 'default' && value !== 'concise') return
        setFailed(false)
        setBusy(true)
        void setPreference(value).catch(() => { setFailed(true) }).finally(() => { setBusy(false) })
      }}>
      <option value="default">{t('interactionPreference.default')}</option>
      <option value="concise">{t('interactionPreference.concise')}</option>
    </select>
  </div>
}
