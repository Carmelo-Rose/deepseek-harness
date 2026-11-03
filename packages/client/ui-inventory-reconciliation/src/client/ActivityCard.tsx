/** Conversation card for the latest browser-only inventory task in a session. */
import { useEffect, useRef } from 'react'
import { Button, IconDownloadOutlineRegular, StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { inventoryOutputFilename, type InventoryActivity, type InventoryFailure } from './activity.ts'
import { WorkbookPicker, type InventoryPickerInjected } from './Chip.tsx'
import css from './Chip.module.css'

/** Current session activity and actions for its displayed task. */
export interface InventoryActivityInjected extends InventoryPickerInjected {
  hooks: {
    /** Browser-only task display data for this session. */
    inventoryActivity: HostObservable<InventoryActivity | undefined>
  }
  /** Stop the displayed task if it is running. */
  cancel: (id: number) => void
  /** Clear the displayed task and release its resources. */
  dismiss: (id: number) => void
  /** Repeat the displayed task after a transient failure. */
  retry: (id: number) => void
  /** Save the workbook for the displayed result. */
  download: (id: number) => void
}

type Copy = PropsLocale<'inventoryReconciliation'>

function failureText(failure: InventoryFailure, t: Copy['t']): string {
  const issue = t(`error.${failure.code}`)
  if (failure.sheet === undefined) return issue
  if (failure.cell === undefined) return t('error.atSheet', { sheet: failure.sheet, issue })
  return t('error.atCell', { sheet: failure.sheet, cell: failure.cell, issue })
}

/**
 * Present the running task and its eventual result at the same position.
 * @param props - Framework-bound session activity, workbook actions, and localized copy.
 * @returns The task card while this session has an activity.
 */
export function InventoryActivityCard({ useInventoryActivity, start, cancel, dismiss, retry, download, t }:
  PropsRuntime<'conversation.localActivity'> & Copy & InjectFace<InventoryActivityInjected>) {
  const activity = useInventoryActivity(value => value)
  const input = useRef<HTMLInputElement>(null)
  const card = useRef<HTMLElement>(null)
  const activityId = activity?.id
  const previousId = useRef(activityId)
  useEffect(() => {
    const previous = previousId.current
    previousId.current = activityId
    if (activityId !== undefined && activityId !== previous) card.current?.scrollIntoView({ block: 'nearest' })
  }, [activityId])
  if (activity === undefined) return null
  return <section ref={card} className={css.card} aria-label={t('title')}>
    <div className={css.heading}>
      <p>{t('title')}</p>
      <bdi className={css.filename}>{activity.filename}</bdi>
    </div>
    <div role="status" className={css.status}>
      {activity.kind === 'running' && <p className={css.statusLine}><StateDot state="ongoing" />{t('running')}</p>}
      {activity.kind === 'cancelled' && <p>{t('cancelled')}</p>}
      {activity.kind === 'ready' && <p className={css.statusLine}>
        {activity.summary.shortageQuantity > 0 && <StateDot state="warning" />}
        {t(activity.summary.shortageQuantity > 0 ? 'summary.withShortage' : 'summary.complete', {
          count: activity.summary.debtCount,
          quantity: activity.summary.debtQuantity,
          shortage: activity.summary.shortageQuantity,
        })}
      </p>}
    </div>
    {activity.kind === 'ready' && <p className={css.output}>
      <bdi className={css.filename}>{inventoryOutputFilename(activity.filename)}</bdi>
      <span>{t('keepResult')}</span>
    </p>}
    {activity.kind === 'failed' && <p className={css.error} role="alert">{failureText(activity.failure, t)}</p>}
    {activity.kind === 'ready' && activity.downloadFailed && <p className={css.error} role="alert">{t('error.download')}</p>}
    <div className={css.actions}>
      {activity.kind === 'running'
        ? <Button size="sm" onClick={() => { cancel(activity.id) }}>{t('cancel')}</Button>
        : <Button size="sm" onClick={() => { dismiss(activity.id) }}>{t('dismiss')}</Button>}
      {activity.kind === 'failed' && <>
        <WorkbookPicker input={input} label={t('replace')} start={start} />
        {activity.canRetry && <Button size="sm" variant="outline" onClick={() => { retry(activity.id) }}>{t('retry')}</Button>}
        <Button size="sm" variant="outline" onClick={() => { input.current?.click() }}>{t('replace')}</Button>
      </>}
      {activity.kind === 'ready' && <Button size="sm" variant="primary" icon={<IconDownloadOutlineRegular size={14} />}
        onClick={() => { download(activity.id) }}>{t('download')}</Button>}
    </div>
  </section>
}
