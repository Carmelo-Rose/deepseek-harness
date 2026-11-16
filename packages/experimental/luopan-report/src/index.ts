/**
 * Luopan report delivery host plugin: the tenant-backend half of the
 * collector → gateway → backend report pipeline.
 *
 *   POST /__luopan/internal/deliveries
 *   { version: 1, lane, batchId, user, workspace, scopePrefixes }
 *
 * The gateway has already authenticated the collector, pinned the lane →
 * recipient mapping, and started this backend; this route re-validates the
 * same shared internal token (`x-dsh-luopan-token`, read per request so
 * rotation needs no restart) and then folds the delivery into the tenant's
 * daily report Session without touching the model:
 *
 *   1. Read the frozen batch from the collector's `compass.db` (read-only).
 *      The batch's `beijing_time` decides the Beijing calendar date, which
 *      makes the Session id deterministic: `luopan-<lane>-<YYYY-MM-DD>`.
 *   2. `sessionController.create({ sessionId, workspaceId })` creates the
 *      daily Session on the first delivery; later deliveries resume it. The first also sets the title
 *      `罗盘<laneLabel> · <date>`.
 *   3. A host-only Session projection (`luopanReports`) folds every
 *      published card into a batch → reportId index. A repeated `batchId`
 *      answers with the original coordinates and appends nothing; a new one
 *      gets `reports.length + 1` as its `reportId`. The projection rebuilds
 *      from the event log on resume, so idempotency survives restarts.
 *   4. The `luopan/report-published` event is appended and `sessions.flush`
 *      is awaited before the route answers — the gateway's reply only
 *      reports success once the card is durable.
 *
 * Deliveries are serialized through one in-plugin queue: read-then-append of
 * the report sequence must not interleave across concurrent requests.
 *
 * When the composition mounts a tool registry, the plugin also registers the
 * selection tools in `selection-tools.ts`: `luopan_recommendations` always,
 * `luopan_candidates` and `luopan_feedback` only beside `storageDomain`.
 *
 * The returned `url` is a relative deep link `/?session=<id>&report=<n>`;
 * the collector prefixes its configured public base for the WeCom summary,
 * and the web client plus the signed-login redirect own actually resolving
 * it. No full product row enters the Session log — the event
 * stores coordinates and summary statistics only.
 * @module @deepseek-ai/dsh-experimental-luopan-report
 */

