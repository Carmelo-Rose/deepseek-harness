/**
 * Feedback ledger Host plugin: copies every message rating and Session-level
 * remark, with the exchange it describes, into one append-only JSONL file the
 * deployment reads without starting this backend.
 *
 * Sources:
 *   - live Sessions: `session/event` for `feedback/message-put`,
 *     `feedback/message-delete`, and `feedback/record`; the plugin flushes the
 *     Session and reads the exchange back from storage;
 *   - stored Sessions: the feedback service resumes them before appending,
 *     so the same live event path records the mutation;
 *   - recovery: every start scans stored Sessions for feedback missing from
 *     the ledger, even when a history marker already exists.
 *
 * Writes run through one queue. Lines are idempotent under the fold rule in
 * `./types.ts`, so the history scan may repeat lines the live path wrote.
 * @module @deepseek-ai/dsh-experimental-feedback-ledger
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import type { Session, SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import { isOwnFeedback, ledgerLine, ledgerLines, type StoredLog } from './exchange.ts'
import { LedgerFile } from './ledger-file.ts'
import type { FeedbackLedgerBackfillMarker } from './types.ts'

export type * from './types.ts'
export { PROMPT_MAX_CHARS, RESPONSE_MAX_CHARS } from './exchange.ts'

/** Cordis plugin name. */
export const name = 'feedback-ledger'
/** Live Session store for flushing, persistence for reads and the history scan. */
export const inject = ['sessions', 'sessionPersistence']
/** Ledger location. */
export interface Config {
  /** Ledger file; the history marker is `<path>.backfill.json`. Defaults to `<DSH home>/storages/feedback_ledger.jsonl`. */
  path?: string
}

/** Loader validation for {@link Config}. */
export const Config: z<Config> = z.object({
  path: z.string().description('Ledger file; defaults to <DSH home>/storages/feedback_ledger.jsonl'),
})

/**
 * Mount the ledger writer.
 * @param ctx - Host context carrying the Session store and persistence.
 * @param config - optional ledger path.
 */
export function apply(ctx: Context, config: Config): void {
  const path = resolve(config.path ?? dshHomePath('storages', 'feedback_ledger.jsonl'))
  const markerPath = `${path}.backfill.json`
  const ledger = new LedgerFile(path)
  let tail: Promise<void> = Promise.resolve()
  let accepting = true

  const enqueue = (label: string, job: () => Promise<void>): void => {
    if (!accepting) return
    tail = tail.then(job).catch((error: unknown) => {
      ctx.logger.warn(`feedback-ledger: ${label} failed; persisted feedback will retry on restart: `
        + (error instanceof Error ? error.message : String(error)))
    })
  }

  /** Read one stored log; undefined when the Session was never persisted. */
  const readStored = async (id: SessionId): Promise<StoredLog | undefined> => {
    if (await ctx.sessionPersistence.stat(id) === undefined) return undefined
    const handle = await ctx.sessionPersistence.open(id, 'read')
    try {
      const { events } = await handle.read()
      return { header: handle.header, inheritedEventCount: handle.inheritedEventCount, events }
    } finally {
      await handle.close()
    }
  }

  ctx.on('session/event', (session: Session, event: SessionEvent) => {
    const owner = { header: session.header, inheritedEventCount: session.inheritedEventCount }
    if (!isOwnFeedback(owner, event)) return
    enqueue('live record', async () => {
      // The exchange precedes the feedback; flushing makes it readable from
      // storage. A failed flush still leaves the earlier checkpointed prefix.
      await ctx.sessions.flush(session).catch(() => false)
      // An unreadable log still records the feedback itself, without its exchange.
      const stored = await readStored(session.id).catch(() => undefined)
      const line = ledgerLine(stored ?? { ...owner, events: [] }, event)
      if (line !== undefined) await ledger.write([line])
    })
  })

  enqueue('startup reconciliation', async () => {
    const snapshots = await ctx.sessionPersistence.list()
    let considered = 0
    const failed: string[] = []
    for (const snapshot of snapshots) {
      try {
        const stored = await readStored(snapshot.header.id)
        if (stored === undefined) continue
        const lines = ledgerLines(stored)
        await ledger.write(lines)
        considered += lines.length
      } catch (error) {
        failed.push(snapshot.header.id)
        ctx.logger.warn(`feedback-ledger: skipped Session ${snapshot.header.id}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    const marker: FeedbackLedgerBackfillMarker = { v: 1, completedAt: Date.now(), sessions: snapshots.length, lines: considered, failed }
    await mkdir(dirname(markerPath), { recursive: true, mode: 0o700 })
    await writeFile(markerPath, `${JSON.stringify(marker)}\n`, { encoding: 'utf8', mode: 0o600 })
  })

  ctx.effect(() => async () => {
    accepting = false
    await tail
  }, 'feedback-ledger.drain')
}
