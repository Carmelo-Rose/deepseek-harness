/** General Display settings row toggling the homepage composer snowfall effect. */
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './HeroEffectRow.module.css'

/** Registration-side preference face for homepage snowfall visibility. */
export interface HeroEffectRowInjected {
  hooks: {
    /** Browser-local toggle tracking whether homepage snowfall is enabled. */
    heroEffectEnabled: SnapshotStore<boolean>
  }
  /** Persist the homepage snowfall visibility toggle. */
  setHeroEffectEnabled: (enabled: boolean) => void
}

/** Full Settings-row props. */
export type HeroEffectRowProps =
  PropsRuntime<'settings.general.group.display.item'>
  & PropsLocale<'conversation'>
  & InjectFace<HeroEffectRowInjected>

/**
 * Render the General Display switch controlling the homepage composer snowfall effect.
 * @param props - composed Settings slot props.
 * @returns the preference row.
 */
export function HeroEffectRow({ useHeroEffectEnabled, setHeroEffectEnabled, t }: HeroEffectRowProps) {
  const enabled = useHeroEffectEnabled(value => value)

  return (
    <div className={css.row}>
      <div className={css.rowText}>
        <div className={css.title}>{t('settings.heroEffect.title')}</div>
        <div className={css.desc}>{t('settings.heroEffect.description')}</div>
      </div>
      <Switch
        checked={enabled}
        label={t('settings.heroEffect.title')}
        onChange={setHeroEffectEnabled}
      />
    </div>
  )
}
