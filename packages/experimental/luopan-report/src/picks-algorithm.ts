/**
 * Publish one daily board from the read-only collector copy as an immutable algorithm batch.
 * @module @deepseek-ai/dsh-experimental-luopan-report/picks-algorithm
 */
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { countReportBatchEventsByScope, getReportBatchRunIds, listPublishedReportBatches, listReportBoardScopes } from '@deepseek-ai/dsh-experimental-tool-luopan/db'
import { z } from 'zod'
import { publicationCategory, storePublication, type ImportPicksResult } from './picks-import.ts'
import { algorithmSelection, type RecommendationTunables } from './picks-sources.ts'

const settings = z.object({
  limit: z.number().int().positive().default(8),
  historyRounds: z.number().int().positive().default(5),
  surgeDeltaThreshold: z.number().min(1).default(50),
  lowPriceCeiling: z.number().nonnegative().default(15),
  highPriceFloor: z.number().positive().default(199),
  ultraLowPriceMax: z.number().nonnegative().default(9.9),
}).refine(value => value.highPriceFloor > value.lowPriceCeiling, 'high price floor must exceed low price ceiling')

/** Caller-supplied input and output databases and publication coordinates. */
export interface PublishAlgorithmOptions {
  recommendationDbPath: string
  dbPath: string
  lane?: string
  category: string
  businessDate: string
  tunables?: Partial<RecommendationTunables>
  now?: Date
}

/**
 * Freeze recommendations before any gateway announcement. Replaying the same selection reuses its batch.
 * @param options - read-only report copy, public picks store, Beijing date, category and settings.
 * @returns the batch coordinates, including a withdrawal, or undefined if there is nothing to publish.
 */
export function publishAlgorithmPicks(options: PublishAlgorithmOptions): ImportPicksResult | undefined {
  const category = publicationCategory(options.category, options.businessDate)
  const tunables = settings.parse(options.tunables ?? {})
  const copy = new DatabaseSync(options.recommendationDbPath, { readOnly: true, timeout: 10_000 })
  try {
    copy.exec('BEGIN')
    return freezeCategory(copy, options, category, tunables)
  } finally {
    copy.close()
  }
}

function freezeCategory(copy: DatabaseSync, options: PublishAlgorithmOptions, category: string, tunables: RecommendationTunables) {
  const { rows, observed, sourceVersions, reportIds, reportLane } = algorithmSelection(
    copy, options.businessDate, category, tunables, options.lane,
  )
  if (reportLane !== 'main' && reportLane !== 'acc') return undefined
  if (rows.length === 0 && !observed) return undefined
  const sourceVersion = createHash('sha256').update(JSON.stringify(sourceVersions)).digest('hex')
  const fileSha256 = createHash('sha256').update(JSON.stringify(rows)).digest('hex')
  return storePublication({
    dbPath: options.dbPath, source: 'algorithm', reportLane, reportIds, category, businessDate: options.businessDate,
    now: options.now ?? new Date(), items: rows, fileSha256, sourceVersion, dataWindow: options.businessDate,
  })
}

/**
 * Discover and score every ranked board in a single consistent, read-only collector snapshot.
 * @param options - paths, Beijing business date and optional scoring settings.
 * @returns immutable batches, including retries that may still need delivery.
 */
export function publishDailyPicks(options: Omit<PublishAlgorithmOptions, 'category'>): ImportPicksResult[] {
  const tunables = settings.parse(options.tunables ?? {})
  const copy = new DatabaseSync(options.recommendationDbPath, { readOnly: true, timeout: 10_000 })
  try {
    copy.exec('BEGIN')
    const categories = new Map<string, { category: string; lane: string }>()
    const has = copy.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?")
    const boards = has.get('products_snapshot')
    const events = has.get('ranking_event') && has.get('report_delivery_event')
    for (const batch of listPublishedReportBatches(copy, options.businessDate)) {
      if (options.lane && options.lane !== batch.lane) continue
      if (!batch.summary.scopePrefix) continue
      const prefix = batch.summary.scopePrefix.replace(/_$/, '') + '_'
      const runs = getReportBatchRunIds(copy, batch.batchId)
      if (!runs.length && batch.runId) runs.push(batch.runId)
      const scopes = boards ? listReportBoardScopes(copy, runs, [prefix]) : []
      if (events) scopes.push(...Object.keys(countReportBatchEventsByScope(copy, { batchId: batch.batchId, scopePrefix: prefix })))
      for (const scope of new Set(scopes)) {
        const leaf = scope.slice(scope.lastIndexOf('_') + 1)
        if (leaf) categories.set(JSON.stringify([batch.lane, leaf]), {
          category: publicationCategory(leaf, options.businessDate), lane: batch.lane,
        })
      }
    }
    return [...categories.values()].flatMap(({ category, lane }) => {
      const batch = freezeCategory(copy, { ...options, category, lane }, category, tunables)
      return batch ? [batch] : []
    })
  } finally {
    copy.close()
  }
}
