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
 * The `picks` lane reads its batch from the recommendation store `picks.db`
 * instead (see `picks.ts`): same daily Session shape (`luopan-picks-<date>`,
 * titled `推荐 · <date>`), its own `luopan/picks-published` card event and
 * `luopanPicks` projection, and no scope check, because a pick batch is a
 * curated sheet rather than a slice of the collector's boards.
 *
 * Deliveries are serialized through one in-plugin queue: read-then-append of
 * the report sequence must not interleave across concurrent requests.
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
import { resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Context } from '@deepseek-ai/cordis'
import { readBoundedBody } from '@deepseek-ai/dsh-host-webserver'
import z from '@deepseek-ai/schemastery'
import { z as zod } from 'zod'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-session'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import type {} from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-session-persistence'
import {
  getReportBatch,
  getReportBatchRunIds,
  openCompassDatabase,
} from '@deepseek-ai/dsh-experimental-tool-luopan/db'
import type {} from '@deepseek-ai/dsh-experimental-tool-luopan/report-access'
import type { LuopanReportPublished } from './types.ts'
import { readReportRecord, REPORT_RECORD } from './records.ts'
import { authorizeReportAccess, registerReportDataRoutes, reportSummaryFields } from './report-data.ts'
import { luopanReportsOf, provideLuopanReportProjection, setLuopanReportProjection } from './report-projection.ts'
import { DeliveryError, sendJson } from './http-util.ts'
import { registerCandidateRoutes } from './candidates.ts'
import { beijingDate, openDailySession, type DeliveryReply, type DeliveryRequest } from './daily-session.ts'
import { openPicksDatabase } from './picks-db.ts'
import { PICKS_LABEL, PICKS_LANE, registerPicks } from './picks.ts'

export type { LuopanPicksPublished, LuopanPicksState, LuopanReportPublished, LuopanReportRef, LuopanReportState } from './types.ts'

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
const LANE_LABELS: Record<string, string> = { main: '大盘', acc: '服配', [PICKS_LANE]: PICKS_LABEL }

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
  /** Absolute path of the recommendation store `picks.db` the `picks` lane reads. */
  picksDbPath?: string
  /** Require the luopan-picks-access plugin for recommendation operations. */
  requirePicksAccess?: boolean
}

/** Schemastery validator/default for {@link Config}. */
export const Config: z<Config> = z.object({
  requirePicksAccess: z.boolean().default(false).description('Require the luopan-picks-access plugin for recommendation delivery and access.'),
  tokenFile: z.string().default('gateway/.luopan-internal-token').description('Shared internal token file, resolved against the backend working directory.'),
  dbPath: z.string().default('D:\\hyk_sort\\apps\\luopan\\data\\compass.db').description("Absolute path of the luopan collector's compass.db."),
  busyTimeoutMs: z.number().default(10_000).description("Milliseconds one statement waits for the collector's write lock."),
  defaultWorkspace: z.string().default('').description('Workspace registry id or path used when a delivery names none; empty leaves the Session unassigned.'),
  picksDbPath: z.string().default('D:\\hyk_sort\\apps\\luopan-picks\\picks.db').description('Absolute path of the recommendation store picks.db read by the picks lane.'),
})

/** Config after schemastery applies field defaults. */
export type ResolvedConfig = Required<Config>

/**
 * Resolve the post-default config.
 * @param config - plugin configuration with schemastery defaults applied.
 * @returns the fully resolved configuration.
 */
export function resolveConfig(config: Config): ResolvedConfig {
  return {
    requirePicksAccess: config.requirePicksAccess ?? false,
    tokenFile: config.tokenFile ?? 'gateway/.luopan-internal-token',
    dbPath: config.dbPath ?? 'D:\\hyk_sort\\apps\\luopan\\data\\compass.db',
    busyTimeoutMs: config.busyTimeoutMs ?? 10_000,
    defaultWorkspace: config.defaultWorkspace ?? '',
    picksDbPath: config.picksDbPath ?? 'D:\\hyk_sort\\apps\\luopan-picks\\picks.db',
  }
}

/** Host-only projection state schema for the per-Session delivery index. */
const luopanReportStateSchema = zod.object({
  reports: zod.array(zod.object({ batchId: zod.string(), reportId: zod.string(), scopePrefixes: zod.array(zod.string()) })),
})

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

/** The relative deep link one published card answers with. */
function reportDeepLink(sessionId: string, reportId: string): string {
  return `/?session=${encodeURIComponent(sessionId)}&report=${encodeURIComponent(reportId)}`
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
  const { session, sessionId } = await openDailySession(ctx, resolved.defaultWorkspace, delivery, date)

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
  appendPluginRecord(session, REPORT_RECORD, payload)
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
  provideLuopanReportProjection(ctx)
  const tokenFile = resolve(resolved.tokenFile)
  let connection: DatabaseSync | undefined
  // The database is a machine-local file outside the sandbox root; opening it
  // on first use keeps plugin load independent of the deployment machine.
  const database = (): DatabaseSync => (connection ??= openCompassDatabase(resolved.dbPath, resolved.busyTimeoutMs))
  ctx.effect(() => () => {
    connection?.close()
    connection = undefined
  }, 'luopan-report: compass.db connection')
  let picksConnection: DatabaseSync | undefined
  const picksDatabase = (): DatabaseSync => (picksConnection ??= openPicksDatabase(resolved.picksDbPath, resolved.busyTimeoutMs))
  ctx.effect(() => () => {
    picksConnection?.close()
    picksConnection = undefined
  }, 'luopan-report: picks.db connection')
  const picks = registerPicks(ctx, picksDatabase, resolved.requirePicksAccess)

  registerReportDataRoutes(ctx, database)
  // Candidates need durable tenant storage; a composition without it serves
  // the report routes alone, and the panel hides its candidate controls.
  ctx.inject(['storageDomain'], (scope: Context) => {
    registerCandidateRoutes(scope, database)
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
    stateVersion: 3,
    stateSchema: luopanReportStateSchema,
    init: () => ({ reports: [] }),
    apply: (state, event) => {
      const report = readReportRecord(event)
      if (report === undefined || state.reports.some(ref => ref.batchId === report.batchId)) return state
      return {
        reports: [...state.reports, {
          batchId: report.batchId,
          reportId: report.reportId,
          scopePrefixes: report.scopePrefixes,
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
  let queue: Promise<void> = Promise.all([reportProjection.then(() => undefined, () => undefined), picks.ready]).then(() => undefined)
  const enqueue = <T>(job: () => Promise<T>): Promise<T> => {
    const result = queue.then(job)
    queue = result.then(() => undefined, () => undefined)
    return result
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: DELIVERIES_PATH,
    auth: 'anonymous',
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
        const isPicks = delivery.lane === PICKS_LANE ||
          ((delivery.lane === 'main' || delivery.lane === 'acc') && delivery.batchId.startsWith('picks-'))
        const reply = await enqueue(() => isPicks
          ? picks.deliver(delivery, resolved.defaultWorkspace)
          : deliver(ctx, resolved, database, delivery))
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
