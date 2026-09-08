/**
 * Read-only queries over the external luopan `compass.db`: collection rounds,
 * one round's ranking events, and one product's rank trend.
 *
 * The database belongs to the luopan Python collector (Playwright + Douyin
 * Compass), which owns every write. This module opens it `readOnly` and never
 * issues DDL or DML, so a running collection round is never blocked; the
 * connection carries a busy timeout because the collector writes in WAL mode.
 *
 * `products_snapshot` is indexed only by `(run_id, scope_key)`, so the
 * per-product queries are deliberate full scans (about a second on the
 * production database). They read the whole id set in one pass and the caller
 * bounds the returned rows, rather than adding an index this read-only
 * connection could not create anyway.
 * @module @deepseek-ai/dsh-experimental-tool-luopan/db
 */

import { DatabaseSync } from 'node:sqlite'

/** Ranking-event types the luopan differ writes, ordered highest jump first. */
export const EVENT_TYPES = ['RANK_UP_150', 'RANK_UP_100', 'RANK_UP_50', 'NEW_ENTRY'] as const

/** One ranking-event type from {@link EVENT_TYPES}. */
export type LuopanEventType = typeof EVENT_TYPES[number]

/** One collection round summarized across every scope it touched. */
export interface LuopanRun {
  /** Round identifier: the collector's ISO-8601 UTC start timestamp. */
  runId: string
  /** `runId` rendered as Beijing-time `YYYY-MM-DD HH:MM`. */
  label: string
  /** Ranking events the differ wrote for this round across every matching board. */
  events: number
  /** Distinct `scope_key` values the round produced events for, sorted. */
  scopeKeys: string[]
}

/** One ranking event: a product that entered the board or climbed at least 50 places. */
export interface LuopanEvent {
  /** Board dimension plus category, e.g. `video_acc_面罩`. */
  scopeKey: string
  /** Event type; one of {@link EVENT_TYPES} for rows the current differ wrote. */
  eventType: string
  /** Douyin product id. */
  productId: string
  /** Product title as captured; empty when the row carried none. */
  title: string
  /** Shop name; empty for boards that do not expose one. */
  shop: string
  /** Product detail-page URL; empty when the row carried none. */
  url: string
  /** Rank in this round; absent when the row carried no rank. */
  rankCurrent?: number
  /** Rank in the previous round; absent for `NEW_ENTRY`. */
  rankPrevious?: number
  /** `rankPrevious - rankCurrent`; positive means the product climbed. */
  rankDelta?: number
  /** Masked payment-amount band, e.g. `750~1000`. */
  payAmount: string
  /** Price text from the detail page, falling back to the snapshot's price band. */
  price: string
  /** Leaf category name, the sharpest category the row carried. */
  leafCategory: string
  /** Third-level category name. */
  categoryL3: string
  /** Second-level category name. */
  category: string
  /** First-level category name. */
  industry: string
  /** Main product image URL; empty when the row carried none. */
  image: string
}

/** One `(round, scope, rank)` observation of a product in `products_snapshot`. */
export interface LuopanRankPoint {
  /** Round identifier the observation belongs to. */
  runId: string
  /** `runId` rendered as Beijing-time `YYYY-MM-DD HH:MM`. */
  label: string
  /** Board dimension plus category the product was ranked in. */
  scopeKey: string
  /** Rank in that board; 1 is best. */
  rank: number
}

/** One product's rank trend plus the ranking events it triggered. */
export interface LuopanProductTrend {
  /** Douyin product id. */
  productId: string
  /** Most recent non-empty title seen for the product. */
  title: string
  /** Rank observations in round order, oldest first. */
  points: LuopanRankPoint[]
  /** Ranking events for the product in round order, oldest first. */
  events: LuopanEvent[]
}

/** Selection for {@link listRuns}. */
export interface RunQuery {
  /** `scope_key` prefix; only rounds with a matching scope are returned. */
  scopePrefix: string
  /** Maximum rounds to return, newest first. */
  limit: number
}

