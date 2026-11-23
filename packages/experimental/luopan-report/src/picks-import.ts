/**
 * Import one recommendation sheet into `picks.db` and, optionally, announce
 * the batch for delivery. The CLI wrapper lives in `scripts/import-picks.ts`.
 *
 * The batch id is a digest of source, category, and the file bytes, so the
 * same file imported twice reuses its batch (and the delivery side answers
 * with the card it already published), while an edited file becomes a new
 * batch and therefore a new card.
 * @module @deepseek-ai/dsh-experimental-luopan-report/picks-import
 */

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { parsePickSheet } from './picks-csv.ts'
import { getPickBatch, insertPickBatch, openPicksDatabaseForWrite } from './picks-db.ts'

/** The lane whose batches live in `picks.db` instead of `compass.db`; the gateway names its recipients. */
export const PICKS_LANE = 'picks'
/** Source tag of sheets produced by Grok. */
export const GROK_SOURCE = 'grok'

/** What one import is asked to do. */
export interface ImportPicksOptions {
  csvPath: string
  category: string
  dbPath: string
  /** Defaults to {@link GROK_SOURCE}. */
  source?: string
  /** Clock override for tests. */
  now?: Date
}

/** What one import did. */
export interface ImportPicksResult {
  batchId: string
  /** True when the same file was already imported; nothing was written. */
  duplicate: boolean
  rowCount: number
  category: string
}

/** Categories land in a Session card label; keep them short and printable. */
const CATEGORY = /^[^\s\p{C}]{1,32}$/u
/** Source tags are machine names. */
const SOURCE = /^[a-z0-9-]{1,32}$/

/**
 * Beijing-time ISO instant (`+08:00` offset) of one Date.
 * @param date - the instant.
 * @returns e.g. `2026-11-24T09:30:00.000+08:00`.
 */
export function beijingIso(date: Date): string {
  return `${new Date(date.getTime() + 8 * 3_600_000).toISOString().slice(0, -1)}+08:00`
}

/**
 * Import a sheet. Parsing happens before the database is opened, so a
 * malformed sheet writes nothing.
 * @param options - sheet path, category, store path.
 * @returns the batch coordinates.
 */
export function importPicks(options: ImportPicksOptions): ImportPicksResult {
  const category = options.category.trim()
  if (!CATEGORY.test(category)) throw new Error(`invalid category ${JSON.stringify(options.category)}`)
  const source = options.source ?? GROK_SOURCE
  if (!SOURCE.test(source)) throw new Error(`invalid source ${JSON.stringify(source)}`)
  const bytes = readFileSync(options.csvPath)
  const sheet = parsePickSheet(bytes.toString('utf8'))
  const fileSha256 = createHash('sha256').update(bytes).digest('hex')
  const batchId = `picks-${createHash('sha256').update(`${source}\0${category}\0${fileSha256}`).digest('hex').slice(0, 32)}`
  mkdirSync(dirname(options.dbPath), { recursive: true })
  const db = openPicksDatabaseForWrite(options.dbPath)
  try {
    const existing = getPickBatch(db, batchId)
    if (existing !== undefined) return { batchId, duplicate: true, rowCount: existing.rowCount, category }
    const now = options.now ?? new Date()
    insertPickBatch(db, {
      batchId,
      beijingTime: beijingIso(now),
      category,
      source,
      fileSha256,
      rowCount: sheet.items.length,
      dataWindow: sheet.dataWindow,
      importedAt: now.toISOString(),
    }, sheet.items)
    return { batchId, duplicate: false, rowCount: sheet.items.length, category }
  } finally {
    db.close()
  }
}
