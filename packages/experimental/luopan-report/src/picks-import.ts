/**
 * Import one recommendation sheet into `picks.db` and, optionally, announce
 * the batch for delivery. The CLI wrapper lives in `scripts/import-picks.ts`.
 *
 * The batch id is a digest of source, category, and the file bytes, so the
 * same file imported twice reuses its batch (and the delivery side answers
 * with the card it already published), while an edited file becomes a new
 * batch and therefore a new card. Main images and product links come from the
 * collector's `compass.db` at import time; a missing or unreadable collector
 * database only leaves them empty, and importing the same file again fills them.
 * @module @deepseek-ai/dsh-experimental-luopan-report/picks-import
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { parsePickSheet } from './picks-csv.ts'
import {
  fillCollectorFacts, getPickBatch, insertPickBatch, latestCollectorFacts, openPicksDatabaseForWrite, type CollectorFacts, type PickRow,
} from './picks-db.ts'

/** The lane whose batches live in `picks.db` instead of `compass.db`; the gateway names its recipients. */
export const PICKS_LANE = 'picks'
/** Source tag of sheets produced by Grok; it only tells sources apart and is never shown. */
export const GROK_SOURCE = 'grok'

/** What one import is asked to do. */
export interface ImportPicksOptions {
  csvPath: string
  category: string
  dbPath: string
  /** Beijing business day of the report, when supplied by the producer. */
  businessDate?: string
  /** Defaults to {@link GROK_SOURCE}. */
  source?: string
  /** Collector `compass.db`; absent skips the image and product-link lookup. */
  compassPath?: string
  /** Clock override for tests. */
  now?: Date
}

/** What one import did. */
export interface ImportPicksResult {
  reportLane?: string
  batchId: string
  /** True when the same file was already imported; nothing was written. */
  duplicate: boolean
  rowCount: number
  category: string
  /** Rows of this sheet whose main image the collector holds. */
  imageCount: number
  /** Why the collector could not be read, when it could not. */
  collectorError?: string
}

/** How long the lookup waits for the collector's write lock, in milliseconds. */
const COLLECTOR_TIMEOUT_MS = 10_000

/** Look the sheet's products up in `compass.db`; a failure is reported, never thrown. */
function collectorFacts(
  compassPath: string | undefined,
  productIds: readonly string[],
): { facts: Map<string, CollectorFacts>; error?: string } {
  if (compassPath === undefined) return { facts: new Map() }
  try {
    const compass = new DatabaseSync(compassPath, { readOnly: true, timeout: COLLECTOR_TIMEOUT_MS })
    try {
      return { facts: latestCollectorFacts(compass, productIds) }
    } finally {
      compass.close()
    }
  } catch (error) {
    return { facts: new Map(), error: error instanceof Error ? error.message : String(error) }
  }
}

/** Categories land in a Session card label; keep them short and printable. */
const CATEGORY = /^[^\s\p{C}]{1,32}$/u

/**
 * Validate and normalize a category and explicit calendar day before opening any database.
 * @param category - category from the producer.
 * @param date - optional Beijing business day.
 * @returns the normalized category.
 */
