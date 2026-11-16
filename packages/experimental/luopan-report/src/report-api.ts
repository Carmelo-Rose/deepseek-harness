/**
 * Wire contract of the browser-facing report data routes. The host plugin
 * serves them; the `ui-luopan-report` client package consumes them through
 * same-origin `fetch` (the gateway relays with the tenant backend cookie it
 * holds, so no credential ever reaches the browser).
 *
 * Every route takes `sessionId + reportId`: the host first proves the
 * tenant's own Session log contains that report (via the `luopanReports`
 * projection) before touching the shared `compass.db`, which is what stops a
 * guessed report id from reading another tenant's data.
 * @module @deepseek-ai/dsh-experimental-luopan-report/report-api
 */

import type {
  LuopanBoardRow,
  LuopanReportEvent,
  LuopanRecommendationCandidate,
  LuopanRecommendationCaution,
  LuopanRecommendationSignal,
} from '@deepseek-ai/dsh-experimental-tool-luopan/db'

/** Header metadata of one published report card. */
export const REPORT_META_PATH = '/__luopan/report/meta'
/** Paged ranking-event detail of one published report card. */
export const REPORT_EVENTS_PATH = '/__luopan/report/events'
/** Paged board snapshot of one published report card. */
export const REPORT_BOARD_PATH = '/__luopan/report/board'
/** Scored, preference-adjusted product recommendations for one published report card. */
export const REPORT_RECOMMENDATIONS_PATH = '/__luopan/report/recommendations'
/** The tenant's saved candidates and active lane preferences. */
export const CANDIDATES_LIST_PATH = '/__luopan/candidates/list'
/** Save a picked or dismissed candidate for the report's lane. */
export const CANDIDATES_PUT_PATH = '/__luopan/candidates/put'
/** Update the post-testing outcome of one picked candidate in the report's lane. */
export const CANDIDATES_OUTCOME_PATH = '/__luopan/candidates/outcome'
/** Remove or reset learned lane preferences (muted shops or down-weighted categories). */
export const CANDIDATES_PREFERENCES_PATH = '/__luopan/candidates/preferences'
/** Remove one product from the candidates of the report's lane. */
export const CANDIDATES_REMOVE_PATH = '/__luopan/candidates/remove'

/** Lifecycle states of a candidate record in `luopan_candidates`. */
export const CANDIDATE_STATUSES = ['picked', 'dismissed'] as const

/** One candidate lifecycle status from {@link CANDIDATE_STATUSES}. */
export type LuopanCandidateStatus = typeof CANDIDATE_STATUSES[number]

/** Quick screening reasons recorded when an operator dismisses a recommendation. */
export const DISMISS_REASONS = [
  'shop_unfollowable',
  'no_supply_margin',
  'category_mismatch',
  'already_selling',
  'other',
] as const

/** One dismiss reason from {@link DISMISS_REASONS}. */
export type LuopanDismissReason = typeof DISMISS_REASONS[number]

/** Post-listing test outcomes recorded on a picked candidate. */
export const TEST_OUTCOMES = ['pending', 'hit', 'clicks_no_orders', 'no_traffic'] as const

/** One post-listing test outcome from {@link TEST_OUTCOMES}. */
export type LuopanTestOutcome = typeof TEST_OUTCOMES[number]

/** Surfaces that write candidate records: the report panel, or the Agent on the user's word in conversation. */
export const CANDIDATE_VIAS = ['panel', 'chat'] as const

/** One writing surface from {@link CANDIDATE_VIAS}. */
export type LuopanCandidateVia = typeof CANDIDATE_VIAS[number]

/** Live board statuses derived by comparing a picked candidate against `compass.db`. */
export const CANDIDATE_LIVE_STATUSES = [
  'still_climbing',
  'holding',
  'slipping',
  'dropped',
  'awaiting_next_round',
] as const

/** One live board status from {@link CANDIDATE_LIVE_STATUSES}. */
export type LuopanCandidateLiveStatus = typeof CANDIDATE_LIVE_STATUSES[number]

/** Every report data request carries the report's coordinates. */
export interface ReportAccessRequest {
  /** Daily report Session, e.g. `luopan-main-2026-09-22`. */
  sessionId: string
  /** Card sequence inside that Session, counting from "1". */
  reportId: string
}

/** `POST REPORT_META_PATH` body. */
export type ReportMetaRequest = ReportAccessRequest

/** One published report's header data, for the panel chrome. */
export interface ReportMetaReply {
  batchId: string
  reportId: string
  lane: string
  laneLabel: string
  date: string
  executedAt: string
  runIds: string[]
  eventCount: number
  categoriesCollected: number
  failedCount: number
  baselineCount: number
  noEventCount: number
  l1Counts: Record<string, number>
  includesBacklog: boolean
  scopePrefixes: string[]
  /** Boards the batch's rounds captured, for the snapshot view's selector. */
  scopes: string[]
  /** Board → frozen event count, for the detail view's board chips. */
  scopeCounts: Record<string, number>
  /** Event types present in the collector's vocabulary, for the detail view's filter. */
  eventTypes: string[]
  /** Whether durable candidate and preference storage is active on this host. */
  candidatesEnabled: boolean
}

