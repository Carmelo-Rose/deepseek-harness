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

/** Header-ish metadata of one published report card. */
export const REPORT_META_PATH = '/__luopan/report/meta'
/** Paged ranking-event detail of one published report card. */
export const REPORT_EVENTS_PATH = '/__luopan/report/events'
/** Paged board snapshot of one published report card. */
export const REPORT_BOARD_PATH = '/__luopan/report/board'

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
  /** Event types present in the collector's vocabulary, for the detail view's filter. */
  eventTypes: string[]
}

/** `POST REPORT_EVENTS_PATH` body. */
export interface ReportEventsRequest extends ReportAccessRequest {
  /** Restrict to one round of a multi-round batch. */
  runId?: string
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
