/**
 * Live rows for one recommendation card: algorithm scores from a read-only
 * compass.db copy, and buyer selections from synced handoffs or a CSV snapshot.
 *
 * Neither reader uses the collector path (`dbPath`). A missing copy or a
 * copy with no published batch is an empty algorithm group, not sample rows.
 * @module @deepseek-ai/dsh-experimental-luopan-report/picks-sources
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import {
  getReportBatchRunIds,
  listPublishedReportBatches,
  selectReportRecommendations,
  type LuopanRecommendationCandidate,
  type ReportRecommendationQuery,
} from '@deepseek-ai/dsh-experimental-tool-luopan/db'
import { readBuyerSnapshot } from './buyer-snapshot.ts'
import { beijingDate } from './daily-session.ts'
import { DeliveryError } from './http-util.ts'
import { productIdOf } from './picks-csv.ts'
import type { PickClimbSignal, PickItemView, PickOrigin, PicksSourceStatus, PickSourceState } from './report-api.ts'

/** First sequence number used for algorithm rows, above any sheet seq. */
const ALGORITHM_SEQ = 10_001

/** Settled scoring thresholds from the recommendation scorer. */
export interface RecommendationTunables {
  limit: number
  historyRounds: number
  surgeDeltaThreshold: number
  lowPriceCeiling: number
  highPriceFloor: number
  ultraLowPriceMax: number
}

/** What the card-data route asks the two live sources for. */
export interface PicksSupplement {
  /**
   * Algorithm rows for the card's day, and buyer rows for its category.
   * @param date - card date `YYYY-MM-DD`.
   * @param category - card category.
   * @param cardSource - the sheet's source tag, so a buyer sheet is not listed twice.
   */
  read(date: string, category: string, cardSource: string): { sources: PicksSourceStatus; items: PickItemView[] }
  /**
   * Fill missing main images from the recommendation copy for buyer and direct delivery rows.
   * @param items - rows already authorized for the card.
   * @returns rows in their original order, with any matched images.
   */
  withProductImages(items: PickItemView[]): PickItemView[]
}

/** Where a configured path or the `$DSH_HOME` fallback points, and whether the operator set it. */
export interface LocatedPath {
  path: string
  explicit: boolean
}

/**
 * Resolve the compass copy used for algorithm scores.
 * An empty configuration uses `$DSH_HOME/compass.db` when `DSH_HOME` is set.
 * It never falls back to the collector database.
 * @param configured - `recommendationDbPath`, empty when unset.
 * @param home - `DSH_HOME`, when the process has one.
 * @returns the path to open, or an empty path when nothing was provided.
 */
export function recommendationCopyPath(configured: string, home: string | undefined): LocatedPath {
  if (configured !== '') return { path: configured, explicit: true }
  if (home === undefined || home === '') return { path: '', explicit: false }
  return { path: join(home, 'compass.db'), explicit: false }
}

/**
 * Resolve the buyer snapshot file or directory.
 * An empty configuration uses `$DSH_HOME/buyer-picks` when `DSH_HOME` is set.
 * @param configured - `buyerSnapshotPath`, empty when unset.
 * @param home - `DSH_HOME`, when the process has one.
 * @returns the path to read, or an empty path when nothing was provided.
 */
export function buyerSnapshotPath(configured: string, home: string | undefined): LocatedPath {
  if (configured !== '') return { path: configured, explicit: true }
  if (home === undefined || home === '') return { path: '', explicit: false }
  return { path: join(home, 'buyer-picks'), explicit: false }
}

/**
 * Map a sheet source tag onto the card's source groups.
 * @param source - `pick_batch.source`.
 * @returns the group the sheet's own rows belong to.
 */
export function originOfSource(source: string): PickOrigin {
  if (source === 'buyer') return 'buyer'
  if (source === 'algorithm') return 'algorithm'
  return 'import'
}

/**
 * Build the live-source reader used by the picks card route.
 * @param options - paths, tunables, and the read-only opener.
 * @returns the reader.
 */
