/** Same-origin, cancellable reads and feedback mutations of tenant-authorized report pages. */
import { z } from 'zod'
import type {
  CandidatesListRequest,
  CandidatesOutcomeRequest,
  CandidatesPreferencesRequest,
  CandidatesPutRequest,
  CandidatesRemoveRequest,
  ReportAccessRequest,
  ReportBoardRequest,
  ReportEventsRequest,
  ReportRecommendationsRequest,
} from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'

/** Views selectable inside `ReportPanel` and addressable via navigation parameters. */
export const REPORT_PANEL_VIEWS = ['recommendations', 'events', 'board', 'candidates'] as const

/** One view mode of `ReportPanel`. */
export type ReportPanelView = typeof REPORT_PANEL_VIEWS[number]

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightResourceParamsMap {
    'luopan-report': {
      readonly view?: ReportPanelView
    }
  }
}

const signalEnum = z.enum(['steady_climber', 'surging_dark_horse', 'high_new_entry'])
const cautionEnum = z.enum([
  'single_round_spike',
  'new_entry_unverified',
  'flagship_shop',
  'low_price_margin',
  'high_price_ticket',
])
const statusEnum = z.enum(['picked', 'dismissed'])
const dismissReasonEnum = z.enum([
  'shop_unfollowable',
  'no_supply_margin',
  'category_mismatch',
  'already_selling',
  'other',
])
const outcomeEnum = z.enum(['pending', 'hit', 'clicks_no_orders', 'no_traffic'])
const liveStatusEnum = z.enum([
  'still_climbing',
  'holding',
  'slipping',
  'dropped',
  'awaiting_next_round',
])

const product = z.object({
  scopeKey: z.string(), productId: z.string(), title: z.string(), shop: z.string(), url: z.string(),
  image: z.string(), leafCategory: z.string(), categoryL3: z.string(), category: z.string(), industry: z.string(),
  payAmount: z.string(), rankPrevious: z.number().optional(), rankDelta: z.number().optional(),
})
const event = product.extend({
  eventType: z.string(), rankCurrent: z.number().optional(), price: z.string(), runId: z.string().optional(),
})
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
  candidatesEnabled: z.boolean().default(false),
})
const page = { total: z.number().int().nonnegative(), nextCursor: z.string().nullable() }

const trajectoryPoint = z.object({
  runId: z.string(),
  label: z.string(),
  rank: z.number(),
})

const recommendedItem = z.object({
  productId: z.string(),
  scopeKey: z.string(),
  runId: z.string(),
  title: z.string(),
  shop: z.string(),
  url: z.string(),
  image: z.string(),
  price: z.string(),
  payAmount: z.string(),
  clicks: z.string(),
  cardOrderCount: z.string(),
  leafCategory: z.string(),
  category: z.string(),
  industry: z.string(),
  rankCurrent: z.number(),
  rankPrevious: z.number().optional(),
  rankDelta: z.number().optional(),
  recentRanks: z.array(trajectoryPoint),
  consecutiveRounds: z.number(),
  signal: signalEnum,
  cautions: z.array(cautionEnum),
  baseScore: z.number(),
  adjustedScore: z.number(),
  categoryAdjustment: z.enum(['boosted', 'downweighted']).optional(),
})

const preferenceSummary = z.object({
  mutedShops: z.array(z.string()),
  downweightedCategories: z.array(z.string()),
  boostedCategories: z.array(z.string()),
  spikePenalty: z.number(),
  dismissedCount: z.number(),
})

const recommendationsReply = z.object({
  items: z.array(recommendedItem),
  backups: z.array(recommendedItem),
  totalEligible: z.number(),
  candidatesEnabled: z.boolean(),
  pickedCount: z.number(),
  pendingFollowUpCount: z.number(),
  dueFollowUpCount: z.number(),
  feedbackReminderDays: z.number(),
  preferences: preferenceSummary,
})

const liveCheck = z.object({
  status: liveStatusEnum,
  latestRunId: z.string().optional(),
  latestLabel: z.string().optional(),
  latestRank: z.number().optional(),
  rankDeltaFromPick: z.number().optional(),
})

