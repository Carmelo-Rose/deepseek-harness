/** Page-local inventory tasks and the workbook resources they own. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type { SessionIdOf } from '@deepseek-ai/dsh-client-ui-slots'
import { InventoryWorkbookError, type InventoryErrorCode, type InventoryRunResult } from './protocol.ts'
import type { InventoryRecord, InventoryRunId } from '../types.ts'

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
export type InventoryActivity = { id: InventoryRunId; filename: string; prompt: string; recordFailed: boolean } & (
  | { kind: 'running' }
  | { kind: 'cancelled' }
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

function createSessionActivity(run: RunInventory, lifetime: AbortSignal, publish: (record: InventoryRecord) => Promise<void>) {
  const source = createSnapshotStore<InventoryActivity | undefined>(undefined)
  let pending: AbortController | undefined
  let retryFile: File | undefined
  let workbook: ArrayBuffer | undefined
  let publishing = Promise.resolve()

  const checkpoint = (record: InventoryRecord): void => {
    publishing = publishing.then(async () => {
      if (lifetime.aborted) return
      try {
        await publish(record)
        const current = source.getSnapshot()
        if (current?.id === record.id && current.recordFailed) source.set({ ...current, recordFailed: false })
      } catch {
        const current = source.getSnapshot()
        if (current?.id === record.id) source.set({ ...current, recordFailed: true })
      }
    })
  }

  const recordOf = (activity: InventoryActivity): InventoryRecord => {
    const base = { id: activity.id, filename: activity.filename, prompt: activity.prompt }
    switch (activity.kind) {
      case 'running': return { ...base, status: 'running' }
      case 'cancelled': return { ...base, status: 'cancelled' }
      case 'failed': return { ...base, status: 'failed', ...activity.failure }
      case 'ready': return { ...base, status: 'ready', ...activity.summary }
      default: return assertNever(activity)
    }
  }

  const release = (): void => {
    pending?.abort()
    pending = undefined
    retryFile = undefined
    workbook = undefined
  }

  const calculate = async (file: File, activity: InventoryActivity, controller: AbortController): Promise<void> => {
    try {
      const result = await run(file, controller.signal)
      if (controller.signal.aborted) return
      pending = undefined
      workbook = result.bytes
      const next: InventoryActivity = { ...activity, kind: 'ready', summary: result.summary, downloadFailed: false }
      source.set(next)
      checkpoint(recordOf(next))
    } catch (reason) {
      if (controller.signal.aborted) return
      pending = undefined
      const failure = describeFailure(reason)
      const canRetry = failure.code === 'timeout' || failure.code === 'unavailable'
      if (canRetry) retryFile = file
      const next: InventoryActivity = { ...activity, kind: 'failed', failure, canRetry }
      source.set(next)
      checkpoint(recordOf(next))
    }
  }

  const start = (file: File, record: Extract<InventoryRecord, { status: 'running' }>): void => {
    if (lifetime.aborted) return
    release()
    const controller = new AbortController()
    pending = controller
    const activity: InventoryActivity = { id: record.id, filename: record.filename, prompt: record.prompt,
      kind: 'running', recordFailed: false }
    source.set(activity)
    void calculate(file, activity, controller)
  }

  const retry = (id: InventoryRunId): void => {
    const current = source.getSnapshot()
    if (current?.id !== id || retryFile === undefined) return
    const record = { id, filename: current.filename, prompt: current.prompt, status: 'running' as const }
    checkpoint(record)
    start(retryFile, record)
  }

  const cancel = (id: InventoryRunId): void => {
    const current = source.getSnapshot()
    if (current?.id !== id || current.kind !== 'running') return
    release()
    const next = { ...current, kind: 'cancelled' as const }
    source.set(next)
    checkpoint(recordOf(next))
  }

  const download = (id: InventoryRunId): void => {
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
    const current = source.getSnapshot()
    if (current?.kind === 'running') checkpoint({
      id: current.id, filename: current.filename, prompt: current.prompt, status: 'cancelled',
    })
    release()
    source.set(undefined)
  }

  const retryRecord = (id: InventoryRunId): void => {
    const current = source.getSnapshot()
    if (current?.id === id && current.recordFailed) checkpoint(recordOf(current))
  }

  return { source, start, retry, cancel, download, retryRecord, dispose }
}

/**
 * Own isolated browser tasks for the current plugin activation.
 * @param run - Local workbook calculation.
 * @param publish - Save one metadata checkpoint to its Session.
 * @returns Session activity sources and their shared disposal callback.
 */
export function createInventoryActivities(run: RunInventory, publish: (session: SessionIdOf, record: InventoryRecord) => Promise<void>) {
  const lifetime = new AbortController()
  const sessions = new Map<SessionIdOf, ReturnType<typeof createSessionActivity>>()
  const forSession = (sessionId: SessionIdOf) => {
    let activity = sessions.get(sessionId)
    if (activity === undefined) {
      activity = createSessionActivity(run, lifetime.signal, record => publish(sessionId, record))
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
