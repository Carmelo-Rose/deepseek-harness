/**
 * Store versioned deliveries from configured selection sources in picks.db.
 * @module @deepseek-ai/dsh-experimental-luopan-report/pick-deliveries
 */

import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'
import { parseBuyerHandoff } from './buyer-snapshot.ts'
import { ensureBuyerAnchor, isBuyerBusinessDate, isProductUrl, matchesBuyerBusinessDate } from './buyer-submissions.ts'
import { DeliveryError, parseJsonObject } from './http-util.ts'
import { dataWindowOf, normalizeHeader, parseCsv, PickSheetError, productIdOf } from './picks-csv.ts'
import { insertPickBatchInTransaction, listPickItems, openPicksDatabaseForWrite, type PickRow } from './picks-db.ts'
import type { PickDeliveryLeg, PickItemView } from './report-api.ts'

type PickDeliveryBatchId = Branded<'PickDeliveryBatchId'>
type PickDeliveryKey = Branded<'PickDeliveryKey'>

/** Attribution and scoring policy resolved from an authenticated source. */
export interface PickDeliverySource {
  /** Stable identity of one independent selection workflow. */
  sourceId: string
  /** Business leg grouping the products on the recommendation card. */
  legId: string
  /** Operator-facing display label for the business leg. */
  legLabel: string
  /** Credential holder recorded on each accepted version. */
  producerId: string
  /** Whether this source's eligible bet files enter buyer settlement. */
  scoreBuyerBets: boolean
}

interface PickDeliveryCorrection {
  batchId: PickDeliveryBatchId
  revision: number
}

/** Version 2 CSV handoff. A correction names the current revision of its batch. */
export interface PickDeliveryInput {
  version: 2
  idempotencyKey: PickDeliveryKey
  /** Original Beijing business date (YYYY-MM-DD). */
  date: string
  category: string
  fileName: string
  csv: string
  corrects?: PickDeliveryCorrection
}

/** Stored batch coordinates. A replay returns the originally accepted revision. */
export interface PickDeliveryReceipt {
  anchorBatchId: string
  batchId: PickDeliveryBatchId
  revision: number
  rowCount: number
  duplicate: boolean
}

const DELIVERY_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const NEW_BATCH_ID = /^pick-[a-f0-9]{64}$/
const CATEGORY = /^[^\s\p{C}/\\_]{1,32}$/u
const FILE_NAME = /^[^\p{C}/\\:*?"<>|]{1,92}\.csv$/iu
const DELIVERY_SEQ = 30_001

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS pick_delivery_revision (
    source_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    batch_id TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision > 0),
    item_batch_id TEXT NOT NULL UNIQUE REFERENCES pick_batch(batch_id),
    business_date TEXT NOT NULL,
    category TEXT NOT NULL,
    leg_id TEXT NOT NULL,
    leg_label TEXT NOT NULL,
    producer_id TEXT NOT NULL,
    received_at TEXT NOT NULL,
    file_name TEXT NOT NULL,
    csv TEXT NOT NULL,
    row_count INTEGER NOT NULL CHECK (row_count >= 0),
    score_eligible INTEGER NOT NULL CHECK (score_eligible IN (0, 1)),
    request_sha256 TEXT NOT NULL,
    PRIMARY KEY (source_id, idempotency_key),
    UNIQUE (batch_id, revision)
  );
  CREATE INDEX IF NOT EXISTS pick_delivery_revision_date
    ON pick_delivery_revision (business_date, category);
  CREATE VIEW IF NOT EXISTS current_pick_delivery AS
    SELECT business_date, category, batch_id, revision, file_name, csv, row_count,
      source_id, leg_id, score_eligible, item_batch_id, leg_label, received_at
    FROM pick_delivery_revision AS delivery
    WHERE NOT EXISTS (
      SELECT 1 FROM pick_delivery_revision AS newer
      WHERE newer.batch_id = delivery.batch_id AND newer.revision > delivery.revision
    );
