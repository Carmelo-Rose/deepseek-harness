/** Browser-owned workbook calculation and download resources. */
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionIdOf } from '@deepseek-ai/dsh-client-ui-slots'
import type { InventoryRunId } from '../types.ts'
import type { InventoryRunResult } from './protocol.ts'

/** Identity of a normal submission or a historical inventory record. */
export type InventoryActivityId = SessionRequestId | InventoryRunId

/** The result workbook still held by this page. */
export interface InventoryActivity {
  readonly id: SessionRequestId
  readonly filename: string
  readonly kind: 'ready'
  readonly summary: InventoryRunResult['summary']
  readonly downloadFailed: boolean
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
  const source = createSnapshotStore<InventoryActivity | undefined>(undefined)
  let pending: AbortController | undefined
  let workbook: ArrayBuffer | undefined

  const dispose = (): void => {
    pending?.abort()
    pending = undefined
    workbook = undefined
    source.set(undefined)
  }

  const calculate = async (file: File, signal: AbortSignal): Promise<InventoryRunResult> => {
    dispose()
    const controller = new AbortController()
    pending = controller
    try {
      return await run(file, AbortSignal.any([signal, lifetime, controller.signal]))
    } finally {
      if (pending === controller) pending = undefined
    }
  }

  const complete = (id: SessionRequestId, filename: string, result: InventoryRunResult): void => {
    workbook = result.bytes
    source.set({ id, filename, kind: 'ready', summary: result.summary, downloadFailed: false })
  }

  const download = (id: InventoryActivityId): void => {
    const current = source.getSnapshot()
    if (current?.id !== id || workbook === undefined) return
    try {
      downloadWorkbook(current.filename, workbook)
      if (current.downloadFailed) source.set({ ...current, downloadFailed: false })
    } catch {
      source.set({ ...current, downloadFailed: true })
    }
  }

  return { source, calculate, complete, download, dispose }
}

/**
 * Own browser resources separately for each Session.
 * @param run - Browser workbook calculation.
 * @returns Session resources and their owner disposal.
 */
export function createInventoryActivities(run: RunInventory) {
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
