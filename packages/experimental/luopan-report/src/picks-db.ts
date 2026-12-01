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
import type { ParsedPick, PickSourceLink } from './picks-csv.ts'

/** One frozen pick batch. */
export interface PickBatch {
  batchId: string
  /** Beijing-time ISO instant of the import; decides the daily Session date. */
  beijingTime: string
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
export type PickRow = ParsedPick & CollectorFacts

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
`

/**
 * Open `picks.db` for writing and create its tables when missing.
 * @param path - database file path.
 * @param busyTimeoutMs - how long one statement waits for a concurrent writer.
 * @returns the writable connection; the caller owns closing it.
 */
export function openPicksDatabaseForWrite(path: string, busyTimeoutMs?: number): DatabaseSync {
  const db = busyTimeoutMs === undefined
    ? new DatabaseSync(path)
    : new DatabaseSync(path, { timeout: busyTimeoutMs })
  try {
    db.exec(SCHEMA)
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
  const row = db.prepare('SELECT * FROM pick_batch WHERE batch_id = ?').get(batchId)
  return row === undefined ? undefined : readBatch(row)
}

/**
 * Read one batch's rows in sheet order.
 * @param db - open connection.
 * @param batchId - batch digest.
 * @returns the rows.
 */
export function listPickItems(db: DatabaseSync, batchId: string): PickRow[] {
  return db.prepare('SELECT * FROM pick_item WHERE batch_id = ? ORDER BY seq').all(batchId).map(row => ({
    seq: Number(row.seq),
    verdict: text(row.verdict),
    title: text(row.title),
    productId: text(row.product_id),
    compassUrl: text(row.compass_url),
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
    productUrl: text(row.product_url),
  }))
}

/**
 * Write one batch and its rows in one transaction.
 * @param db - writable connection.
 * @param batch - batch header.
 * @param items - parsed rows.
 */
export function insertPickBatch(db: DatabaseSync, batch: PickBatch, items: readonly PickRow[]): void {
  db.exec('BEGIN IMMEDIATE')
  try {
    insertPickBatchInTransaction(db, batch, items)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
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
  const insert = db.prepare(`INSERT INTO pick_item VALUES (${new Array(25).fill('?').join(', ')})`)
  for (const item of items) {
    insert.run(
      batch.batchId, item.seq, item.verdict, item.title, item.productId, item.compassUrl, item.shop,
      item.priceText, item.payBand, item.ordersBand, item.rankChange, item.filmable, item.sourceGrade,
      item.sourcePrice, item.sourceText, JSON.stringify(item.sourceLinks), item.multiple, item.peers,
      item.review, item.season, item.reason, item.dataDate, item.evidence,
      item.image, item.productUrl,
    )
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
