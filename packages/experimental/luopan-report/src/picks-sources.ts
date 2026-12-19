/**
 * Freeze the best algorithm recommendations from the published batches of one Beijing day and category.
 * @module @deepseek-ai/dsh-experimental-luopan-report/picks-sources
 */

import type { DatabaseSync } from 'node:sqlite'
import {
  countReportBatchEventsByScope, getReportBatchRunIds, listPublishedReportBatches, listReportBoardScopes, selectReportRecommendations,
  type LuopanRecommendationCandidate,
} from '@deepseek-ai/dsh-experimental-tool-luopan/db'
import type { PickRow } from './picks-db.ts'
import type { PickClimbSignal, PickOrigin } from './report-api.ts'

/** Score and display settings of the algorithm publisher. */
export interface RecommendationTunables {
  limit: number
  historyRounds: number
  surgeDeltaThreshold: number
  lowPriceCeiling: number
  highPriceFloor: number
  ultraLowPriceMax: number
}

/** Check which frozen sources are released for operators in this version.
 * @param source - source tag of a new or historical batch.
 * @returns whether the batch may be published and read on the recommendation page.
 */
export function isFormalPickSource(source: string): boolean {
  return source === 'grok' || source === 'algorithm'
}

/**
 * Map a frozen batch's source tag to its displayed source.
 * @param source - `pick_batch.source`.
 * @returns the origin for rows of this batch.
 */
export function originOfSource(source: string): PickOrigin {
  if (source === 'buyer') return 'buyer'
  if (source === 'algorithm') return 'algorithm'
  return 'import'
}

interface Observation {
  candidate: LuopanRecommendationCandidate
  batchId: string
}

/**
 * Score one category using only report batches published for the requested day.
 * @param db - open read-only compass copy.
 * @param date - Beijing business date, YYYY-MM-DD.
 * @param category - category of the board, e.g. 围巾 in video_acc_围巾.
 * @param tunables - scoring thresholds and the row cap.
 * @param lane - report lane to score within; omitted scores every lane.
 * @returns selected rows, identities of their source batches, and whether the frozen rounds contain this board.
 */
export function algorithmSelection(db: DatabaseSync, date: string, category: string, tunables: RecommendationTunables, lane?: string): {
  reportIds: string[]
  reportLane: string | undefined
  rows: PickRow[]
  sourceVersions: string[]
  observed: boolean
} {
  const scored = new Map<string, Observation>()
  const sourceVersions: string[] = []
  const reportIds: string[] = []
  let reportLane: string | undefined
  let observed = false
  const hasTable = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?")
  const hasSnapshots = hasTable.get('products_snapshot') !== undefined
  const hasEvents = hasTable.get('ranking_event') !== undefined
  const matchesCategory = (scope: string) => scope.endsWith(`_${category}`)
  for (const batch of listPublishedReportBatches(db, date)) {
    if (lane && batch.lane !== lane) continue
    const scopePrefix = batch.summary.scopePrefix
    if (!scopePrefix) continue
    const runIds = getReportBatchRunIds(db, batch.batchId)
    if (runIds.length === 0 && batch.runId) runIds.push(batch.runId)
    const hasBoard = hasSnapshots && listReportBoardScopes(db, runIds, [scopePrefix]).some(matchesCategory)
    if (!hasBoard) {
      if (!hasEvents) continue
      const scopes = Object.keys(countReportBatchEventsByScope(db, { batchId: batch.batchId, scopePrefix }))
      if (!scopes.some(matchesCategory)) continue
    }
    if (reportLane && reportLane !== batch.lane) throw /* plain-error: algorithmSelection throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('category belongs to multiple report lanes, specify a lane')
    reportLane = batch.lane
    reportIds.push(batch.batchId)
    observed ||= hasBoard
    sourceVersions.push(JSON.stringify([batch.batchId, batch.beijingTime, runIds]))
    const query = {
      ...tunables, batchId: batch.batchId, scopePrefix, boardCategory: category, runIds,
    }
    for (const candidate of selectReportRecommendations(db, query)) {
      const existing = scored.get(candidate.productId)
      if (existing === undefined || candidate.baseScore > existing.candidate.baseScore) {
        scored.set(candidate.productId, { candidate, batchId: batch.batchId })
      }
    }
  }
  const rows = [...scored.values()]
    .sort((left, right) => right.candidate.baseScore - left.candidate.baseScore
      || left.candidate.rankCurrent - right.candidate.rankCurrent
      || left.candidate.productId.localeCompare(right.candidate.productId))
    .slice(0, tunables.limit)
    .map((observation, index) => toAlgorithmItem(observation, date, index + 1))
  return { rows, sourceVersions, observed, reportIds, reportLane }
}

const CLIMB_SIGNAL: Record<LuopanRecommendationCandidate['signal'], PickClimbSignal> = {
  steady_climber: 'steady', surging_dark_horse: 'surge', high_new_entry: 'new',
}

function toAlgorithmItem({ candidate, batchId }: Observation, date: string, seq: number): PickRow {
  const compass = candidate.url.includes('compass')
  const ranks = candidate.recentRanks.map(point => point.rank)
  return {
    seq, verdict: '推荐', title: candidate.title, productId: candidate.productId,
    compassUrl: compass ? candidate.url : '', image: candidate.image, productUrl: compass ? '' : candidate.url,
    shop: candidate.shop, priceText: candidate.price, payBand: candidate.payAmount, ordersBand: candidate.cardOrderCount,
    rankChange: ranks.join(' → '), filmable: '', sourceGrade: '', sourcePrice: '', sourceText: '', sourceLinks: [],
    multiple: '', peers: '', review: '', season: '', reason: `近轮榜单名次：${ranks.join(' → ')}`,
    dataDate: date, evidence: `${batchId} · ${candidate.scopeKey} · ${candidate.runId}`,
    climb: {
      signal: CLIMB_SIGNAL[candidate.signal], rounds: candidate.consecutiveRounds, ranks,
      baseScore: candidate.baseScore, observedAt: candidate.runId,
      ...candidate.rankDelta === undefined ? {} : { rankDelta: candidate.rankDelta },
    },
  }
}
