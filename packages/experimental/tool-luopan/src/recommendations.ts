/**
 * Score one published report batch into high-potential picks.
 *
 * Reads the frozen `ranking_event` rows of `report_delivery` and the recent
 * `products_snapshot` rounds, and returns rank trajectories, consecutive
 * rounds, and a deterministic base score. Opens nothing and writes nothing:
 * the caller passes a read-only connection to a compass.db copy.
 * @module @deepseek-ai/dsh-experimental-tool-luopan/recommendations
 */

import type { DatabaseSync } from 'node:sqlite'

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1_000

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&')
}

function roundLabel(runId: string): string {
  const parsed = Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/.test(runId) ? runId : `${runId}Z`)
  if (Number.isNaN(parsed)) return runId.slice(0, 16)
  return new Date(parsed + BEIJING_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ')
}

function batchRunId(db: DatabaseSync, batchId: string): string | undefined {
  if (!hasReportDeliveryTables(db)) return undefined
  const row = db.prepare('SELECT run_id FROM report_delivery WHERE batch_id = ?').get(batchId) as Record<string, unknown> | undefined
  const runId = row === undefined ? '' : textOf(row.run_id)
  return runId === '' ? undefined : runId
}

/** Columns the board projection selects. Kept aligned with `db.ts`. */
const BOARD_COLUMNS = 'scope_key, rank, product_id, product_title, shop_info, product_url, image,'
  + ' price_range, pay_amount, clicks, card_order_count,'
  + ' leaf_category_name, category_l3_name, category_name, industry_name'

/** Drop snapshot rows whose rank is not an integer. */
const RANKED_ONLY = "typeof(rank) = 'integer'"

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function intOf(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined
}

function hasReportDeliveryTables(db: DatabaseSync): boolean {
  const row = db.prepare(
    "SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'report_delivery'",
  ).get() as Record<string, unknown>
  return Number(row.n) > 0
}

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
  /** Optional exact board category, the final component of a collector scope key. */
  boardCategory?: string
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

interface BoardFilter {
  sql: string
  params: string[]
}

function readFrozenCandidateSeeds(
  db: DatabaseSync,
  batchId: string,
  boardFilter: BoardFilter,
): Map<string, CandidateSeed> {
  const seeds = new Map<string, CandidateSeed>()
  if (!tableColumns(db, 'ranking_event').has('product_id')) return seeds
  const rows = db.prepare(
    'SELECT e.run_id, e.scope_key, e.event_type, e.product_id, e.product_title, e.shop_info, e.product_url,'
    + ' e.rank_current, e.rank_previous, e.rank_delta, e.pay_amount, e.price,'
    + ' e.leaf_category_name, e.category_name, e.industry_name, e.image'
    + ' FROM ranking_event e JOIN report_delivery_event de ON de.event_id = e.id'
    + ` WHERE de.batch_id = ? AND ${boardFilter.sql}`
    + ' ORDER BY e.run_id ASC, e.id ASC',
  ).all(batchId, ...boardFilter.params) as Array<Record<string, unknown>>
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

/** Product ids frozen into a different batch for one round. Discovery leaves them there. */
function productsFrozenInOtherBatches(db: DatabaseSync, batchId: string, runId: string, boardFilter: BoardFilter): Set<string> {
  if (!tableColumns(db, 'ranking_event').has('product_id')) return new Set()
  const rows = db.prepare(
    'SELECT DISTINCT e.product_id AS product_id'
    + ' FROM ranking_event e JOIN report_delivery_event de ON de.event_id = e.id'
    + ` WHERE de.batch_id != ? AND e.run_id = ? AND ${boardFilter.sql}`,
  ).all(batchId, runId, ...boardFilter.params) as Array<Record<string, unknown>>
  return new Set(rows.map(row => textOf(row.product_id)).filter(id => id !== ''))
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
 * snapshot round are excluded. A product already frozen into another batch
 * for that newest round stays with that batch.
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
    : batchRunId(db, query.batchId)
  if (latestBatchRun === undefined || latestBatchRun === '') return []

  const boardFilter = { sql: "scope_key LIKE ? ESCAPE '\\'", params: [`${escapeLike(query.scopePrefix)}%`] }
  if (query.boardCategory !== undefined) {
    boardFilter.sql += " AND scope_key LIKE ? ESCAPE '\\'"
    boardFilter.params.push(`%${escapeLike(`_${query.boardCategory}`)}`)
  }
  const seeds = readFrozenCandidateSeeds(db, query.batchId, boardFilter)
  const boardRuns = new Map<string, BoardRunTrack>()
  const historyByScopeProduct = new Map<string, ObservationTrack>()

  if (tableColumns(db, 'products_snapshot').has('product_id')) {
    // The window is per board: boards captured in staggered rounds would otherwise
    // see only a round or two of a lane-wide window and lose their trajectory.
    const recentPairs = db.prepare(
      'SELECT scope_key, run_id FROM ('
      + ' SELECT scope_key, run_id, ROW_NUMBER() OVER (PARTITION BY scope_key ORDER BY run_id DESC) AS recency'
      + ` FROM (SELECT DISTINCT scope_key, run_id FROM products_snapshot WHERE ${boardFilter.sql}`
      + ` AND run_id <= ? AND ${RANKED_ONLY})`
      + ') WHERE recency <= ?',
    ).all(...boardFilter.params, latestBatchRun, Math.max(1, query.historyRounds)) as Array<Record<string, unknown>>
    const recentBoardRounds = new Set(recentPairs.map(row => `${textOf(row.scope_key)}\0${textOf(row.run_id)}`))
    const recentRunIds = [...new Set(recentPairs.map(row => textOf(row.run_id)))].sort()

    if (recentRunIds.length > 0) {
      const placeholders = recentRunIds.map(() => '?').join(', ')
      const snapshotRows = db.prepare(
        `SELECT run_id, ${BOARD_COLUMNS} FROM products_snapshot`
        + ` WHERE run_id IN (${placeholders}) AND ${boardFilter.sql} AND ${RANKED_ONLY}`
        + ' ORDER BY run_id ASC, scope_key ASC, rank ASC',
      ).all(...recentRunIds, ...boardFilter.params) as Array<Record<string, unknown>>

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
      // A product frozen into another batch for this round stays with that batch.
      const claimedElsewhere = productsFrozenInOtherBatches(db, query.batchId, latestBatchRun, boardFilter)
      for (const [trackKey, track] of historyByScopeProduct) {
        const productId = trackKey.slice(track.latest.scopeKey.length + 1)
        if (track.latest.runId !== track.board.latest) continue
        const existing = seeds.get(productId)
        if (existing !== undefined && existing.scopeKey === track.latest.scopeKey) {
          mergeLatestObservation(existing, track.latest, track.prev)
          continue
        }
        if (
          existing !== undefined || track.prev === undefined || isJunkTitle(track.latest.title)
          || claimedElsewhere.has(productId)
        ) continue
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