/** Round, scope, and optional filters shared by {@link listEvents} and {@link countEvents}. */
export interface EventFilter {
  /** Round to read. */
  runId: string
  /** `scope_key` prefix restricting the boards read. */
  scopePrefix: string
  /** Substring matched against any of the four category-name columns. */
  category?: string
  /** Exact `event_type` filter. */
  eventType?: string
}

/** Selection for {@link listEvents}. */
export interface EventQuery extends EventFilter {
  /** Maximum events to return, highest jump first. */
  limit: number
}

/** Which products a {@link ProductQuery} names. */
export type ProductSelector =
  | { kind: 'id'; productId: string }
  | { kind: 'title'; title: string }

/** Selection for {@link findProductTrends}. */
export interface ProductQuery {
  /** Exact id, or a title substring resolved to at most `limit` products. */
  selector: ProductSelector
  /** Maximum products to resolve from a title match. */
  limit: number
  /** Maximum rank observations returned per product; the newest are kept. */
  maxPoints: number
}

/** Beijing is UTC+8 with no daylight saving; the collector writes `run_id` in UTC. */
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1_000

/** Rank stand-in ordering `NEW_ENTRY` rows that carry no rank last within their group. */
const UNRANKED_SORT_KEY = 1_000_000

/** Columns every event projection selects. */
const EVENT_COLUMNS = 'scope_key, event_type, product_id, product_title, shop_info, product_url,'
  + ' rank_current, rank_previous, rank_delta, pay_amount, price,'
  + ' leaf_category_name, category_l3_name, category_name, industry_name, image'

/**
 * Group the highest jump first, then order within a group the way the luopan
 * push templates do: new entries by best rank, climbs by largest jump.
 */
const EVENT_ORDER = "ORDER BY CASE event_type WHEN 'RANK_UP_150' THEN 0 WHEN 'RANK_UP_100' THEN 1"
  + " WHEN 'RANK_UP_50' THEN 2 WHEN 'NEW_ENTRY' THEN 3 ELSE 4 END,"
  + ` CASE WHEN event_type = 'NEW_ENTRY' THEN COALESCE(rank_current, ${UNRANKED_SORT_KEY})`
  + ' ELSE -COALESCE(rank_delta, 0) END, product_id'

/**
 * Escape the SQL `LIKE` wildcards in a caller-supplied fragment so a model
 * argument containing `%` or `_` matches literally.
 * @param value - raw fragment from a tool argument or configuration.
 * @returns the fragment with `\`, `%`, and `_` backslash-escaped.
 */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&')
}

/**
 * Render a collector `run_id` as a Beijing-time round label, matching the
 * label the luopan Feishu sync wrote.
 * @param runId - ISO-8601 timestamp; a value without a zone is read as UTC.
 * @returns `YYYY-MM-DD HH:MM` in Beijing time, or the raw `run_id` prefix when it does not parse.
 */
export function roundLabel(runId: string): string {
  const parsed = Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/.test(runId) ? runId : `${runId}Z`)
  if (Number.isNaN(parsed)) return runId.slice(0, 16)
  return new Date(parsed + BEIJING_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ')
}

/** Coerce one SQLite text column, mapping SQL NULL to the empty string. */
function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** Coerce one nullable SQLite integer column into an optional number. */
function intOf(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined
}


/**
 * Open the collector's database for reading only.
 * @param path - absolute path to `compass.db` on the deployment machine.
 * @param busyTimeoutMs - how long one statement waits for the collector's write lock.
 * @returns the read-only connection; the caller owns closing it.
 */
export function openCompassDatabase(path: string, busyTimeoutMs: number): DatabaseSync {
  return new DatabaseSync(path, { readOnly: true, timeout: busyTimeoutMs })
}

/** Project one `ranking_event` row into its output value. */
function readEvent(row: Record<string, unknown>): LuopanEvent {
  const rankCurrent = intOf(row.rank_current)
  const rankPrevious = intOf(row.rank_previous)
  const rankDelta = intOf(row.rank_delta)
  return {
    scopeKey: textOf(row.scope_key),
    eventType: textOf(row.event_type),
    productId: textOf(row.product_id),
    title: textOf(row.product_title),
    shop: textOf(row.shop_info),
    url: textOf(row.product_url),
    ...rankCurrent === undefined ? {} : { rankCurrent },
    ...rankPrevious === undefined ? {} : { rankPrevious },
    ...rankDelta === undefined ? {} : { rankDelta },
    payAmount: textOf(row.pay_amount),
    price: textOf(row.price),
    leafCategory: textOf(row.leaf_category_name),
    categoryL3: textOf(row.category_l3_name),
    category: textOf(row.category_name),
    industry: textOf(row.industry_name),
    image: textOf(row.image),
  }
}