import { createHash, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { basename, isAbsolute, resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Context } from '@deepseek-ai/cordis'
import { readBoundedBody } from '@deepseek-ai/dsh-host-webserver'
import z from '@deepseek-ai/schemastery'
import { z as zod } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-session-persistence'
import { WorkspaceId, type Workspace } from '@deepseek-ai/dsh-workspace'
import {
  getReportBatch,
  getReportBatchRunIds,
  openCompassDatabase,
} from '@deepseek-ai/dsh-experimental-tool-luopan/db'
import type {} from '@deepseek-ai/dsh-experimental-tool-luopan/report-access'
import type { LuopanReportPublished } from './types.ts'
import { authorizeReportAccess, registerReportDataRoutes, reportSummaryFields } from './report-data.ts'
import { luopanReportsOf, setLuopanReportProjection } from './report-projection.ts'
import { DeliveryError, sendJson } from './http-util.ts'
import { registerCandidateRoutes } from './candidates.ts'
import type { CandidatesReaderSlot } from './candidates.ts'
import { registerCandidateTools, registerRecommendationTool } from './selection-tools.ts'

export type { LuopanReportPublished, LuopanReportRef, LuopanReportState } from './types.ts'

/** Cordis plugin name. */
export const name = 'luopan-report'
/**
 * The route carrier, the trust fence guarding the browser-facing report data
 * routes, the Session business API, the store, workspaces, the projection
 * registry, and the on-disk existence check the report data routes use to
 * avoid creating a Session just to prove one is absent.
 */
export const inject = ['webServer', 'connection', 'sessionController', 'sessions', 'workspaceRegistry', 'sessionProjections', 'sessionPersistence']

/** The one route this plugin serves. */
export const DELIVERIES_PATH = '/__luopan/internal/deliveries'
/** Header carrying the shared internal token, matching the gateway hop. */
export const TOKEN_HEADER = 'x-dsh-luopan-token'

/** A delivery envelope is tiny; anything larger is not a delivery. */
const MAX_BODY_BYTES = 16_384
/** lane names land inside the deterministic Session id, so keep their alphabet tight. */
const LANE_NAME = /^[a-z0-9-]{1,64}$/
/** batchId is a collector-computed digest; same alphabet the gateway enforces. */
const BATCH_ID = /^[A-Za-z0-9._:-]{1,200}$/

/** Lane names with a fixed human label; anything else renders as its own name. */
const LANE_LABELS: Record<string, string> = { main: '大盘', acc: '服配' }

/** Plugin config for the luopan report host plugin. */
export interface Config {
  /**
   * Shared internal token file. Relative paths resolve against the backend's
   * working directory, which the gateway supervisor sets to the repository
   * root. Must name the same file the gateway's `luopan.tokenFile` names.
   */
  tokenFile?: string
  /** Absolute path of the luopan collector's `compass.db` on this machine. */
  dbPath?: string
  /** How long one statement waits for the collector's write lock, in milliseconds. */
  busyTimeoutMs?: number
  /** Workspace registry id or path used when a delivery names no workspace. */
  defaultWorkspace?: string
  /** Primary recommended product count returned per report when the request names no limit. */
  recommendationLimit?: number
  /** Recent snapshot rounds inspected for multi-round trajectory and climb consistency. */
  recommendationHistoryRounds?: number
  /** Maximum primary slots one category takes while other categories still have candidates. */
  recommendationCategoryCap?: number
  /** Single-round rank climb threshold classifying a surging dark horse. */
  surgeDeltaThreshold?: number
  /** Price ceiling in CNY at or below which `low_price_margin` caution is raised. */
  lowPriceCautionMax?: number
  /** Price floor in CNY at or above which `high_price_ticket` caution is raised. */
  highPriceCautionMin?: number
  /** Price ceiling in CNY at or below which ultra-low-price items lose recommendation score. */
  ultraLowPriceMax?: number
  /** Days a dismissed product stays excluded from recommendations; `0` disables cooldown exclusion. */
  dismissCooldownDays?: number
  /** Days after picking a candidate in `pending` state before outcome follow-up is flagged due. */
  feedbackReminderDays?: number
}

/** Schemastery validator/default for {@link Config}. */
export const Config: z<Config> = z.object({
  tokenFile: z.string().default('gateway/.luopan-internal-token').description('Shared internal token file, resolved against the backend working directory.'),
  dbPath: z.string().default('D:\\hyk_sort\\apps\\luopan\\data\\compass.db').description("Absolute path of the luopan collector's compass.db."),
  busyTimeoutMs: z.number().default(10_000).description("Milliseconds one statement waits for the collector's write lock."),
  defaultWorkspace: z.string().default('').description('Workspace registry id or path used when a delivery names none; empty leaves the Session unassigned.'),
  recommendationLimit: z.number().default(8).description('Primary recommended product count returned per report when the request names no limit.'),
  recommendationHistoryRounds: z.number().default(5).description('Recent snapshot rounds inspected for multi-round trajectory and climb consistency.'),
  recommendationCategoryCap: z.number().default(2).description('Maximum primary slots one category takes while other categories still have candidates.'),
  surgeDeltaThreshold: z.number().default(50).description('Single-round rank climb threshold classifying a surging dark horse.'),
  lowPriceCautionMax: z.number().default(15).description('Price ceiling in CNY at or below which low_price_margin caution is raised.'),
  highPriceCautionMin: z.number().default(199).description('Price floor in CNY at or above which high_price_ticket caution is raised.'),
  ultraLowPriceMax: z.number().default(9.9).description('Price ceiling in CNY at or below which ultra-low-price items lose recommendation score.'),
  dismissCooldownDays: z.number().default(7).description('Days a dismissed product stays excluded from recommendations.'),
  feedbackReminderDays: z.number().default(3).description('Days after picking a pending candidate before outcome follow-up is flagged due.'),
})

/** Config after schemastery applies field defaults. */
export type ResolvedConfig = Required<Config>

/**
 * Resolve and validate the post-default config, failing loud on invalid thresholds.
 * @param config - plugin configuration with schemastery defaults applied.
 * @returns the fully resolved configuration.
 */
export function resolveConfig(config: Config): ResolvedConfig {
  const recommendationLimit = config.recommendationLimit ?? 8
  const recommendationHistoryRounds = config.recommendationHistoryRounds ?? 5
  const recommendationCategoryCap = config.recommendationCategoryCap ?? 2
  const surgeDeltaThreshold = config.surgeDeltaThreshold ?? 50
  const lowPriceCautionMax = config.lowPriceCautionMax ?? 15
  const highPriceCautionMin = config.highPriceCautionMin ?? 199
  const ultraLowPriceMax = config.ultraLowPriceMax ?? 9.9
  const dismissCooldownDays = config.dismissCooldownDays ?? 7
  const feedbackReminderDays = config.feedbackReminderDays ?? 3
  if (!Number.isInteger(recommendationLimit) || recommendationLimit < 1) {
    throw new Error(`luopan-report: recommendationLimit must be a positive integer, got ${JSON.stringify(recommendationLimit)}`)
  }
  if (!Number.isInteger(recommendationHistoryRounds) || recommendationHistoryRounds < 1) {
    throw new Error(`luopan-report: recommendationHistoryRounds must be a positive integer, got ${JSON.stringify(recommendationHistoryRounds)}`)
  }
  if (!Number.isInteger(recommendationCategoryCap) || recommendationCategoryCap < 1) {
    throw new Error(`luopan-report: recommendationCategoryCap must be a positive integer, got ${JSON.stringify(recommendationCategoryCap)}`)
  }
  if (!Number.isFinite(surgeDeltaThreshold) || surgeDeltaThreshold < 1) {
    throw new Error(`luopan-report: surgeDeltaThreshold must be >= 1, got ${JSON.stringify(surgeDeltaThreshold)}`)
  }
  if (
    !Number.isFinite(lowPriceCautionMax)
    || lowPriceCautionMax < 0
    || !Number.isFinite(highPriceCautionMin)
    || highPriceCautionMin <= lowPriceCautionMax
  ) {
    throw new Error('luopan-report: lowPriceCautionMax must be >= 0 and below highPriceCautionMin')
  }
  if (!Number.isFinite(ultraLowPriceMax) || ultraLowPriceMax < 0) {
    throw new Error(`luopan-report: ultraLowPriceMax must be >= 0, got ${JSON.stringify(ultraLowPriceMax)}`)
  }
  if (
    !Number.isFinite(dismissCooldownDays)
    || dismissCooldownDays < 0
    || !Number.isFinite(feedbackReminderDays)
    || feedbackReminderDays < 0
  ) {
    throw new Error('luopan-report: dismissCooldownDays and feedbackReminderDays must be non-negative')
  }
  return {
    tokenFile: config.tokenFile ?? 'gateway/.luopan-internal-token',
    dbPath: config.dbPath ?? 'D:\\hyk_sort\\apps\\luopan\\data\\compass.db',
    busyTimeoutMs: config.busyTimeoutMs ?? 10_000,
    defaultWorkspace: config.defaultWorkspace ?? '',
    recommendationLimit,
    recommendationHistoryRounds,
    recommendationCategoryCap,
    surgeDeltaThreshold,
    lowPriceCautionMax,
    highPriceCautionMin,
    ultraLowPriceMax,
    dismissCooldownDays,
    feedbackReminderDays,
  }
}

/** Host-only projection state schema for the per-Session delivery index. */
const luopanReportStateSchema = zod.object({
  reports: zod.array(zod.object({ batchId: zod.string(), reportId: zod.string(), scopePrefixes: zod.array(zod.string()) })),
})

/** One validated delivery envelope as the gateway forwards it. */
interface DeliveryRequest {
  lane: string
  batchId: string
  user: string
  workspace: string
  scopePrefixes: string[]
}

/** The JSON answer both the gateway and the collector relay back. */
interface DeliveryReply {
  reportId: string
  sessionId: string
  url: string
  duplicate: boolean
}

/** The shared token, read per request so rotating it needs no restart. */
function readToken(tokenFile: string): string | undefined {
  try {
    const token = readFileSync(tokenFile, 'utf8').trim()
    return token === '' ? undefined : token
  } catch {
    return undefined
  }
}

/** Constant-time comparison without leaking length through early exit. */
function tokenMatches(expected: string, presented: string): boolean {
  const left = createHash('sha256').update(expected).digest()
  const right = createHash('sha256').update(presented).digest()
  return timingSafeEqual(left, right)
}

/** Validate one delivery body at the wire. */
function parseDelivery(text: string): DeliveryRequest | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
  const { version, lane, batchId, user, workspace, scopePrefixes } = parsed as Record<string, unknown>
  if (version !== 1) return undefined
  if (typeof lane !== 'string' || !LANE_NAME.test(lane)) return undefined
  if (typeof batchId !== 'string' || !BATCH_ID.test(batchId)) return undefined
  if (typeof user !== 'string') return undefined
  if (typeof workspace !== 'string') return undefined
  if (!Array.isArray(scopePrefixes) || scopePrefixes.some(entry => typeof entry !== 'string')) return undefined
  return { lane, batchId, user, workspace, scopePrefixes: scopePrefixes as string[] }
}