`

/**
 * Decode a version 2 handoff envelope. CSV records are validated before storage.
 * @param raw - JSON request body.
 * @returns the decoded envelope, or absence for an invalid request.
 */
export function parsePickDelivery(raw: string): PickDeliveryInput | undefined {
  const body = parseJsonObject(raw)
  if (body === undefined) return undefined
  const { version, idempotencyKey, date, category, fileName, csv, corrects } = body
  if (version !== 2 || typeof idempotencyKey !== 'string' || !DELIVERY_KEY.test(idempotencyKey)
    || typeof date !== 'string' || !isBuyerBusinessDate(date)
    || typeof category !== 'string' || !CATEGORY.test(category)
    || typeof fileName !== 'string' || !FILE_NAME.test(fileName)
    || typeof csv !== 'string') return undefined
  const input: PickDeliveryInput = { version, idempotencyKey: brandString<PickDeliveryKey>(idempotencyKey), date, category, fileName, csv }
  if (corrects === undefined) return input
  if (typeof corrects !== 'object' || corrects === null || Array.isArray(corrects)) return undefined
  const { batchId, revision } = corrects as Record<string, unknown>
  if (typeof batchId !== 'string' || !NEW_BATCH_ID.test(batchId)
    || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) return undefined
  return { ...input, corrects: { batchId: brandString<PickDeliveryBatchId>(batchId), revision } }
}

function pickRows(input: PickDeliveryInput, scoreEligible: boolean): PickRow[] {
  let table: string[][]
  try {
    table = parseCsv(input.csv)
  } catch (error) {
    if (error instanceof PickSheetError) throw new DeliveryError(400, 'invalid picks CSV quoting')
    throw error
  }
  const [header, ...records] = table
  if (header === undefined) throw new DeliveryError(400, 'picks CSV requires a header')
  const names = header.map(normalizeHeader)
  const date = names.indexOf('日期')
  const title = names.indexOf('标题')
  const productUrl = names.indexOf('商品页')
  const reason = names.indexOf('理由')
  const stance = names.findIndex(name => name === '稳或冲' || name === '类型')
  if (date < 0 || title < 0 || productUrl < 0 || new Set(names).size !== names.length) {
    throw new DeliveryError(400, 'picks CSV requires distinct columns 日期, 标题 and 商品页')
  }
  for (const [index, record] of records.entries()) {
    if (record.length !== header.length || !matchesBuyerBusinessDate(record[date] ?? '', input.date)
      || !record[title]?.trim() || !isProductUrl(record[productUrl] ?? '')) {
      throw new DeliveryError(400, `picks CSV record ${index + 1} needs the submitted date, a title and a product URL`)
    }
    if (scoreEligible && !/^(稳|冲)$/.test(record[stance]?.trim() ?? '')) {
      throw new DeliveryError(400, `scoreable picks CSV record ${index + 1} needs 稳 or 冲 in 稳或冲 or 类型`)
    }
  }
  // Every record has an explicit date. Filename text is only stored for auditing and scoring.
  const parsed = parseBuyerHandoff(input.csv, input.date, '')
  if (parsed.length !== records.length) throw new DeliveryError(400, 'picks CSV has unrecognized selections')
  return parsed.map((item, index) => {
    const link = records[index]?.[productUrl]?.trim() ?? ''
    const compassUrl = isProductUrl(item.compassUrl) ? item.compassUrl : ''
    return {
      ...item,
      seq: index + 1,
      verdict: item.verdict || '推荐',
      productId: item.productId || productIdOf(link),
      productUrl: link === compassUrl ? '' : link,
      compassUrl,
      reason: item.reason || records[index]?.[reason]?.trim() || '',
    }
  })
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function nextBatch(db: DatabaseSync, source: PickDeliverySource, input: PickDeliveryInput, deliveryDigest: string): {
  batchId: PickDeliveryBatchId
  revision: number
} {
  if (input.corrects === undefined) return { batchId: brandString<PickDeliveryBatchId>('pick-' + deliveryDigest), revision: 1 }
  const { batchId, revision } = input.corrects
  const previous = db.prepare(`
    SELECT business_date, category, leg_id, revision FROM pick_delivery_revision
    WHERE source_id = ? AND batch_id = ? ORDER BY revision DESC LIMIT 1
  `).get(source.sourceId, batchId)
  if (previous === undefined || previous.business_date !== input.date || previous.category !== input.category
    || previous.leg_id !== source.legId || previous.revision !== revision || revision === Number.MAX_SAFE_INTEGER) {
    throw new DeliveryError(409, 'correction must name the current revision for this source, date and category')
  }
  return { batchId, revision: revision + 1 }
}

/**
 * Store one delivery and its normalized product rows atomically.
 * @param dbPath - selections database on the Host.
 * @param busyTimeoutMs - maximum wait for a concurrent writer.
 * @param source - authenticated source attribution.
 * @param input - decoded delivery envelope.
 * @returns the batch version, stable daily card anchor, and accepted product count.
 * @throws DeliveryError for invalid CSV, stale corrections, or reuse of an idempotency key with different data.
 */
export function storePickDelivery(
  dbPath: string,
  busyTimeoutMs: number,
  source: PickDeliverySource,
  input: PickDeliveryInput,
): PickDeliveryReceipt {
  const { date, category, idempotencyKey, fileName, csv, corrects } = input
  const { sourceId, legId, legLabel, producerId, scoreBuyerBets } = source
  const requestHash = digest(JSON.stringify([date, category, fileName, csv, corrects?.batchId, corrects?.revision]))
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = openPicksDatabaseForWrite(dbPath, busyTimeoutMs)
  try {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(SCHEMA)
      const previous = db.prepare(`
        SELECT batch_id, revision, row_count, request_sha256 FROM pick_delivery_revision
        WHERE source_id = ? AND idempotency_key = ?
      `).get(sourceId, idempotencyKey)
      if (previous !== undefined) {
        if (previous.request_sha256 !== requestHash) {
          throw new DeliveryError(409, 'idempotencyKey already names different delivery data; submit a correction with a new key')
        }
        const anchorBatchId = ensureBuyerAnchor(db, date, category)
        db.exec('COMMIT')
        return {
          anchorBatchId,
          batchId: brandString<PickDeliveryBatchId>(String(previous.batch_id)),
          revision: Number(previous.revision),
          rowCount: Number(previous.row_count),
          duplicate: true,
        }
      }

      const deliveryDigest = digest(JSON.stringify([sourceId, idempotencyKey]))
      const { batchId, revision } = nextBatch(db, source, input, deliveryDigest)
      const scoreEligible = scoreBuyerBets && fileName.startsWith('押注_')
      const items = pickRows(input, scoreEligible)
      const rowCount = items.length
      const receivedAt = new Date().toISOString()
      const itemBatchId = 'pick-items-' + deliveryDigest
      const dataWindow = items.map(item => dataWindowOf(item.dataDate)).find(value => value !== '') ?? ''
      insertPickBatchInTransaction(db, {
        batchId: itemBatchId,
        beijingTime: date + 'T00:00:00+08:00',
        category,
        source: sourceId,
        fileSha256: digest(csv),
        rowCount,
        dataWindow,
        importedAt: receivedAt,
      }, items)
      db.prepare(`
        INSERT INTO pick_delivery_revision (
          source_id, idempotency_key, batch_id, revision, item_batch_id, business_date, category,
          leg_id, leg_label, producer_id, received_at, file_name, csv, row_count, score_eligible, request_sha256
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        sourceId, idempotencyKey, batchId, revision, itemBatchId, date, category,
        legId, legLabel, producerId, receivedAt, fileName, csv, rowCount, Number(scoreEligible), requestHash,
      )
      const anchorBatchId = ensureBuyerAnchor(db, date, category)
      db.exec('COMMIT')
      return { anchorBatchId, batchId, revision, rowCount, duplicate: false }
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  } finally {
    db.close()
  }
}

