/**
 * Accept buyer handoffs into the picks store and retain each accepted revision.
 * The daily card reads the latest revision while keeping its original card id.
 * @module @deepseek-ai/dsh-experimental-luopan-report/buyer-submissions
 */

import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Context } from '@deepseek-ai/cordis'
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'
import { readBoundedBody } from '@deepseek-ai/dsh-host-webserver'
import { parseBuyerHandoff } from './buyer-snapshot.ts'
import type { DeliveryReply } from './daily-session.ts'
import { DeliveryError, parseJsonObject, sendJson } from './http-util.ts'
import { normalizeHeader, parseCsv, PickSheetError } from './picks-csv.ts'
import { openPicksDatabaseForWrite } from './picks-db.ts'
import type { PickItemView } from './report-api.ts'

/** Host route for the buyer's finalized CSV handoff. */
export const BUYER_SUBMISSIONS_PATH = '/__luopan/internal/buyer-submissions'
/** Credential header scoped to buyer submissions. */
export const BUYER_TOKEN_HEADER = 'x-dsh-buyer-token'

const MAX_BODY_BYTES = 1_048_576
const BATCH_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const CATEGORY = /^[^\s\p{C}/\\_]{1,32}$/u
const FILE_NAME = /^(押注|推荐)(?:_([^_]+))?_(\d{4})(?:_更正\d*)?\.csv$/u
const OUTSIDE_BUYER_PICKS = /自由席|手记|对账|1688|合计|exam[-_]?key/i

type BuyerBatchId = Branded<'BuyerBatchId'>

/** One finalized buyer handoff accepted by the HTTP decoder. */
export interface BuyerSubmission {
  /** Original Beijing business date, in `YYYY-MM-DD`. */
  date: string
  category: string
  /** Stable producer id for retries of this exact handoff. */
  batchId: BuyerBatchId
  fileName: string
  csv: string
}

/** Receipt returned after both the handoff and its card are durable. */
export interface BuyerSubmissionReply extends DeliveryReply {
  batchId: BuyerBatchId
  rowCount: number
}

interface RouteOptions {
  authorize: (presented: string | undefined) => 401 | 404 | undefined
  submit: (submission: BuyerSubmission) => Promise<BuyerSubmissionReply>
}

const SUBMISSION_SCHEMA = `
  CREATE TABLE IF NOT EXISTS buyer_pick_submission (
    revision INTEGER PRIMARY KEY,
    business_date TEXT NOT NULL,
    category TEXT NOT NULL,
    batch_id TEXT NOT NULL,
    file_name TEXT NOT NULL,
    csv TEXT NOT NULL,
    row_count INTEGER NOT NULL,
    UNIQUE (business_date, category, batch_id)
  );
  CREATE INDEX IF NOT EXISTS buyer_pick_submission_date
    ON buyer_pick_submission (business_date, category, revision DESC);
`

/**
 * Determine whether a value is a calendar date in the daily picks format.
 * @param value - proposed Beijing date.
 * @returns whether the string names a real calendar date.
 */
export function isBuyerBusinessDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value
}

function parseSubmission(raw: string): BuyerSubmission | undefined {
  const body = parseJsonObject(raw)
  if (body === undefined) return undefined
  const { version, date, category, batchId, fileName, csv } = body
  if (version !== 1 || typeof date !== 'string' || !isBuyerBusinessDate(date)
    || typeof category !== 'string' || !CATEGORY.test(category)
    || typeof batchId !== 'string' || !BATCH_ID.test(batchId)
    || typeof fileName !== 'string' || fileName.length > 96 || typeof csv !== 'string') return undefined
  const match = FILE_NAME.exec(fileName)
  if (match === null || OUTSIDE_BUYER_PICKS.test(fileName)) return undefined
  const [, kind, namedCategory, monthDay] = match
  if (kind === '推荐' && namedCategory === undefined) return undefined
  if ((namedCategory ?? '围巾') !== category || monthDay !== date.slice(5).replace('-', '')) return undefined
  return { date, category, batchId: brandString<BuyerBatchId>(batchId), fileName, csv }
}

