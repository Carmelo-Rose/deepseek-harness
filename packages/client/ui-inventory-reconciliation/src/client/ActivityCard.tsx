/** Chat presentation of a browser-local inventory task. */
import { useRef } from 'react'
import { Button, IconDownloadOutlineRegular, StateDot, UserMessageBubble } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { InventoryRecord, InventoryRunId } from '../types.ts'
import { inventoryOutputFilename, type InventoryActivity, type InventoryFailure } from './activity.ts'
import { WorkbookPicker, type InventoryPickerInjected } from './Chip.tsx'
import type {} from './definition.ts'
import css from './Chip.module.css'

/** Current browser resources and actions for a recorded inventory task. */
export interface InventoryActivityInjected extends InventoryPickerInjected {
  hooks: {
    /** Last task still holding browser resources in this Session. */
    inventoryActivity: HostObservable<InventoryActivity | undefined>
  }
  /** Cancel the local calculation. */
  cancel: (id: InventoryRunId) => void
  /** Retry a transient calculation failure. */
  retry: (id: InventoryRunId) => void
  /** Download the workbook still held by the browser. */
  download: (id: InventoryRunId) => void
  /** Retry saving the current checkpoint. */
  retryRecord: (id: InventoryRunId) => void
}

type Copy = PropsLocale<'inventoryReconciliation'>

function failureText(failure: InventoryFailure, t: Copy['t']): string {
  const issue = t(`error.${failure.code}`)
  if (failure.sheet === undefined) return issue
  if (failure.cell === undefined) return t('error.atSheet', { sheet: failure.sheet, issue })
  return t('error.atCell', { sheet: failure.sheet, cell: failure.cell, issue })
}

function savedFailure(record: InventoryRecord): InventoryFailure | undefined {
  if (record.status !== 'failed') return undefined
  return { code: record.code, ...(record.sheet === undefined ? {} : { sheet: record.sheet }),
    ...(record.cell === undefined ? {} : { cell: record.cell }) }
}

/**
 * Render the submitted workbook and its result at the recorded chat position.
 * @param props - Recorded checkpoint and browser-owned workbook actions.
 * @returns A user message and its calculation result.
 */
export function InventoryActivityCard({ node, useInventoryActivity, inputActions, stage, cancel, retry, download, retryRecord, t }:
  PropsRuntime<'conversation.chat.node', 'inventory-reconciliation'> & Copy & InjectFace<InventoryActivityInjected>) {
  const record = node.data
  const activity = useInventoryActivity(value => value?.id === record.id ? value : undefined)
  const input = useRef<HTMLInputElement>(null)
  const status = activity?.kind ?? record.status
  const summary = activity?.kind === 'ready' ? activity.summary
    : record.status === 'ready' ? record : undefined
  const failure = activity?.kind === 'failed' ? activity.failure : savedFailure(record)
  const needsFile = activity === undefined && (record.status === 'running' || record.status === 'ready')

  return <section className={css.conversation} aria-label={t('title')} data-inventory-status={record.status}>
    <UserMessageBubble className={css.userMessage} data-message-bubble="">
      <p>{record.prompt || t('defaultRequest')}</p>
      <bdi>{record.filename}</bdi>
    </UserMessageBubble>
    <div className={css.card}>
      <div role="status" className={css.status}>
        {status === 'running' && !needsFile && <p className={css.statusLine}><StateDot state="ongoing" />{t('running')}</p>}
        {status === 'cancelled' && <p>{t('cancelled')}</p>}
        {status === 'ready' && summary !== undefined && <p className={css.statusLine}>
          {summary.shortageQuantity > 0 && <StateDot state="warning" />}
          {t(summary.shortageQuantity > 0 ? 'summary.withShortage' : 'summary.complete', {
            count: summary.debtCount, quantity: summary.debtQuantity, shortage: summary.shortageQuantity,
          })}
        </p>}
      </div>
      {status === 'ready' && <p className={css.output}>
        <bdi className={css.filename}>{inventoryOutputFilename(record.filename)}</bdi>
        <span>{needsFile ? t('resultUnavailable') : t('keepResult')}</span>
      </p>}
      {status === 'running' && needsFile && <p>{t('fileUnavailable')}</p>}
      {status === 'failed' && failure !== undefined && <p className={css.error} role="alert">{failureText(failure, t)}</p>}
      {activity?.kind === 'ready' && activity.downloadFailed && <p className={css.error} role="alert">{t('error.download')}</p>}
      {activity?.recordFailed && <p className={css.error} role="alert">{t('error.record')}</p>}
      <div className={css.actions}>
        {activity?.kind === 'running' && <Button size="sm" onClick={() => { cancel(record.id) }}>{t('cancel')}</Button>}
        {activity?.kind === 'failed' && activity.canRetry && <Button size="sm" variant="outline"
          onClick={() => { retry(record.id) }}>{t('retry')}</Button>}
        {(needsFile || status === 'failed' || status === 'cancelled') && <>
          <WorkbookPicker input={input} label={t('replace')} onSelect={(file) => { stage(file, () => inputActions.captureInsertion()) }} />
          <Button size="sm" variant="outline" onClick={() => { input.current?.click() }}>{t('replace')}</Button>
        </>}
        {activity?.kind === 'ready' && <Button size="sm" variant="primary" icon={<IconDownloadOutlineRegular size={14} />}
          onClick={() => { download(record.id) }}>{t('download')}</Button>}
        {activity?.recordFailed && <Button size="sm" variant="outline"
          onClick={() => { retryRecord(record.id) }}>{t('retryRecord')}</Button>}
      </div>
    </div>
  </section>
}