/** The Beijing calendar date (`YYYY-MM-DD`) one frozen instant belongs to. */
function beijingDate(iso: string): string {
  const time = Date.parse(iso)
  if (Number.isNaN(time)) throw new DeliveryError(400, 'invalid batch timestamp')
  const base = time
  // UTC clock shifted one zone east: the UTC calendar fields of the shifted
  // instant are exactly Beijing's, with no Intl/locale dependence.
  return new Date(base + 8 * 3_600_000).toISOString().slice(0, 10)
}

/** The relative deep link one published card answers with. */
function reportDeepLink(sessionId: string, reportId: string): string {
  return `/?session=${encodeURIComponent(sessionId)}&report=${encodeURIComponent(reportId)}`
}

/**
 * Resolve the report workspace: a registered id, or a directory path. An
 * absolute path nobody registered yet is created and registered on first
 * delivery (the same mkdir + register the web UI performs), so a recipient
 * needs no manual setup. The path only ever comes from the gateway's pinned
 * lane table, never from the collector.
 * @param ctx - plugin context carrying the workspace registry.
 * @param name - workspace id or directory path.
 * @returns the workspace, or absence for an unknown relative name.
 */
async function reportWorkspace(ctx: Context, name: string): Promise<Workspace | undefined> {
  const byId = ctx.workspaceRegistry.get(WorkspaceId(name))
  if (byId !== undefined) return byId
  if (!isAbsolute(name)) return undefined
  await mkdir(name, { recursive: true })
  return await ctx.workspaceRegistry.resolveByPath(name)
    ?? await ctx.workspaceRegistry.create(name, basename(name))
}