/** One rendered `WHERE` clause plus the bindings it consumes, in order. */
interface Clause {
  sql: string
  params: Array<string | number>
}

/** Render the shared `ranking_event` selection for one round and its filters. */
function eventClause(filter: EventFilter): Clause {
  const conditions = ['run_id = ?', "scope_key LIKE ? ESCAPE '\\'"]
  const params: Array<string | number> = [filter.runId, `${escapeLike(filter.scopePrefix)}%`]
  if (filter.category !== undefined) {
    conditions.push(
      "(industry_name LIKE ? ESCAPE '\\' OR category_name LIKE ? ESCAPE '\\'"
      + " OR category_l3_name LIKE ? ESCAPE '\\' OR leaf_category_name LIKE ? ESCAPE '\\')",
    )
    const pattern = `%${escapeLike(filter.category)}%`
    params.push(pattern, pattern, pattern, pattern)
  }
  if (filter.eventType !== undefined) {
    conditions.push('event_type = ?')
    params.push(filter.eventType)
  }
  return { sql: conditions.join(' AND '), params }
}

/**
 * Read the newest collection rounds that produced events under a scope prefix.
 *
 * The event totals are aggregated per board and folded together here, because
 * the round's board list and its event count come from the same grouped read.
 * @param db - open read-only connection.
 * @param query - scope prefix and row limit.
 * @returns round summaries, newest round first.
 */
export function listRuns(db: DatabaseSync, query: RunQuery): LuopanRun[] {
  const pattern = `${escapeLike(query.scopePrefix)}%`
  const runIds = (db.prepare(
    "SELECT DISTINCT run_id FROM ranking_event WHERE scope_key LIKE ? ESCAPE '\\'"
    + ' ORDER BY run_id DESC LIMIT ?',
  ).all(pattern, query.limit) as Array<Record<string, unknown>>).map(row => textOf(row.run_id))
  if (runIds.length === 0) return []
  const boards = db.prepare(
    'SELECT run_id, scope_key, count(*) AS events FROM ranking_event'
    + ` WHERE run_id IN (${runIds.map(() => '?').join(', ')}) AND scope_key LIKE ? ESCAPE '\\'`
    + ' GROUP BY run_id, scope_key ORDER BY run_id DESC, scope_key',
  ).all(...runIds, pattern) as Array<Record<string, unknown>>
  const runs: LuopanRun[] = []
  for (const board of boards) {
    const runId = textOf(board.run_id)
    let run = runs[runs.length - 1]
    if (run === undefined || run.runId !== runId) {
      run = { runId, label: roundLabel(runId), events: 0, scopeKeys: [] }
      runs.push(run)
    }
    run.events += Number(board.events)
    run.scopeKeys.push(textOf(board.scope_key))
  }
  return runs
}

/**
 * Resolve the newest round that produced events under a scope prefix.
 * @param db - open read-only connection.
 * @param scopePrefix - `scope_key` prefix restricting the boards considered.
 * @returns the newest `run_id`, or undefined when the prefix matched nothing.
 */
export function latestRunId(db: DatabaseSync, scopePrefix: string): string | undefined {
  const row = db.prepare(
    "SELECT run_id FROM ranking_event WHERE scope_key LIKE ? ESCAPE '\\' ORDER BY run_id DESC LIMIT 1",
  ).get(`${escapeLike(scopePrefix)}%`) as Record<string, unknown> | undefined
  return row === undefined ? undefined : textOf(row.run_id)
}

/**
 * Read one round's ranking events, highest jump first.
 * @param db - open read-only connection.
 * @param query - round, scope prefix, optional category and type filters, and row limit.
 * @returns the matching events in push-template order.
 */
