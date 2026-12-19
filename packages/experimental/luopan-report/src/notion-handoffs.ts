/** Read the two Notion handoff tables and publish buyer picks by business date. */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { isBuyerSelectionFile, parseBuyerHandoff } from './buyer-snapshot.ts'
import { ensureBuyerAnchor, isBuyerBusinessDate as isBusinessDate } from './buyer-submissions.ts'
import { parseCsv } from './picks-csv.ts'
import { openPicksDatabaseForWrite } from './picks-db.ts'
import type { PickItemView } from './report-api.ts'

/** Deployment settings for an opt-in, read-only Notion integration. */
export interface NotionHandoffsConfig {
  /** Path to the read-only Notion integration token file. */
  tokenFile: string
  /** UUID of the data source for buyer handoffs. */
  buyerDataSource: string
  /** UUID of the data source for 1688 handoffs. */
  sourcingDataSource: string
  /** Earliest Beijing business date, inclusive. */
  since?: string
  /** Last Beijing business date imported from Notion for buyer history, inclusive. */
  buyerThrough?: string | undefined
  /** Milliseconds between completed sync attempts. */
  pollMs?: number
}

const DATA_SOURCE_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const NOTION_API = 'https://api.notion.com/v1/'
const NOTION_VERSION = '2026-03-11'
const HTTP_TIMEOUT_MS = 20_000
const MAX_RETRY_AFTER_MS = 30_000
const MAX_CSV_BYTES = 1_048_576
const NOTION_FILE_HOST = 'prod-files-secure.s3.us-west-2.amazonaws.com'

/** Fully resolved handoff settings. */
export type NotionHandoffsSettings = Required<Omit<NotionHandoffsConfig, 'buyerThrough'>> & Pick<NotionHandoffsConfig, 'buyerThrough'>

/**
 * Validate handoff settings before enabling the background reader.
 * @param config - the operator's settings.
 * @returns resolved settings with a Beijing cutoff and polling interval.
 */
