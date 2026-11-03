/** Page-local inventory tasks and the workbook resources they own. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionIdOf } from '@deepseek-ai/dsh-client-ui-slots'
import { InventoryWorkbookError, type InventoryErrorCode, type InventoryRunResult } from './protocol.ts'

/** Run the browser workbook calculation for one selected file. */
export type RunInventory = (file: File, signal: AbortSignal) => Promise<InventoryRunResult>

/** Correctable workbook failure shown in the conversation. */
export interface InventoryFailure {
  /** Localized issue category. */
  code: InventoryErrorCode
  /** Affected worksheet and cell, when available. */
  sheet?: string
  cell?: string
}

/** Display data for the latest inventory task in one session. */
export type InventoryActivity = { id: number; filename: string } & (
  | { kind: 'running' | 'cancelled' }
  | { kind: 'failed'; failure: InventoryFailure; canRetry: boolean }
  | { kind: 'ready'; summary: InventoryRunResult['summary']; downloadFailed: boolean }
)

function describeFailure(reason: unknown): InventoryFailure {
  if (!(reason instanceof InventoryWorkbookError)) return { code: 'unavailable' }
  return {
    code: reason.code,
    ...(reason.sheet === undefined ? {} : { sheet: reason.sheet }),
    ...(reason.cell === undefined ? {} : { cell: reason.cell }),
  }
}

/**
 * Name the downloaded reconciliation workbook.
 * @param filename - Source workbook name.
 * @returns Name shown on the activity card and passed to the browser download.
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
  let nextId = 0
  let pending: AbortController | undefined
  let retryFile: File | undefined
  let workbook: ArrayBuffer | undefined

  const release = (): void => {
    pending?.abort()
    pending = undefined
    retryFile = undefined
    workbook = undefined
  }

  const calculate = async (file: File, id: number, controller: AbortController): Promise<void> => {
    try {
      const result = await run(file, controller.signal)
      if (controller.signal.aborted) return
      pending = undefined
      workbook = result.bytes
      source.set({ id, filename: file.name, kind: 'ready', summary: result.summary, downloadFailed: false })
    } catch (reason) {
      if (controller.signal.aborted) return
      pending = undefined
      const failure = describeFailure(reason)
      const canRetry = failure.code === 'timeout' || failure.code === 'unavailable'
      if (canRetry) retryFile = file
      source.set({ id, filename: file.name, kind: 'failed', failure, canRetry })
    }
  }

  const start = (file: File): void => {
    if (lifetime.aborted) return
    release()
    const id = ++nextId
    const controller = new AbortController()
    pending = controller
    source.set({ id, filename: file.name, kind: 'running' })
    void calculate(file, id, controller)
  }

  const retry = (id: number): void => {
    if (source.getSnapshot()?.id === id && retryFile !== undefined) start(retryFile)
  }

  const cancel = (id: number): void => {
    const current = source.getSnapshot()
    if (current?.id !== id || current.kind !== 'running') return
    release()
    source.set({ ...current, kind: 'cancelled' })
  }

  const dismiss = (id: number): void => {
    const current = source.getSnapshot()
    if (current?.id !== id || current.kind === 'running') return
    release()
    source.set(undefined)
  }

  const download = (id: number): void => {
    const current = source.getSnapshot()
    if (current?.id !== id || current.kind !== 'ready' || workbook === undefined) return
    try {
      downloadWorkbook(current.filename, workbook)
      if (current.downloadFailed) source.set({ ...current, downloadFailed: false })
    } catch {
      source.set({ ...current, downloadFailed: true })
    }
  }

  const dispose = (): void => {
    release()
    source.set(undefined)
  }

  return { source, start, retry, cancel, dismiss, download, dispose }
}

/**
 * Own isolated browser tasks for the current plugin activation.
 * @param run - Local workbook calculation.
 * @returns Session activity sources and their shared disposal callback.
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
