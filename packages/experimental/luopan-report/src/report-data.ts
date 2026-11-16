/**
 * Browser-facing report data routes: the paged reads and personalized
 * recommendations behind the `ui-luopan-report` conversation card's sidebar.
 *
 * Four POST routes — meta, events, board, recommendations — all guarded the
 * same two ways (the candidate routes in `candidates.ts` reuse the same
 * skeleton): the composition's `connection` trust fence (Host/Origin plus the
 * backend login cookie, which the gateway relays on the browser's behalf)
 * answers before anything else, and then the report coordinates are authorized
 * against this tenant's own Session log: the `luopanReports` projection must
 * contain the `reportId` for that exact Session, or the answer is a flat 404.
 * @module @deepseek-ai/dsh-experimental-luopan-report/report-data
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { readBoundedBody } from '@deepseek-ai/dsh-host-webserver'
import type { SessionId } from '@deepseek-ai/dsh-session'
import {
  EVENT_TYPES,
  countReportBatchEvents,
  countReportBatchEventsByScope,
  countReportBoardRows,
  getReportBatch,
  getReportBatchRunIds,
  listReportBatchEvents,
  listReportBoardRows,
  listReportBoardScopes,
  selectReportRecommendations,
} from '@deepseek-ai/dsh-experimental-tool-luopan/db'
import type { ReportBatch, ReportRecommendationQuery } from '@deepseek-ai/dsh-experimental-tool-luopan/db'
import {
  emptyLaneFeedbackState,
  rankRecommendationsForTenant,
} from './candidates.ts'
import type { CandidatesReaderSlot } from './candidates.ts'
import {
  DeliveryError,
  parseJsonObject,
  sendJson,
} from './http-util.ts'
import {
  REPORT_BOARD_PATH,
  REPORT_EVENTS_PATH,
  REPORT_META_PATH,
  REPORT_RECOMMENDATIONS_PATH,
} from './report-api.ts'
import type {
  ReportBoardReply,
  ReportEventsReply,
  ReportMetaReply,
  ReportRecommendationsReply,
} from './report-api.ts'
import type { LuopanReportPublished } from './types.ts'
import { luopanReportsOf } from './report-projection.ts'

/** Report data bodies stay tiny; anything larger is not a report query. */
const MAX_BODY_BYTES = 16_384
/** Page-size ceiling for both paged views. */
const MAX_LIMIT = 500
/** Default page size when the request names none. */
const DEFAULT_LIMIT = 100
/** Upper bound on primary recommendations returned in a single call. */
export const MAX_RECOMMENDATION_LIMIT = 40
/** Filter substring fields never need to be longer than this. */
const MAX_FILTER_CHARS = 100
/** Lane labels, mirrored from the deliveries side for the meta reply. */
const LANE_LABELS: Record<string, string> = { main: '大盘', acc: '服配' }
/** Session ids are plugin-derived slugs; keep the accepted alphabet tight. */
const SESSION_ID = /^[A-Za-z0-9._:-]{1,200}$/

/** Recommendation tunables resolved from plugin configuration. */
export interface RecommendationRouteConfig {
  recommendationLimit: number
  recommendationHistoryRounds: number
  recommendationCategoryCap: number
  surgeDeltaThreshold: number
  lowPriceCautionMax: number
  highPriceCautionMin: number
  ultraLowPriceMax: number
  feedbackReminderDays: number
}

/** The connection service's trust fence, typed locally to avoid a hard dependency. */
interface ConnectionTrust {
  /** Answer a rejection status, or undefined when the request may proceed. */
  requestRejection(req: IncomingMessage): number | undefined
}

type ConnectionContext = Context & { connection: ConnectionTrust }

function connectionOf(ctx: Context): ConnectionTrust {
  return (ctx as ConnectionContext).connection
}

type ReportSummaryFields = Pick<
  LuopanReportPublished,
  'eventCount' | 'categoriesCollected' | 'failedCount' | 'baselineCount' | 'noEventCount' | 'l1Counts' | 'includesBacklog'
>

/**
 * Return the frozen collector summary shared by the Session card and report metadata.
 * @param batch - published report batch with its collector summary.
 * @returns the public summary fields stored with the report.
 */
export function reportSummaryFields(batch: ReportBatch): ReportSummaryFields {
  return {
    eventCount: batch.eventCount,
    categoriesCollected: batch.summary.categoriesCollected,
    failedCount: batch.summary.failedCount,
    baselineCount: batch.summary.baselineCount,
    noEventCount: batch.summary.noEventCount,
    l1Counts: batch.summary.l1Counts,
    includesBacklog: batch.summary.includesBacklog,
  }
}

