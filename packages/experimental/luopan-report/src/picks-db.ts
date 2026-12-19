/**
 * The recommendation store `picks.db`: frozen pick batches imported from a
 * recommendation sheet, read by the delivery and card-data routes.
 *
 * The store is separate from the collector's `compass.db`. An imported batch's
 * sheet content is immutable once written: its id
 * is a digest of source, category, and file bytes, so importing the same file
 * twice finds the existing batch instead of writing a second one. Each row also
 * keeps the collector's main image and product link as they were at import, so
 * reading a card never scans `compass.db`; importing the same file again fills
 * the ones still missing. `source` names where the picks came from (`grok`,
 * `buyer`, or `algorithm`); those sources share the same tables.
 * @module @deepseek-ai/dsh-experimental-luopan-report/picks-db
 */

import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { listingLink, type ParsedPick, type PickSourceLink } from './picks-csv.ts'
import { PICK_CLIMB_SIGNALS, type PickClimbView } from './report-api.ts'

/** One frozen pick batch. */
export interface PickBatch {
  batchId: string
  /** Beijing-time ISO instant of the import. */
  beijingTime: string
  /** Explicit Beijing business day. Older sheets use the Beijing import day. */
  businessDate?: string
  /** Category the sheet covers, e.g. 围巾. */
  category: string
  /** Where the picks came from, e.g. `grok`. */
  source: string
  fileSha256: string
  rowCount: number
  /** Ranking window shown on the card; empty when the sheet states none. */
  dataWindow: string
  /** UTC ISO instant the batch was written. */
  importedAt: string
}

/** What the collector knows about one product; empty fields are unknown. */
export interface CollectorFacts {
  /** Main image URL. */
  image: string
  /** Douyin product page URL. */
  productUrl: string
}

/** One stored pick row. */
export type PickRow = ParsedPick & CollectorFacts & { climb?: PickClimbView }

