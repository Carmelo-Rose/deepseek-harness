/**
 * Read-only queries over the external luopan `compass.db`: collection rounds,
 * one round's ranking events, one round's ranked board, one product's rank
 * trend, deterministic report recommendations, and live board-status checks.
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
 * connection could not create anyway. The board reads select on that index and
 * are correspondingly fast.
 *
 * A board holds whatever ranks the collector captured, which on the production
 * database is 130 to 200 rows over a rank range that is not always contiguous.
 * Nothing here assumes 200, assumes the row count equals the highest rank, or
 * derives the tail of a board arithmetically; the tail is read as the last
 * rows in rank order instead.
 * @module @deepseek-ai/dsh-experimental-tool-luopan/db
 */

import { DatabaseSync } from 'node:sqlite'

/** Ranking-event types the luopan differ writes, ordered highest jump first. */
export const EVENT_TYPES = ['RANK_UP_150', 'RANK_UP_100', 'RANK_UP_50', 'NEW_ENTRY'] as const

/** One ranking-event type from {@link EVENT_TYPES}. */
export type LuopanEventType = typeof EVENT_TYPES[number]

/** Adjacent-round movement of one product on one board. */
export const RANK_CHANGES = ['up', 'down', 'new', 'unchanged'] as const

/** One adjacent-round movement from {@link RANK_CHANGES}. */
export type LuopanRankChange = typeof RANK_CHANGES[number]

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

/**
 * The business columns every `products_snapshot` row carries beside its rank.
 *
 * Douyin masks all but the price into bands, so each is text (`750~1000`)
 * rather than a number, and is passed through as captured: turning a band into
 * one figure would invent precision the board never stated.
 *
 * `conversion_rate` is deliberately absent. The column exists in the
 * collector's schema but is empty on every one of the production rows, so
 * projecting it would only add a field that is always blank.
 */
export interface LuopanMetrics {
  /** Price range as the board stated it, e.g. `¥44.9-¥110`; the one unmasked figure. */
  priceRange: string
  /** Masked payment-amount band, e.g. `2500~5000`. */
  payAmount: string
  /** Masked click-count band, e.g. `500~750`; empty on the rows the collector left blank. */
  clicks: string
  /** Masked product-card order-count band, e.g. `50~75`. */
  cardOrderCount: string
}

/** One `(round, scope, rank)` observation of a product in `products_snapshot`. */
export interface LuopanRankPoint extends LuopanMetrics {
  /** Round identifier the observation belongs to. */
  runId: string
  /** `runId` rendered as Beijing-time `YYYY-MM-DD HH:MM`. */
  label: string
  /** Board dimension plus category the product was ranked in. */
  scopeKey: string
  /** Rank in that board; 1 is best. */
  rank: number
}

/** One ranked row of a board, as `products_snapshot` captured it. */
export interface LuopanBoardRow extends LuopanMetrics {
  /** Board dimension plus category, e.g. `video_acc_防晒口罩`. */
  scopeKey: string
  /** Rank in that board; 1 is best. */
  rank: number
  /** Douyin product id. */
  productId: string
  /** Product title as captured; empty when the row carried none. */
  title: string
  /** Shop name; empty for boards that do not expose one. */
  shop: string
  /** Product detail-page URL; empty when the row carried none. */
  url: string
  /** Main product image URL; empty when the row carried none. */
  image: string
  /** Leaf category name, the sharpest category the row carried. */
  leafCategory: string
  /** Third-level category name. */
  categoryL3: string
  /** Second-level category name. */
  category: string
  /** First-level category name. */
  industry: string
  /** Rank in the previous captured round of this board; absent when the product was not on it. */
  rankPrevious?: number
  /** `rankPrevious - rank`; positive means the product climbed. Absent when there is no previous rank. */
  rankDelta?: number
  /** Adjacent-round movement against the previous snapshot of this board. */
  change: LuopanRankChange
}

/** One board's requested slice, plus how large the whole board is this round. */
export interface LuopanBoardSlice {
  /** Board dimension plus category. */
  scopeKey: string
  /** Ranked rows the board holds this round, which is not always 200. */
  size: number
  /** Highest rank present this round, which is not always equal to {@link size}. */
  maxRank: number
  /** The requested rows, in rank order. */
  rows: LuopanBoardRow[]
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

/** Round, scope, and optional category shared by every board read. */
export interface BoardFilter {
  /** Round to read. */
  runId: string
  /** `scope_key` prefix restricting the boards read. */
  scopePrefix: string
  /**
   * Substring matched against `scope_key` itself as well as the four
   * category-name columns, because a board names its own category
   * (`video_acc_防晒口罩`) and that is how a caller refers to it.
   */
  category?: string
}

/**
 * Which slice of each matching board to read: an absolute rank window, or the
 * last rows in rank order.
 *
 * The tail is a row count rather than a rank window because a board's ranks
 * are neither guaranteed to reach 200 nor to be contiguous, so `maxRank - n`
 * would silently return fewer rows than asked for, or none.
 */
export type BoardRange =
  | { kind: 'range'; rankFrom?: number; rankTo?: number }
  | { kind: 'tail'; tail: number }

/** Selection for {@link readBoards} and {@link countBoardRows}. */
export interface BoardQuery extends BoardFilter {
  /** Which slice of each matching board to read. */
  range: BoardRange
  /** Maximum rows to return across every matching board. */
  limit: number
}

/** Which products a {@link ProductQuery} names. */
export type ProductSelector =
  | { kind: 'id'; productId: string }
  | { kind: 'title'; title: string }

/** Selection for {@link findProductTrends}. */
export interface ProductQuery {
  /** Authorized scopes; omitted only for unrestricted standalone readers. */
  scopePrefixes?: readonly string[]
  /** Latest report round; later observations are excluded. */
  throughRunId?: string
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

/** Columns every board projection selects, in {@link readBoardRow} order. */
const BOARD_COLUMNS = 'scope_key, rank, product_id, product_title, shop_info, product_url, image,'
  + ' price_range, pay_amount, clicks, card_order_count,'
  + ' leaf_category_name, category_l3_name, category_name, industry_name'

/**
 * SQLite's column affinity lets a non-numeric rank survive `INTEGER NOT NULL`,
 * and `max()` over a mixed column would then return that text rather than a
 * position. Every board read filters such rows out first.
 */
const RANKED_ONLY = "typeof(rank) = 'integer'"

/**
 * Escape the SQL `LIKE` wildcards in a caller-supplied fragment so a model
 * argument containing `%` or `_` matches literally.
 * @param value - raw fragment from a tool argument or configuration.
 * @returns the fragment with `\`, `%`, and `_` backslash-escaped.
 */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&')
}

/** Epoch milliseconds of a collector `run_id`; a value without a zone is read as UTC, NaN when it does not parse. */
function roundEpoch(runId: string): number {
  return Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/.test(runId) ? runId : `${runId}Z`)
}

/**
 * Render a collector `run_id` as a Beijing-time round label, matching the
 * label the luopan Feishu sync wrote.
 * @param runId - ISO-8601 timestamp; a value without a zone is read as UTC.
 * @returns `YYYY-MM-DD HH:MM` in Beijing time, or the raw `run_id` prefix when it does not parse.
 */