export function listEvents(db: DatabaseSync, query: EventQuery): LuopanEvent[] {
  const clause = eventClause(query)
  const rows = db.prepare(
    `SELECT ${EVENT_COLUMNS} FROM ranking_event WHERE ${clause.sql} ${EVENT_ORDER} LIMIT ?`,
  ).all(...clause.params, query.limit) as Array<Record<string, unknown>>
  return rows.map(readEvent)
}

/**
 * Count every event one round holds under the same filters, so a truncated
 * page can report how much it left out.
 * @param db - open read-only connection.
 * @param filter - the round, scope, and filters {@link listEvents} received.
 * @returns the unlimited match count.
 */
export function countEvents(db: DatabaseSync, filter: EventFilter): number {
  const clause = eventClause(filter)
  const row = db.prepare(
    `SELECT count(*) AS total FROM ranking_event WHERE ${clause.sql}`,
  ).get(...clause.params) as Record<string, unknown>
  return Number(row.total)
}

/** Resolve the product ids a {@link ProductQuery} names, most-observed first for a title match. */
function resolveProductIds(db: DatabaseSync, query: ProductQuery): string[] {
  if (query.selector.kind === 'id') return [query.selector.productId]
  const rows = db.prepare(
    "SELECT product_id, count(*) AS seen FROM products_snapshot WHERE product_title LIKE ? ESCAPE '\\'"
    + ' GROUP BY product_id ORDER BY seen DESC, product_id LIMIT ?',
  ).all(`%${escapeLike(query.selector.title)}%`, query.limit) as Array<Record<string, unknown>>
  return rows.map(row => textOf(row.product_id))
}

/** Append one value to its product's bucket, starting the bucket on first sight. */
function append<T>(buckets: Map<string, T[]>, productId: string, value: T): void {
  const bucket = buckets.get(productId)
  if (bucket === undefined) buckets.set(productId, [value])
  else bucket.push(value)
}

/**
 * Read the rank trend and ranking events of every product a query names.
 * @param db - open read-only connection.
 * @param query - exact id or title substring, plus product and per-product row limits.
 * @returns one trend per resolved product, in resolution order; empty when the selector resolved to no product.
 */
export function findProductTrends(db: DatabaseSync, query: ProductQuery): LuopanProductTrend[] {
  const ids = resolveProductIds(db, query)
  if (ids.length === 0) return []
  const placeholders = ids.map(() => '?').join(', ')
  const snapshotRows = db.prepare(
    'SELECT product_id, run_id, scope_key, rank, product_title FROM products_snapshot'
    + ` WHERE product_id IN (${placeholders}) ORDER BY run_id, scope_key`,
  ).all(...ids) as Array<Record<string, unknown>>
  const eventRows = db.prepare(
    `SELECT ${EVENT_COLUMNS} FROM ranking_event`
    + ` WHERE product_id IN (${placeholders}) ORDER BY run_id, scope_key`,
  ).all(...ids) as Array<Record<string, unknown>>
  const points = new Map<string, LuopanRankPoint[]>()
  const titles = new Map<string, string>()
  for (const row of snapshotRows) {
    const productId = textOf(row.product_id)
    const title = textOf(row.product_title)
    if (title.length > 0) titles.set(productId, title)
    const rank = intOf(row.rank)
    // SQLite column affinity lets a non-numeric rank survive `INTEGER NOT NULL`;
    // such a row carries no position, so the trend drops it rather than inventing one.
    if (rank === undefined) continue
    const runId = textOf(row.run_id)
    append(points, productId, { runId, label: roundLabel(runId), scopeKey: textOf(row.scope_key), rank })
  }
  const events = new Map<string, LuopanEvent[]>()
  for (const row of eventRows) append(events, textOf(row.product_id), readEvent(row))
  return ids.map((productId) => {
    const trend = points.get(productId) ?? []
    return {
      productId,
      title: titles.get(productId) ?? '',
      points: trend.length > query.maxPoints ? trend.slice(-query.maxPoints) : trend,
      events: events.get(productId) ?? [],
    }
  })
}
