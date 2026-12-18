/** Browser-owned workbook calculation and download resources. */
import type { CommandId } from '@deepseek-ai/dsh-commands/brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionIdOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { InventoryRunResult } from './protocol.ts'

/** The result workbook still held by this page. */
export interface InventoryActivity {
  readonly id: CommandId
  readonly filename: string
  readonly kind: 'ready'
  readonly downloadFailed: boolean
  readonly pricingIssues: InventoryRunResult['pricingIssues']
}

/** Run a workbook calculation in the browser. */
export type RunInventory = (file: File, signal: AbortSignal) => Promise<InventoryRunResult>

/**
 * Name the downloaded workbook.
 * @param filename - Original workbook name.
 * @returns Name of the generated workbook.
 */
export function inventoryOutputFilename(filename: string): string {
  return `${filename.replace(/\.xlsx$/iu, '')}-库存核对.xlsx`
}

function downloadWorkbook(filename: string, bytes: ArrayBuffer): void {
  const url = URL.createObjectURL(new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }))
  try {
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = inventoryOutputFilename(filename)
    anchor.click()
  } finally {
    setTimeout(() => { URL.revokeObjectURL(url) }, 0)
  }
}

function createSessionActivity(run: RunInventory, lifetime: AbortSignal) {
  const source = createSnapshotStore<readonly InventoryActivity[]>([])
  const workbooks = new Map<CommandId, ArrayBuffer>()
  let pending: AbortController | undefined

  const cancel = (): void => {
    pending?.abort()
    pending = undefined
  }

  const dispose = (): void => {
    cancel()
    workbooks.clear()
    source.set([])
  }

  const calculate = async (file: File, signal: AbortSignal): Promise<InventoryRunResult> => {
    cancel()
    const controller = new AbortController()
    pending = controller
    try {
      return await run(file, AbortSignal.any([signal, lifetime, controller.signal]))
    } finally {
      if (pending === controller) pending = undefined
    }
  }

  const replace = (id: CommandId, next: InventoryActivity): void => {
    source.set([...source.getSnapshot().filter(item => item.id !== id), next])
  }

  const complete = (id: CommandId, filename: string, result: InventoryRunResult): void => {
    workbooks.set(id, result.bytes)
    replace(id, { id, filename, kind: 'ready', downloadFailed: false, pricingIssues: result.pricingIssues })
  }

  const download = (id: CommandId): void => {
    const current = source.getSnapshot().find(item => item.id === id)
    const bytes = workbooks.get(id)
    if (current === undefined || bytes === undefined) return
    try {
      downloadWorkbook(current.filename, bytes)
      if (current.downloadFailed) replace(id, { ...current, downloadFailed: false })
    } catch (_error) {
      // The browser rejected the download gesture. The bytes stay available for another attempt.
      replace(id, { ...current, downloadFailed: true })
    }
  }

  return { source, calculate, complete, download, cancel, dispose }
}

/**
 * Own browser resources separately for each Session.
 * @param run - Browser workbook calculation.
 * @returns Session resources and their owner disposal.
 */
export function createInventoryActivities(run: RunInventory): {
  forSession: (sessionId: SessionIdOf) => ReturnType<typeof createSessionActivity>
  dispose: () => void
} {
  const lifetime = new AbortController()
  const sessions = new Map<SessionIdOf, ReturnType<typeof createSessionActivity>>()
  const forSession = (sessionId: SessionIdOf) => {
    let activity = sessions.get(sessionId)
    if (activity === undefined) {
      activity = createSessionActivity(run, lifetime.signal)
      sessions.set(sessionId, activity)
    }
    return activity
  }
  const dispose = (): void => {
    lifetime.abort()
    for (const activity of sessions.values()) activity.dispose()
    sessions.clear()
  }
  return { forSession, dispose }
}