const SCHEMA_VERSION = 3
const storedClimb = z.object({
  baseScore: z.number().exactOptional(), rankDelta: z.number().exactOptional(), observedAt: z.string().exactOptional(),
  signal: z.enum(PICK_CLIMB_SIGNALS),
  rounds: z.number().int().nonnegative(),
  ranks: z.array(z.number().int().positive()),
})

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS pick_batch (
    batch_id TEXT PRIMARY KEY,
    beijing_time TEXT NOT NULL,
    category TEXT NOT NULL,
    source TEXT NOT NULL,
    file_sha256 TEXT NOT NULL,
    row_count INTEGER NOT NULL,
    data_window TEXT NOT NULL DEFAULT '',
    imported_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS pick_item (
    batch_id TEXT NOT NULL REFERENCES pick_batch(batch_id),
    seq INTEGER NOT NULL,
    verdict TEXT NOT NULL,
    title TEXT NOT NULL,
    product_id TEXT NOT NULL,
    compass_url TEXT NOT NULL,
    shop TEXT NOT NULL,
    price_text TEXT NOT NULL,
    pay_band TEXT NOT NULL,
    orders_band TEXT NOT NULL,
    rank_change TEXT NOT NULL,
    filmable TEXT NOT NULL,
    source_grade TEXT NOT NULL,
    source_price TEXT NOT NULL,
    source_text TEXT NOT NULL,
    source_links_json TEXT NOT NULL,
    multiple TEXT NOT NULL,
    peers TEXT NOT NULL,
    review TEXT NOT NULL,
    season TEXT NOT NULL,
    reason TEXT NOT NULL,
    data_date TEXT NOT NULL,
    evidence TEXT NOT NULL,
    image TEXT NOT NULL DEFAULT '',
    product_url TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (batch_id, seq)
  );
  CREATE TABLE IF NOT EXISTS pick_business_day (
    batch_id TEXT PRIMARY KEY REFERENCES pick_batch(batch_id),
    business_date TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS pick_climb (
    batch_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    climb_json TEXT NOT NULL,
    PRIMARY KEY (batch_id, seq),
    FOREIGN KEY (batch_id, seq) REFERENCES pick_item(batch_id, seq)
  );
  CREATE TABLE IF NOT EXISTS pick_publication_order (
    position INTEGER PRIMARY KEY,
    batch_id TEXT NOT NULL UNIQUE REFERENCES pick_batch(batch_id)
  );
  CREATE TRIGGER IF NOT EXISTS remember_pick_publication_order AFTER INSERT ON pick_batch
    BEGIN INSERT INTO pick_publication_order (batch_id) VALUES (new.batch_id); END;
  CREATE TABLE IF NOT EXISTS pick_report_scope (
    batch_id TEXT PRIMARY KEY REFERENCES pick_batch(batch_id),
    lane TEXT NOT NULL CHECK (lane IN ('main', 'acc')),
    reports_json TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS pick_algorithm_revision (
    batch_id TEXT PRIMARY KEY REFERENCES pick_batch(batch_id),
    source_version TEXT NOT NULL
  );
`

/**
 * Open `picks.db` for writing and create its tables when missing.
 * @param path - database file path.
 * @param busyTimeoutMs - how long one statement waits for a concurrent writer.
 * @returns the writable connection; the caller owns closing it.
 */
export function openPicksDatabaseForWrite(path: string, busyTimeoutMs = 10_000): DatabaseSync {
  const db = new DatabaseSync(path, { timeout: busyTimeoutMs })
  try {
    db.exec('BEGIN IMMEDIATE')
    if (db.prepare('PRAGMA application_id').get()?.application_id !== 0) {
      throw /* plain-error: openPicksDatabaseForWrite throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('expected a public picks database, file belongs to another application')
    }
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT GLOB 'sqlite_*'").all()
    if (tables.length > 0 && !['pick_batch', 'pick_item'].every(name => tables.some(table => table.name === name))) {
      throw /* plain-error: openPicksDatabaseForWrite throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('expected an empty database or an existing public picks database')
    }
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version)
    if (version > SCHEMA_VERSION) {
      throw /* plain-error: openPicksDatabaseForWrite throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('unsupported public picks database version')
    }
    db.exec(SCHEMA)
    if (version < SCHEMA_VERSION) {
      db.exec('INSERT OR IGNORE INTO pick_publication_order (position, batch_id) SELECT rowid, batch_id FROM pick_batch ORDER BY rowid')
    }
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}; COMMIT`)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

/**
 * Open `picks.db` for reading only.
 * @param path - database file path.
 * @param busyTimeoutMs - how long one statement waits for the importer's write lock.
 * @returns the read-only connection; the caller owns closing it.
 */
export function openPicksDatabase(path: string, busyTimeoutMs: number): DatabaseSync {
  return new DatabaseSync(path, { readOnly: true, timeout: busyTimeoutMs })
}

const text = (value: unknown): string => typeof value === 'string' ? value : ''

function readBatch(row: Record<string, unknown>): PickBatch {
  return {
    batchId: text(row.batch_id),
    beijingTime: text(row.beijing_time),
    ...(typeof row.business_date === 'string' ? { businessDate: row.business_date } : {}),
    category: text(row.category),
    source: text(row.source),
    fileSha256: text(row.file_sha256),
    rowCount: Number(row.row_count),
    dataWindow: text(row.data_window),
    importedAt: text(row.imported_at),
  }
}

function readLinks(json: string): PickSourceLink[] {
  try {
    const parsed: unknown = JSON.parse(json)
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((entry: unknown) => {
      if (typeof entry !== 'object' || entry === null) return []
      const { url, label, price } = entry as Record<string, unknown>
      if (typeof url !== 'string') return []
      return [{ url, label: text(label), ...typeof price === 'number' ? { price } : {} }]
    })
  } catch {
    return []
  }
}

/**
 * Read one batch header.
 * @param db - open connection.
 * @param batchId - batch digest.
 * @returns the batch, or absence.
 */
export function getPickBatch(db: DatabaseSync, batchId: string): PickBatch | undefined {
  // Read-only hosts can open legacy stores before the first new writer has migrated them.
  const row = hasTable(db, 'pick_business_day')
    ? db.prepare('SELECT b.*, d.business_date FROM pick_batch b LEFT JOIN pick_business_day d USING (batch_id) WHERE b.batch_id = ?').get(batchId)
    : db.prepare('SELECT * FROM pick_batch WHERE batch_id = ?').get(batchId)
  return row === undefined ? undefined : readBatch(row)
}

/**
 * Resolve the lane and source report ids of an algorithm batch, including withdrawals.
 * @param db - open connection.
 * @param batchId - batch digest.
 * @returns the lane and report ids, or absence.
 */
export function pickReportScope(db: DatabaseSync, batchId: string): {
  lane: 'main' | 'acc'
  reports: string[]
} | undefined {
  if (!hasTable(db, 'pick_report_scope')) return undefined
  const row = db.prepare('SELECT lane, reports_json FROM pick_report_scope WHERE batch_id = ?').get(batchId)
  if (!row) return undefined
  return {
    lane: z.enum(['main', 'acc']).parse(row.lane),
    reports: z.array(z.string().min(1)).nonempty().parse(JSON.parse(text(row.reports_json))),
  }
}

function hasTable(db: DatabaseSync, name: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(name) !== undefined
}

/**
 * Read the immutable insertion order shared by every recipient of a published batch.
 * @param db - frozen picks database, possibly predating the ordered index.
 * @param batchId - an existing batch id.
 * @returns the batch's first-write position; missing batches are rejected.
 */
export function pickPublicationOrder(db: DatabaseSync, batchId: string): number {
  const row = hasTable(db, 'pick_publication_order')
    ? db.prepare('SELECT position FROM pick_publication_order WHERE batch_id = ?').get(batchId)
    : db.prepare('SELECT rowid AS position FROM pick_batch WHERE batch_id = ?').get(batchId)
  if (row === undefined) throw /* plain-error: pickPublicationOrder throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`missing publication order for ${batchId}`)
  return Number(row.position)
}

/**
 * Read one batch's rows in sheet order.
 * @param db - open connection.
 * @param batchId - batch digest.
 * @returns the rows.
 */
export function listPickItems(db: DatabaseSync, batchId: string): PickRow[] {
  const rows = hasTable(db, 'pick_climb')
    ? db.prepare('SELECT i.*, c.climb_json FROM pick_item i LEFT JOIN pick_climb c USING (batch_id, seq) WHERE i.batch_id = ? ORDER BY i.seq').all(batchId)
    : db.prepare('SELECT * FROM pick_item WHERE batch_id = ? ORDER BY seq').all(batchId)
  return rows.map((row) => {
    const compassUrl = text(row.compass_url)
    const productUrl = text(row.product_url)
    const compassLink = listingLink(compassUrl)
    return {
      seq: Number(row.seq),
      verdict: text(row.verdict),
      title: text(row.title),
      productId: text(row.product_id) || compassLink?.id || listingLink(productUrl)?.id || '',
      compassUrl: compassLink?.kind === 'product' ? '' : compassUrl,
      shop: text(row.shop),
      priceText: text(row.price_text),
      payBand: text(row.pay_band),
      ordersBand: text(row.orders_band),
      rankChange: text(row.rank_change),
      filmable: text(row.filmable),
      sourceGrade: text(row.source_grade),
      sourcePrice: text(row.source_price),
      sourceText: text(row.source_text),
      sourceLinks: readLinks(text(row.source_links_json)),
      multiple: text(row.multiple),
      peers: text(row.peers),
      review: text(row.review),
      season: text(row.season),
      reason: text(row.reason),
      dataDate: text(row.data_date),
      evidence: text(row.evidence),
      image: text(row.image),
      productUrl: productUrl || (compassLink?.kind === 'product' ? compassUrl : ''),
      ...(typeof row.climb_json === 'string' ? { climb: storedClimb.parse(JSON.parse(row.climb_json)) } : {}),
    }
  })
}

/**
 * Insert one batch and its child rows inside the caller's write transaction.
 * @param db - writable connection with an open transaction.
 * @param batch - batch header.
 * @param items - parsed rows.
 */
export function insertPickBatch(db: DatabaseSync, batch: PickBatch, items: readonly PickRow[]): void {
  insertPickBatchInTransaction(db, batch, items)
}

/**
 * Write a batch and its rows as part of the caller's SQLite transaction.
 * @param db - writable connection with an active transaction.
 * @param batch - batch header.
 * @param items - parsed rows in sheet order.
 */
export function insertPickBatchInTransaction(db: DatabaseSync, batch: PickBatch, items: readonly PickRow[]): void {
  db.prepare('INSERT INTO pick_batch VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    batch.batchId, batch.beijingTime, batch.category, batch.source, batch.fileSha256,
    batch.rowCount, batch.dataWindow, batch.importedAt,
  )
  if (batch.businessDate !== undefined) {
    db.prepare('INSERT INTO pick_business_day (batch_id, business_date) VALUES (?, ?)').run(batch.batchId, batch.businessDate)
  }
  const insert = db.prepare(`INSERT INTO pick_item VALUES (${new Array(25).fill('?').join(', ')})`)
  const insertClimb = db.prepare('INSERT INTO pick_climb (batch_id, seq, climb_json) VALUES (?, ?, ?)')
  for (const item of items) {
    insert.run(
      batch.batchId, item.seq, item.verdict, item.title, item.productId, item.compassUrl, item.shop,
      item.priceText, item.payBand, item.ordersBand, item.rankChange, item.filmable, item.sourceGrade,
      item.sourcePrice, item.sourceText, JSON.stringify(item.sourceLinks), item.multiple, item.peers,
      item.review, item.season, item.reason, item.dataDate, item.evidence,
      item.image, item.productUrl,
    )
    if (item.climb !== undefined) insertClimb.run(batch.batchId, item.seq, JSON.stringify(item.climb))
  }
}

/**
 * Fill the collector facts a stored batch still lacks; known values stay as they are.
 * @param db - writable connection.
 * @param batchId - batch digest.
 * @param facts - collector facts per product id.
 */
export function fillCollectorFacts(db: DatabaseSync, batchId: string, facts: ReadonlyMap<string, CollectorFacts>): void {
  const update = db.prepare(`
    UPDATE pick_item SET image = CASE WHEN image = '' THEN ? ELSE image END,
      product_url = CASE WHEN product_url = '' THEN ? ELSE product_url END
    WHERE batch_id = ? AND product_id = ?
  `)
  for (const [productId, { image, productUrl }] of facts) update.run(image, productUrl, batchId, productId)
}

/**
 * Newest main image and product link per product, from the collector's
 * snapshots, then its events. Products the collector never saw are absent. The
 * tables have no product index, so this scans them: call it while importing,
 * never while serving a request.
 * @param compass - read-only `compass.db` connection.
 * @param productIds - Douyin product ids.
 * @returns product id → facts.
 */
export function latestCollectorFacts(compass: DatabaseSync, productIds: readonly string[]): Map<string, CollectorFacts> {
  const facts = new Map<string, CollectorFacts>()
  const ids = [...new Set(productIds.filter(id => id !== ''))]
  if (ids.length === 0) return facts
  const placeholders = ids.map(() => '?').join(', ')
  for (const table of ['products_snapshot', 'ranking_event']) {
    const rows = compass.prepare(
      `SELECT product_id, image, product_url FROM ${table} WHERE product_id IN (${placeholders}) ORDER BY run_id DESC`,
    ).all(...ids)
    for (const row of rows) {
      const id = text(row.product_id)
      const known = facts.get(id)
      facts.set(id, {
        image: known?.image || text(row.image),
        productUrl: known?.productUrl || text(row.product_url),
      })
    }
  }
  return facts
}
