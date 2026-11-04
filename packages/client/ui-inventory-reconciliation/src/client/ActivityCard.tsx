/** Chat presentation of a browser-local inventory task. */
import { useRef } from 'react'
import { Button, IconDownloadOutlineRegular, StateDot, UserMessageBubble } from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { InventoryRecord } from '../types.ts'
import { inventoryOutputFilename, type InventoryActivity, type InventoryActivityId } from './activity.ts'
import { failureText, type InventoryFailure } from './failure.ts'
import { WorkbookPicker, type InventoryPickerInjected } from './Chip.tsx'
import type {} from './definition.ts'
import css from './Chip.module.css'

/** Current browser resources and actions for a recorded inventory task. */
export interface InventoryActivityInjected extends InventoryPickerInjected {
  hooks: {
    /** Last task still holding browser resources in this Session. */
    inventoryActivity: HostObservable<InventoryActivity | undefined>
  }
  /** Download the workbook still held by the browser. */
  download: (id: InventoryActivityId) => void
}

type Copy = PropsLocale<'inventoryReconciliation'>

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
export function InventoryActivityCard({ node, useInventoryActivity, inputActions, stage, download, t }:
  PropsRuntime<'conversation.chat.node', 'inventory-reconciliation'> & Copy & InjectFace<InventoryActivityInjected>) {
  const data = node.data
  const legacy = data.kind === 'legacy' ? data.record : undefined
  const id = data.kind === 'legacy' ? data.record.id : data.id
  const filename = data.kind === 'legacy' ? data.record.filename : data.filename
  const activity = useInventoryActivity(value => value?.id === id ? value : undefined)
  const input = useRef<HTMLInputElement>(null)
  const status = legacy?.status ?? 'ready'
  const summary = activity?.summary ?? (legacy?.status === 'ready' ? legacy : undefined)
  const failure = legacy === undefined ? undefined : savedFailure(legacy)
  const needsFile = activity === undefined && (status === 'running' || status === 'ready')

  return <section className={css.conversation} aria-label={t('title')} data-inventory-status={status}>
    {legacy !== undefined && <UserMessageBubble className={css.userMessage} data-message-bubble="">
      <p>{legacy.prompt || t('defaultRequest')}</p>
      <bdi>{filename}</bdi>
    </UserMessageBubble>}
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
        <bdi className={css.filename}>{inventoryOutputFilename(filename)}</bdi>
        <span>{needsFile ? t('resultUnavailable') : t('keepResult')}</span>
      </p>}
      {status === 'running' && needsFile && <p>{t('fileUnavailable')}</p>}
      {status === 'failed' && failure !== undefined && <p className={css.error} role="alert">{failureText(failure, t)}</p>}
      {activity?.downloadFailed && <p className={css.error} role="alert">{t('error.download')}</p>}
      <div className={css.actions}>
        {(needsFile || status === 'failed' || status === 'cancelled') && <>
          <WorkbookPicker input={input} label={t('replace')} onSelect={(file) => { stage(file, () => inputActions.captureInsertion()) }} />
          <Button size="sm" variant="outline" onClick={() => { input.current?.click() }}>{t('replace')}</Button>
        </>}
        {activity !== undefined && <Button size="sm" variant="primary" icon={<IconDownloadOutlineRegular size={14} />}
          onClick={() => { download(id) }}>{t('download')}</Button>}
      </div>
    </div>
  </section>
}