const candidateView = z.object({
  lane: z.string(),
  productId: z.string(),
  scopeKey: z.string(),
  title: z.string(),
  shop: z.string(),
  category: z.string(),
  url: z.string(),
  image: z.string(),
  rank: z.number().optional(),
  runId: z.string().optional(),
  payAmount: z.string(),
  price: z.string(),
  signal: signalEnum.optional(),
  cautions: z.array(cautionEnum).optional(),
  status: statusEnum,
  dismissReason: dismissReasonEnum.optional(),
  dismissedAt: z.number().optional(),
  outcome: outcomeEnum,
  outcomeUpdatedAt: z.number().optional(),
  note: z.string().optional(),
  addedAt: z.number(),
  source: z.object({ sessionId: z.string(), reportId: z.string(), date: z.string() }),
  via: z.enum(['panel', 'chat']).optional(),
  liveCheck: liveCheck.optional(),
  followUpDue: z.boolean().optional(),
})

const candidatesListReply = z.object({
  candidates: z.array(candidateView),
  feedbackReminderDays: z.number(),
  preferences: preferenceSummary,
})

const candidateMutationReply = z.object({
  candidate: candidateView,
  preferences: preferenceSummary,
})

const preferencesReply = z.object({
  preferences: preferenceSummary,
})

const removeReply = z.object({
  removed: z.boolean(),
  preferences: preferenceSummary,
})

/** One event or board row as the report endpoints return it. */
export type ReportRow = z.infer<typeof event> | z.infer<typeof board>
/** Validated recommended item as returned by `/__luopan/report/recommendations`. */
export type RecommendedItem = z.infer<typeof recommendedItem>
/** Validated candidate item as returned by `/__luopan/candidates/*`. */
export type CandidateItem = z.infer<typeof candidateView>
/** Validated lane preference summary. */
export type PreferenceSummary = z.infer<typeof preferenceSummary>

async function request<T>(path: string, body: object, schema: z.ZodType<T>, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...signal === undefined ? {} : { signal },
    redirect: 'error',
  })
  if (!response.ok) throw new Error(`Report request failed (${response.status})`)
  return schema.parse(await response.json())
}

/** Browser query and feedback callbacks; every call is bound to explicit report coordinates. */
export const reportApi = {
  meta: (body: ReportAccessRequest, signal: AbortSignal) => request('/__luopan/report/meta', body, meta, signal),
  events: (body: ReportEventsRequest, signal: AbortSignal) => request('/__luopan/report/events', body, z.object({ ...page, rows: z.array(event) }), signal),
  board: (body: ReportBoardRequest, signal: AbortSignal) => request('/__luopan/report/board', body, z.object({ ...page, rows: z.array(board), runId: z.string() }), signal),
  recommendations: (body: ReportRecommendationsRequest, signal: AbortSignal) => request('/__luopan/report/recommendations', body, recommendationsReply, signal),
  candidatesList: (body: CandidatesListRequest, signal: AbortSignal) => request('/__luopan/candidates/list', body, candidatesListReply, signal),
  candidatesPut: (body: CandidatesPutRequest, signal?: AbortSignal) => request('/__luopan/candidates/put', body, candidateMutationReply, signal),
  candidatesOutcome: (body: CandidatesOutcomeRequest, signal?: AbortSignal) => request('/__luopan/candidates/outcome', body, candidateMutationReply, signal),
  candidatesPreferences: (body: CandidatesPreferencesRequest, signal?: AbortSignal) => request('/__luopan/candidates/preferences', body, preferencesReply, signal),
  candidatesRemove: (body: CandidatesRemoveRequest, signal?: AbortSignal) => request('/__luopan/candidates/remove', body, removeReply, signal),
}

/** Plain query and feedback functions injected into components. */
export type ReportApi = Pick<typeof reportApi, 'meta' | 'events' | 'board'> & Partial<Omit<typeof reportApi, 'meta' | 'events' | 'board'>>

/**
 * Narrow an untrusted string (such as a URL query parameter) to a valid panel view.
 * @param value - raw view name.
 * @returns the narrowed view, or undefined when unrecognized.
 */
export function parseReportView(value: string | null | undefined): ReportPanelView | undefined {
  return value === 'recommendations' || value === 'events' || value === 'board' || value === 'candidates'
    ? value
    : undefined
}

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