/** One authorized report: the Session is live and the ledger batch is loaded. */
interface ReportAccess {
  batch: ReportBatch
  runIds: string[]
  scopePrefixes: string[]
}

/**
 * Prove the tenant's Session log contains the named report, then load its
 * frozen batch. Throws {@link DeliveryError} with a flat 404 for every
 * coordinate mismatch — a guesser learns nothing beyond "nothing here".
 * @param ctx - plugin context carrying the injected services.
 * @param database - lazy read-only compass.db connection.
 * @param sessionId - daily report Session id from the request.
 * @param reportId - card sequence from the request.
 * @returns the authorized batch and its frozen rounds.
 */
export async function authorizeReportAccess(
  ctx: Context,
  database: () => DatabaseSync,
  sessionId: string,
  reportId: string,
): Promise<ReportAccess> {
  if (!SESSION_ID.test(sessionId) || !/^\d{1,9}$/.test(reportId)) {
    throw new DeliveryError(404, 'not found')
  }
  const sid = brandString<SessionId>(sessionId)
  let session = ctx.sessions.get(sid)
  if (session === undefined) {
    // Never create a Session here: existence on disk is what separates a
    // resumable report from a cross-tenant guess at a plausible id.
    const stat = await ctx.sessionPersistence.stat(sid)
    if (stat === undefined) throw new DeliveryError(404, 'not found')
    const result = await ctx.sessionController.resolveAgent(sid)
    if ('error' in result) throw result.error
    session = result.agent.session
  }
  const reports = luopanReportsOf(ctx, session)
  const ref = reports.find(entry => entry.reportId === reportId)
  if (ref === undefined) throw new DeliveryError(404, 'not found')
  const batch = getReportBatch(database(), ref.batchId)
  if (batch === undefined) throw new DeliveryError(404, 'not found')
  const scopePrefix = batch.summary.scopePrefix
  if (scopePrefix === '' || !ref.scopePrefixes.some(prefix => prefix !== '' && scopePrefix.startsWith(prefix))) {
    throw new DeliveryError(404, 'not found')
  }
  return { batch, runIds: getReportBatchRunIds(database(), batch.batchId), scopePrefixes: [scopePrefix] }
}

/** Read one bounded string filter, or undefined when absent/blank. */
function filterOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed === '') return undefined
  return trimmed.slice(0, MAX_FILTER_CHARS)
}

/** Read the page window: offset cursor plus a capped limit. */
function pageOf(body: Record<string, unknown>): { offset: number; limit: number } {
  const { cursor, limit } = body
  const offset = typeof cursor === 'string' && /^\d{1,9}$/.test(cursor) ? Number(cursor) : 0
  const pageSize = typeof limit === 'number' && Number.isInteger(limit) && limit >= 1
    ? Math.min(limit, MAX_LIMIT)
    : DEFAULT_LIMIT
  return { offset, limit: pageSize }
}

/** Pin an optional round selector to the batch's frozen round list. */
function runIdOf(body: Record<string, unknown>, runIds: readonly string[]): string | undefined {
  const { runId } = body
  if (runId === undefined) return undefined
  if (typeof runId !== 'string' || !runIds.includes(runId)) {
    throw new DeliveryError(400, 'runId is not one of the batch rounds')
  }
  return runId
}

function recommendationLimitOf(body: Record<string, unknown>, fallback: number): number {
  const { limit } = body
  if (limit === undefined) return Math.min(fallback, MAX_RECOMMENDATION_LIMIT)
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1) {
    throw new DeliveryError(400, 'invalid recommendation limit')
  }
  return Math.min(limit, MAX_RECOMMENDATION_LIMIT)
}

/**
 * The shared route skeleton: method, fence, body, then the route's own work.
 * @param ctx - plugin context carrying the connection fence and logger.
 * @param req - incoming request.
 * @param res - response target.
 * @param work - the route's own work over the parsed JSON body.
 */