/** `POST REPORT_EVENTS_PATH` body. */
export interface ReportEventsRequest extends ReportAccessRequest {
  /** Restrict to one round of a multi-round batch. */
  runId?: string
  /** Exact board; must lie inside the lane's scope prefix. */
  scopeKey?: string
  eventType?: string
  /** Category substring matched against the four category-name columns. */
  category?: string
  /** Product-title substring. */
  search?: string
  /** `delta`（默认，涨幅降序）| `rank`（当前名次升序）. */
  sort?: 'delta' | 'rank'
  /** Opaque offset cursor from a previous reply's `nextCursor`. */
  cursor?: string
  /** Page size, capped server-side. */
  limit?: number
}

/** One page of frozen ranking events. */
export interface ReportEventsReply {
  rows: LuopanReportEvent[]
  total: number
  /** Pass back as `cursor` for the next page; null at the end. */
  nextCursor: string | null
}

/** `POST REPORT_BOARD_PATH` body. */
export interface ReportBoardRequest extends ReportAccessRequest {
  /** Round to snapshot; defaults to the batch's newest round. */
  runId?: string
  /** Exact board; omit for every board under the lane's scope prefix. */
  scopeKey?: string
  category?: string
  search?: string
  cursor?: string
  limit?: number
}

/** One page of board rows, previous-round ranks annotated. */
export interface ReportBoardReply {
  rows: LuopanBoardRow[]
  total: number
  nextCursor: string | null
  /** The round the rows actually belong to (echoed after defaulting). */
  runId: string
}

/** Active personalized preference filters and outcome weights for one lane. */
export interface LuopanPreferenceSummary {
  /** Shops muted from recommendations (e.g. via `shop_unfollowable` skips). */
  mutedShops: string[]
  /** Leaf or second-level categories down-weighted via `category_mismatch` skips. */
  downweightedCategories: string[]
  /** Categories boosted because picked candidates in them reached `hit`. */
  boostedCategories: string[]
  /** Score penalty applied to `single_round_spike` items after spike `no_traffic` flops. */
  spikePenalty: number
  /** Count of dismissed candidates currently recorded in this lane. */
  dismissedCount: number
}

/** One recommended product after applying the tenant's lane preferences. */
export interface LuopanRecommendedItem extends LuopanRecommendationCandidate {
  /** Score after category and spike preference adjustments. */
  adjustedScore: number
  /** Present when lane feedback boosted or down-weighted this item's category. */
  categoryAdjustment?: 'boosted' | 'downweighted'
}

/** `POST REPORT_RECOMMENDATIONS_PATH` body. */
export interface ReportRecommendationsRequest extends ReportAccessRequest {
  /** Maximum primary recommendations to return; capped server-side. */
  limit?: number
}

/** Personalized product recommendations and active preference summary for one report. */
export interface ReportRecommendationsReply {
  /** Primary category-balanced recommendation basket. */
  items: LuopanRecommendedItem[]
  /** Next ranked candidates ready to fill slots immediately after a skip or pick. */
  backups: LuopanRecommendedItem[]
  /** Total eligible candidates after excluding picked, cooldown-dismissed, and muted-shop items. */
  totalEligible: number
  /** Whether durable candidate and preference storage is active on this host. */
  candidatesEnabled: boolean
  /** Total `picked` items in this lane's candidate pool. */
  pickedCount: number
  /** `picked` items still awaiting a post-test outcome (`outcome === 'pending'`). */
  pendingFollowUpCount: number
  /** `pending` items whose age has reached `feedbackReminderDays`. */
  dueFollowUpCount: number
  /** Configured age threshold in days for outcome follow-up reminders. */
  feedbackReminderDays: number
  /** Active lane preference summary. */
  preferences: LuopanPreferenceSummary
}

/** Live board comparison attached to a `picked` candidate when listed. */
export interface LuopanCandidateLiveCheck {
  /** Current board standing relative to the pick baseline. */
  status: LuopanCandidateLiveStatus
  /** Newest snapshot round id of the candidate's board, when any exists. */
  latestRunId?: string
  /** `latestRunId` rendered as Beijing-time `YYYY-MM-DD HH:MM`. */
  latestLabel?: string
  /** Current rank on the newest snapshot round when present on the board. */
  latestRank?: number
  /** `rank - latestRank` (positive means climbed since pick) when both ranks exist. */
  rankDeltaFromPick?: number
}

/**
 * One product a reader screened (picked for testing or dismissed) in a lane.
 * Candidates belong to the tenant and the lane, so screening and post-test
 * outcomes carry across every daily report of that lane.
 */
