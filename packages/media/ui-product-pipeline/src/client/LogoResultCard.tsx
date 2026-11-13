/** Conversation card for one logo-removal batch. It does not start image generation. */
import { useEffect, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { LogoRemovalPublication, LogoRemovalPublicationItem } from '@deepseek-ai/dsh-product-pipeline/types'
import { LOGO_REMOVAL_PATH } from './logo-api.ts'
import type {} from './logo-result-definition.ts'
import css from './LogoResultCard.module.css'

/** Status poll scoped to the card. A miss keeps the last snapshot. */
export interface LogoResultActions {
  /**
   * @param batchId - batch shown on the card.
   * @param signal - cancelled when the card unmounts.
   * @returns the latest host snapshot, or undefined when the read did not return one.
   */
  readonly readStatus: (batchId: string, signal: AbortSignal) => Promise<LogoRemovalPublication | undefined>
}

const PHASE_KEY = {
  draft: 'logo.phase.draft',
  running: 'logo.phase.running',
  done: 'logo.phase.done',
} as const

const STATUS_KEY = {
  pending: 'logo.status.pending',
  queued: 'logo.status.queued',
  processing: 'logo.status.processing',
  done: 'logo.status.done',
  failed: 'logo.status.failed',
  skipped: 'logo.status.skipped',
} as const

function outcomeKey(data: LogoRemovalPublication): 'logo.outcome.partial' | 'logo.outcome.running' | 'logo.outcome.repaired' {
  const mixed = data.items.some(item => item.verdict !== 'has-logo' || item.status === 'failed')
  if (mixed) return 'logo.outcome.partial'
  if (data.phase === 'done') return 'logo.outcome.repaired'
  return 'logo.outcome.running'
}

/**
 * Show verdict groups, host output, and repair progress for one batch.
 * @param props - persisted snapshot, status poll, and localized labels.
 * @returns the result card. Needs-confirm and no-logo images are listed apart from repaired ones.
 */
export function LogoResultCard({ node, readStatus, t }:
  Pick<PropsRuntime<'conversation.chat.node', 'logo-removal-result'>, 'node'>
  & PropsLocale<'productPipeline'> & LogoResultActions) {
  const [live, setLive] = useState(node.data)
  useEffect(() => { setLive(node.data) }, [node.data])
  useEffect(() => {
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const pull = (): void => {
      void readStatus(node.data.id, abort.signal).then((next) => {
        if (abort.signal.aborted || next === undefined) return
        setLive(next)
        if (next.phase === 'running') timer = setTimeout(pull, 2000)
      }).catch((error: unknown) => {
        // A closed card or a failed status read keeps the last snapshot.
        void error
      })
    }
    pull()
    return () => {
      abort.abort()
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [node.data.id, readStatus])
  const data = live
  const hasLogo = data.items.filter(item => item.verdict === 'has-logo')
  const needsConfirm = data.items.filter(item => item.verdict === 'needs-confirm')
  const noLogo = data.items.filter(item => item.verdict === 'no-logo')
  const ignored = data.items.filter(item => item.verdict === 'ignored')
  const ready = data.items.filter(item => item.status === 'done' || item.status === 'skipped').map(item => item.id)
  const zip = `${LOGO_REMOVAL_PATH}?op=zip&batch=${encodeURIComponent(data.id)}&ids=${ready.map(encodeURIComponent).join(',')}`
  const page = `${LOGO_REMOVAL_PATH}?batch=${encodeURIComponent(data.id)}`
  return <section className={css.card}>
    <h3 className={css.title}>{t(outcomeKey(data))}</h3>
    <p className={css.summary}>{t('logo.phase', { phase: t(PHASE_KEY[data.phase]) })}</p>
    <p className={css.summary}>{t('logo.progress', {
      completed: data.completedCount, total: data.totalCount, remaining: data.remainingMinutes,
    })}</p>
    <p className={css.hint}>{t('logo.estimate', { minutes: data.estimateMinutes, count: data.processCount })}</p>
    <p className={css.hint}>{t('logo.concurrency', { count: data.concurrency })}</p>
    <p className={css.path}>{t('logo.output', { path: data.outputDir })}</p>
    <Group title={t('logo.group.has-logo', { count: hasLogo.length })} items={hasLogo} t={t} />
    <Group title={t('logo.group.needs-confirm', { count: needsConfirm.length })} items={needsConfirm} t={t} />
    <Group title={t('logo.group.no-logo', { count: noLogo.length })} items={noLogo} t={t} />
    {ignored.length > 0 && <Group title={t('logo.group.ignored', { count: ignored.length })} items={ignored} t={t} />}
    <div className={css.actions}>
      <a href={zip}>{t('logo.zip')}</a>
      <a href={page} target="_blank" rel="noreferrer">{t('logo.page')}</a>
    </div>
  </section>
}

function Group({ title, items, t }: {
  readonly title: string
  readonly items: readonly LogoRemovalPublicationItem[]
} & PropsLocale<'productPipeline'>) {
  return <section className={css.group}>
    <h4 className={css.groupTitle}>{title}</h4>
    {items.length > 0 && <ul className={css.items}>{items.map(item => <li key={item.id} className={css.item}>
      <span className={css.name}>{item.name}</span>
      <span>{t(STATUS_KEY[item.status])}</span>
      {item.error !== undefined && <span>{t('logo.item.error', { reason: item.error })}</span>}
    </li>)}</ul>}
  </section>
}