/**
 * Fold one validated delivery into the tenant's daily report Session.
 * @param ctx - plugin context carrying the injected services.
 * @param resolved - post-default configuration.
 * @param database - lazy read-only compass.db connection.
 * @param delivery - the validated request body.
 * @returns the report coordinates the gateway relays to the collector.
 */
async function deliver(
  ctx: Context,
  resolved: ResolvedConfig,
  database: () => DatabaseSync,
  delivery: DeliveryRequest,
): Promise<DeliveryReply> {
  const batch = getReportBatch(database(), delivery.batchId)
  if (batch === undefined) {
    throw new DeliveryError(404, `batch ${delivery.batchId} not found in compass.db`)
  }
  if (batch.lane !== delivery.lane) {
    throw new DeliveryError(400, `batch ${delivery.batchId} belongs to lane ${JSON.stringify(batch.lane)}, not ${JSON.stringify(delivery.lane)}`)
  }
  const runIds = getReportBatchRunIds(database(), delivery.batchId)
  if (batch.summary.scopePrefix === '' || !delivery.scopePrefixes.some(prefix => prefix !== '' && batch.summary.scopePrefix.startsWith(prefix))) {
    throw new DeliveryError(403, 'batch is outside the authorized lane scope')
  }
  const date = beijingDate(batch.beijingTime)
  const sessionId = brandString<SessionId>(`luopan-${delivery.lane}-${date}`)

  const workspaceName = delivery.workspace !== '' ? delivery.workspace : resolved.defaultWorkspace
  const workspace = workspaceName === '' ? undefined : await reportWorkspace(ctx, workspaceName)
  if (workspaceName !== '' && workspace === undefined) {
    throw new DeliveryError(400, `workspace ${JSON.stringify(workspaceName)} resolves to nothing in this tenant`)
  }
  let session = ctx.sessions.get(sessionId)
  if (session === undefined && await ctx.sessionPersistence.stat(sessionId) !== undefined) {
    const result = await ctx.sessionController.resolveAgent(sessionId)
    if ('error' in result) throw result.error
    session = result.agent.session
  } else if (session === undefined) {
    const created = await ctx.sessionController.create({
      sessionId,
      ...workspace === undefined ? {} : { workspaceId: workspace.id },
    })
    if (created.sessionId !== sessionId) throw new DeliveryError(502, `session ${sessionId} was not created`)
    session = ctx.sessions.get(sessionId)
  }
  if (session === undefined) {
    throw new DeliveryError(502, `session ${sessionId} is unavailable right after create`)
  }
  if (workspace !== undefined) await workspace.attachSession(sessionId)

  const reports = luopanReportsOf(ctx, session)
  const existing = reports.find(ref => ref.batchId === delivery.batchId)
  if (existing !== undefined) {
    await ctx.sessions.flush(session)
    return {
      reportId: existing.reportId,
      sessionId,
      url: reportDeepLink(sessionId, existing.reportId),
      duplicate: true,
    }
  }

  if (reports.length === 0) {
    // The first card of the day names the daily Session; later cards keep it.
    await ctx.sessionController.rename({
      sessionId,
      title: `${LANE_LABELS[delivery.lane] ?? delivery.lane} · ${date}`,
    })
  }
  const reportId = String(reports.length + 1)
  const payload: LuopanReportPublished = {
    batchId: delivery.batchId,
    reportId,
    lane: delivery.lane,
    laneLabel: LANE_LABELS[delivery.lane] ?? delivery.lane,
    date,
    executedAt: batch.beijingTime,
    runIds,
    ...reportSummaryFields(batch),
    scopePrefixes: delivery.scopePrefixes,
  }
  session.append('luopan/report-published', payload)
  // The reply only reports success once the card is durable; the collector
  // otherwise keeps the batch pending and republishes it unchanged.
  await ctx.sessions.flush(session)
  return { reportId, sessionId, url: reportDeepLink(sessionId, reportId), duplicate: false }
}

