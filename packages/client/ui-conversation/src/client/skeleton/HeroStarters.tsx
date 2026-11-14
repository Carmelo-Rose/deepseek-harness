/** Blank-session actions for composer tools that have registered a chip activation. */
import { useSyncExternalStore } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { starterActivations } from '../composer/starter-activations.ts'
import css from './HeroShell.module.css'

/**
 * The session whose home lists starter actions, or none.
 * Embedded composers and sessions that are not selected stay without them.
 * @param hero - true on the blank-session home.
 * @param variant - conversation surface. `embedded` does not list starters.
 * @param sessionId - selected session, when one is open.
 * @returns the session id when starters may render.
 */
export function heroStarterSession<T extends string>(
  hero: boolean,
  variant: string | undefined,
  sessionId: T | undefined,
): T | undefined {
  if (!hero || variant === 'embedded' || sessionId === undefined) return undefined
  return sessionId
}

/** Home actions, in display order. An id with no registered activation is omitted. */
const STARTERS = [
  { id: 'image2', title: 'starter.image2.title', detail: 'starter.image2.detail' },
  { id: 'product-compliance', title: 'starter.compliance.title', detail: 'starter.compliance.detail' },
  { id: 'logo-removal', title: 'starter.logo.title', detail: 'starter.logo.detail' },
  { id: 'inventory-reconciliation', title: 'starter.inventory.title', detail: 'starter.inventory.detail' },
  { id: 'product-pipeline', title: 'starter.pipeline.title', detail: 'starter.pipeline.detail' },
  { id: 'generate-video', title: 'starter.video.title', detail: 'starter.video.detail' },
] as const

/**
 * List loaded business tasks on a blank session and run each tool's chip activation.
 * @param props - the session, the focused tool id, and conversation copy.
 * @returns up to six actions, or nothing when a tool already owns the composer or none are loaded.
 */
export function HeroStarters({ sessionId, toolFocus, t }: {
  sessionId: SessionId
  toolFocus: string | null
  t: PropsLocale<'conversation'>['t']
}) {
  const starters = starterActivations.idsFor(sessionId)
  const ids = useSyncExternalStore(
    listener => starters.subscribe(listener),
    () => starters.getSnapshot(),
  )
  if (toolFocus !== null) return null
  const visible = STARTERS.filter(starter => ids.includes(starter.id))
  if (visible.length === 0) return null
  return (
    <div className={css.starters} role="group" aria-label={t('starter.group')}>
      {visible.map(starter => (
        <button
          key={starter.id}
          type="button"
          className={css.starter}
          onClick={() => { starterActivations.invoke(sessionId, starter.id) }}
        >
          <span className={css.starterTitle}>{t(starter.title)}</span>
          <span className={css.starterDetail}>{t(starter.detail)}</span>
        </button>
      ))}
    </div>
  )
}
