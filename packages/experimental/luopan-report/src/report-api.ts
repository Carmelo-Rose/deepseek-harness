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

import type { LuopanBoardRow, LuopanEvent } from '@deepseek-ai/dsh-experimental-tool-luopan/db'
import type { LuopanPicksPublished } from './types.ts'

/** Header-ish metadata of one published report card. */
export const REPORT_META_PATH = '/__luopan/report/meta'
/** Paged ranking-event detail of one published report card. */
export const REPORT_EVENTS_PATH = '/__luopan/report/events'
/** Paged board snapshot of one published report card. */
export const REPORT_BOARD_PATH = '/__luopan/report/board'
/** The tenant's saved candidates of the report's lane. */
export const CANDIDATES_LIST_PATH = '/__luopan/candidates/list'
/** Save one product as a candidate of the report's lane. */
export const CANDIDATES_PUT_PATH = '/__luopan/candidates/put'
/** Remove one product from the candidates of the report's lane. */
export const CANDIDATES_REMOVE_PATH = '/__luopan/candidates/remove'
/** Every row of one published recommendation card. */
export const PICKS_ITEMS_PATH = '/__luopan/picks/items'
/** Tenant-local selections, authorized by published pick-card coordinates. */
export const PICKS_LIBRARY_PUT_PATH = '/__luopan/picks/library/put'
/** Remove one saved tenant selection. */
export const PICKS_LIBRARY_REMOVE_PATH = '/__luopan/picks/library/remove'
/** Record or clear a saved selection's test result. */
export const PICKS_LIBRARY_RESULT_PATH = '/__luopan/picks/library/result'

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
  rows: LuopanEvent[]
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

/**
 * One product a reader kept for follow-up. Candidates belong to the tenant
 * and the lane, not to one report: the same product stays selected across
 * every daily report of that lane, which is what a later watch list builds on.
 */
export interface LuopanCandidate {
  /** Delivery lane the product was picked from, e.g. `acc`. */
  lane: string
  /** Douyin product id; the candidate's identity inside its lane. */
  productId: string
  /** Board the product was picked on, e.g. `video_acc_帽子`. */
  scopeKey: string
  title: string
  shop: string
  /** Leaf category name as the row carried it. */
  category: string
  url: string
  image: string
  /** Rank on that board when picked; absent when the row carried none. */
  rank?: number
  /** Masked payment-amount band when picked. */
  payAmount: string
  /** Price text or price range when picked. */
  price: string
  /** Epoch milliseconds of the pick. */
  addedAt: number
  /** The report the product was picked from. */
  source: { sessionId: string; reportId: string; date: string }
}

/** Product fields the browser supplies; the host adds lane, time, and source. */
export type LuopanCandidateInput = Omit<LuopanCandidate, 'lane' | 'addedAt' | 'source'>

/** `POST CANDIDATES_LIST_PATH` body: any report of the lane authorizes it. */
export type CandidatesListRequest = ReportAccessRequest

/** The lane's candidates, newest pick first. */
export interface CandidatesListReply {
  candidates: LuopanCandidate[]
}

/** `POST CANDIDATES_PUT_PATH` body. */
export interface CandidatesPutRequest extends ReportAccessRequest {
  candidate: LuopanCandidateInput
}

/** The stored record. */
export interface CandidatesPutReply {
  candidate: LuopanCandidate
}

/** `POST CANDIDATES_REMOVE_PATH` body. */
export interface CandidatesRemoveRequest extends ReportAccessRequest {
  productId: string
}

/** Whether a record existed. */
export interface CandidatesRemoveReply {
  removed: boolean
}

/** `POST PICKS_ITEMS_PATH` body: one published recommendation card. */
export interface PicksItemsRequest {
  /** Daily recommendation Session, e.g. `luopan-picks-2026-11-24`. */
  sessionId: string
  /** Card sequence inside that Session, counting from "1". */
  pickId: string
}

/** The reader's saved outcome. A null result leaves an active product pending. */
export type PicksTestResult = 'orders' | 'clicks' | 'none'

/** One active or removed product in a recommendation card's test library. */
export interface PicksTestEntry {
  productKey: string
  month: number
  day: number
  active: boolean
  result: PicksTestResult | null
}

/** One mutation of a card's test library. */
export type PicksLibraryChange =
  | { kind: 'add'; productKey: string; month: number; day: number }
  | { kind: 'remove'; productKey: string }
  | { kind: 'result'; productKey: string; result: PicksTestResult | null }