/**
 * Register the projection and the deliveries route.
 * @param ctx - Cordis context carrying the injected services.
 * @param config - plugin configuration; schemastery has already applied every default.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = resolveConfig(config)
  const tokenFile = resolve(resolved.tokenFile)
  let connection: DatabaseSync | undefined
  // The database is a machine-local file outside the sandbox root; opening it
  // on first use keeps plugin load independent of the deployment machine.
  const database = (): DatabaseSync => (connection ??= openCompassDatabase(resolved.dbPath, resolved.busyTimeoutMs))
  ctx.effect(() => () => {
    connection?.close()
    connection = undefined
  }, 'luopan-report: compass.db connection')

  const candidatesSlot: CandidatesReaderSlot = {}
  registerReportDataRoutes(ctx, database, resolved, candidatesSlot)
  // Candidates need durable tenant storage; a composition without it serves
  // the report routes alone, and the panel hides its candidate controls.
  const selectionTools = { database, config: resolved, candidatesSlot }
  // The model tools are optional: a composition without a tool registry still
  // delivers reports and serves the panel.
  ctx.inject(['tools'], (scope: Context) => {
    registerRecommendationTool(scope, selectionTools)
  })
  ctx.inject(['storageDomain'], (scope: Context) => {
    const store = registerCandidateRoutes(scope, database, {
      dismissCooldownDays: resolved.dismissCooldownDays,
      feedbackReminderDays: resolved.feedbackReminderDays,
    }, candidatesSlot)
    scope.inject(['tools'], (toolScope: Context) => {
      registerCandidateTools(toolScope, selectionTools, store)
    })
  })
  ctx.provide('luopanReportAccess', {
    resolve: async (sessionId, reportId) => {
      const { batch, runIds, scopePrefixes } = await authorizeReportAccess(ctx, database, sessionId, reportId)
      return { batchId: batch.batchId, runIds, scopePrefixes }
    },
  })

  // Per-Session batch → reportId index; host-only, never sent to clients.
  const reportProjection = ctx.sessionProjections.register({
    key: 'luopanReports',
    stateVersion: 2,
    stateSchema: luopanReportStateSchema,
    init: () => ({ reports: [] }),
    apply: (state, event) => {
      if (event.type !== 'luopan/report-published') return state
      if (state.reports.some(ref => ref.batchId === event.data.batchId)) return state
      return {
        reports: [...state.reports, {
          batchId: event.data.batchId,
          reportId: event.data.reportId,
          scopePrefixes: event.data.scopePrefixes,
        }],
      }
    },
  })

  ctx.effect(() => {
    let live = true
    void reportProjection.then((handle) => {
      if (live) setLuopanReportProjection(ctx, handle)
    }, (error: unknown) => { ctx.logger.warn(`luopan-report: report projection unavailable: ${String(error)}`) })
    return () => {
      live = false
      setLuopanReportProjection(ctx, undefined)
    }
  }, 'luopan-report: report projection reader')

  // Read-then-append of the report sequence must not interleave across
  // concurrent deliveries, or two batches could claim the same reportId.
  // The first delivery also waits for the report index to become readable.
  let queue: Promise<void> = reportProjection.then(() => undefined, () => undefined)
  const enqueue = <T>(job: () => Promise<T>): Promise<T> => {
    const result = queue.then(job)
    queue = result.then(() => undefined, () => undefined)
    return result
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: DELIVERIES_PATH,
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        res.writeHead(405, { allow: 'POST' })
        res.end()
        return
      }
      // An unconfigured token file means this deployment serves no endpoint
      // at all; say so with the same flat 404 the gateway uses.
      const token = readToken(tokenFile)
      if (token === undefined) {
        sendJson(res, 404, { error: 'not found' })
        return
      }
      const presented = req.headers[TOKEN_HEADER]
      if (typeof presented !== 'string' || !tokenMatches(token, presented)) {
        sendJson(res, 401, { error: 'unauthorized' })
        return
      }
      const raw = await readBoundedBody(req, MAX_BODY_BYTES)
      if (raw === null) {
        sendJson(res, 413, { error: 'body too large' })
        return
      }
      const delivery = parseDelivery(raw)
      if (delivery === undefined) {
        sendJson(res, 400, { error: 'expected { version: 1, lane, batchId, user, workspace, scopePrefixes }' })
        return
      }
      try {
        const reply = await enqueue(() => deliver(ctx, resolved, database, delivery))
        sendJson(res, 200, reply)
      } catch (error) {
        if (error instanceof DeliveryError) {
          sendJson(res, error.status, { error: error.message })
        } else {
          // The collector records this reply and nothing else from this process, so
          // the failing message has to travel back with it to be diagnosable.
          ctx.logger.error('luopan-report: delivery %s failed: %s', delivery.batchId, String(error))
          sendJson(res, 500, { error: 'internal delivery failure', reason: String(error) })
        }
      }
    },
  }), `luopan-report: POST ${DELIVERIES_PATH}`)
}
