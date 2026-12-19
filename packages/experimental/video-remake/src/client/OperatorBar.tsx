/** Summary counts and status filters replacing the chat composer in daily operator Sessions. */
import { useCallback } from 'react'
import { Button, Pill } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { OperatorCounts, OperatorFilter } from './operator-workspace.ts'
import css from './operator-bar.module.css'

/** Injected live counts and filter handlers for one daily operator Session. */
export interface OperatorBarProps {
  readonly setFilter: (filter: OperatorFilter) => void
  readonly jumpToPending: () => void
  readonly hooks: {
    readonly counts: ObservableSnapshot<OperatorCounts>
    readonly filter: ObservableSnapshot<OperatorFilter>
  }
}

const filters: readonly { readonly id: OperatorFilter; readonly key: 'filterAll' | 'filterReady' | 'filterDelivered' }[] = [
  { id: 'all', key: 'filterAll' },
  { id: 'ready', key: 'filterReady' },
  { id: 'delivered', key: 'filterDelivered' },
]

function FilterPill({ id, active, label, onFilter }: {
  id: OperatorFilter
  active: boolean
  label: string
  onFilter: (filter: OperatorFilter) => void
}) {
  const select = useCallback(() => { onFilter(id) }, [onFilter, id])
  return <Pill active={active} aria-pressed={active} onClick={select}>{label}</Pill>
}

/** Render today's task summary and filter controls at the bottom of the operator Session.
 * @param props - reactive task counts, active filter, and locale bindings.
 * @returns a compact footer workbench bar.
 */
export function OperatorBar({ useCounts, useFilter, setFilter, jumpToPending, t }:
  PropsRuntime<'conversation.composer'> & PropsLocale<'videoRemakeOperator'> & InjectFace<OperatorBarProps> & { matched: true }) {
  const counts = useCounts(value => value)
  const active = useFilter(value => value)
  return <div className={css.wrap} data-video-remake-operator-bar>
    <div className={css.bar}>
      <div className={css.summary}>
        <span>{t('summaryTotal', { n: counts.total })}</span>
        <span aria-hidden>·</span>
        <span className={css.pending}>{t('pendingTag', { n: counts.pending })}</span>
        <span aria-hidden>·</span>
        <span className={css.delivered}>{t('filterDelivered')} {counts.delivered}</span>
      </div>
      <div className={css.controls}>
        {filters.map(({ id, key }) => <FilterPill key={id} id={id} active={active === id} label={t(key)} onFilter={setFilter} />)}
        {counts.pending > 0 && <Button variant="ghost" size="sm" onClick={jumpToPending}>{t('jumpPending')}</Button>}
      </div>
    </div>
  </div>
}
