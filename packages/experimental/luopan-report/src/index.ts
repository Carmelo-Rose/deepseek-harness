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
import type {} from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-session-persistence'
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
import { readBuyerSubmission, registerBuyerSubmissions, storeBuyerSubmission } from './buyer-submissions.ts'
import { beijingDate, openDailySession, type DeliveryReply, type DeliveryRequest } from './daily-session.ts'
import { registerPickDeliveries } from './pick-delivery-route.ts'
import { storePickDelivery, type PickDeliverySource } from './pick-deliveries.ts'
import { openPicksDatabase } from './picks-db.ts'
import type {} from './picks-access.ts'
import { PICKS_LABEL, PICKS_LANE, registerPicks } from './picks.ts'
import {
  readNotionBuyer, resolveNotionHandoffs, syncNotionHandoffs, type NotionHandoffsConfig, type NotionHandoffsSettings,
} from './notion-handoffs.ts'
import { createPicksSupplement, type RecommendationTunables } from './picks-sources.ts'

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

/** Internal route that publishes a previously stored report or picks batch. */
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

/** One delivery source admitted by the tenant's private route. */
export interface PickDeliverySourceConfig extends Omit<PickDeliverySource, 'scoreBuyerBets'> {
  /** Omit to read this source's history without accepting new deliveries. */
  tokenFile?: string
  /** Omit to keep this source out of buyer bet settlement. */
  scoreBuyerBets?: boolean
}

type ResolvedPickDeliverySource = PickDeliverySource & { tokenFile: string }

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
  /** Require the separately mounted tenant grant for recommendation operations. */
  requirePicksAccess?: boolean
  /** Dedicated token file for direct buyer submissions. Empty disables writes. */
  buyerSubmissionTokenFile?: string
  /** Sources this tenant can read. Each may register its own write credential. */
  pickDeliverySources?: PickDeliverySourceConfig[]
  /**
   * Read-only copy of `compass.db` used to score algorithm picks.
   * Empty uses `$DSH_HOME/compass.db` when that file exists, and never the collector `dbPath`.
   */
  recommendationDbPath?: string
  /**
   * Buyer handoff snapshot: one CSV file, or a directory of 押注 CSV files.
   * Empty uses `$DSH_HOME/buyer-picks` when that directory exists.
   */
  buyerSnapshotPath?: string
  /** Read-only Notion handoffs for buyer history and 1688 selections. */
  notionHandoffs?: NotionHandoffsConfig | undefined
  /** How many algorithm rows one card keeps, highest score first. */
  recommendationLimit?: number
  /** Recent snapshot rounds inspected for a rank trajectory. */
  recommendationHistoryRounds?: number
  /** Single-round rank climb that classifies a sharp jump. */
  surgeDeltaThreshold?: number
  /** Price ceiling in CNY at or below which a low-price caution is recorded. */
  lowPriceCautionMax?: number
  /** Price floor in CNY at or above which a high-price caution is recorded. */
  highPriceCautionMin?: number
  /** Price ceiling in CNY at or below which an ultra-low price loses score. */
  ultraLowPriceMax?: number
}