export async function serve(
  ctx: Context,
  req: IncomingMessage,
  res: ServerResponse,
  work: (body: Record<string, unknown>) => Promise<object>,
): Promise<void> {
  if (req.method !== 'POST') {
    res.writeHead(405, { allow: 'POST' })
    res.end()
    return
  }
  const rejection = connectionOf(ctx).requestRejection(req)
  if (rejection !== undefined) {
    res.statusCode = rejection
    res.end()
    return
  }
  const raw = await readBoundedBody(req, MAX_BODY_BYTES)
  if (raw === null) {
    sendJson(res, 413, { error: 'body too large' })
    return
  }
  const body = parseJsonObject(raw)
  if (body === undefined) {
    sendJson(res, 400, { error: 'expected a JSON object' })
    return
  }
  try {
    sendJson(res, 200, await work(body))
  } catch (error) {
    if (error instanceof DeliveryError) {
      sendJson(res, error.status, { error: error.message })
    } else {
      ctx.logger.error('luopan-report: report data failed: %s', String(error))
      sendJson(res, 500, { error: 'internal report failure' })
    }
  }
}

/**
 * The coordinates every route body must carry.
 * @param body - parsed request body.
 * @returns the report coordinates.
 */
export function accessOf(body: Record<string, unknown>): { sessionId: string; reportId: string } {
  const { sessionId, reportId } = body
  if (typeof sessionId !== 'string' || typeof reportId !== 'string') {
    throw new DeliveryError(400, 'expected { sessionId, reportId }')
  }
  return { sessionId, reportId }
}

/**
 * Register the four report data routes (meta, events, board, recommendations).
 * @param ctx - plugin context carrying the injected services.
 * @param database - lazy read-only compass.db connection.
 * @param config - resolved recommendation and reminder tunables.
 * @param candidatesSlot - optional slot populated when `storageDomain` is mounted.
 */
