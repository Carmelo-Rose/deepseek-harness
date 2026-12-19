/**
 * Recommendation cards: the `picks` lane of the delivery route and the
 * browser read behind each card.
 *
 * A pick batch is written to `picks.db` by the import script. Its delivery
 * folds into the tenant's daily `luopan-picks-<date>` Session (titled
 * `推荐 · <date>`) as one `luopan/picks-published` event carrying the batch's
 * counts only, exactly like a report card: no model run, idempotent per
 * `batchId` through the host-only `luopanPicks` projection, durable before the
 * route answers. The card then reads its rows through
 * `POST /__luopan/picks/items { sessionId, pickId }`, which is fenced the same
 * way as the report data routes: connection trust first, then the pick must
 * exist in this tenant's own Session log before `picks.db` is read. Main
 * images and product links were copied into `picks.db` at import, so the
 * sheet and daily product list are read from these frozen, published batches.
 * @module @deepseek-ai/dsh-experimental-luopan-report/picks
 */

import type { DatabaseSync } from 'node:sqlite'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import { PICKS_RECORD, readPicksRecord } from './records.ts'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import { z as zod } from 'zod'
import { existingSession, beijingDate, openDailySession, type DeliveryReply, type DeliveryRequest } from './daily-session.ts'
import { DeliveryError } from './http-util.ts'
import { luopanReportsOf } from './report-projection.ts'
import { pickReportScope, getPickBatch, listPickItems, pickPublicationOrder } from './picks-db.ts'
import { isFormalPickSource, originOfSource } from './picks-sources.ts'
import { rankPicks } from './pick-ranking.ts'
import { dailyPickProducts, pickKey, type PublishedSheet } from './pick-products.ts'
import { pickLibrary } from './picks-library.ts'
import { PICKS_ITEMS_PATH, PICKS_LIBRARY_PUT_PATH, PICKS_LIBRARY_REMOVE_PATH, PICKS_LIBRARY_RESULT_PATH, PICK_RESULTS, type PicksItemsReply } from './report-api.ts'
import { serve } from './report-data.ts'
import type { LuopanPicksPublished, LuopanPicksState } from './types.ts'
import type {} from './picks-access.ts'

export { PICKS_LANE } from './picks-import.ts'
/** Daily Session title prefix of the picks lane. */
export const PICKS_LABEL = '推荐'
/** Session ids the card-data route accepts. */
const PICKS_SESSION_ID = /^luopan-picks-(?:(main|acc)-)?\d{4}-\d{2}-\d{2}$/

/** Host-only projection state schema for the per-Session pick-card index. */
const picksStateSchema = zod.object({
  picks: zod.array(zod.object({
    batchId: zod.string(),
    pickId: zod.string(),
    category: zod.string(),
    source: zod.string(),
    date: zod.string(),
    importedAt: zod.string(),
    dataWindow: zod.string(),
    total: zod.number(),
    counts: zod.record(zod.string(), zod.number()),
    revision: zod.number(),
    publishedAt: zod.string(),
  })),
})

/** The pieces the picks lane needs from the plugin. */
export interface PicksLane {
  /** Resolves once the projection is readable; deliveries wait on it. */
  ready: Promise<void>
  /** Fold one validated `picks` delivery. */
  deliver: (delivery: DeliveryRequest, defaultWorkspace: string) => Promise<DeliveryReply>
}

/**
 * Register the `luopanPicks` projection and the card-data route.
 * @param ctx - plugin context carrying the injected services.
 * @param picksDatabase - lazy read-only `picks.db` connection.
 * @param requireAccess - require the separately mounted tenant grant.
 * @returns the delivery half for the shared deliveries route.
 */