export function createPicksSupplement(options: {
  recommendationDbPath: string
  buyerSnapshotPath: string
  readStoredBuyer?: (date: string, category: string) => PickItemView[] | undefined
  tunables: RecommendationTunables
  openDatabase: (path: string) => DatabaseSync
  warn: (message: string) => void
}): PicksSupplement {
  return {
    read(date, category, cardSource) {
      const algorithm = readAlgorithm(options, date)
      const buyer = cardSource === 'buyer'
        ? { status: 'ready' as const, items: [] as PickItemView[] }
        : readBuyer(options, date, category)
      return {
        sources: { algorithm: algorithm.status, buyer: buyer.status },
        items: [...algorithm.items, ...buyer.items],
      }
    },
    withProductImages(items) {
      const ids = items.map(imageProductId)
      const products = [...new Set(ids.filter(id => id !== ''))]
      if (products.length === 0) return items
      const { path } = recommendationCopyPath(options.recommendationDbPath, process.env.DSH_HOME)
      if (path === '' || !existsSync(path)) return items
      try {
        const images = snapshotImages(options.openDatabase(path), products)
        return items.map((item, index) => {
          const image = images.get(ids[index] ?? '')
          return image === undefined ? item : { ...item, image }
        })
      } catch (error) {
        options.warn(`luopan-report: product images unreadable: ${error instanceof Error ? error.message : String(error)}`)
        return items
      }
    },
  }
}

function imageProductId(item: PickItemView): string {
  if (item.image !== '' || (item.origin !== 'buyer' && item.leg === undefined)) return ''
  const id = item.productId || productIdOf(item.compassUrl)
  if (id !== '') return id
  const link = URL.parse(item.productUrl || item.compassUrl)
  if (link?.hostname !== 'haohuo.jinritemai.com' || link.pathname !== '/ecommerce/trade/detail/index.html') return ''
  const douyinId = link.searchParams.get('id') ?? ''
  return /^\d{1,32}$/.test(douyinId) ? douyinId : ''
}

function snapshotImages(db: DatabaseSync, products: string[]): Map<string, string> {
  // Enumerate the index prefixes, then look up image payloads only for the requested products.
  const rows = db.prepare(`
    WITH scopes AS (SELECT DISTINCT run_id, scope_key FROM products_snapshot)
    SELECT p.product_id, p.image FROM scopes
    CROSS JOIN products_snapshot p USING (run_id, scope_key)
    WHERE p.product_id IN (SELECT value FROM json_each(?)) AND p.image <> ''
    ORDER BY p.run_id DESC, p.scope_key
  `).all(JSON.stringify(products))
  const images = new Map<string, string>()
  for (const { product_id: id, image } of rows) {
    if (typeof id === 'string' && typeof image === 'string' && !images.has(id)) images.set(id, image)
  }
  return images
}

function readAlgorithm(
  options: {
    recommendationDbPath: string
    tunables: RecommendationTunables
    openDatabase: (path: string) => DatabaseSync
    warn: (message: string) => void
  },
  date: string,
): { status: PickSourceState; items: PickItemView[] } {
  const located = recommendationCopyPath(options.recommendationDbPath, process.env.DSH_HOME)
  if (located.path === '' || !existsSync(located.path)) {
    return { status: located.explicit ? 'unavailable' : 'unconfigured', items: [] }
  }
  try {
    const items = algorithmItems(options.openDatabase(located.path), date, options.tunables)
    return { status: items.length === 0 ? 'empty' : 'ready', items }
  } catch (error) {
    options.warn(`luopan-report: recommendation copy unreadable: ${error instanceof Error ? error.message : String(error)}`)
    return { status: 'unavailable', items: [] }
  }
}