export function registerReportDataRoutes(
  ctx: Context,
  database: () => DatabaseSync,
  config: RecommendationRouteConfig,
  candidatesSlot: CandidatesReaderSlot,
): void {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: REPORT_META_PATH,
    handler: (req, res) => serve(ctx, req, res, async (body): Promise<ReportMetaReply> => {
      const { sessionId, reportId } = accessOf(body)
      const { batch, runIds, scopePrefixes } = await authorizeReportAccess(ctx, database, sessionId, reportId)
      return {
        batchId: batch.batchId,
        reportId,
        lane: batch.lane,
        laneLabel: LANE_LABELS[batch.lane] ?? batch.lane,
        date: sessionId.slice(`luopan-${batch.lane}-`.length),
        executedAt: batch.beijingTime,
        runIds,
        ...reportSummaryFields(batch),
        scopePrefixes,
        scopes: listReportBoardScopes(database(), runIds, scopePrefixes),
        scopeCounts: countReportBatchEventsByScope(database(), {
          batchId: batch.batchId,
          scopePrefix: batch.summary.scopePrefix,
        }),
        eventTypes: [...EVENT_TYPES],
        candidatesEnabled: candidatesSlot.current !== undefined,
      }
    }),
  }), `luopan-report: POST ${REPORT_META_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: REPORT_EVENTS_PATH,
    handler: (req, res) => serve(ctx, req, res, async (body): Promise<ReportEventsReply> => {
      const { sessionId, reportId } = accessOf(body)
      const { batch, runIds } = await authorizeReportAccess(ctx, database, sessionId, reportId)
      const sort = body.sort === 'rank' ? 'rank' : 'delta'
      const runId = runIdOf(body, runIds)
      const scopeKey = filterOf(body.scopeKey)
      if (scopeKey !== undefined && !scopeKey.startsWith(batch.summary.scopePrefix)) {
        throw new DeliveryError(400, 'scopeKey is outside the lane scope')
      }
      const eventType = filterOf(body.eventType)
      const category = filterOf(body.category)
      const search = filterOf(body.search)
      const { offset, limit } = pageOf(body)
      const query = {
        batchId: batch.batchId,
        scopePrefix: batch.summary.scopePrefix,
        ...runId === undefined ? {} : { runId },
        ...scopeKey === undefined ? {} : { scopeKey },
        ...eventType === undefined ? {} : { eventType },
        ...category === undefined ? {} : { category },
        ...search === undefined ? {} : { search },
        sort,
        offset,
        limit,
      } as const
      const rows = listReportBatchEvents(database(), query)
      const total = countReportBatchEvents(database(), query)
      const next = offset + rows.length
      return { rows, total, nextCursor: next < total ? String(next) : null }
    }),
  }), `luopan-report: POST ${REPORT_EVENTS_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: REPORT_BOARD_PATH,
    handler: (req, res) => serve(ctx, req, res, async (body): Promise<ReportBoardReply> => {
      const { sessionId, reportId } = accessOf(body)
      const { batch, runIds } = await authorizeReportAccess(ctx, database, sessionId, reportId)
      const scopePrefix = batch.summary.scopePrefix
      const runId = runIdOf(body, runIds) ?? runIds.at(-1)
      if (runId === undefined) {
        return { rows: [], total: 0, nextCursor: null, runId: '' }
      }
      const scopeKey = filterOf(body.scopeKey)
      if (scopeKey !== undefined && !scopeKey.startsWith(scopePrefix)) {
        throw new DeliveryError(400, 'scopeKey is outside the lane scope')
      }
      const category = filterOf(body.category)
      const search = filterOf(body.search)
      const { offset, limit } = pageOf(body)
      const query = {
        runId,
        scopePrefix,
        ...scopeKey === undefined ? {} : { scopeKey },
        ...category === undefined ? {} : { category },
        ...search === undefined ? {} : { search },
        offset,
        limit,
      } as const
      const rows = listReportBoardRows(database(), query)
      const total = countReportBoardRows(database(), query)
      const next = offset + rows.length
      return { rows, total, nextCursor: next < total ? String(next) : null, runId }
    }),
  }), `luopan-report: POST ${REPORT_BOARD_PATH}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: REPORT_RECOMMENDATIONS_PATH,
    handler: (req, res) => serve(ctx, req, res, async (body): Promise<ReportRecommendationsReply> => {
      const { sessionId, reportId } = accessOf(body)
      const { batch, runIds } = await authorizeReportAccess(ctx, database, sessionId, reportId)
      const limit = recommendationLimitOf(body, config.recommendationLimit)
      return buildRecommendations(database(), config, candidatesSlot, batch, runIds, limit)
    }),
  }), `luopan-report: POST ${REPORT_RECOMMENDATIONS_PATH}`)
}

/**
 * Build the scoring query of one authorized report batch from the configured tunables.
 * @param config - resolved recommendation tunables.
 * @param batch - authorized report batch.
 * @param runIds - the batch's frozen rounds.
 * @returns the query `selectReportRecommendations` scores.
 */
export function recommendationQueryOf(
  config: RecommendationRouteConfig,
  batch: ReportBatch,
  runIds: readonly string[],
): ReportRecommendationQuery {
  return {
    batchId: batch.batchId,
    runIds,
    scopePrefix: batch.summary.scopePrefix,
    historyRounds: config.recommendationHistoryRounds,
    surgeDeltaThreshold: config.surgeDeltaThreshold,
    lowPriceCeiling: config.lowPriceCautionMax,
    highPriceFloor: config.highPriceCautionMin,
    ultraLowPriceMax: config.ultraLowPriceMax,
  }
}

/**
 * Score one authorized report batch and rank it under the tenant's lane feedback.
 * The report panel and the Agent tool both answer from this result.
 * @param db - open read-only compass.db connection.
 * @param config - resolved recommendation and reminder tunables.
 * @param candidatesSlot - slot holding the lane feedback reader when `storageDomain` is mounted.
 * @param batch - authorized report batch.
 * @param runIds - the batch's frozen rounds.
 * @param limit - primary basket size, already bounded by the caller.
 * @returns the primary basket, backups, follow-up counts, and active preferences.
 */
export async function buildRecommendations(
  db: DatabaseSync,
  config: RecommendationRouteConfig,
  candidatesSlot: CandidatesReaderSlot,
  batch: ReportBatch,
  runIds: readonly string[],
  limit: number,
): Promise<ReportRecommendationsReply> {
  const reader = candidatesSlot.current
  const laneState = reader === undefined
    ? emptyLaneFeedbackState()
    : await reader.readLaneState(batch.lane, Date.now())
  const ranked = rankRecommendationsForTenant(
    selectReportRecommendations(db, recommendationQueryOf(config, batch, runIds)),
    laneState,
    limit,
    config.recommendationCategoryCap,
  )
  return {
    items: ranked.items,
    backups: ranked.backups,
    totalEligible: ranked.totalEligible,
    candidatesEnabled: laneState.candidatesEnabled,
    pickedCount: laneState.pickedCount,
    pendingFollowUpCount: laneState.pendingFollowUpCount,
    dueFollowUpCount: laneState.dueFollowUpCount,
    feedbackReminderDays: config.feedbackReminderDays,
    preferences: laneState.preferences,
  }
}