export function publicationCategory(category: string, date?: string): string {
  const name = category.trim()
  if (!CATEGORY.test(name)) throw /* plain-error: publicationCategory throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`invalid category ${JSON.stringify(category)}`)
  if (date !== undefined) {
    const instant = new Date(`${date}T00:00:00Z`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(instant.getTime()) || instant.toISOString().slice(0, 10) !== date) {
      throw /* plain-error: publicationCategory throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`invalid Beijing business date ${JSON.stringify(date)}`)
    }
  }
  return name
}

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
  const category = publicationCategory(options.category, options.businessDate)
  const source = options.source ?? GROK_SOURCE
  if (source !== GROK_SOURCE) throw /* plain-error: importPicks throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`invalid source for a public review sheet: ${JSON.stringify(source)}`)
  const bytes = readFileSync(options.csvPath)
  const sheet = parsePickSheet(bytes.toString('utf8'))
  const fileSha256 = createHash('sha256').update(bytes).digest('hex')
  const { facts, error: collectorError } = collectorFacts(options.compassPath, sheet.items.map(item => item.productId))
  const items = sheet.items.map((item) => {
    const collected = facts.get(item.productId)
    return { ...item, image: collected?.image ?? '', productUrl: item.productUrl || collected?.productUrl || '' }
  })
  const result = storePublication({
    dbPath: options.dbPath, source, category, fileSha256, dataWindow: sheet.dataWindow,
    ...(options.businessDate === undefined ? {} : { businessDate: options.businessDate }),
    now: options.now ?? new Date(), items,
  }, facts)
  return collectorError === undefined ? result : { ...result, collectorError }
}

interface Publication {
  dbPath: string
  category: string
  businessDate?: string
  fileSha256: string
  dataWindow: string
  now: Date
  items: readonly PickRow[]
}

type ReviewPublication = Publication & { source: 'grok' }
type AlgorithmPublication = Publication & { source: 'algorithm'; reportLane: string; reportIds: string[]; businessDate: string; sourceVersion: string }

function digestBatch(parts: readonly string[]): string {
  return `picks-${createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 32)}`
}

function algorithmBatchId(db: DatabaseSync, publication: AlgorithmPublication): string | undefined {
  const { source, category, businessDate, fileSha256, sourceVersion, items } = publication
  const revisions = `FROM pick_batch b
    JOIN pick_publication_order o USING (batch_id)
    LEFT JOIN pick_business_day d USING (batch_id)
    LEFT JOIN pick_algorithm_revision a USING (batch_id)
    JOIN pick_report_scope r ON r.batch_id = b.batch_id
    WHERE r.lane = ? AND b.source = 'algorithm' AND b.category = ? AND coalesce(d.business_date, substr(b.beijing_time, 1, 10)) = ?`
  const latest = db.prepare(`SELECT b.batch_id, b.file_sha256, b.row_count, a.source_version ${revisions} ORDER BY o.position DESC LIMIT 1`)
    .get(publication.reportLane, category, businessDate)
  if (latest === undefined && items.length === 0) return undefined
  if (latest !== undefined && ((latest.row_count === 0 && items.length === 0)
    || (latest.source_version === sourceVersion && latest.file_sha256 === fileSha256))) return String(latest.batch_id)
  if (latest?.source_version !== sourceVersion) {
    const previous = db.prepare(`SELECT b.batch_id ${revisions} AND a.source_version = ? AND b.file_sha256 = ? ORDER BY o.position DESC LIMIT 1`)
      .get(publication.reportLane, category, businessDate, sourceVersion, fileSha256)
    if (previous !== undefined) return String(previous.batch_id)
  }
  // Revisions of an observed batch can alternate between identical selections. Link each real change to its predecessor.
  return digestBatch([source, publication.reportLane, category, businessDate, sourceVersion, fileSha256, String(latest?.batch_id ?? '')])
}

function sheetBatchId(db: DatabaseSync, publication: ReviewPublication): string {
  const { category, source, fileSha256, businessDate, now } = publication
  const parts = [source, category, fileSha256]
  const legacyId = digestBatch(parts)
  const day = businessDate ?? beijingIso(now).slice(0, 10)
  const datedId = digestBatch([...parts, day])
  const legacy = getPickBatch(db, legacyId)
  if (legacy !== undefined && (businessDate === undefined || legacy.beijingTime.slice(0, 10) === day)) return legacyId
  return businessDate !== undefined || getPickBatch(db, datedId) !== undefined ? datedId : legacyId
}

/**
 * Freeze a public report revision. Legacy batches remain readable at their original coordinates.
 * @param options - publisher-supplied batch facts and its complete rows.
 * @param facts - collector facts to fill if an earlier CSV import lacked them.
 * @returns the new or previously frozen batch coordinates.
 */
export function storePublication(options: ReviewPublication, facts?: ReadonlyMap<string, CollectorFacts>): ImportPicksResult
/**
 * Freeze an algorithm revision if a selection or withdrawal exists.
 * @param options - algorithm batch facts and its complete rows.
 * @returns the frozen batch coordinates, or undefined when nothing has been published.
 */
export function storePublication(options: AlgorithmPublication): ImportPicksResult | undefined
export function storePublication(options: ReviewPublication | AlgorithmPublication, facts?: ReadonlyMap<string, CollectorFacts>):
ImportPicksResult | undefined {
  if (options.source === 'algorithm' && options.items.length === 0 && !existsSync(options.dbPath)) return undefined
  mkdirSync(dirname(options.dbPath), { recursive: true })
  const db = openPicksDatabaseForWrite(options.dbPath)
  try {
    db.exec('BEGIN IMMEDIATE')
    const { category, source, fileSha256, businessDate, now, items } = options
    const batchId = options.source === 'algorithm' ? algorithmBatchId(db, options) : sheetBatchId(db, options)
    if (batchId === undefined) return undefined
    const duplicate = getPickBatch(db, batchId) !== undefined
    if (duplicate) {
      if (facts !== undefined) fillCollectorFacts(db, batchId, facts)
    } else {
      insertPickBatch(db, {
        batchId, category, source, fileSha256, rowCount: items.length, dataWindow: options.dataWindow,
        beijingTime: beijingIso(now), importedAt: now.toISOString(),
        ...(businessDate === undefined ? {} : { businessDate }),
      }, items)
      if (options.source === 'algorithm') {
        db.prepare('INSERT INTO pick_report_scope (batch_id, lane, reports_json) VALUES (?, ?, ?)')
          .run(batchId, options.reportLane, JSON.stringify(options.reportIds))
        db.prepare('INSERT INTO pick_algorithm_revision (batch_id, source_version) VALUES (?, ?)').run(batchId, options.sourceVersion)
      }
    }
    db.exec('COMMIT')
    return { batchId, duplicate, ...options.source === 'algorithm' ? { reportLane: options.reportLane } : {}, rowCount: items.length, category, imageCount: items.filter(item => item.image !== '').length }
  } finally {
    db.close()
  }
}