export function roundLabel(runId: string): string {
  const parsed = roundEpoch(runId)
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

/** Project the business columns a `products_snapshot` row carries. */
function readMetrics(row: Record<string, unknown>): LuopanMetrics {
  return {
    priceRange: textOf(row.price_range),
    payAmount: textOf(row.pay_amount),
    clicks: textOf(row.clicks),
    cardOrderCount: textOf(row.card_order_count),
  }
}

/** Project one `products_snapshot` row into its board row. */
function readBoardRow(row: Record<string, unknown>): LuopanBoardRow {
  return {
    scopeKey: textOf(row.scope_key),
    rank: Number(row.rank),
    productId: textOf(row.product_id),
    title: textOf(row.product_title),
    shop: textOf(row.shop_info),
    url: textOf(row.product_url),
    image: textOf(row.image),
    ...readMetrics(row),
    leafCategory: textOf(row.leaf_category_name),
    categoryL3: textOf(row.category_l3_name),
    category: textOf(row.category_name),
    industry: textOf(row.industry_name),
    change: 'new',
  }
}

/**
 * Classify one adjacent-round movement. Rank is a position, so a smaller
 * current number is a climb.
 * @param current - rank this round.
 * @param previous - rank on the previous snapshot of the same board.
 * @returns the movement label the board list and the Web card share.
 */
export function rankChange(current: number, previous: number): LuopanRankChange {
  if (previous > current) return 'up'
  if (previous < current) return 'down'
  return 'unchanged'
}

/**
 * Resolve the newest earlier snapshot round of one board.
 * @param db - open read-only connection.
 * @param scopeKey - exact board key.
 * @param runId - the round whose predecessor is wanted.
 * @returns that earlier `run_id`, or undefined when this is the board's first ranked snapshot.
 */
function previousSnapshotRunId(db: DatabaseSync, scopeKey: string, runId: string): string | undefined {
  const row = db.prepare(
    `SELECT run_id FROM products_snapshot WHERE scope_key = ? AND run_id < ? AND ${RANKED_ONLY}`
    + ' ORDER BY run_id DESC LIMIT 1',
  ).get(scopeKey, runId) as Record<string, unknown> | undefined
  return row === undefined ? undefined : textOf(row.run_id)
}

/**
 * Read one round's ranks for one board, keyed by product id.
 * @param db - open read-only connection.
 * @param runId - snapshot round.
 * @param scopeKey - exact board key.
 * @returns rank by product id.
 */
function snapshotRanks(db: DatabaseSync, runId: string, scopeKey: string): Map<string, number> {
  const rows = db.prepare(
    `SELECT product_id, rank FROM products_snapshot WHERE run_id = ? AND scope_key = ? AND ${RANKED_ONLY}`,
  ).all(runId, scopeKey) as Array<Record<string, unknown>>
  const ranks = new Map<string, number>()
  for (const row of rows) ranks.set(textOf(row.product_id), Number(row.rank))
  return ranks
}

/**
 * Fill each board row's previous rank, delta, and movement from the newest
 * earlier snapshot of the same board.
 * @param db - open read-only connection.
 * @param runId - the round the slices belong to.
 * @param slices - board slices whose rows still carry `change: 'new'` from the raw read.
 * @returns the same slices, with adjacent-round fields filled in place.
 */
function annotateAdjacentRanks(db: DatabaseSync, runId: string, slices: LuopanBoardSlice[]): LuopanBoardSlice[] {
  const previousByScope = new Map<string, Map<string, number>>()
  for (const slice of slices) {
    const previousRunId = previousSnapshotRunId(db, slice.scopeKey, runId)
    if (previousRunId === undefined) continue
    previousByScope.set(slice.scopeKey, snapshotRanks(db, previousRunId, slice.scopeKey))
  }
  for (const slice of slices) {
    const previous = previousByScope.get(slice.scopeKey)
    if (previous === undefined) continue
    slice.rows = slice.rows.map((row) => {
      const rankPrevious = previous.get(row.productId)
      if (rankPrevious === undefined) return row
      return {
        ...row,
        rankPrevious,
        rankDelta: rankPrevious - row.rank,
        change: rankChange(row.rank, rankPrevious),
      }
    })
  }
  return slices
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

/** Render the shared `products_snapshot` selection for one round and its filters. */
function boardClause(filter: BoardFilter): Clause {
  const conditions = ['run_id = ?', "scope_key LIKE ? ESCAPE '\\'", RANKED_ONLY]
  const params: Array<string | number> = [filter.runId, `${escapeLike(filter.scopePrefix)}%`]
  if (filter.category !== undefined) {
    conditions.push(
      "(scope_key LIKE ? ESCAPE '\\' OR industry_name LIKE ? ESCAPE '\\'"
      + " OR category_name LIKE ? ESCAPE '\\' OR category_l3_name LIKE ? ESCAPE '\\'"
      + " OR leaf_category_name LIKE ? ESCAPE '\\')",
    )
    const pattern = `%${escapeLike(filter.category)}%`
    params.push(pattern, pattern, pattern, pattern, pattern)
  }
  return { sql: conditions.join(' AND '), params }
}

/**
 * Render the unlimited row selection one board query names, without ordering.
 *
 * The tail is numbered per board rather than over the whole result, so asking
 * for the last two rows of three boards returns two from each.
 */
function boardRowsClause(query: BoardQuery): Clause {
  const clause = boardClause(query)
  const params = [...clause.params]
  if (query.range.kind === 'tail') {
    params.push(query.range.tail)
    return {
      sql: `SELECT ${BOARD_COLUMNS} FROM (SELECT ${BOARD_COLUMNS},`
        + ' ROW_NUMBER() OVER (PARTITION BY scope_key ORDER BY rank DESC) AS from_end'
        + ` FROM products_snapshot WHERE ${clause.sql}) WHERE from_end <= ?`,
      params,
    }
  }
  const conditions = [clause.sql]
  if (query.range.rankFrom !== undefined) {
    conditions.push('rank >= ?')
    params.push(query.range.rankFrom)
  }
  if (query.range.rankTo !== undefined) {
    conditions.push('rank <= ?')
    params.push(query.range.rankTo)
  }
  return {
    sql: `SELECT ${BOARD_COLUMNS} FROM products_snapshot WHERE ${conditions.join(' AND ')}`,
    params,
  }
}

/**
 * Resolve the newest round holding a board snapshot under a scope prefix.
 *
 * This reads `products_snapshot` rather than `ranking_event`, because a round
 * that moved nothing still captured a board, and that board is what the caller
 * asked for.
 * @param db - open read-only connection.
 * @param scopePrefix - `scope_key` prefix restricting the boards considered.
 * @returns the newest `run_id`, or undefined when the prefix matched nothing.
 */
export function latestSnapshotRunId(db: DatabaseSync, scopePrefix: string): string | undefined {
  const row = db.prepare(
    "SELECT run_id FROM products_snapshot WHERE scope_key LIKE ? ESCAPE '\\'"
    + ' ORDER BY run_id DESC LIMIT 1',
  ).get(`${escapeLike(scopePrefix)}%`) as Record<string, unknown> | undefined
  return row === undefined ? undefined : textOf(row.run_id)
}

/**
 * Read one round's boards with the requested slice of each.
 *
 * Board sizes are read first and reported alongside the rows, so a caller that
 * asked for the tail can tell what it is the tail of; a board whose slice came
 * back empty is dropped rather than reported as an empty board.
 * @param db - open read-only connection.
 * @param query - round, scope, optional category, rank slice, and row limit.
 * @returns one slice per board that contributed a row, in `scope_key` order.
 */
export function readBoards(db: DatabaseSync, query: BoardQuery): LuopanBoardSlice[] {
  const clause = boardClause(query)
  const sizes = db.prepare(
    'SELECT scope_key, count(*) AS size, max(rank) AS max_rank FROM products_snapshot'
    + ` WHERE ${clause.sql} GROUP BY scope_key ORDER BY scope_key`,
  ).all(...clause.params) as Array<Record<string, unknown>>
  if (sizes.length === 0) return []
  const rows = boardRowsClause(query)
  const selected = db.prepare(
    `${rows.sql} ORDER BY scope_key, rank LIMIT ?`,
  ).all(...rows.params, query.limit) as Array<Record<string, unknown>>
  const slices = new Map<string, LuopanBoardSlice>()
  for (const size of sizes) {
    const scopeKey = textOf(size.scope_key)
    slices.set(scopeKey, { scopeKey, size: Number(size.size), maxRank: Number(size.max_rank), rows: [] })
  }
  for (const row of selected) slices.get(textOf(row.scope_key))?.rows.push(readBoardRow(row))
  const filled = [...slices.values()].filter(slice => slice.rows.length > 0)
  return annotateAdjacentRanks(db, query.runId, filled)
}

/**
 * Count every row the same slice holds, so a truncated page can report how
 * much it left out.
 * @param db - open read-only connection.
 * @param query - the query {@link readBoards} received; its `limit` is ignored.
 * @returns the unlimited match count.
 */
export function countBoardRows(db: DatabaseSync, query: BoardQuery): number {
  const clause = boardRowsClause(query)
  const row = db.prepare(
    `SELECT count(*) AS total FROM (${clause.sql})`,
  ).get(...clause.params) as Record<string, unknown>
  return Number(row.total)
}

/** SQL authorization shared by product resolution, observations, and events. */
function productAccessClause(query: ProductQuery): Clause {
  const conditions: string[] = []
  const params: string[] = []
  if (query.scopePrefixes !== undefined) {
    conditions.push(query.scopePrefixes.length === 0 ? '0' : '(' + query.scopePrefixes.map(() => "scope_key LIKE ? ESCAPE '\\'").join(' OR ') + ')')
    params.push(...query.scopePrefixes.map(prefix => `${escapeLike(prefix)}%`))
  }
  if (query.throughRunId !== undefined) {
    conditions.push('run_id <= ?')
    params.push(query.throughRunId)
  }
  return { sql: conditions.length === 0 ? '1' : conditions.join(' AND '), params }
}

/** Resolve the product ids a {@link ProductQuery} names, most-observed first for a title match. */
function resolveProductIds(db: DatabaseSync, query: ProductQuery): string[] {
  if (query.selector.kind === 'id') return [query.selector.productId]
  const access = productAccessClause(query)
  const rows = db.prepare(
    "SELECT product_id, count(*) AS seen FROM products_snapshot WHERE product_title LIKE ? ESCAPE '\\'"
    + ` AND ${access.sql} GROUP BY product_id ORDER BY seen DESC, product_id LIMIT ?`,
  ).all(`%${escapeLike(query.selector.title)}%`, ...access.params, query.limit) as Array<Record<string, unknown>>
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
  const access = productAccessClause(query)
  const snapshotRows = db.prepare(
    'SELECT product_id, run_id, scope_key, rank, product_title,'
    + ' price_range, pay_amount, clicks, card_order_count FROM products_snapshot'
    + ` WHERE product_id IN (${placeholders}) AND ${access.sql} ORDER BY run_id, scope_key`,
  ).all(...ids, ...access.params) as Array<Record<string, unknown>>
  const eventRows = db.prepare(
    `SELECT ${EVENT_COLUMNS} FROM ranking_event`
    + ` WHERE product_id IN (${placeholders}) AND ${access.sql} ORDER BY run_id, scope_key`,
  ).all(...ids, ...access.params) as Array<Record<string, unknown>>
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
    append(points, productId, {
      runId,
      label: roundLabel(runId),
      scopeKey: textOf(row.scope_key),
      rank,
      ...readMetrics(row),
    })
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

// ── 报告批次账本（report_delivery，Python 采集端写入）────────────────────
// 与上面的榜单查询同源同约束：采集器是唯一写方，这里只读。三张账表由
// 采集端 create_batch 一次性固化（INSERT OR IGNORE），此后不再改变，
// 所以读取侧不需要考虑部分写入之外的一致性窗口；表不存在（旧库未升级）
// 时按「无批次」处理，不让一个未升级的库拖垮只读工具。

/** 批次摘要（采集端 summary_json 的容错解析结果；字段缺失时回落零值）。 */
export interface ReportBatchSummary {
  /** 固化时待送达事件数。 */
  eventCount: number
  /** 一级类目 → 异动条数。 */
  l1Counts: Record<string, number>
  /** 采集成功的二级类目数。 */
  categoriesCollected: number
  /** 采集失败/异常的类目数。 */
  failedCount: number
  /** 首次基线的类目数。 */
  baselineCount: number
  /** 无异动的类目数。 */
  noEventCount: number
  /** 批次是否合并了午夜/上轮积压（含非当前轮次的事件）。 */
  includesBacklog: boolean
  /** 批次所属线路的 `scope_key` 前缀（报告页榜单查询按此限定范围）。 */
  scopePrefix: string
}

/** 一个固化的报告批次（report_delivery 主表行 + 解析后的摘要）。 */
export interface ReportBatch {
  /** 批次 ID：sha256(lane|run_id|排序事件ID) 截断，采集端计算。 */
  batchId: string
  /** 线路：`main`（大盘）| `acc`（服配）。 */
  lane: string
  /** 批次固化时的当前轮次。 */
  runId: string
  /** 批次固化的北京时间 ISO 串。 */
  beijingTime: string
  /** 批次包含的事件数（与 summary.eventCount 同源，取自主表列）。 */
  eventCount: number
  /** 摘要统计。 */
  summary: ReportBatchSummary
  /** DSH 发布状态：pending | published | failed。 */
  dshStatus: string
  /** 已发布的报告 ID（未发布为空串）。 */
  dshReportId: string
  /** 已发布的 Session ID（未发布为空串）。 */
  dshSessionId: string
  /** 已发布的完整报告深链接（未发布为空串）。 */
  dshUrl: string
  /** 企微送达状态：pending | sent | failed | unknown。 */
  wecomStatus: string
}

/** 容错地把 unknown 取成非负整数（字符串数字也接受），缺省 0。 */
function countOf(value: unknown): number {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0
}

/** 解析采集端写入的 summary_json；坏 JSON 与缺字段都回落到零值摘要。 */
function readBatchSummary(raw: unknown): ReportBatchSummary {
  const zero: ReportBatchSummary = {
    eventCount: 0, l1Counts: {}, categoriesCollected: 0,
    failedCount: 0, baselineCount: 0, noEventCount: 0, includesBacklog: false,
    scopePrefix: '',
  }
  const text = textOf(raw)
  if (text === '') return zero
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return zero
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return zero
  const record = parsed as Record<string, unknown>
  const l1Counts: Record<string, number> = {}
  if (typeof record.l1_counts === 'object' && record.l1_counts !== null && !Array.isArray(record.l1_counts)) {
    for (const [name, count] of Object.entries(record.l1_counts as Record<string, unknown>)) {
      l1Counts[name] = countOf(count)
    }
  }
  return {
    eventCount: countOf(record.event_count),
    l1Counts,
    categoriesCollected: countOf(record.categories_collected),
    failedCount: countOf(record.failed_count),
    baselineCount: countOf(record.baseline_count),
    noEventCount: countOf(record.no_event_count),
    includesBacklog: record.includes_backlog === true,
    scopePrefix: typeof record.scope_prefix === 'string' ? record.scope_prefix : '',
  }
}

/** 批次账表是否存在于这个库（旧库未升级时所有批次查询按「无批次」回答）。 */
function hasReportDeliveryTables(db: DatabaseSync): boolean {
  const row = db.prepare(
    "SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'report_delivery'",
  ).get() as Record<string, unknown>
  return Number(row.n) > 0
}

/**
 * Read one frozen report batch by id.
 * @param db - open read-only connection.
 * @param batchId - collector-computed batch digest.
 * @returns the batch, or undefined when the id names none (or the ledger
 * tables do not exist yet on this database).
 */
export function getReportBatch(db: DatabaseSync, batchId: string): ReportBatch | undefined {
  if (!hasReportDeliveryTables(db)) return undefined
  const row = db.prepare(
    'SELECT batch_id, lane, run_id, beijing_time, event_count, summary_json,'
    + ' dsh_status, dsh_report_id, dsh_session_id, dsh_url, wecom_status'
    + ' FROM report_delivery WHERE batch_id = ?',
  ).get(batchId) as Record<string, unknown> | undefined
  if (row === undefined) return undefined
  return {
    batchId: textOf(row.batch_id),
    lane: textOf(row.lane),
    runId: textOf(row.run_id),
    beijingTime: textOf(row.beijing_time),
    eventCount: countOf(row.event_count),
    summary: readBatchSummary(row.summary_json),
    dshStatus: textOf(row.dsh_status),
    dshReportId: textOf(row.dsh_report_id),
    dshSessionId: textOf(row.dsh_session_id),
    dshUrl: textOf(row.dsh_url),
    wecomStatus: textOf(row.wecom_status),
  }
}

/**
 * Read the collection rounds one batch covers, ascending. Multiple rounds mean
 * the batch merged a midnight backlog into the morning window.
 * @param db - open read-only connection.
 * @param batchId - collector-computed batch digest.
 * @returns the frozen `run_id` list; empty when the ledger tables are absent.
 */
export function getReportBatchRunIds(db: DatabaseSync, batchId: string): string[] {
  if (!hasReportDeliveryTables(db)) return []
  const rows = db.prepare(
    'SELECT run_id FROM report_delivery_run WHERE batch_id = ? ORDER BY run_id ASC',
  ).all(batchId) as Array<Record<string, unknown>>
  return rows.map(row => textOf(row.run_id))
}

/**
 * Read the exact event ids one batch froze, ascending. The full rows stay in
 * `compass.db`; consumers join them through `report_delivery_event` rather
 * than copying product rows into Session logs.
 * @param db - open read-only connection.
 * @param batchId - collector-computed batch digest.
 * @returns the frozen `ranking_event.id` list; empty when the ledger tables are absent.
 */
export function getReportBatchEventIds(db: DatabaseSync, batchId: string): number[] {
  if (!hasReportDeliveryTables(db)) return []
  const rows = db.prepare(
    'SELECT event_id FROM report_delivery_event WHERE batch_id = ? ORDER BY event_id ASC',
  ).all(batchId) as Array<Record<string, unknown>>
  return rows.map(row => countOf(row.event_id))
}

// ── 报告页数据查询（异动明细 / 榜单快照）────────────────────────────
// 消费者是 luopan-report 插件的浏览器数据接口：批次在采集端冻结后不再改变，
// 所以分页用稳定的确定排序 + offset 即可，不需要游标对并发写入的防护。

/** 异动明细查询：批次冻结事件 + 轮次/类型/类目/搜索筛选 + 排序 + offset 分页。 */
export interface ReportEventQuery {
  /** Optional authorized prefix, applied before pagination and counting. */
  scopePrefix?: string
  /** 批次 ID（经 report_delivery_event 关联冻结事件）。 */
  batchId: string
  /** 只看批次内某一轮（多轮合并批次用）。 */
  runId?: string
  /** 精确 scope_key（只看某个榜）。 */
  scopeKey?: string
  /** 精确事件类型。 */
  eventType?: string
  /** 类目子串（匹配四级类目名列）。 */
  category?: string
  /** 商品标题子串。 */
  search?: string
  /** `delta` 涨幅降序（默认，新进榜在后）；`rank` 当前名次升序。 */
  sort: 'delta' | 'rank'
  /** 跳过的行数（确定排序下的稳定 offset）。 */
  offset: number
  /** 返回行数上限。 */
  limit: number
}

/** Render the shared frozen-event selection for one report page query. */
function reportEventClause(query: ReportEventQuery): Clause {
  const conditions = ['de.batch_id = ?']
  const params: Array<string | number> = [query.batchId]
  if (query.scopePrefix !== undefined) {
    conditions.push("e.scope_key LIKE ? ESCAPE '\\'")
    params.push(`${escapeLike(query.scopePrefix)}%`)
  }
  if (query.runId !== undefined) {
    conditions.push('e.run_id = ?')
    params.push(query.runId)
  }
  if (query.scopeKey !== undefined) {
    conditions.push('e.scope_key = ?')
    params.push(query.scopeKey)
  }
  if (query.eventType !== undefined) {
    conditions.push('e.event_type = ?')
    params.push(query.eventType)
  }
  if (query.category !== undefined) {
    conditions.push(
      "(e.industry_name LIKE ? ESCAPE '\\' OR e.category_name LIKE ? ESCAPE '\\'"
      + " OR e.category_l3_name LIKE ? ESCAPE '\\' OR e.leaf_category_name LIKE ? ESCAPE '\\')",
    )
    const pattern = `%${escapeLike(query.category)}%`
    params.push(pattern, pattern, pattern, pattern)
  }
  if (query.search !== undefined) {
    conditions.push("e.product_title LIKE ? ESCAPE '\\'")
    params.push(`%${escapeLike(query.search)}%`)
  }
  return { sql: conditions.join(' AND '), params }
}

/**
 * One frozen event row of the report UI: the event plus the round it was
 * recorded in, so a pick from a multi-round batch keeps its own baseline round.
 */
export interface LuopanReportEvent extends LuopanEvent {
  /** Collection round the event belongs to. */
  runId: string
}

/** 异动明细的确定排序：分页稳定性的前提。 */
function reportEventOrder(sort: ReportEventQuery['sort']): string {
  return sort === 'rank'
    ? 'ORDER BY rank_current IS NULL, rank_current ASC, e.id ASC'
    : 'ORDER BY rank_delta IS NULL, rank_delta DESC, e.id ASC'
}

/**
 * Read one page of a batch's frozen ranking events for the report UI.
 * @param db - open read-only connection.
 * @param query - batch, filters, sort, and page window.
 * @returns the page rows in the requested deterministic order.
 */
export function listReportBatchEvents(db: DatabaseSync, query: ReportEventQuery): LuopanReportEvent[] {
  if (!hasReportDeliveryTables(db)) return []
  const clause = reportEventClause(query)
  const rows = db.prepare(
    'SELECT e.* FROM ranking_event e JOIN report_delivery_event de ON de.event_id = e.id'
    + ` WHERE ${clause.sql} ${reportEventOrder(query.sort)} LIMIT ? OFFSET ?`,
  ).all(...clause.params, query.limit, query.offset) as Array<Record<string, unknown>>
  return rows.map(row => ({ ...readEvent(row), runId: textOf(row.run_id) }))
}

/**
 * Count the frozen events one report page query matches, for the pager total.
 * @param db - open read-only connection.
 * @param query - batch and filters (page window ignored).
 * @returns the full match count.
 */
export function countReportBatchEvents(db: DatabaseSync, query: ReportEventQuery): number {
  if (!hasReportDeliveryTables(db)) return 0
  const clause = reportEventClause(query)
  const row = db.prepare(
    'SELECT count(*) AS total FROM ranking_event e JOIN report_delivery_event de ON de.event_id = e.id'
    + ` WHERE ${clause.sql}`,
  ).get(...clause.params) as Record<string, unknown>
  return Number(row.total)
}

/**
 * Count a batch's frozen events per board, for the report UI's board chips.
 * @param db - open read-only connection.
 * @param query - batch and the lane's authorized scope prefix.
 * @returns scope key → event count, boards without events omitted.
 */
export function countReportBatchEventsByScope(
  db: DatabaseSync,
  query: { batchId: string; scopePrefix: string },
): Record<string, number> {
  if (!hasReportDeliveryTables(db)) return {}
  const clause = reportEventClause({ ...query, sort: 'delta', offset: 0, limit: 0 })
  const rows = db.prepare(
    'SELECT e.scope_key AS scope_key, count(*) AS total FROM ranking_event e JOIN report_delivery_event de ON de.event_id = e.id'
    + ` WHERE ${clause.sql} GROUP BY e.scope_key ORDER BY e.scope_key`,
  ).all(...clause.params) as Array<Record<string, unknown>>
  return Object.fromEntries(rows.map(row => [textOf(row.scope_key), Number(row.total)]))
}

/** 榜单快照查询：一轮快照的扁平行 + scope/类目/搜索筛选 + offset 分页。 */
export interface ReportBoardQuery {
  /** 快照轮次（多轮合并批次由调用方先选定一轮）。 */
  runId: string
  /** scope_key 前缀（批次所属线路的范围）。 */
  scopePrefix: string
  /** 精确 scope_key（只看某个榜）。 */
  scopeKey?: string
  /** 类目子串（匹配 scope_key 与四级类目名列）。 */
  category?: string
  /** 商品标题子串。 */
  search?: string
  /** 跳过的行数。 */
  offset: number
  /** 返回行数上限。 */
  limit: number
}

/** Render the shared flat-board selection for one report page query. */
function reportBoardClause(query: ReportBoardQuery): Clause {
  const conditions = ['run_id = ?', RANKED_ONLY]
  const params: Array<string | number> = [query.runId]
  if (query.scopeKey !== undefined) {
    conditions.push('scope_key = ?')
    params.push(query.scopeKey)
  } else {
    conditions.push("scope_key LIKE ? ESCAPE '\\'")
    params.push(`${escapeLike(query.scopePrefix)}%`)
  }
  if (query.category !== undefined) {
    conditions.push(
      "(scope_key LIKE ? ESCAPE '\\' OR industry_name LIKE ? ESCAPE '\\'"
      + " OR category_name LIKE ? ESCAPE '\\' OR category_l3_name LIKE ? ESCAPE '\\'"
      + " OR leaf_category_name LIKE ? ESCAPE '\\')",
    )
    const pattern = `%${escapeLike(query.category)}%`
    params.push(pattern, pattern, pattern, pattern, pattern)
  }
  if (query.search !== undefined) {
    conditions.push("product_title LIKE ? ESCAPE '\\'")
    params.push(`%${escapeLike(query.search)}%`)
  }
  return { sql: conditions.join(' AND '), params }
}

/**
 * Read one page of one round's board rows for the report UI, previous-round
 * ranks annotated per board. Pagination is a flat `(scope_key, rank)` window;
 * the previous-rank join is paid per page, not per board.
 * @param db - open read-only connection.
 * @param query - round, scope selection, filters, and page window.
 * @returns the page rows in `(scope_key, rank)` order.
 */
export function listReportBoardRows(db: DatabaseSync, query: ReportBoardQuery): LuopanBoardRow[] {
  const clause = reportBoardClause(query)
  const rows = db.prepare(
    `SELECT ${BOARD_COLUMNS} FROM products_snapshot WHERE ${clause.sql}`
    + ' ORDER BY scope_key, rank LIMIT ? OFFSET ?',
  ).all(...clause.params, query.limit, query.offset) as Array<Record<string, unknown>>
  const byScope = new Map<string, LuopanBoardSlice>()
  for (const row of rows) {
    const scopeKey = textOf(row.scope_key)
    let slice = byScope.get(scopeKey)
    if (slice === undefined) {
      slice = { scopeKey, size: 0, maxRank: 0, rows: [] }
      byScope.set(scopeKey, slice)
    }
    slice.rows.push(readBoardRow(row))
  }
  return annotateAdjacentRanks(db, query.runId, [...byScope.values()]).flatMap(slice => slice.rows)
}

/**
 * Count the board rows one report page query matches, for the pager total.
 * @param db - open read-only connection.
 * @param query - round, scope selection, and filters (page window ignored).
 * @returns the full match count.
 */
export function countReportBoardRows(db: DatabaseSync, query: ReportBoardQuery): number {
  const clause = reportBoardClause(query)
  const row = db.prepare(
    `SELECT count(*) AS total FROM products_snapshot WHERE ${clause.sql}`,
  ).get(...clause.params) as Record<string, unknown>
  return Number(row.total)
}

/** Coordinates locating one product among a report batch's board snapshots. */
export interface ReportBoardProductQuery {
  /** The batch's frozen rounds. */
  runIds: readonly string[]
  /** `scope_key` prefix of the batch's lane. */
  scopePrefix: string
  /** Exact Douyin product id. */
  productId: string
}

/** One product's board row inside a report batch, with the round it was read from. */
export interface LuopanReportBoardHit extends LuopanBoardRow {
  /** Snapshot round the row belongs to. */
  runId: string
}

/**
 * Find a product inside a report batch's board snapshots: the newest batch
 * round that ranked it under the lane scope, and its best rank in that round.
 * The row carries no previous-round annotation.
 * @param db - open read-only connection.
 * @param query - the batch's frozen rounds, lane scope prefix, and exact product id.
 * @returns the row with its round, or undefined when no batch round ranked the product.
 */
export function findReportBoardRow(db: DatabaseSync, query: ReportBoardProductQuery): LuopanReportBoardHit | undefined {
  if (query.runIds.length === 0) return undefined
  const runPlaceholders = query.runIds.map(() => '?').join(', ')
  const row = db.prepare(
    `SELECT run_id, ${BOARD_COLUMNS} FROM products_snapshot`
    + ` WHERE run_id IN (${runPlaceholders}) AND ${RANKED_ONLY}`
    + " AND scope_key LIKE ? ESCAPE '\\' AND product_id = ?"
    + ' ORDER BY run_id DESC, rank LIMIT 1',
  ).get(...query.runIds, `${escapeLike(query.scopePrefix)}%`, query.productId) as Record<string, unknown> | undefined
  if (row === undefined) return undefined
  return { ...readBoardRow(row), runId: textOf(row.run_id) }
}

/**
 * List the boards (distinct `scope_key`) a set of rounds captured under any of
 * the given scope prefixes, for the report UI's board selector.
 * @param db - open read-only connection.
 * @param runIds - the batch's frozen rounds.
 * @param scopePrefixes - lane scope prefixes; a row matching any qualifies.
 * @returns distinct scope keys in ascending order.
 */
export function listReportBoardScopes(
  db: DatabaseSync,
  runIds: readonly string[],
  scopePrefixes: readonly string[],
): string[] {
  if (runIds.length === 0 || scopePrefixes.length === 0) return []
  const runPlaceholders = runIds.map(() => '?').join(', ')
  const prefixClause = scopePrefixes.map(() => "scope_key LIKE ? ESCAPE '\\'").join(' OR ')
  const rows = db.prepare(
    'SELECT DISTINCT scope_key FROM products_snapshot'
    + ` WHERE run_id IN (${runPlaceholders}) AND ${RANKED_ONLY} AND (${prefixClause})`
    + ' ORDER BY scope_key',
  ).all(...runIds, ...scopePrefixes.map(prefix => `${escapeLike(prefix)}%`)) as Array<Record<string, unknown>>
  return rows.map(row => textOf(row.scope_key))
}

// ── 报告推品与测款大盘复核（只读查询，零 DDL/DML）────────────────────

/** Recommendation signal tags; consumers switch exhaustively over this union. */
export const RECOMMENDATION_SIGNALS = ['steady_climber', 'surging_dark_horse', 'high_new_entry'] as const

/** One recommendation signal from {@link RECOMMENDATION_SIGNALS}. */
export type LuopanRecommendationSignal = typeof RECOMMENDATION_SIGNALS[number]

/** Upfront risk and verification cautions attached to a recommended product. */
export const RECOMMENDATION_CAUTIONS = [
  'single_round_spike',
  'new_entry_unverified',
  'flagship_shop',
  'low_price_margin',
  'high_price_ticket',
] as const

/** One caution code from {@link RECOMMENDATION_CAUTIONS}. */
export type LuopanRecommendationCaution = typeof RECOMMENDATION_CAUTIONS[number]

/** Live board comparison outcomes against the newest `products_snapshot` round. */
export const BOARD_CHECK_STATES = ['on_board', 'dropped', 'same_round'] as const

/** One live board state from {@link BOARD_CHECK_STATES}. */
export type LuopanBoardCheckState = typeof BOARD_CHECK_STATES[number]

/** One rank observation along a recommended product's recent board trajectory. */
export interface LuopanTrajectoryPoint {
  /** Snapshot or event round identifier. */
  runId: string
  /** `runId` rendered as Beijing-time `YYYY-MM-DD HH:MM`. */
  label: string
  /** Rank on the board in that round; 1 is best. */
  rank: number
}

/** Objective product facts and base score extracted from `compass.db` for a report batch. */
export interface LuopanRecommendationCandidate {
  /** Douyin product id. */
  productId: string
  /** Board key where this candidate achieved its selected rank. */
  scopeKey: string
  /** Round identifier of the candidate's current observation. */
  runId: string
  /** Product title. */
  title: string
  /** Shop name; empty when the board did not expose one. */
  shop: string
  /** Product detail URL; empty when absent. */
  url: string
  /** Main product image URL; empty when absent. */
  image: string
  /** Price or price range text. */
  price: string
  /** Masked payment-amount band. */
  payAmount: string
  /** Masked click-count band when available from snapshot rows. */
  clicks: string
  /** Masked product-card order band when available from snapshot rows. */
  cardOrderCount: string
  /** Leaf category name. */
  leafCategory: string
  /** Second-level category name. */
  category: string
  /** First-level industry name. */
  industry: string
  /** Current rank on `scopeKey`; 1 is best. */
  rankCurrent: number
  /** Previous round rank on `scopeKey`, when known. */
  rankPrevious?: number
  /** `rankPrevious - rankCurrent`; positive means climb. */
  rankDelta?: number
  /** Chronological recent `(runId, label, rank)` points up to the batch's newest round. */
  recentRanks: LuopanTrajectoryPoint[]
  /** Recent consecutive board rounds ending at the candidate's current round. */
  consecutiveRounds: number
  /** Primary selection signal. */
  signal: LuopanRecommendationSignal
  /** Objective upfront verification cautions derived from rank history, shop, and price. */
  cautions: LuopanRecommendationCaution[]
  /** Deterministic pre-preference score combining rank, consistency, momentum, and payment band. */
  baseScore: number
}

/** Explicit parameters for {@link selectReportRecommendations}. */
export interface ReportRecommendationQuery {
  /** Frozen collector batch id. */
  batchId: string
  /** Frozen round ids belonging to the batch. */
  runIds: readonly string[]
  /** Authorized `scope_key` prefix of the report's lane. */
  scopePrefix: string
  /** Maximum recent snapshot rounds inspected for multi-round trajectory. */
  historyRounds: number
  /** Single-round rank climb threshold classifying a surging dark horse. */
  surgeDeltaThreshold: number
  /** Price ceiling (CNY) at or below which `low_price_margin` is raised. */
  lowPriceCeiling: number
  /** Price floor (CNY) at or above which `high_price_ticket` is raised. */
  highPriceFloor: number
  /** Price ceiling (CNY) at or below which ultra-low-price items lose score. */
  ultraLowPriceMax: number
}

/** One picked candidate coordinate handed to {@link lookupProductBoardStatuses}. */
export interface BoardStatusItem {
  /** Douyin product id. */
  productId: string
  /** Exact board key where the candidate was picked. */
  scopeKey: string
  /** Round id recorded when the candidate was picked, when present. */
  pickRunId?: string
  /** Epoch milliseconds of the pick, used when `pickRunId` is absent (legacy records). */
  pickedAt?: number
  /** Source report Beijing date `YYYY-MM-DD`, used when neither `pickRunId` nor `pickedAt` is present. */
  pickDate?: string
  /** Rank recorded when the candidate was picked, when present. */
  pickRank?: number
}

/** Result of comparing one picked product against the newest snapshot of its board. */
export interface LuopanBoardStatusCheck {
  /** Douyin product id. */
  productId: string
  /** Board key checked. */
  scopeKey: string
  /** Whether a newer round still holds the product, dropped it, or has not arrived yet. */
  state: LuopanBoardCheckState
  /** Newest snapshot round id of that board, when any snapshot exists. */
  latestRunId?: string
  /** `latestRunId` rendered as Beijing-time `YYYY-MM-DD HH:MM`. */
  latestLabel?: string
  /** Rank on `latestRunId` when the product is present on that board snapshot. */
  latestRank?: number
  /** `pickRank - latestRank` when both ranks exist; positive means climbed since pick. */
  rankDeltaFromPick?: number
}

const JUNK_TITLE_RE = /专拍|补差价|定金|福袋|邮费|运费|链接勿拍|勿拍|测试链接|赠品/u
const FLAGSHIP_SHOP_RE = /旗舰|官方|专卖|自营|专营/u
/** One-round climb at or above which a short-lived dark horse also carries `single_round_spike`. */
const SINGLE_ROUND_SPIKE_DELTA = 80

/** Read column names of a collector table without failing when the table is absent or minimal. */
function tableColumns(db: DatabaseSync, table: 'products_snapshot' | 'ranking_event'): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<Record<string, unknown>>
  return new Set(rows.map(row => textOf(row.name)))
}

function isJunkTitle(title: string): boolean {
  const trimmed = title.trim()
  return trimmed === '' || JUNK_TITLE_RE.test(trimmed)
}

function parsePriceBounds(priceText: string): { min: number; max: number } | undefined {
  const values = [...priceText.matchAll(/\d+(?:\.\d+)?/g)]
    .map(match => Number(match[0]))
    .filter(value => value > 0)
  if (values.length === 0) return undefined
  return { min: Math.min(...values), max: Math.max(...values) }
}

/** Lower bound of a masked band, honoring a `万`/`w` unit suffix (e.g. `1万~2.5万` → 10000). */
function parseBandLower(band: string): number {
  const match = /(\d+(?:\.\d+)?)\s*(万|[wW])?/u.exec(band)
  if (match === null) return 0
  const value = Number(match[1])
  return match[2] === undefined ? value : value * 10_000
}

interface CandidateSeed {
  productId: string
  scopeKey: string
  runId: string
  title: string
  shop: string
  url: string
  image: string
  price: string
  payAmount: string
  clicks: string
  cardOrderCount: string
  leafCategory: string
  category: string
  industry: string
  rankCurrent: number
  rankPrevious?: number
  rankDelta?: number
}

interface SnapshotObservation {
  runId: string
  scopeKey: string
  rank: number
  title: string
  shop: string
  url: string
  image: string
  priceRange: string
  payAmount: string
  clicks: string
  cardOrderCount: string
  leafCategory: string
  category: string
  industry: string
}

interface BoardRunTrack {
  runs: string[]
  prev?: string
  latest: string
}

interface ObservationTrack {
  board: BoardRunTrack
  first: SnapshotObservation
  prev?: SnapshotObservation
  latest: SnapshotObservation
  all: SnapshotObservation[]
}

function countConsecutiveBoardRounds(
  capturedRuns: readonly string[],
  observedRunIds: ReadonlySet<string>,
  throughRunId: string,
): number {
  const endIndex = capturedRuns.lastIndexOf(throughRunId)
  let count = 0
  for (const runId of capturedRuns.slice(0, endIndex + 1).reverse()) {
    if (!observedRunIds.has(runId)) break
    count++
  }
  return Math.max(1, count)
}

function classifySignal(
  consecutiveRounds: number,
  rankCurrent: number,
  delta: number,
  firstRank: number,
  surgeDeltaThreshold: number,
): LuopanRecommendationSignal {
  if (consecutiveRounds >= 3 && firstRank > rankCurrent && delta >= 0) {
    return 'steady_climber'
  }
  if (delta >= surgeDeltaThreshold) return 'surging_dark_horse'
  if (consecutiveRounds >= 2 && delta > 0) return 'steady_climber'
  return 'high_new_entry'
}

function collectCautions(
  signal: LuopanRecommendationSignal,
  consecutiveRounds: number,
  delta: number,
  shop: string,
  price: string,
  lowPriceCeiling: number,
  highPriceFloor: number,
): LuopanRecommendationCaution[] {
  const cautions: LuopanRecommendationCaution[] = []
  if (signal === 'surging_dark_horse' && consecutiveRounds <= 2 && delta >= SINGLE_ROUND_SPIKE_DELTA) {
    cautions.push('single_round_spike')
  }
  if (consecutiveRounds <= 1) cautions.push('new_entry_unverified')
  if (FLAGSHIP_SHOP_RE.test(shop)) cautions.push('flagship_shop')
  const bounds = parsePriceBounds(price)
  if (bounds !== undefined && bounds.max <= lowPriceCeiling) cautions.push('low_price_margin')
  else if (bounds !== undefined && bounds.min >= highPriceFloor) cautions.push('high_price_ticket')
  return cautions
}

function scoreCandidate(
  rankCurrent: number,
  consecutiveRounds: number,
  allStepsClimbed: boolean,
  trajectoryLength: number,
  signal: LuopanRecommendationSignal,
  delta: number,
  payAmount: string,
  price: string,
  ultraLowPriceMax: number,
): number {
  const rankScore = Math.max(0, 45 * (1 - (rankCurrent - 1) / 200))
  const streakBonus = allStepsClimbed && trajectoryLength >= 3 ? 5 : 0
  const consistencyScore = Math.min(25, (consecutiveRounds - 1) * 10 + streakBonus)
  const momentumScore = signal === 'high_new_entry'
    ? (rankCurrent <= 30 ? 16 : rankCurrent <= 80 ? 11 : 5)
    : Math.min(20, Math.max(0, delta) * 0.12)
  const payLow = parseBandLower(payAmount)
  const payScore = payLow >= 5000 ? 10 : payLow >= 2500 ? 8 : payLow >= 1000 ? 6 : payLow >= 500 ? 4 : payLow > 0 ? 2 : 0
  const bounds = parsePriceBounds(price)
  const ultraLowPenalty = bounds !== undefined && bounds.max <= ultraLowPriceMax ? 12 : 0
  return Math.round((rankScore + consistencyScore + momentumScore + payScore - ultraLowPenalty) * 10) / 10
}

function readFrozenCandidateSeeds(
  db: DatabaseSync,
  batchId: string,
  scopePattern: string,
): Map<string, CandidateSeed> {
  const seeds = new Map<string, CandidateSeed>()
  if (!tableColumns(db, 'ranking_event').has('product_id')) return seeds
  const rows = db.prepare(
    'SELECT e.run_id, e.scope_key, e.event_type, e.product_id, e.product_title, e.shop_info, e.product_url,'
    + ' e.rank_current, e.rank_previous, e.rank_delta, e.pay_amount, e.price,'
    + ' e.leaf_category_name, e.category_name, e.industry_name, e.image'
    + ' FROM ranking_event e JOIN report_delivery_event de ON de.event_id = e.id'
    + " WHERE de.batch_id = ? AND e.scope_key LIKE ? ESCAPE '\\'"
    + ' ORDER BY e.run_id ASC, e.id ASC',
  ).all(batchId, scopePattern) as Array<Record<string, unknown>>
  for (const row of rows) {
    const productId = textOf(row.product_id)
    const title = textOf(row.product_title)
    const eventType = textOf(row.event_type)
    const rankCurrent = intOf(row.rank_current)
    if (productId === '' || isJunkTitle(title) || eventType.startsWith('RANK_DOWN') || rankCurrent === undefined) {
      continue
    }
    const runId = textOf(row.run_id)
    const existing = seeds.get(productId)
    if (existing !== undefined && (existing.runId > runId || (existing.runId === runId && existing.rankCurrent <= rankCurrent))) {
      continue
    }
    const rankPrevious = intOf(row.rank_previous)
    const rankDelta = intOf(row.rank_delta)
    seeds.set(productId, {
      productId,
      scopeKey: textOf(row.scope_key),
      runId,
      title,
      shop: textOf(row.shop_info),
      url: textOf(row.product_url),
      image: textOf(row.image),
      price: textOf(row.price),
      payAmount: textOf(row.pay_amount),
      clicks: '',
      cardOrderCount: '',
      leafCategory: textOf(row.leaf_category_name),
      category: textOf(row.category_name),
      industry: textOf(row.industry_name),
      rankCurrent,
      ...rankPrevious === undefined ? {} : { rankPrevious },
      ...rankDelta === undefined ? {} : { rankDelta },
    })
  }
  return seeds
}

function mergeLatestObservation(existing: CandidateSeed, obs: SnapshotObservation, prevObs: SnapshotObservation | undefined): void {
  existing.runId = obs.runId
  existing.rankCurrent = obs.rank
  if (obs.priceRange !== '' && existing.price === '') existing.price = obs.priceRange
  if (obs.payAmount !== '') existing.payAmount = obs.payAmount
  existing.clicks = obs.clicks
  existing.cardOrderCount = obs.cardOrderCount
  if (obs.image !== '') existing.image = obs.image
  if (obs.url !== '') existing.url = obs.url
  if (obs.shop !== '') existing.shop = obs.shop
  if (prevObs !== undefined) {
    existing.rankPrevious = prevObs.rank
    existing.rankDelta = prevObs.rank - obs.rank
  }
}

/**
 * Extract, enrich, and deterministically score candidate products for one published report batch.
 *
 * Combines the batch's frozen ranking events with up to `historyRounds` recent
 * `products_snapshot` rounds (ending at the batch's newest round) so candidates
 * carry multi-round rank trajectories, consecutive-round counts, signal labels,
 * and upfront verification cautions. Obvious non-merchandise link titles and
 * backlog items that already dropped off their board by the batch's newest
 * snapshot round are excluded.
 * @param db - open read-only connection.
 * @param query - batch coordinates, authorized scope prefix, and scoring thresholds.
 * @returns scored candidates ordered by `baseScore` descending, then best rank, then product id.
 */
export function selectReportRecommendations(
  db: DatabaseSync,
  query: ReportRecommendationQuery,
): LuopanRecommendationCandidate[] {
  if (!hasReportDeliveryTables(db) || query.scopePrefix === '') return []
  const latestBatchRun = query.runIds.length > 0
    ? [...query.runIds].sort().at(-1)
    : getReportBatch(db, query.batchId)?.runId
  if (latestBatchRun === undefined || latestBatchRun === '') return []

  const scopePattern = `${escapeLike(query.scopePrefix)}%`
  const seeds = readFrozenCandidateSeeds(db, query.batchId, scopePattern)
  const boardRuns = new Map<string, BoardRunTrack>()
  const historyByScopeProduct = new Map<string, ObservationTrack>()

  if (tableColumns(db, 'products_snapshot').has('product_id')) {
    // The window is per board: boards captured in staggered rounds would otherwise
    // see only a round or two of a lane-wide window and lose their trajectory.
    const recentPairs = db.prepare(
      'SELECT scope_key, run_id FROM ('
      + ' SELECT scope_key, run_id, ROW_NUMBER() OVER (PARTITION BY scope_key ORDER BY run_id DESC) AS recency'
      + " FROM (SELECT DISTINCT scope_key, run_id FROM products_snapshot WHERE scope_key LIKE ? ESCAPE '\\'"
      + ` AND run_id <= ? AND ${RANKED_ONLY})`
      + ') WHERE recency <= ?',
    ).all(scopePattern, latestBatchRun, Math.max(1, query.historyRounds)) as Array<Record<string, unknown>>
    const recentBoardRounds = new Set(recentPairs.map(row => `${textOf(row.scope_key)}\0${textOf(row.run_id)}`))
    const recentRunIds = [...new Set(recentPairs.map(row => textOf(row.run_id)))].sort()

    if (recentRunIds.length > 0) {
      const placeholders = recentRunIds.map(() => '?').join(', ')
      const snapshotRows = db.prepare(
        `SELECT run_id, ${BOARD_COLUMNS} FROM products_snapshot`
        + ` WHERE run_id IN (${placeholders}) AND scope_key LIKE ? ESCAPE '\\' AND ${RANKED_ONLY}`
        + ' ORDER BY run_id ASC, scope_key ASC, rank ASC',
      ).all(...recentRunIds, scopePattern) as Array<Record<string, unknown>>

      for (const row of snapshotRows) {
        const productId = textOf(row.product_id)
        if (productId === '') continue
        const runId = textOf(row.run_id)
        const scopeKey = textOf(row.scope_key)
        if (!recentBoardRounds.has(`${scopeKey}\0${runId}`)) continue
        let board = boardRuns.get(scopeKey)
        if (board === undefined) {
          board = { runs: [runId], latest: runId }
          boardRuns.set(scopeKey, board)
        } else if (board.latest !== runId) {
          board.prev = board.latest
          board.latest = runId
          board.runs.push(runId)
        }
        const obs: SnapshotObservation = {
          runId,
          scopeKey,
          rank: Number(row.rank),
          title: textOf(row.product_title),
          shop: textOf(row.shop_info),
          url: textOf(row.product_url),
          image: textOf(row.image),
          priceRange: textOf(row.price_range),
          payAmount: textOf(row.pay_amount),
          clicks: textOf(row.clicks),
          cardOrderCount: textOf(row.card_order_count),
          leafCategory: textOf(row.leaf_category_name),
          category: textOf(row.category_name),
          industry: textOf(row.industry_name),
        }
        const trackKey = `${scopeKey}\0${productId}`
        const track = historyByScopeProduct.get(trackKey)
        if (track === undefined) {
          historyByScopeProduct.set(trackKey, { board, first: obs, latest: obs, all: [obs] })
        } else {
          track.prev = track.latest
          track.latest = obs
          track.all.push(obs)
        }
      }

      // Discover multi-round steady climbers on each board's newest round even when
      // each individual step was below the collector's 50-rank event threshold.
      for (const [trackKey, track] of historyByScopeProduct) {
        const productId = trackKey.slice(track.latest.scopeKey.length + 1)
        if (track.latest.runId !== track.board.latest) continue
        const existing = seeds.get(productId)
        if (existing !== undefined && existing.scopeKey === track.latest.scopeKey) {
          mergeLatestObservation(existing, track.latest, track.prev)
          continue
        }
        if (existing !== undefined || track.prev === undefined || isJunkTitle(track.latest.title)) continue
        const netClimb = track.first.rank - track.latest.rank
        if (track.prev.runId === track.board.prev && track.prev.rank > track.latest.rank && track.latest.rank <= 100 && netClimb >= 10) {
          seeds.set(productId, {
            productId,
            scopeKey: track.latest.scopeKey,
            runId: track.latest.runId,
            title: track.latest.title,
            shop: track.latest.shop,
            url: track.latest.url,
            image: track.latest.image,
            price: track.latest.priceRange,
            payAmount: track.latest.payAmount,
            clicks: track.latest.clicks,
            cardOrderCount: track.latest.cardOrderCount,
            leafCategory: track.latest.leafCategory,
            category: track.latest.category,
            industry: track.latest.industry,
            rankCurrent: track.latest.rank,
            rankPrevious: track.prev.rank,
            rankDelta: track.prev.rank - track.latest.rank,
          })
        }
      }
    }
  }

  const candidates: LuopanRecommendationCandidate[] = []
  for (const seed of seeds.values()) {
    const board = boardRuns.get(seed.scopeKey)
    const track = historyByScopeProduct.get(`${seed.scopeKey}\0${seed.productId}`)
    // Exclude backlog events whose product already dropped off the board by the batch's latest round.
    if (board !== undefined && board.latest > seed.runId && track?.latest.runId !== board.latest) {
      continue
    }
    const recentRanks: LuopanTrajectoryPoint[] = track !== undefined
      ? track.all.map(obs => ({ runId: obs.runId, label: roundLabel(obs.runId), rank: obs.rank }))
      : [{ runId: seed.runId, label: roundLabel(seed.runId), rank: seed.rankCurrent }]
    const firstPoint = track !== undefined ? track.first.rank : seed.rankCurrent
    const lastRunId = track !== undefined ? track.latest.runId : seed.runId
    const consecutiveRounds = track !== undefined && board !== undefined
      ? countConsecutiveBoardRounds(board.runs, new Set(track.all.map(obs => obs.runId)), lastRunId)
      : (seed.rankPrevious === undefined ? 1 : 2)
    let allStepsClimbed = recentRanks.length >= 2
    let previousRank: number | undefined
    for (const point of recentRanks) {
      if (previousRank !== undefined && point.rank >= previousRank) {
        allStepsClimbed = false
        break
      }
      previousRank = point.rank
    }
    const delta = seed.rankDelta ?? 0
    const signal = classifySignal(consecutiveRounds, seed.rankCurrent, delta, firstPoint, query.surgeDeltaThreshold)
    const cautions = collectCautions(
      signal,
      consecutiveRounds,
      delta,
      seed.shop,
      seed.price,
      query.lowPriceCeiling,
      query.highPriceFloor,
    )
    const baseScore = scoreCandidate(
      seed.rankCurrent,
      consecutiveRounds,
      allStepsClimbed,
      recentRanks.length,
      signal,
      delta,
      seed.payAmount,
      seed.price,
      query.ultraLowPriceMax,
    )
    candidates.push({
      productId: seed.productId,
      scopeKey: seed.scopeKey,
      runId: seed.runId,
      title: seed.title,
      shop: seed.shop,
      url: seed.url,
      image: seed.image,
      price: seed.price,
      payAmount: seed.payAmount,
      clicks: seed.clicks,
      cardOrderCount: seed.cardOrderCount,
      leafCategory: seed.leafCategory,
      category: seed.category,
      industry: seed.industry,
      rankCurrent: seed.rankCurrent,
      ...seed.rankPrevious === undefined ? {} : { rankPrevious: seed.rankPrevious },
      ...seed.rankDelta === undefined ? {} : { rankDelta: seed.rankDelta },
      recentRanks,
      consecutiveRounds,
      signal,
      cautions,
      baseScore,
    })
  }

  return candidates.sort(
    (left, right) => right.baseScore - left.baseScore
      || left.rankCurrent - right.rankCurrent
      || left.productId.localeCompare(right.productId),
  )
}

/**
 * Compare picked candidates against the newest `products_snapshot` round of each board.
 *
 * Uses the `(run_id, scope_key)` index per board so checking dozens of picked
 * products stays sub-millisecond without scanning historical rounds.
 * @param db - open read-only connection.
 * @param items - picked candidates with their board and pick baseline.
 * @param scopePrefix - authorized `scope_key` prefix of the lane.
 * @returns live board check keyed by `productId` for items within `scopePrefix`.
 */
export function lookupProductBoardStatuses(
  db: DatabaseSync,
  items: readonly BoardStatusItem[],
  scopePrefix: string,
): Map<string, LuopanBoardStatusCheck> {
  const results = new Map<string, LuopanBoardStatusCheck>()
  if (items.length === 0 || scopePrefix === '' || !tableColumns(db, 'products_snapshot').has('product_id')) {
    return results
  }
  const byScope = new Map<string, BoardStatusItem[]>()
  for (const item of items) {
    if (item.productId === '' || !item.scopeKey.startsWith(scopePrefix)) continue
    append(byScope, item.scopeKey, item)
  }
  for (const [scopeKey, group] of byScope) {
    const latestRow = db.prepare(
      `SELECT run_id FROM products_snapshot WHERE scope_key = ? AND ${RANKED_ONLY}`
      + ' ORDER BY run_id DESC LIMIT 1',
    ).get(scopeKey) as Record<string, unknown> | undefined
    if (latestRow === undefined) {
      for (const item of group) {
        results.set(item.productId, { productId: item.productId, scopeKey, state: 'same_round' })
      }
      continue
    }
    const latestRun = textOf(latestRow.run_id)
    const latestLabel = roundLabel(latestRun)
    const ids = [...new Set(group.map(item => item.productId))]
    const placeholders = ids.map(() => '?').join(', ')
    const rankRows = db.prepare(
      'SELECT product_id, rank FROM products_snapshot'
      + ` WHERE run_id = ? AND scope_key = ? AND product_id IN (${placeholders}) AND ${RANKED_ONLY}`,
    ).all(latestRun, scopeKey, ...ids) as Array<Record<string, unknown>>
    const ranks = new Map<string, number>()
    for (const row of rankRows) ranks.set(textOf(row.product_id), Number(row.rank))

    for (const item of group) {
      const hasNewerRound = item.pickRunId !== undefined && item.pickRunId !== ''
        ? latestRun > item.pickRunId
        : item.pickedAt !== undefined && !Number.isNaN(roundEpoch(latestRun))
          // A round captured after the pick moment is newer, even on the same day.
          ? roundEpoch(latestRun) > item.pickedAt
          : item.pickDate !== undefined && item.pickDate !== '' && latestLabel.slice(0, 10) > item.pickDate
      const latestRank = ranks.get(item.productId)
      if (latestRank !== undefined) {
        const rankDeltaFromPick = item.pickRank === undefined ? undefined : item.pickRank - latestRank
        results.set(item.productId, {
          productId: item.productId,
          scopeKey,
          state: hasNewerRound ? 'on_board' : 'same_round',
          latestRunId: latestRun,
          latestLabel,
          latestRank,
          ...rankDeltaFromPick === undefined ? {} : { rankDeltaFromPick },
        })
      } else {
        results.set(item.productId, {
          productId: item.productId,
          scopeKey,
          state: hasNewerRound ? 'dropped' : 'same_round',
          latestRunId: latestRun,
          latestLabel,
        })
      }
    }
  }
  return results
}