function readBuyer(
  options: {
    buyerSnapshotPath: string
    readStoredBuyer?: (date: string, category: string) => PickItemView[] | undefined
    warn: (message: string) => void
  },
  date: string,
  category: string,
): { status: PickSourceState; items: PickItemView[] } {
  try {
    const stored = options.readStoredBuyer?.(date, category)
    if (stored !== undefined) return { status: stored.length === 0 ? 'empty' : 'ready', items: stored }
    const located = buyerSnapshotPath(options.buyerSnapshotPath, process.env.DSH_HOME)
    if (located.path === '' || !existsSync(located.path)) {
      return { status: located.explicit ? 'unavailable' : options.readStoredBuyer === undefined ? 'unconfigured' : 'empty', items: [] }
    }
    const items = readBuyerSnapshot(located.path, date, category)
    return { status: items.length === 0 ? 'empty' : 'ready', items }
  } catch (error) {
    options.warn(`luopan-report: buyer handoff unreadable: ${error instanceof Error ? error.message : String(error)}`)
    return { status: 'unavailable', items: [] }
  }
}

/**
 * Score published batches whose Beijing date is `date`.
 * @param db - open read-only compass copy.
 * @param date - `YYYY-MM-DD`.
 * @param tunables - scoring thresholds and the row cap.
 * @returns the highest-scoring rows, each carrying its rank trajectory.
 */
export function algorithmItems(db: DatabaseSync, date: string, tunables: RecommendationTunables): PickItemView[] {
  const scored = new Map<string, LuopanRecommendationCandidate>()
  for (const batch of listPublishedReportBatches(db)) {
    if (batchDate(batch.beijingTime) !== date) continue
    const runIds = getReportBatchRunIds(db, batch.batchId)
    const query: ReportRecommendationQuery = {
      batchId: batch.batchId,
      runIds,
      scopePrefix: batch.summary.scopePrefix,
      historyRounds: tunables.historyRounds,
      surgeDeltaThreshold: tunables.surgeDeltaThreshold,
      lowPriceCeiling: tunables.lowPriceCeiling,
      highPriceFloor: tunables.highPriceFloor,
      ultraLowPriceMax: tunables.ultraLowPriceMax,
    }
    for (const candidate of selectReportRecommendations(db, query)) {
      const existing = scored.get(candidate.productId)
      if (existing === undefined || candidate.baseScore > existing.baseScore) scored.set(candidate.productId, candidate)
    }
  }
  return [...scored.values()]
    .sort((left, right) => right.baseScore - left.baseScore
      || left.rankCurrent - right.rankCurrent
      || left.productId.localeCompare(right.productId))
    .slice(0, tunables.limit)
    .map((candidate, index) => toAlgorithmItem(candidate, ALGORITHM_SEQ + index))
}

function batchDate(iso: string): string | undefined {
  try {
    return beijingDate(iso)
  } catch (error) {
    if (error instanceof DeliveryError) return undefined
    throw error
  }
}

const CLIMB_SIGNAL: Record<LuopanRecommendationCandidate['signal'], PickClimbSignal> = {
  steady_climber: 'steady',
  surging_dark_horse: 'surge',
  high_new_entry: 'new',
}

function toAlgorithmItem(candidate: LuopanRecommendationCandidate, seq: number): PickItemView {
  const compass = candidate.url.includes('compass')
  return {
    seq,
    verdict: '推荐',
    title: candidate.title,
    productId: candidate.productId,
    compassUrl: compass ? candidate.url : '',
    image: candidate.image,
    productUrl: compass ? '' : candidate.url,
    shop: candidate.shop,
    priceText: candidate.price,
    payBand: candidate.payAmount,
    ordersBand: candidate.cardOrderCount,
    rankChange: '',
    filmable: '',
    sourceGrade: '',
    sourcePrice: '',
    sourceText: '',
    sourceLinks: [],
    multiple: '',
    peers: '',
    review: '',
    season: '',
    reason: '',
    dataDate: '',
    evidence: '',
    origin: 'algorithm',
    climb: {
      signal: CLIMB_SIGNAL[candidate.signal],
      rounds: candidate.consecutiveRounds,
      ranks: candidate.recentRanks.map(point => point.rank),
    },
  }
}