/** Schemastery validator/default for {@link Config}. */
export const Config: z<Config> = z.object({
  tokenFile: z.string().default('gateway/.luopan-internal-token').description('Shared internal token file, resolved against the backend working directory.'),
  dbPath: z.string().default('D:\\hyk_sort\\apps\\luopan\\data\\compass.db').description("Absolute path of the luopan collector's compass.db."),
  busyTimeoutMs: z.number().default(10_000).description("Milliseconds one statement waits for the collector's write lock."),
  defaultWorkspace: z.string().default('').description('Workspace registry id or path used when a delivery names none; empty leaves the Session unassigned.'),
  picksDbPath: z.string().default('D:\\hyk_sort\\apps\\luopan-picks\\picks.db').description('Absolute path of the recommendation store picks.db read by the picks lane.'),
  requirePicksAccess: z.boolean().default(false).description('Require the luopan-picks-access plugin for recommendation delivery and access.'),
  buyerSubmissionTokenFile: z.string().default('').description('Dedicated token file for direct buyer submissions. Empty disables writes.'),
  pickDeliverySources: z.array(z.object({
    sourceId: z.string().required().description('Stable identifier of the selection source.'),
    legId: z.string().required().description('Identifier of the business leg shown in DSH.'),
    legLabel: z.string().required().description('Display label for the business leg.'),
    producerId: z.string().required().description('Identifier of the bot using this credential.'),
    tokenFile: z.string().default('').description('Dedicated credential file for this source. Empty makes this source read-only.'),
    scoreBuyerBets: z.boolean().default(false).description('Include this source in buyer settlement when the current revision is an eligible bet.'),
  })).default([]).description('Direct pick delivery sources visible in this tenant. Empty disables direct deliveries.'),
  recommendationDbPath: z.string().default('').description('Read-only compass.db copy for algorithm scores. Empty uses $DSH_HOME/compass.db and never dbPath.'),
  buyerSnapshotPath: z.string().default('').description('Buyer handoff CSV file or directory. Empty uses $DSH_HOME/buyer-picks.'),
  notionHandoffs: z.union([z.object({
    tokenFile: z.string().required().description('File containing the read-only Notion integration token.'),
    buyerDataSource: z.string().required().description('Notion data source UUID for buyer handoffs.'),
    sourcingDataSource: z.string().required().description('Notion data source UUID for 1688 handoffs.'),
    since: z.string().default('2026-11-24').description('First Beijing business date to sync.'),
    buyerThrough: z.union([z.string(), z.const(undefined)]).description('Last Beijing business date imported from Notion for buyer history. Required with direct submissions.'),
    pollMs: z.number().default(300_000).description('Milliseconds between completed Notion sync attempts.'),
  }), z.const(undefined)]).description('Read-only sync for buyer and 1688 handoffs. Omit to disable.'),
  recommendationLimit: z.number().default(8).description('Algorithm rows kept on one card, highest score first.'),
  recommendationHistoryRounds: z.number().default(5).description('Recent snapshot rounds inspected for a rank trajectory.'),
  surgeDeltaThreshold: z.number().default(50).description('Single-round rank climb that classifies a sharp jump.'),
  lowPriceCautionMax: z.number().default(15).description('Price ceiling in CNY at or below which a low-price caution is recorded.'),
  highPriceCautionMin: z.number().default(199).description('Price floor in CNY at or above which a high-price caution is recorded.'),
  ultraLowPriceMax: z.number().default(9.9).description('Price ceiling in CNY at or below which an ultra-low price loses score.'),
})

/** Config after schemastery applies field defaults. */
export type ResolvedConfig = Required<Omit<Config, 'notionHandoffs' | 'pickDeliverySources'>> & {
  notionHandoffs?: NotionHandoffsSettings
  pickDeliverySources: ResolvedPickDeliverySource[]
}

/**
 * Resolve the post-default config.
 * @param config - plugin configuration with schemastery defaults applied.
 * @returns the fully resolved configuration.
 */