export interface LuopanCandidate {
  /** Delivery lane the product was screened from, e.g. `acc`. */
  lane: string
  /** Douyin product id; the candidate's identity inside its lane. */
  productId: string
  /** Board the product was screened on, e.g. `video_acc_帽子`. */
  scopeKey: string
  title: string
  shop: string
  /** Leaf category name as the row carried it. */
  category: string
  url: string
  image: string
  /** Rank on that board when screened; absent when the row carried none. */
  rank?: number
  /** Snapshot or event round id when screened, used to detect newer board rounds. */
  runId?: string
  /** Masked payment-amount band when screened. */
  payAmount: string
  /** Price text or price range when screened. */
  price: string
  /** Primary recommendation signal when screened from recommendations. */
  signal?: LuopanRecommendationSignal
  /** Upfront verification cautions recorded at screening time. */
  cautions?: LuopanRecommendationCaution[]
  /** Screening state: `picked` (in testing pool) or `dismissed` (skipped). */
  status: LuopanCandidateStatus
  /** Optional 1-click reason recorded when `status === 'dismissed'`. */
  dismissReason?: LuopanDismissReason
  /** Epoch milliseconds when dismissed. */
  dismissedAt?: number
  /** Post-listing test outcome for `picked` items; defaults to `pending`. */
  outcome: LuopanTestOutcome
  /** Epoch milliseconds when `outcome` was last updated. */
  outcomeUpdatedAt?: number
  /** Optional operator note on testing or screening. */
  note?: string
  /** Epoch milliseconds when first picked (or screened). */
  addedAt: number
  /** The report the product was first screened from. */
  source: { sessionId: string; reportId: string; date: string }
  /** Surface of the latest screening or outcome write; records written before this field read as `panel`. */
  via?: LuopanCandidateVia
}

/** Stored candidate enriched with live `compass.db` board status and reminder state. */
export interface LuopanCandidateView extends LuopanCandidate {
  /** Live board status computed against the newest `compass.db` snapshot for `picked` items. */
  liveCheck?: LuopanCandidateLiveCheck
  /** True when `status === 'picked'`, `outcome === 'pending'`, and age >= `feedbackReminderDays`. */
  followUpDue?: boolean
}

/** Product and screening fields supplied by the browser on `CANDIDATES_PUT_PATH`. */
export interface LuopanCandidateInput {
  productId: string
  scopeKey: string
  title: string
  shop: string
  category: string
  url: string
  image: string
  rank?: number
  runId?: string
  payAmount: string
  price: string
  signal?: LuopanRecommendationSignal
  cautions?: LuopanRecommendationCaution[]
  /** Defaults to `'picked'` when omitted. */
  status?: LuopanCandidateStatus
  dismissReason?: LuopanDismissReason
  /** Defaults to `'pending'` when omitted. */
  outcome?: LuopanTestOutcome
  note?: string
  /** Whether a `shop_unfollowable` skip also mutes `shop`; defaults to true when `shop` is non-empty. */
  muteShop?: boolean
}

/** `POST CANDIDATES_LIST_PATH` body: any report of the lane authorizes it. */
export type CandidatesListRequest = ReportAccessRequest

/** The lane's candidates (newest first) with live board status and active preferences. */
export interface CandidatesListReply {
  candidates: LuopanCandidateView[]
  feedbackReminderDays: number
  preferences: LuopanPreferenceSummary
}

/** `POST CANDIDATES_PUT_PATH` body. */
export interface CandidatesPutRequest extends ReportAccessRequest {
  candidate: LuopanCandidateInput
}

/** The stored and live-annotated record plus updated lane preferences. */
export interface CandidatesPutReply {
  candidate: LuopanCandidateView
  preferences: LuopanPreferenceSummary
}

/** `POST CANDIDATES_OUTCOME_PATH` body. */
export interface CandidatesOutcomeRequest extends ReportAccessRequest {
  productId: string
  outcome: LuopanTestOutcome
  note?: string
}

/** Updated candidate after recording a post-testing outcome, plus updated preferences. */
export interface CandidatesOutcomeReply {
  candidate: LuopanCandidateView
  preferences: LuopanPreferenceSummary
}

/** `POST CANDIDATES_PREFERENCES_PATH` body. */
export interface CandidatesPreferencesRequest extends ReportAccessRequest {
  /** Remove one shop from `mutedShops`. */
  unmuteShop?: string
  /** Remove one category from `downweightedCategories`. */
  restoreCategory?: string
  /** Clear all muted shops and down-weighted categories for this lane. */
  reset?: boolean
}

/** Updated lane preference summary after modifying preferences. */
export interface CandidatesPreferencesReply {
  preferences: LuopanPreferenceSummary
}

/** `POST CANDIDATES_REMOVE_PATH` body. */
export interface CandidatesRemoveRequest extends ReportAccessRequest {
  productId: string
}

/** Whether a record existed, plus updated lane preferences. */
export interface CandidatesRemoveReply {
  removed: boolean
  preferences: LuopanPreferenceSummary
}