export function resolveNotionHandoffs(config: NotionHandoffsConfig): NotionHandoffsSettings {
  const since = config.since ?? '2026-11-24'
  const pollMs = config.pollMs ?? 300_000
  if (!config.tokenFile.trim() || !DATA_SOURCE_ID.test(config.buyerDataSource)
    || !DATA_SOURCE_ID.test(config.sourcingDataSource) || config.buyerDataSource === config.sourcingDataSource) {
    throw /* plain-error: resolveNotionHandoffs throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('luopan-report: notionHandoffs needs a token file and two distinct Notion data source UUIDs')
  }
  if (!isBusinessDate(since) || !Number.isSafeInteger(pollMs) || pollMs < 1 || pollMs > 2_147_483_647) {
    throw /* plain-error: resolveNotionHandoffs throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('luopan-report: notionHandoffs needs a valid since date and a positive timer interval')
  }
  if (config.buyerThrough !== undefined && (!isBusinessDate(config.buyerThrough) || config.buyerThrough < since)) {
    throw /* plain-error: resolveNotionHandoffs throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('luopan-report: notionHandoffs.buyerThrough must be a valid Beijing date on or after since')
  }
  return { ...config, since, pollMs }
}

const richText = z.array(z.object({ plain_text: z.string() }))
const notionPage = z.object({
  id: z.string().regex(DATA_SOURCE_ID), last_edited_time: z.iso.datetime({ offset: true }),
  properties: z.object({
    文件名: z.object({ title: richText }),
    日期: z.object({ date: z.object({ start: z.string() }).nullable() }),
    类型: z.object({ select: z.object({ name: z.string() }).nullable() }),
    类目: z.object({ select: z.object({ name: z.string() }).nullable() }).optional(),
    附件: z.object({ files: z.array(z.object({
      name: z.string(), type: z.string(), file: z.object({ url: z.string() }).optional(),
    })) }).optional(),
  }),
})
const notionBlock = z.object({
  type: z.string(),
  code: z.object({ rich_text: richText }).optional(),
})
function listOf<T>(item: z.ZodType<T>) {
  return z.object({ results: z.array(item), has_more: z.boolean(), next_cursor: z.string().nullable() })
}
const pageList = listOf(notionPage)
const blockList = listOf(notionBlock)

interface Handoff {
  sourceId: string
  pageId: string
  editedAt: string
  date: string
  category: string
  name: string
  csv: string
}

type Lane = { kind: 'buyer' | 'sourcing'; sourceId: string; select: string }

/** Prepared picks batch that gives one day and category a stable card. */
export interface NotionBuyerCard {
  batchId: string
}

interface SyncOptions {
  settings: NotionHandoffsSettings
  dbPath: string
  token: string
  request?: typeof fetch
  warn: (message: string) => void
  publish: (card: NotionBuyerCard, signal: AbortSignal) => Promise<void>
}

const HANDOFF_SCHEMA = `
  CREATE TABLE IF NOT EXISTS notion_pick_handoff (
    source_id TEXT NOT NULL, page_id TEXT NOT NULL, edited_at TEXT NOT NULL,
    business_date TEXT NOT NULL, category TEXT NOT NULL, name TEXT NOT NULL, csv TEXT NOT NULL,
    PRIMARY KEY (source_id, page_id)
  );
  CREATE INDEX IF NOT EXISTS notion_pick_handoff_date
    ON notion_pick_handoff (source_id, business_date, category);
`
function openStore(path: string): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true })
  const db = openPicksDatabaseForWrite(path)
  try {
    db.exec(HANDOFF_SCHEMA)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

async function notion<T>(
  options: SyncOptions, path: string, schema: z.ZodType<T>, signal: AbortSignal, payload?: object,
): Promise<T> {
  const request = options.request ?? fetch
  const headers = {
    Authorization: 'Bearer ' + options.token,
    'Notion-Version': NOTION_VERSION,
    'Content-Type': 'application/json',
  }
  for (let attempt = 0; ; attempt++) {
    const response = await request(new URL(path, NOTION_API), {
      headers, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(HTTP_TIMEOUT_MS)]),
      ...payload === undefined ? {} : { method: 'POST', body: JSON.stringify(payload) },
    })
    if (response.ok) return schema.parse(await response.json())
    await response.body?.cancel()
    if (response.status !== 429 || attempt >= 2) throw /* plain-error: notion throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Notion returned HTTP ' + String(response.status))
    const seconds = Number(response.headers.get('retry-after'))
    const retryIn = seconds > 0 ? Math.min(seconds * 1000, MAX_RETRY_AFTER_MS) : 1000
    await delay(retryIn, undefined, { signal })
  }
}

function nextCursor(page: { has_more: boolean; next_cursor: string | null }, seen: Set<string>): string | undefined {
  if (!page.has_more) return undefined
  const cursor = page.next_cursor
  if (cursor === null || seen.has(cursor)) throw /* plain-error: nextCursor throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Notion returned an invalid pagination cursor')
  seen.add(cursor)
  return cursor
}

async function readCsv(options: SyncOptions, pageId: string, signal: AbortSignal): Promise<string> {
  const code: string[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  do {
    const params = new URLSearchParams({ page_size: '100' })
    if (cursor !== undefined) params.set('start_cursor', cursor)
    const page = await notion(options, 'blocks/' + pageId + '/children?' + params.toString(), blockList, signal)
    for (const block of page.results) {
      if (block.type === 'code' && block.code !== undefined) {
        code.push(block.code.rich_text.map(text => text.plain_text).join(''))
      }
    }
    cursor = nextCursor(page, seen)
  } while (cursor !== undefined)
  if (code.length === 0) throw /* plain-error: readCsv throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('the handoff has no CSV code block')
  const csv = code.join('\n')
  if (Buffer.byteLength(csv) > MAX_CSV_BYTES) throw /* plain-error: readCsv throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('the handoff CSV is too large')
  return csv
}

async function readAttachment(options: SyncOptions, link: string, signal: AbortSignal): Promise<string> {
  const url = URL.parse(link)
  if (url === null || url.protocol !== 'https:' || url.host !== NOTION_FILE_HOST || url.username || url.password) {
    throw /* plain-error: readAttachment throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('the handoff attachment is not hosted by Notion')
  }
  const request = options.request ?? fetch
  let response: Response
  try {
    response = await request(url, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(HTTP_TIMEOUT_MS)]) })
  } catch (error) {
    signal.throwIfAborted()
    throw /* plain-error: readAttachment throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('the Notion attachment could not be downloaded', { cause: error })
  }
  const reader = response.body?.getReader()
  if (!response.ok || reader === undefined) {
    await reader?.cancel()
    throw /* plain-error: readAttachment throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Notion attachment returned HTTP ' + String(response.status))
  }
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0
  let csv = ''
  try {
    for (;;) {
      const part = await reader.read()
      if (part.done) return csv + decoder.decode()
      size += part.value.byteLength
      if (size > MAX_CSV_BYTES) throw /* plain-error: readAttachment throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('the handoff CSV is too large')
      csv += decoder.decode(part.value, { stream: true })
    }
  } finally {
    await reader.cancel()
  }
}

function validateBuyer(csv: string, date: string, name: string): void {
  if (parseBuyerHandoff(csv, date, name).length > 0) return
  const [header, ...rows] = parseCsv(csv)
  if (rows.length === 0 && header?.includes('标题') && header.includes('日期') && header.includes('商品页')) return
  throw /* plain-error: validateBuyer throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('the buyer handoff has no valid selections for its date')
}

function validateSourcing(csv: string): void {
  const [header, ...rows] = parseCsv(csv)
  if (header === undefined) throw /* plain-error: validateSourcing throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('the 1688 selection sheet has no header')
  const status = header.indexOf('状态')
  const title = header.indexOf('标题')
  const link = header.indexOf('商品链接')
  if (status < 0 || title < 0 || link < 0
    || rows.some(row => !row[status]?.trim() || !row[title]?.trim() || !row[link]?.trim())) {
    throw /* plain-error: validateSourcing throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('the 1688 selection sheet needs a status, title and product link per row')
  }
}

function writeHandoff(db: DatabaseSync, handoff: Handoff): void {
  db.prepare(`
    INSERT INTO notion_pick_handoff VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (source_id, page_id) DO UPDATE SET edited_at = excluded.edited_at,
      business_date = excluded.business_date, category = excluded.category, name = excluded.name, csv = excluded.csv
    WHERE excluded.edited_at >= notion_pick_handoff.edited_at
  `).run(handoff.sourceId, handoff.pageId, handoff.editedAt, handoff.date, handoff.category, handoff.name, handoff.csv)
}

async function readLane(options: SyncOptions, lane: Lane, db: DatabaseSync, signal: AbortSignal): Promise<void> {
  let cursor: string | undefined
  const seen = new Set<string>()
  const revision = db.prepare('SELECT edited_at FROM notion_pick_handoff WHERE source_id = ? AND page_id = ?')
  const through = lane.kind === 'buyer' ? options.settings.buyerThrough : undefined
  do {
    const result = await notion(options, 'data_sources/' + lane.sourceId + '/query', pageList, signal, {
      filter: { and: [
        { property: '日期', date: { on_or_after: options.settings.since } },
        ...through === undefined ? [] : [{ property: '日期', date: { on_or_before: through } }],
        { property: '类型', select: { equals: lane.select } },
      ] },
      page_size: 100,
      ...cursor === undefined ? {} : { start_cursor: cursor },
    })
    for (const page of result.results) {
      signal.throwIfAborted()
      const props = page.properties
      const date = props.日期.date?.start ?? ''
      const name = props.文件名.title.map(text => text.plain_text).join('').trim()
      if (props.类型.select?.name !== lane.select || !isBusinessDate(date) || date < options.settings.since
        || (through !== undefined && date > through)) continue
      const category = props.类目?.select?.name ?? ''
      if (lane.kind === 'buyer' ? (!isBuyerSelectionFile(name) || !/^[^\s\p{C}]{1,32}$/u.test(category))
        : !/^选款表.*\.csv$/i.test(name)) continue
      if (revision.get(lane.sourceId, page.id)?.edited_at === page.last_edited_time) continue
      try {
        const attachment = props.附件?.files.find(file => file.type === 'file' && file.name === name)?.file
        const csv = attachment === undefined
          ? await readCsv(options, page.id, signal) : await readAttachment(options, attachment.url, signal)
        signal.throwIfAborted()
        if (lane.kind === 'sourcing') validateSourcing(csv)
        else validateBuyer(csv, date, name)
        writeHandoff(db, { sourceId: lane.sourceId, pageId: page.id, editedAt: page.last_edited_time, date, category, name, csv })
      } catch (error) {
        signal.throwIfAborted()
        options.warn('Notion handoff ' + page.id + ' was not refreshed: ' + errorMessage(error))
      }
    }
    cursor = nextCursor(result, seen)
  } while (cursor !== undefined)
}

function errorMessage(error: unknown): string {
  if (error instanceof z.ZodError) return 'unexpected Notion response fields'
  if (error instanceof Error) return error.message
  return 'unknown failure'
}

function buyerAnchors(db: DatabaseSync, sourceId: string, since: string, through: string | undefined): NotionBuyerCard[] {
  const rows = db.prepare(`
    SELECT DISTINCT business_date, category FROM notion_pick_handoff
    WHERE source_id = ? AND business_date >= ? AND business_date <= ? ORDER BY business_date, category
  `).all(sourceId, since, through ?? '9999-12-31')
  return rows.flatMap((row) => {
    const date = String(row.business_date)
    const category = String(row.category)
    if (readNotionBuyer(db, sourceId, date, category)?.length === 0) return []
    return { batchId: ensureBuyerAnchor(db, date, category) }
  })
}

/**
 * Sync the configured tables. Failed handoffs leave the last accepted copy readable.
 * @param options - the Notion settings, local store, and daily card publisher.
 * @param signal - cancellation for an unloading plugin.
 */
export async function syncNotionHandoffs(options: SyncOptions, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  const { settings } = options
  const db = openStore(options.dbPath)
  let cards: NotionBuyerCard[]
  try {
    const lanes: Lane[] = [
      { kind: 'buyer', sourceId: settings.buyerDataSource, select: '押注' },
      { kind: 'sourcing', sourceId: settings.sourcingDataSource, select: '选款' },
    ]
    for (const lane of lanes) {
      try {
        await readLane(options, lane, db, signal)
      } catch (error) {
        signal.throwIfAborted()
        options.warn('Notion ' + lane.kind + ' handoff query failed: ' + errorMessage(error))
      }
    }
    signal.throwIfAborted()
    cards = buyerAnchors(db, settings.buyerDataSource, settings.since, settings.buyerThrough)
  } finally {
    db.close()
  }
  for (const card of cards) {
    signal.throwIfAborted()
    try {
      await options.publish(card, signal)
    } catch (error) {
      signal.throwIfAborted()
      options.warn('Notion picks card ' + card.batchId + ' was not published: ' + errorMessage(error))
    }
  }
}

/**
 * Read the newest accepted buyer handoff, preferring a named correction.
 * @param db - the local picks database.
 * @param sourceId - the configured Notion data source.
 * @param date - the handoff's Beijing business date.
 * @param category - the handoff's category.
 * @returns the saved buyer rows, or absence when the source has never supplied the day.
 */
export function readNotionBuyer(db: DatabaseSync, sourceId: string, date: string, category: string): PickItemView[] | undefined {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'notion_pick_handoff'").get() === undefined) return undefined
  const row = db.prepare(`
    SELECT name, csv FROM notion_pick_handoff
    WHERE source_id = ? AND business_date = ? AND category = ?
    ORDER BY instr(name, '更正') > 0 DESC, edited_at DESC, page_id DESC LIMIT 1
  `).get(sourceId, date, category)
  return row === undefined ? undefined : parseBuyerHandoff(String(row.csv), date, String(row.name))
}