export function resolveConfig(config: Config): ResolvedConfig {
  const tunables = recommendationTunables(config)
  const buyerSubmissionTokenFile = config.buyerSubmissionTokenFile?.trim() ?? ''
  const notionHandoffs = config.notionHandoffs === undefined ? undefined : resolveNotionHandoffs(config.notionHandoffs)
  if (buyerSubmissionTokenFile !== '' && notionHandoffs !== undefined && notionHandoffs.buyerThrough === undefined) {
    throw new Error('luopan-report: set notionHandoffs.buyerThrough to the last Notion buyer handoff date when enabling direct submissions')
  }
  return {
    tokenFile: config.tokenFile ?? 'gateway/.luopan-internal-token',
    dbPath: config.dbPath ?? 'D:\\hyk_sort\\apps\\luopan\\data\\compass.db',
    busyTimeoutMs: config.busyTimeoutMs ?? 10_000,
    defaultWorkspace: config.defaultWorkspace ?? '',
    picksDbPath: config.picksDbPath ?? 'D:\\hyk_sort\\apps\\luopan-picks\\picks.db',
    requirePicksAccess: config.requirePicksAccess ?? false,
    buyerSubmissionTokenFile,
    pickDeliverySources: resolvePickDeliverySources(config.pickDeliverySources ?? []),
    recommendationDbPath: config.recommendationDbPath ?? '',
    buyerSnapshotPath: config.buyerSnapshotPath ?? '',
    ...notionHandoffs === undefined ? {} : { notionHandoffs },
    ...tunables,
  }
}

function resolvePickDeliverySources(sources: readonly PickDeliverySourceConfig[]): ResolvedPickDeliverySource[] {
  const sourceIds = new Set<string>()
  const labelsByLeg = new Map<string, string>()
  const identifier = /^[a-z0-9][a-z0-9-]{0,63}$/
  return sources.map(({ sourceId, legId, legLabel, producerId, tokenFile, scoreBuyerBets }) => {
    const label = legLabel.trim()
    const credentialPath = tokenFile?.trim() ?? ''
    if (!identifier.test(sourceId) || sourceId === 'legacy-buyer' || sourceIds.has(sourceId)) {
      throw new Error(`luopan-report: invalid or duplicate pick delivery sourceId ${sourceId}`)
    }
    if (!identifier.test(legId) || legId === 'import' || !identifier.test(producerId)
      || label === '' || label.length > 48 || /\p{C}/u.test(label)) {
      throw new Error(`luopan-report: pick delivery source ${sourceId} needs a valid leg, label and producer`)
    }
    const previousLabel = labelsByLeg.get(legId)
    if (previousLabel !== undefined && previousLabel !== label) {
      throw new Error(`luopan-report: configure the same label for all pick delivery sources in leg ${legId}`)
    }
    sourceIds.add(sourceId)
    labelsByLeg.set(legId, label)
    return { sourceId, legId, legLabel: label, producerId, tokenFile: credentialPath, scoreBuyerBets: scoreBuyerBets ?? false }
  })
}

