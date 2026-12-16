/** Same-origin, cancellable reads of tenant-authorized report pages. */
import { z } from 'zod'
import type {
  PickProductView, PicksItemsReply, PicksItemsRequest, ReportAccessRequest, ReportBoardRequest, ReportEventsRequest,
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
const text = z.string()
const pickCard = z.object({
  batchId: text, pickId: text, category: text, source: text, date: text, importedAt: text, dataWindow: text,
  total: z.number(), counts: z.record(z.string(), z.number()), revision: z.number(),
})
const origin = z.enum(['import', 'algorithm', 'buyer'])
const result = z.enum(['orders', 'clicks', 'none'])
const pickItem = z.object({
  seq: z.number(), verdict: text, title: text, productId: text, compassUrl: text, image: text,
  productUrl: text, shop: text, priceText: text,
  payBand: text, ordersBand: text, rankChange: text, filmable: text, sourceGrade: text, sourcePrice: text, sourceText: text,
  sourceLinks: z.array(z.object({ url: text, label: text, price: z.number().exactOptional() })),
  multiple: text, peers: text, review: text, season: text, reason: text, dataDate: text, evidence: text,
  origin: origin.exactOptional(),
  climb: z.object({
    baseScore: z.number().exactOptional(), rankDelta: z.number().exactOptional(), observedAt: text.exactOptional(),
    signal: z.enum(['steady', 'surge', 'new']),
    rounds: z.number(),
    ranks: z.array(z.number()),
  }).exactOptional(),
})
const sourceState = z.enum(['ready', 'empty', 'unconfigured', 'unavailable'])
const pickProduct = z.object({
  ranking: z.object({
    score: z.number(), market: z.number(), samples: z.number(), delta: z.number().exactOptional(), observedAt: text.exactOptional(),
  }).exactOptional(),
  recentlyTested: z.boolean().exactOptional(), resultAt: text.exactOptional(),
  key: text, firstPublishedAt: text, item: pickItem, addedAt: text.exactOptional(), result: result.exactOptional(),
  sources: z.array(z.object({ sessionId: text, pickId: text, category: text, origin, item: pickItem })),
}) satisfies z.ZodType<PickProductView>
const picks = z.object({
  card: pickCard,
  items: z.array(pickItem),
  latestPickId: text.exactOptional(),
  recommendations: z.array(pickProduct).exactOptional(),
  saved: z.array(pickProduct).exactOptional(),
  sources: z.object({ algorithm: sourceState, buyer: sourceState }).exactOptional(),
}) satisfies z.ZodType<PicksItemsReply>
const page = { total: z.number().int().nonnegative(), nextCursor: z.string().nullable() }

/** One event or board row as the report endpoints return it. */
export type ReportRow = z.infer<typeof event> | z.infer<typeof board>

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
}

type PickWrite = PicksItemsRequest & { key: string }

/** Read authorized recommendations and change this tenant's test list. */
export const picksApi = {
  items: (body: PicksItemsRequest, signal: AbortSignal) => request('/__luopan/picks/items', body, picks, signal),
  put: (body: PickWrite, signal: AbortSignal) =>
    request('/__luopan/picks/library/put', body, z.object({ product: pickProduct }), signal),
  remove: (body: PickWrite, signal: AbortSignal) =>
    request('/__luopan/picks/library/remove', body, z.object({ removed: z.boolean() }), signal),
  result: (body: PickWrite & { result: NonNullable<PickProductView['result']> | null }, signal: AbortSignal) =>
    request('/__luopan/picks/library/result', body, z.object({ product: pickProduct }), signal),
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