export function registerPicks(ctx: Context, picksDatabase: () => DatabaseSync, requireAccess = false): PicksLane {
  const requireGrant = (): void => {
    if (requireAccess && ctx.get('luopanPicksAccess') === undefined) throw new DeliveryError(403, 'picks access denied')
  }
  type Lane = 'main' | 'acc'
  const libraries = new Map<string, ReturnType<typeof pickLibrary>>()
  const requireReports = async (lane: Lane, date: string, batchIds: string[]): Promise<void> => {
    const report = await existingSession(ctx, brandString<SessionId>(`luopan-${lane}-${date}`))
    const received = new Set(luopanReportsOf(ctx, report).map(ref => ref.batchId))
    for (const batchId of batchIds) {
      const scope = pickReportScope(picksDatabase(), batchId)
      if (scope?.lane !== lane || !scope.reports.every(id => received.has(id))) {
        throw new DeliveryError(403, 'recommendation outside received reports')
      }
    }
    requireGrant()
  }
  ctx.inject(['storageDomain'], (scope: Context) => {
    libraries.set('legacy', pickLibrary(scope))
    libraries.set('acc', pickLibrary(scope, 'acc'))
    libraries.set('main', pickLibrary(scope, 'main'))
    scope.effect(() => () => { libraries.clear() }, 'luopan-report: tenant watchlist')
  })
  let handle: ProjectionHandle<LuopanPicksState> | undefined
  let registrationError: unknown
  const registration = ctx.sessionProjections.register({
    key: 'luopanPicks',
    stateVersion: 3,
    stateSchema: picksStateSchema,
    init: () => ({ picks: [] }),
    apply: (state, event) => {
      const picks = readPicksRecord(event)
      if (picks === undefined || state.picks.some(ref => ref.batchId === picks.batchId)) return state
      return { picks: [...state.picks, { ...picks, publishedAt: new Date(event.time).toISOString() }] }
    },
  })
  ctx.effect(() => {
    let live = true
    void registration.then((ready) => {
      if (live) handle = ready
    }, (error: unknown) => {
      registrationError = error
      ctx.logger.warn(`luopan-report: picks projection unavailable: ${String(error)}`)
    })
    return () => {
      live = false
      handle = undefined
    }
  }, 'luopan-report: picks projection reader')
  const picksOf = (session: Session) => handle?.stateOf(session).picks ?? []
  const ready = registration.then(() => undefined, () => undefined)
  const authorized = async (body: Record<string, unknown>) => {
    requireGrant()
    const { sessionId, pickId } = body
    if (typeof sessionId !== 'string' || typeof pickId !== 'string') throw new DeliveryError(400, 'expected { sessionId, pickId }')
    if (!PICKS_SESSION_ID.test(sessionId) || !/^\d{1,9}$/.test(pickId)) throw new DeliveryError(404, 'not found')
    await ready
    if (!handle) throw new DeliveryError(503, 'picks projection unavailable')
    const session = await existingSession(ctx, brandString<SessionId>(sessionId))
    requireGrant()
    const lane = PICKS_SESSION_ID.exec(sessionId)?.[1]
    const cards = picksOf(session).filter(entry => isFormalPickSource(entry.source)
      && (lane ? entry.source === 'algorithm' : entry.source !== 'algorithm'))
    if (lane === 'main' || lane === 'acc') await requireReports(lane, sessionId.slice(-10), cards.map(entry => entry.batchId))
    const card = cards.find(entry => entry.pickId === pickId)
    if (!card) throw new DeliveryError(404, 'not found')
    return { sessionId, card, cards, library: libraries.get(lane ?? 'legacy') }
  }
  const readDay = (card: LuopanPicksState['picks'][number], cards: LuopanPicksState['picks']) => {
    const db = picksDatabase()
    const readSheet = (entry: LuopanPicksState['picks'][number]): PublishedSheet => ({
      card: entry, publishedAt: entry.publishedAt, publicationOrder: pickPublicationOrder(db, entry.batchId),
      items: listPickItems(db, entry.batchId).map(item => ({ ...item, origin: originOfSource(entry.source) })),
    })
    const original = readSheet(card)
    return { original, sheets: cards.map(entry => entry === card ? original : readSheet(entry)) }
  }

  const route = (path: string, read: (body: Record<string, unknown>) => Promise<object>) => {
    ctx.effect(() => ctx.webServer.register({
      kind: 'exact', path, handler: (req, res) => serve(ctx, req, res, read),
    }), `luopan-report: POST ${path}`)
  }
  route(PICKS_ITEMS_PATH, async (body): Promise<PicksItemsReply> => {
    const { card, cards, sessionId, library } = await authorized(body)
    const { original, sheets } = readDay(card, cards)
    const saved = await library?.list()
    return {
      card, items: original.items, latestPickId: cards.at(-1)?.pickId ?? card.pickId,
      recommendations: rankPicks(dailyPickProducts(sessionId, sheets), saved ?? []),
      ...saved ? { saved } : {},
    }
  })

  const libraryRequest = async (body: Record<string, unknown>) => {
    const access = await authorized(body)
    const key = body.key
    if (typeof key !== 'string' || !key) throw new DeliveryError(400, 'expected a product key')
    const { library } = access
    if (!library) throw new DeliveryError(503, 'tenant watchlist unavailable')
    return { store: library, key, ...access }
  }
  route(PICKS_LIBRARY_PUT_PATH, async (body) => {
    const { store, key, card, cards, sessionId } = await libraryRequest(body)
    const { sheets, original } = readDay(card, cards)
    if (!original.items.some(item => item.verdict === '推荐' && pickKey(card.batchId, item) === key)) {
      throw new DeliveryError(404, 'recommendation not found in this card')
    }
    const product = dailyPickProducts(sessionId, sheets).find(entry => entry.key === key &&
      entry.sources.some(source => source.pickId === card.pickId && source.item.verdict === '推荐'))
    if (!product) throw new DeliveryError(409, 'recommendation has been revised')
    return { product: await store.put(product) }
  })
  route(PICKS_LIBRARY_REMOVE_PATH, async (body) => {
    const { store, key } = await libraryRequest(body)
    return { removed: await store.remove(key) }
  })
  route(PICKS_LIBRARY_RESULT_PATH, async (body) => {
    const { store, key } = await libraryRequest(body)
    const result = zod.enum(PICK_RESULTS).nullable().safeParse(body.result)
    if (!result.success) throw new DeliveryError(400, 'invalid watchlist result')
    return { product: await store.result(key, result.data ?? undefined) }
  })

  const deliver = async (delivery: DeliveryRequest, defaultWorkspace: string): Promise<DeliveryReply> => {
    requireGrant()
    await ready
    requireGrant()
    if (registrationError !== undefined) throw new DeliveryError(503, 'picks projection unavailable')
    const batch = getPickBatch(picksDatabase(), delivery.batchId)
    if (batch === undefined) throw new DeliveryError(404, `batch ${delivery.batchId} not found in picks.db`)
    if (!isFormalPickSource(batch.source)) throw new DeliveryError(403, 'batch is not an approved recommendation source')
    const date = batch.businessDate ?? beijingDate(batch.beijingTime)
    const lane = pickReportScope(picksDatabase(), batch.batchId)?.lane
    if (batch.source === 'algorithm') {
      if (!lane || delivery.lane !== lane) throw new DeliveryError(403, 'wrong recommendation lane')
      await requireReports(lane, date, [batch.batchId])
    } else if (delivery.lane !== 'picks') throw new DeliveryError(403, 'wrong sheet lane')
    const { session, sessionId } = await openDailySession(ctx, defaultWorkspace,
      lane ? { ...delivery, lane: 'picks-' + lane } : delivery, date)
    requireGrant()
    const picks = picksOf(session)
    const existing = picks.find(ref => ref.batchId === delivery.batchId)
    if (existing !== undefined) {
      await ctx.sessions.flush(session)
      return { reportId: existing.pickId, sessionId, url: picksDeepLink(sessionId, existing.pickId), duplicate: true }
    }
    if (picks.length === 0) {
      let laneTitle = PICKS_LABEL
      if (lane === 'acc') laneTitle = '服配推荐'
      else if (lane === 'main') laneTitle = '大盘推荐'
      await ctx.sessionController.rename({ sessionId, title: `${laneTitle} · ${date}` })
    }
    const counts: Record<string, number> = {}
    const rows = listPickItems(picksDatabase(), batch.batchId)
    for (const row of rows) counts[row.verdict] = (counts[row.verdict] ?? 0) + 1
    const pickId = String(picks.length + 1)
    const payload: LuopanPicksPublished = {
      batchId: batch.batchId,
      pickId,
      category: batch.category,
      source: batch.source,
      date,
      importedAt: batch.beijingTime,
      dataWindow: batch.dataWindow,
      total: rows.length,
      counts,
      revision: picks.filter(ref => ref.category === batch.category).length + 1,
    }
    appendPluginRecord(session, PICKS_RECORD, payload)
    await ctx.sessions.flush(session)
    return { reportId: pickId, sessionId, url: picksDeepLink(sessionId, pickId), duplicate: false }
  }

  return { ready, deliver }
}

/**
 * The relative deep link one published pick card answers with.
 * @param sessionId - daily picks Session.
 * @param pickId - card sequence.
 * @returns `/?session=<id>&picks=<n>`.
 */
export function picksDeepLink(sessionId: string, pickId: string): string {
  return `/?session=${encodeURIComponent(sessionId)}&picks=${encodeURIComponent(pickId)}`
}