function recommendationTunables(config: Config): RecommendationTunables & {
  recommendationLimit: number
  recommendationHistoryRounds: number
  surgeDeltaThreshold: number
  lowPriceCautionMax: number
  highPriceCautionMin: number
  ultraLowPriceMax: number
} {
  const recommendationLimit = config.recommendationLimit ?? 8
  const recommendationHistoryRounds = config.recommendationHistoryRounds ?? 5
  const surgeDeltaThreshold = config.surgeDeltaThreshold ?? 50
  const lowPriceCautionMax = config.lowPriceCautionMax ?? 15
  const highPriceCautionMin = config.highPriceCautionMin ?? 199
  const ultraLowPriceMax = config.ultraLowPriceMax ?? 9.9
  if (!Number.isInteger(recommendationLimit) || recommendationLimit < 1) {
    throw new Error(`luopan-report: recommendationLimit must be a positive integer, got ${JSON.stringify(recommendationLimit)}`)
  }
  if (!Number.isInteger(recommendationHistoryRounds) || recommendationHistoryRounds < 1) {
    throw new Error(`luopan-report: recommendationHistoryRounds must be a positive integer, got ${JSON.stringify(recommendationHistoryRounds)}`)
  }
  if (!Number.isFinite(surgeDeltaThreshold) || surgeDeltaThreshold < 1) {
    throw new Error(`luopan-report: surgeDeltaThreshold must be >= 1, got ${JSON.stringify(surgeDeltaThreshold)}`)
  }
  if (!Number.isFinite(lowPriceCautionMax) || lowPriceCautionMax < 0
    || !Number.isFinite(highPriceCautionMin) || highPriceCautionMin <= lowPriceCautionMax) {
    throw new Error('luopan-report: lowPriceCautionMax must be >= 0 and below highPriceCautionMin')
  }
  if (!Number.isFinite(ultraLowPriceMax) || ultraLowPriceMax < 0) {
    throw new Error(`luopan-report: ultraLowPriceMax must be >= 0, got ${JSON.stringify(ultraLowPriceMax)}`)
  }
  return {
    recommendationLimit,
    recommendationHistoryRounds,
    surgeDeltaThreshold,
    lowPriceCautionMax,
    highPriceCautionMin,
    ultraLowPriceMax,
    limit: recommendationLimit,
    historyRounds: recommendationHistoryRounds,
    lowPriceCeiling: lowPriceCautionMax,
    highPriceFloor: highPriceCautionMin,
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

function pickDeliveryCredentials(sources: readonly ResolvedPickDeliverySource[], reserved: readonly (string | undefined)[]) {
  const seen = new Set(reserved)
  return sources.map(({ tokenFile, ...source }) => {
    const token = readToken(resolve(tokenFile))
    if (token === undefined || !/^[!-~]{1,4096}$/.test(token) || seen.has(token)) {
      throw new Error(`luopan-report: pick delivery source ${source.sourceId} needs a distinct credential file with a printable token`)
    }
    seen.add(token)
    return { source, token }
  })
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
  const requirePicksGrant = (): void => {
    if (resolved.requirePicksAccess && ctx.get('luopanPicksAccess') === undefined) {
      throw new DeliveryError(403, 'picks access denied')
    }
  }
  const tokenFile = resolve(resolved.tokenFile)
  const buyerTokenFile = resolved.buyerSubmissionTokenFile === '' ? undefined : resolve(resolved.buyerSubmissionTokenFile)
  if (buyerTokenFile === tokenFile) throw new Error('luopan-report: buyerSubmissionTokenFile must be separate from tokenFile')
  const notionSettings = resolved.notionHandoffs
  const notionToken = notionSettings === undefined ? undefined : readFileSync(resolve(notionSettings.tokenFile), 'utf8').trim()
  if (notionToken === '') throw new Error('luopan-report: notionHandoffs token file is empty')
  const writablePickSources = resolved.pickDeliverySources.filter(source => source.tokenFile !== '')
  const pickCredentials = writablePickSources.length === 0 ? [] : pickDeliveryCredentials(writablePickSources, [
    readToken(tokenFile), buyerTokenFile === undefined ? undefined : readToken(buyerTokenFile), notionToken,
  ])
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
  let recommendationConnection: DatabaseSync | undefined
  let recommendationPath: string | undefined
  const openRecommendation = (path: string): DatabaseSync => {
    if (recommendationConnection !== undefined && recommendationPath === path) return recommendationConnection
    recommendationConnection?.close()
    recommendationConnection = openCompassDatabase(path, resolved.busyTimeoutMs)
    recommendationPath = path
    return recommendationConnection
  }
  ctx.effect(() => () => {
    recommendationConnection?.close()
    recommendationConnection = undefined
    recommendationPath = undefined
  }, 'luopan-report: recommendation copy')
  const picks = registerPicks(ctx, picksDatabase, createPicksSupplement({
    recommendationDbPath: resolved.recommendationDbPath,
    buyerSnapshotPath: resolved.buyerSnapshotPath,
    readStoredBuyer(date, category) {
      const db = picksDatabase()
      const direct = readBuyerSubmission(db, date, category)
      if (direct !== undefined || notionSettings === undefined || date < notionSettings.since) return direct
      if (notionSettings.buyerThrough !== undefined && date > notionSettings.buyerThrough) return []
      return readNotionBuyer(db, notionSettings.buyerDataSource, date, category)
    },
    tunables: {
      limit: resolved.recommendationLimit,
      historyRounds: resolved.recommendationHistoryRounds,
      surgeDeltaThreshold: resolved.surgeDeltaThreshold,
      lowPriceCeiling: resolved.lowPriceCautionMax,
      highPriceFloor: resolved.highPriceCautionMin,
      ultraLowPriceMax: resolved.ultraLowPriceMax,
    },
    openDatabase: openRecommendation,
    warn: (message) => { ctx.logger.warn(message) },
  }), resolved.pickDeliverySources.map(source => source.sourceId), requirePicksGrant)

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
  let queue: Promise<void> = Promise.all([reportProjection.then(() => undefined, () => undefined), picks.ready]).then(() => undefined)
  const enqueue = <T>(job: () => Promise<T>): Promise<T> => {
    const result = queue.then(job)
    queue = result.then(() => undefined, () => undefined)
    return result
  }

  if (buyerTokenFile !== undefined) {
    registerBuyerSubmissions(ctx, {
      authorize(presented) {
        const token = readToken(buyerTokenFile)
        if (token === undefined) return 404
        return presented !== undefined && tokenMatches(token, presented) ? undefined : 401
      },
      submit: submission => enqueue(async () => {
        requirePicksGrant()
        const { anchorBatchId, batchId, rowCount, duplicate } = storeBuyerSubmission(
          resolved.picksDbPath, resolved.busyTimeoutMs, submission,
        )
        const card = await picks.deliver({ lane: PICKS_LANE, batchId: anchorBatchId, user: '', workspace: '', scopePrefixes: [] },
          resolved.defaultWorkspace, true)
        return { ...card, batchId, rowCount, duplicate }
      }),
    })
  }

  if (pickCredentials.length !== 0) {
    registerPickDeliveries(ctx, presented => pickCredentials.find(({ token }) => tokenMatches(token, presented))?.source,
      (source, input) => enqueue(async () => {
        requirePicksGrant()
        const { anchorBatchId, batchId, revision, rowCount, duplicate } = storePickDelivery(
          resolved.picksDbPath, resolved.busyTimeoutMs, source, input,
        )
        const card = await picks.deliver({ lane: PICKS_LANE, batchId: anchorBatchId, user: '', workspace: '', scopePrefixes: [] },
          resolved.defaultWorkspace, true)
        return { ...card, batchId, revision, rowCount, duplicate }
      }))
  }

  if (notionSettings !== undefined && notionToken !== undefined) {
    const registerNotionSync = (scope: Context) => scope.effect(() => {
      const controller = new AbortController()
      const { signal } = controller
      const published = new Set<string>()
      let timer: ReturnType<typeof setTimeout> | undefined
      let running: Promise<void>
      const run = async (): Promise<void> => {
        try {
          await syncNotionHandoffs({
            settings: notionSettings, dbPath: resolved.picksDbPath, token: notionToken,
            warn: (message) => { ctx.logger.warn(message) },
            publish: async ({ batchId }) => {
              if (published.has(batchId)) return
              await enqueue(async () => {
                signal.throwIfAborted()
                await picks.deliver({ lane: PICKS_LANE, batchId, user: '', workspace: '', scopePrefixes: [] },
                  resolved.defaultWorkspace, true)
              })
              published.add(batchId)
            },
          }, signal)
        } catch (error) {
          if (!signal.aborted) ctx.logger.warn('luopan-report: Notion sync failed: ' + String(error))
        } finally {
          if (!signal.aborted) timer = setTimeout(() => { running = run() }, notionSettings.pollMs)
        }
      }
      running = run()
      return async () => {
        controller.abort()
        clearTimeout(timer)
        await running
      }
    }, 'luopan-report: Notion picks sync')
    if (resolved.requirePicksAccess) {
      ctx.inject(['luopanPicksAccess'], (scope) => { registerNotionSync(scope) })
    } else {
      registerNotionSync(ctx)
    }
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
        const reply = await enqueue(() => delivery.lane === PICKS_LANE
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