/**
 * Match a CSV business date, accepting a full date or an unambiguous month/day.
 * @param value - date cell from the handoff.
 * @param date - original Beijing business date in YYYY-MM-DD form.
 * @returns whether the cell names the original date.
 */
export function matchesBuyerBusinessDate(value: string, date: string): boolean {
  const parts = /^(?:(\d{4})[-/.])?(\d{1,2})[-/.](\d{1,2})$/.exec(value.trim())
  if (parts === null) return false
  const [, year = date.slice(0, 4), month = '', day = ''] = parts
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}` === date
}

/**
 * Validate the product link a handoff exposes to the recommendation page.
 * @param value - submitted URL, with optional surrounding whitespace.
 * @returns whether it is an HTTP(S) URL without embedded credentials.
 */
export function isProductUrl(value: string): boolean {
  const text = value.trim()
  if (!/^https?:\/\//i.test(text)) return false
  const url = URL.parse(text)
  return url !== null && url.username === '' && url.password === ''
}

function validateCsv({ csv, date, fileName }: BuyerSubmission): number {
  let table: string[][]
  try {
    table = parseCsv(csv)
  } catch (error) {
    if (error instanceof PickSheetError) throw new DeliveryError(400, 'invalid buyer CSV quoting')
    throw error
  }
  const [header, ...rows] = table
  if (header === undefined) throw new DeliveryError(400, 'buyer CSV requires a header')
  const names = header.map(normalizeHeader)
  const dateColumn = names.indexOf('日期')
  const titleColumn = names.indexOf('标题')
  const urlColumn = names.indexOf('商品页')
  if (new Set(names).size !== names.length || dateColumn < 0 || titleColumn < 0 || urlColumn < 0) {
    throw new DeliveryError(400, 'buyer CSV requires distinct columns 日期, 标题 and 商品页')
  }
  for (const [index, row] of rows.entries()) {
    if (row.length !== header.length || !matchesBuyerBusinessDate(row[dateColumn] ?? '', date)
      || !row[titleColumn]?.trim() || !isProductUrl(row[urlColumn] ?? '')) {
      throw new DeliveryError(400, `buyer CSV record ${index + 1} needs the submitted date, a title and a product URL`)
    }
  }
  const count = parseBuyerHandoff(csv, date, fileName).length
  if (count !== rows.length) throw new DeliveryError(400, 'buyer CSV has unrecognized selections')
  return count
}

/**
 * Ensure the stable card anchor shared by historical and direct handoffs.
 * @param db - writable picks database, optionally within the handoff transaction.
 * @param date - original Beijing business date.
 * @param category - buyer category.
 * @returns the same picks batch id for every revision on this date and category.
 */
export function ensureBuyerAnchor(db: DatabaseSync, date: string, category: string): string {
  const hash = createHash('sha256').update(JSON.stringify([date, category])).digest('hex')
  const batchId = 'notion-picks-' + hash.slice(0, 32)
  db.prepare(`
    INSERT INTO pick_batch VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (batch_id) DO NOTHING
  `).run(batchId, date + 'T00:00:00+08:00', category, 'notion', hash, 0, '', new Date().toISOString())
  return batchId
}

/**
 * Commit one validated handoff and its anchor before the Host publishes its card.
 * @param dbPath - local picks database, created if necessary.
 * @param busyTimeoutMs - SQLite writer lock timeout in milliseconds.
 * @param submission - decoded direct handoff.
 * @returns submission receipt fields and the stable card anchor batch id.
 * @throws DeliveryError when the CSV is invalid or a batch id names different contents.
 */
export function storeBuyerSubmission(
  dbPath: string,
  busyTimeoutMs: number,
  submission: BuyerSubmission,
): { anchorBatchId: string; batchId: BuyerBatchId; rowCount: number; duplicate: boolean } {
  const { date, category, batchId, fileName, csv } = submission
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = openPicksDatabaseForWrite(dbPath, busyTimeoutMs)
  try {
    db.exec(SUBMISSION_SCHEMA)
    db.exec('BEGIN IMMEDIATE')
    try {
      const previous = db.prepare(`
        SELECT file_name, csv, row_count FROM buyer_pick_submission
        WHERE business_date = ? AND category = ? AND batch_id = ?
      `).get(date, category, batchId)
      if (previous !== undefined && (previous.file_name !== fileName || previous.csv !== csv)) {
        throw new DeliveryError(409, 'batchId already names a different buyer handoff')
      }
      const rowCount = previous === undefined ? validateCsv(submission) : Number(previous.row_count)
      if (previous === undefined) {
        db.prepare(`
          INSERT INTO buyer_pick_submission
            (business_date, category, batch_id, file_name, csv, row_count)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(date, category, batchId, fileName, csv, rowCount)
      }
      const anchorBatchId = ensureBuyerAnchor(db, date, category)
      db.exec('COMMIT')
      return { anchorBatchId, batchId, rowCount, duplicate: previous !== undefined }
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  } finally {
    db.close()
  }
}