/** The authorized card and the requested action. */
export type PicksLibraryRequest = PicksItemsRequest & { action: { kind: 'read' } | PicksLibraryChange }

/** The library in its stored order after the requested action. */
export interface PicksLibraryReply {
  entries: PicksTestEntry[]
}

/** One 1688 supplier lead of a pick. */
export interface PickSourceLinkView {
  url: string
  label: string
  price?: number
}

/** Where one row on the recommendation card came from. */
export const PICK_ORIGINS = ['import', 'algorithm', 'buyer'] as const

/** One source on the recommendation card. */
export type PickOrigin = typeof PICK_ORIGINS[number]

/** Whether a live source produced rows, had nothing to score, or could not be read. */
export const PICK_SOURCE_STATES = ['ready', 'empty', 'unconfigured', 'unavailable'] as const

/** Readiness of one live source. */
export type PickSourceState = typeof PICK_SOURCE_STATES[number]

/** Climb signal shown in gray on an algorithm row. */
export const PICK_CLIMB_SIGNALS = ['steady', 'surge', 'new'] as const

/** One climb signal. */
export type PickClimbSignal = typeof PICK_CLIMB_SIGNALS[number]

/** Rank trajectory of one algorithm pick. `rounds` below 2 omits 「连上 N 轮」. */
export interface PickClimbView {
  baseScore?: number
  rankDelta?: number
  observedAt?: string
  signal: PickClimbSignal
  /** Consecutive board rounds ending at the current rank. */
  rounds: number
  /** Oldest rank first, current rank last. */
  ranks: number[]
}

/** Readiness of the two live sources beside the imported sheet. */
export interface PicksSourceStatus {
  algorithm: PickSourceState
  buyer: PickSourceState
}

/** A business leg displayed to the operator, independent of the submitting bot. */
export interface PickLegView {
  id: string
  label: string
}

/** A leg with at least one current direct delivery for this card. */
export interface PickDeliveryLeg extends PickLegView {
  /** True when all current deliveries of the leg contain zero rows. */
  empty: boolean
}

/** One pick row as the card renders it. */
export interface PickItemView {
  seq: number
  verdict: string
  title: string
  productId: string
  compassUrl: string
  /** Main image the collector held at import; empty when none. */
  image: string
  /** Douyin product page the collector held at import; empty when none. */
  productUrl: string
  shop: string
  priceText: string
  payBand: string
  ordersBand: string
  rankChange: string
  filmable: string
  /** 同款 / 疑似同款 / 未找到. */
  sourceGrade: string
  /** Confirmed buying price, e.g. `¥52`; empty when unconfirmed. */
  sourcePrice: string
  sourceText: string
  sourceLinks: PickSourceLinkView[]
  multiple: string
  peers: string
  review: string
  season: string
  reason: string
  dataDate: string
  evidence: string
  /** Set when this row is not the card's own sheet. */
  origin?: PickOrigin
  /** Present only for algorithm rows scored from a published batch. */
  climb?: PickClimbView
  /** Configured business leg for a direct delivery. Older rows use their origin. */
  leg?: PickLegView
}

/** One original report row contributing a recommendation or a review. */
export interface PickEvidenceView extends PicksItemsRequest {
  category: string
  origin: PickOrigin
  item: PickItemView
}

/** A distinct published product and the evidence available at selection time. */
export interface PickProductView {
  key: string
  item: PickItemView
  firstPublishedAt: string
  sources: PickEvidenceView[]
  addedAt?: string
  result?: 'orders' | 'clicks' | 'none'
  resultAt?: string
  ranking?: { score: number; market: number; samples: number; delta?: number; observedAt?: string }
  recentlyTested?: boolean
}

/** Test results recorded in a tenant's watchlist. */
export const PICK_RESULTS = ['orders', 'clicks', 'none'] as const

/** Original report rows, authorized daily recommendations and this tenant's watchlist. */
export interface PicksItemsReply {
  card: LuopanPicksPublished
  items: PickItemView[]
  /** Omitted only by older callers. The host always sends it. */
  sources?: PicksSourceStatus
  recommendations?: PickProductView[]
  saved?: PickProductView[]
  latestPickId?: string
  /** Present when a direct delivery exists, including a zero-row delivery. */
  deliveryLegs?: PickDeliveryLeg[]
}
