/** Same-origin, cancellable reads of tenant-authorized report pages. */
import { z } from 'zod'
import type {
  CandidatesPutRequest, CandidatesRemoveRequest, ReportAccessRequest, ReportBoardRequest, ReportEventsRequest,
} from '@deepseek-ai/dsh-experimental-luopan-report/report-api'

const product = z.object({
  scopeKey: z.string(), productId: z.string(), title: z.string(), shop: z.string(), url: z.string(),
  image: z.string(), leafCategory: z.string(), categoryL3: z.string(), category: z.string(), industry: z.string(),
  payAmount: z.string(), rankPrevious: z.number().optional(), rankDelta: z.number().optional(),
})
const event = product.extend({ eventType: z.string(), rankCurrent: z.number().optional(), price: z.string() })
const board = product.extend({
  rank: z.number(), priceRange: z.string(), clicks: z.string(), cardOrderCount: z.string(),
  change: z.enum(['up', 'down', 'new', 'unchanged']),
})
const meta = z.object({
  batchId: z.string(), reportId: z.string(), lane: z.string(), laneLabel: z.string(), date: z.string(), executedAt: z.string(),
  runIds: z.array(z.string()), eventCount: z.number(), categoriesCollected: z.number(), failedCount: z.number(),
  baselineCount: z.number(), noEventCount: z.number(), l1Counts: z.record(z.string(), z.number()),
  includesBacklog: z.boolean(), scopePrefixes: z.array(z.string()), scopes: z.array(z.string()), eventTypes: z.array(z.string()),
  scopeCounts: z.record(z.string(), z.number()),
})
const candidate = z.object({
  lane: z.string(), productId: z.string(), scopeKey: z.string(), title: z.string(), shop: z.string(), category: z.string(),
  url: z.string(), image: z.string(), rank: z.number().optional(), payAmount: z.string(), price: z.string(), addedAt: z.number(),
  source: z.object({ sessionId: z.string(), reportId: z.string(), date: z.string() }),
})
const page = { total: z.number().int().nonnegative(), nextCursor: z.string().nullable() }

/** One event or board row as the report endpoints return it. */
export type ReportRow = z.infer<typeof event> | z.infer<typeof board>

/** One saved candidate of the report's lane. */
export type Candidate = z.infer<typeof candidate>

async function request<T>(path: string, body: object, schema: z.ZodType<T>, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body), signal, redirect: 'error',
  })
  if (!response.ok) throw new Error(`Report request failed (${response.status})`)
  return schema.parse(await response.json())
}

/** Browser query callbacks; every call is bound to explicit report coordinates. */
export const reportApi = {
  meta: (body: ReportAccessRequest, signal: AbortSignal) => request('/__luopan/report/meta', body, meta, signal),
  events: (body: ReportEventsRequest, signal: AbortSignal) => request('/__luopan/report/events', body, z.object({ ...page, rows: z.array(event) }), signal),
  board: (body: ReportBoardRequest, signal: AbortSignal) => request('/__luopan/report/board', body, z.object({ ...page, rows: z.array(board), runId: z.string() }), signal),
  candidates: (body: ReportAccessRequest, signal: AbortSignal) => request('/__luopan/candidates/list', body, z.object({ candidates: z.array(candidate) }), signal),
  addCandidate: (body: CandidatesPutRequest, signal: AbortSignal) => request('/__luopan/candidates/put', body, z.object({ candidate }), signal),
  removeCandidate: (body: CandidatesRemoveRequest, signal: AbortSignal) => request('/__luopan/candidates/remove', body, z.object({ removed: z.boolean() }), signal),
}

/** Plain query functions injected into components. */
export type ReportApi = typeof reportApi

/**
 * Decode only this plugin's resource addresses.
 * @param address - persisted sidebar address.
 * @returns report coordinates, or absence for malformed addresses.
 */
export function parseReportAddress(address: string): ReportAccessRequest | undefined {
  const match = /^dsh-resource:\/\/luopan-report\/(luopan-[a-z0-9-]+-\d{4}-\d{2}-\d{2})\/([1-9]\d{0,8})$/.exec(address)
  const sessionId = match?.[1]
  const reportId = match?.[2]
  return sessionId === undefined || reportId === undefined ? undefined : { sessionId, reportId }
}

/**
 * Restrict links and remote images to HTTP(S).
 * @param value - collector-provided URL.
 * @returns safe destination or absence.
 */
export function webUrl(value: string): string | undefined {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined
  } catch { return undefined /* Invalid collector URLs render as plain text. */ }
}
