/**
 * Publish one daily board from the read-only collector copy as an immutable algorithm batch.
 * @module @deepseek-ai/dsh-experimental-luopan-report/picks-algorithm
 */
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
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
    const { rows, observed, sourceVersions } = algorithmSelection(copy, options.businessDate, category, tunables)
    copy.exec('COMMIT')
    if (rows.length === 0 && !observed) return undefined
    const sourceVersion = createHash('sha256').update(JSON.stringify(sourceVersions)).digest('hex')
    const fileSha256 = createHash('sha256').update(JSON.stringify(rows)).digest('hex')
    return storePublication({
      dbPath: options.dbPath, source: 'algorithm', category, businessDate: options.businessDate,
      now: options.now ?? new Date(), items: rows, fileSha256, sourceVersion, dataWindow: options.businessDate,
    })
  } finally {
    copy.close()
  }
}