/**
 * Read the most recent version of every independent delivery for one daily card.
 * @param db - readable selections database; older stores may lack delivery tables.
 * @param date - Beijing date of the daily card.
 * @param category - category of the daily card.
 * @param sourceIds - submission sources authorized for this Host.
 * @returns normalized rows and the receipt state of each delivered selection leg.
 */
export function readPickDeliveries(db: DatabaseSync, date: string, category: string, sourceIds: readonly string[]): {
  items: PickItemView[]
  legs: PickDeliveryLeg[]
} {
  if (sourceIds.length === 0
    || db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'view' AND name = 'current_pick_delivery'").get() === undefined) {
    return { items: [], legs: [] }
  }
  const sources = sourceIds.map(() => '?').join(', ')
  const batches = db.prepare(`
    SELECT item_batch_id, leg_id, leg_label, received_at, row_count FROM current_pick_delivery
    WHERE business_date = ? AND category = ? AND source_id IN (${sources})
    ORDER BY leg_id, source_id, batch_id
  `).all(date, category, ...sourceIds)
  const groups = new Map<string, { leg: PickDeliveryLeg; receivedAt: string; rows: PickRow[] }>()
  for (const batch of batches) {
    const id = String(batch.leg_id)
    const label = String(batch.leg_label)
    const receivedAt = String(batch.received_at)
    let group = groups.get(id)
    if (group === undefined) {
      group = { leg: { id, label, empty: true }, receivedAt, rows: [] }
      groups.set(id, group)
    } else if (receivedAt >= group.receivedAt) {
      group.leg.label = label
      group.receivedAt = receivedAt
    }
    group.leg.empty &&= Number(batch.row_count) === 0
    for (const item of listPickItems(db, String(batch.item_batch_id))) {
      group.rows.push(item)
    }
  }
  const items: PickItemView[] = []
  const legs: PickDeliveryLeg[] = []
  for (const group of groups.values()) {
    const { id, label } = group.leg
    legs.push(group.leg)
    for (const row of group.rows) {
      items.push({ ...row, seq: DELIVERY_SEQ + items.length, origin: 'buyer', leg: { id, label } })
    }
  }
  return { items, legs }
}