/**
 * Read the latest direct handoff for one date and category.
 * @param db - read-only picks database connection.
 * @param date - original Beijing business date.
 * @param category - buyer category.
 * @returns buyer rows, including an explicit empty handoff, or absence if never submitted.
 */
export function readBuyerSubmission(db: DatabaseSync, date: string, category: string): PickItemView[] | undefined {
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'buyer_pick_submission'").get() === undefined) return undefined
  const row = db.prepare(`
    SELECT file_name, csv FROM buyer_pick_submission
    WHERE business_date = ? AND category = ? ORDER BY revision DESC LIMIT 1
  `).get(date, category)
  return row === undefined ? undefined : parseBuyerHandoff(String(row.csv), date, String(row.file_name))
}

/**
 * Register the dedicated buyer-only write route for the plugin's activation.
 * @param ctx - plugin context carrying the Host web server.
 * @param options - credential check and serialized commit-and-publish operation.
 */
export function registerBuyerSubmissions(ctx: Context, options: RouteOptions): void {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: BUYER_SUBMISSIONS_PATH,
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        res.writeHead(405, { allow: 'POST' })
        res.end()
        return
      }
      const presented = req.headers[BUYER_TOKEN_HEADER]
      const status = options.authorize(typeof presented === 'string' ? presented : undefined)
      if (status !== undefined) {
        sendJson(res, status, { error: status === 404 ? 'not found' : 'unauthorized' })
        return
      }
      if (Number(req.headers['content-length']) > MAX_BODY_BYTES) {
        sendJson(res, 413, { error: 'buyer submission exceeds 1 MiB' })
        return
      }
      const raw = await readBoundedBody(req, MAX_BODY_BYTES)
      if (raw === null) {
        sendJson(res, 413, { error: 'buyer submission exceeds 1 MiB' })
        return
      }
      const submission = parseSubmission(raw)
      if (submission === undefined) {
        sendJson(res, 400, { error: 'expected { version: 1, date, category, batchId, fileName, csv } with a matching buyer CSV filename' })
        return
      }
      try {
        sendJson(res, 200, await options.submit(submission))
      } catch (error) {
        if (error instanceof DeliveryError) {
          sendJson(res, error.status, { error: error.message })
        } else {
          ctx.logger.error('luopan-report: buyer submission %s failed: %s', submission.batchId, String(error))
          sendJson(res, 500, { error: 'buyer submission could not be confirmed; retry with the same batchId' })
        }
      }
    },
  }), `luopan-report: POST ${BUYER_SUBMISSIONS_PATH}`)
}
