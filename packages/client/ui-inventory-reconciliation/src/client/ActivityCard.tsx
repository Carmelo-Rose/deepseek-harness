/** Chat presentation of a browser-local inventory task. */
import { useCallback, useRef } from 'react'
import { Button, IconDownloadOutlineRegular, StateDot, UserMessageBubble } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CommandRowProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { CommandId } from '@deepseek-ai/dsh-commands/types'
import type { InventoryRecord } from '../types.ts'
import { readInventoryCommand, type InventorySummary } from '../command.ts'
import { inventoryOutputFilename, type InventoryActivity } from './activity.ts'
import { failureText, type InventoryFailure } from './failure.ts'
import { WorkbookPicker, type InventoryPickerInjected } from './Chip.tsx'
import type {} from './definition.ts'
import css from './Chip.module.css'

/** Current browser resources and actions for a recorded inventory task. */
export interface InventoryActivityInjected extends InventoryPickerInjected {
  hooks: {
    /** Result workbooks this page can still download. */
    inventoryActivity: HostObservable<readonly InventoryActivity[]>
  }
  /** Download the workbook still held by the browser. */
  download: (id: CommandId) => void
}

type Copy = PropsLocale<'inventoryReconciliation'>

function savedFailure(record: InventoryRecord): InventoryFailure | undefined {
  if (record.status !== 'failed') return undefined
  return { code: record.code, ...(record.sheet === undefined ? {} : { sheet: record.sheet }),
    ...(record.cell === undefined ? {} : { cell: record.cell }) }
}

/**
 * Render a reconciliation recorded by an earlier version.
 * @param props - Recorded checkpoint and browser-owned workbook actions.
 * @returns A user message and its calculation result.
 */
export function InventoryActivityCard({ node, inputActions, stage, t }:
  PropsRuntime<'conversation.chat.node', 'inventory-reconciliation'> & Copy & InjectFace<InventoryActivityInjected>) {
  const data = node.data
  const onStage = useCallback((files: readonly File[]): void => {
    stage(files, () => inputActions.captureInsertion())
  }, [inputActions, stage])
  if (data.kind === 'command') return <div className={css.commandInput}>
    <UserMessageBubble className={css.userMessage} data-message-bubble="">
      <p>{t('command.header', { filename: data.filename })}</p>
    </UserMessageBubble>
  </div>
  const legacy = data.kind === 'legacy' ? data.record : undefined
  const filename = data.kind === 'legacy' ? data.record.filename : data.filename
  const status = legacy?.status ?? 'ready'
  const summary = legacy?.status === 'ready' ? legacy : undefined
  const failure = legacy === undefined ? undefined : savedFailure(legacy)
  return <section className={css.conversation} aria-label={t('title')} data-inventory-status={status}>
    {legacy !== undefined && <UserMessageBubble className={css.userMessage} data-message-bubble="">
      <p>{legacy.prompt || t('defaultRequest')}</p>
      <bdi>{filename}</bdi>
    </UserMessageBubble>}
    <InventoryResult filename={filename} status={status} summary={summary} failure={failure}
      activity={undefined} stage={onStage} download={undefined} t={t} />
  </section>
}

/**
 * Render a command's result, with download when held by this page.
 * @param props - Standard command lifecycle and the browser's workbook actions.
 * @returns The inventory result card.
 */
export function InventoryCommandCard({ node, inputActions, useInventoryActivity, stage, download, t }:
  CommandRowProps & Copy & InjectFace<InventoryActivityInjected>) {
  const activity = useInventoryActivity(activities => activities.find(item => item.id === node.commandId))
  const record = readInventoryCommand(node.args)
  const onStage = useCallback((files: readonly File[]): void => {
    stage(files, () => inputActions.captureInsertion())
  }, [inputActions, stage])
  const onDownload = useCallback((): void => { download(node.commandId) }, [download, node.commandId])
  if (record === undefined || node.outcome?.kind === 'error') {
    return <p role="alert" className={css.error}>{t(record === undefined ? 'error.commandInput' : 'error.record')}</p>
  }
  const failed = record.failure !== undefined
  let status: InventoryRecord['status'] = 'ready'
  if (failed) status = 'failed'
  else if (node.outcome === null) status = 'running'
  return <section className={css.commandConversation} aria-label={t('title')} data-inventory-status={status}>
    <InventoryResult filename={record.filename} status={status} summary={record.summary} failure={record.failure}
      activity={failed ? undefined : activity} stage={onStage}
      download={failed ? undefined : onDownload} t={t} />
  </section>
}

function InventoryResult({ filename, status, summary, failure, activity, stage, download, t }: {
  filename: string
  status: InventoryRecord['status']
  summary: InventorySummary | undefined
  failure: InventoryFailure | undefined
  activity: InventoryActivity | undefined
  stage: (files: readonly File[]) => void
  download: (() => void) | undefined
} & Copy) {
  const input = useRef<HTMLInputElement>(null)
  const chooseFile = useCallback((): void => { input.current?.click() }, [])
  const needsFile = activity === undefined && (status === 'ready' || (status === 'running' && summary === undefined))
  const pricingIssues = activity?.pricingIssues

  return <div className={css.card}>
    <div role="status" className={css.status}>
      {status === 'running' && !needsFile && <p className={css.statusLine}><StateDot state="ongoing" />{t('running')}</p>}
      {status === 'cancelled' && <p>{t('cancelled')}</p>}
      {status === 'ready' && summary !== undefined && <p className={css.statusLine}>
        {summary.shortageQuantity > 0 && <StateDot state="warning" />}
        {t(summary.shortageQuantity > 0 ? 'summary.withShortage' : 'summary.complete', {
          count: summary.debtCount, quantity: summary.debtQuantity, shortage: summary.shortageQuantity,
        })}
      </p>}
      {status === 'ready' && pricingIssues !== undefined && (pricingIssues.missingCount > 0 || pricingIssues.conflictCount > 0)
        && <p className={css.statusLine}><StateDot state="warning" />
          {t('summary.pricingIssues', { missing: pricingIssues.missingCount, conflict: pricingIssues.conflictCount })}
        </p>}
    </div>
    {status === 'ready' && <p className={css.output}>
      <bdi className={css.filename}>{inventoryOutputFilename(filename)}</bdi>
      <span>{needsFile ? t('resultUnavailable') : t('keepResult')}</span>
    </p>}
    {status === 'running' && needsFile && <p>{t('fileUnavailable')}</p>}
    {status === 'failed' && failure !== undefined && <>
      <p><bdi className={css.filename}>{filename}</bdi></p>
      <p className={css.error} role="alert">{failureText(failure, t)}</p>
    </>}
    {activity?.downloadFailed && <p className={css.error} role="alert">{t('error.download')}</p>}
    <div className={css.actions}>
      {(needsFile || status === 'failed' || status === 'cancelled') && <>
        <WorkbookPicker input={input} label={t('replace')} onSelect={stage} />
        <Button size="sm" variant="outline" onClick={chooseFile}>{t('replace')}</Button>
      </>}
      {activity !== undefined && <Button size="sm" variant="primary" icon={<IconDownloadOutlineRegular size={14} />}
        onClick={download}>{t('download')}</Button>}
    </div>
  </div>
}
