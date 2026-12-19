/** Session records for published Luopan reports and picks. */
import { z } from 'zod'
import type { LuopanPicksPublished, LuopanReportPublished } from './types.ts'

/** Record type for a published report. */
export const REPORT_RECORD = 'plugin:luopan-report/report-published'
/** Record type for a published picks sheet. */
export const PICKS_RECORD = 'plugin:luopan-report/picks-published'

/** Shared shape of a published report record and its wire metadata. */
export const reportRecordSchema = z.object({
  batchId: z.string(), reportId: z.string(), lane: z.string(), laneLabel: z.string(),
  date: z.string(), executedAt: z.string(), runIds: z.array(z.string()),
  eventCount: z.number(), categoriesCollected: z.number(), failedCount: z.number(),
  baselineCount: z.number(), noEventCount: z.number(), l1Counts: z.record(z.string(), z.number()),
  includesBacklog: z.boolean(), scopePrefixes: z.array(z.string()),
})
/** Shared shape of a published picks record and its wire card. */
export const picksRecordSchema = z.object({
  batchId: z.string(), pickId: z.string(), category: z.string(), source: z.string(),
  date: z.string(), importedAt: z.string(), dataWindow: z.string(), total: z.number(),
  counts: z.record(z.string(), z.number()), revision: z.number(),
})

interface RecordEvent {
  readonly type: string
  readonly data: unknown
  readonly ignorable?: true
}

/**
 * Read a report from a plugin record or a previously written event.
 * @param event - Session event to inspect.
 * @returns The validated report, or undefined for other or malformed events.
 */
export function readReportRecord(event: RecordEvent): LuopanReportPublished | undefined {
  if (event.type !== 'luopan/report-published' && !(event.type === REPORT_RECORD && event.ignorable === true)) return undefined
  return reportRecordSchema.safeParse(event.data).data
}

/**
 * Read picks from a plugin record or a previously written event.
 * @param event - Session event to inspect.
 * @returns The validated picks, or undefined for other or malformed events.
 */
export function readPicksRecord(event: RecordEvent): LuopanPicksPublished | undefined {
  if (event.type !== 'luopan/picks-published' && !(event.type === PICKS_RECORD && event.ignorable === true)) return undefined
  return picksRecordSchema.safeParse(event.data).data
}
