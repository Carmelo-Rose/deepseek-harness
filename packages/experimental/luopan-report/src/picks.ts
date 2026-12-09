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
 * sheet itself never scans the collector's `compass.db`. Algorithm rows are
 * scored from a separate read-only copy. Buyer rows come from the synced
 * handoffs or the configured CSV snapshot.
 * @module @deepseek-ai/dsh-experimental-luopan-report/picks
 */

import type { DatabaseSync } from 'node:sqlite'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import { z as zod } from 'zod'
import { existingSession, beijingDate, openDailySession, type DeliveryReply, type DeliveryRequest } from './daily-session.ts'
import { DeliveryError } from './http-util.ts'
import { readPickDeliveries } from './pick-deliveries.ts'
import { getPickBatch, listPickItems } from './picks-db.ts'
import { registerPicksLibrary } from './picks-library.ts'
import { originOfSource, type PicksSupplement } from './picks-sources.ts'
import { PICKS_ITEMS_PATH, type PicksItemsReply } from './report-api.ts'
import { serve } from './report-data.ts'
import type { LuopanPicksPublished, LuopanPicksState } from './types.ts'

export { PICKS_LANE } from './picks-import.ts'
/** Daily Session title prefix of the picks lane. The card itself stays named AI选品. */
export const PICKS_LABEL = '推荐'
/** Session ids the card-data route accepts. */
const PICKS_SESSION_ID = /^luopan-picks-\d{4}-\d{2}-\d{2}$/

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
  })),
})

/** The pieces the picks lane needs from the plugin. */
export interface PicksLane {
  /** Resolves once the projection is readable; deliveries wait on it. */
  ready: Promise<void>
  /** Publish a batch, optionally reusing the daily card for its category. */
  deliver: (delivery: DeliveryRequest, defaultWorkspace: string, reuseCategory?: boolean) => Promise<DeliveryReply>
}

/**
 * Register the `luopanPicks` projection and the card-data route.
 * @param ctx - plugin context carrying the injected services.
 * @param picksDatabase - lazy read-only `picks.db` connection.
 * @param supplement - algorithm copy and buyer snapshot. Omission reports both as unconfigured.
 * @param deliverySourceIds - direct sources visible to this tenant. Empty omits direct deliveries.
 * @param requireGrant - optional role check before delivering or accessing picks.
 * @returns the delivery half for the shared deliveries route.
 */
export function registerPicks(
  ctx: Context,
  picksDatabase: () => DatabaseSync,
  supplement?: PicksSupplement,
  deliverySourceIds: readonly string[] = [],
  requireGrant?: () => void,
): PicksLane {
  const sources = supplement ?? {
    read: () => ({ sources: { algorithm: 'unconfigured', buyer: 'unconfigured' }, items: [] }),
  }
  let handle: ProjectionHandle<LuopanPicksState> | undefined
  let registrationError: unknown
  const registration = ctx.sessionProjections.register({
    key: 'luopanPicks',
    stateVersion: 1,
    stateSchema: picksStateSchema,
    init: () => ({ picks: [] }),
    apply: (state, event) => {
      if (event.type !== 'luopan/picks-published') return state
      if (state.picks.some(ref => ref.batchId === event.data.batchId)) return state
      return { picks: [...state.picks, event.data] }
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
  const picksOf = (session: Session): readonly LuopanPicksPublished[] => handle?.stateOf(session).picks ?? []
  const authorizeCard = async (body: Record<string, unknown>) => {
    requireGrant?.()
    const { sessionId, pickId } = body
    if (typeof sessionId !== 'string' || typeof pickId !== 'string') {
      throw new DeliveryError(400, 'expected { sessionId, pickId }')
    }
    if (!PICKS_SESSION_ID.test(sessionId) || !/^\d{1,9}$/.test(pickId)) throw new DeliveryError(404, 'not found')
    const session = await existingSession(ctx, brandString<SessionId>(sessionId))
    const card = picksOf(session).find(entry => entry.pickId === pickId)
    if (card === undefined) throw new DeliveryError(404, 'not found')
    return { sessionId, card }
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: PICKS_ITEMS_PATH,
    handler: (req, res) => serve(ctx, req, res, async (body): Promise<PicksItemsReply> => {
      const { card } = await authorizeCard(body)
      requireGrant?.()
      const db = picksDatabase()
      const origin = originOfSource(card.source)
      const stored = listPickItems(db, card.batchId).map(item => ({ ...item, origin }))
      const live = sources.read(card.date, card.category, card.source)
      const direct = readPickDeliveries(db, card.date, card.category, deliverySourceIds)
      const items = [...stored, ...live.items, ...direct.items]
      return {
        card,
        items: supplement?.withProductImages(items) ?? items,
        sources: live.sources,
        ...direct.legs.length === 0 ? {} : { deliveryLegs: direct.legs },
      }
    }),
  }), `luopan-report: POST ${PICKS_ITEMS_PATH}`)
  ctx.inject(['storageDomain'], (scope: Context) => { registerPicksLibrary(scope, authorizeCard, requireGrant) })

  const ready = registration.then(() => undefined, () => undefined)
  const deliver = async (delivery: DeliveryRequest, defaultWorkspace: string, reuseCategory = false): Promise<DeliveryReply> => {
    requireGrant?.()
    await ready
    if (registrationError !== undefined) throw new DeliveryError(503, 'picks projection unavailable')
    const batch = getPickBatch(picksDatabase(), delivery.batchId)
    if (batch === undefined) throw new DeliveryError(404, `batch ${delivery.batchId} not found in picks.db`)
    const date = beijingDate(batch.beijingTime)
    const { session, sessionId } = await openDailySession(ctx, defaultWorkspace, delivery, date)
    const picks = picksOf(session)
    const existing = picks.find(ref => ref.batchId === delivery.batchId || (reuseCategory && ref.category === batch.category && ref.source !== 'buyer'))
    if (existing !== undefined) {
      await ctx.sessions.flush(session)
      return { reportId: existing.pickId, sessionId, url: picksDeepLink(sessionId, existing.pickId), duplicate: true }
    }
    if (picks.length === 0) {
      await ctx.sessionController.rename({ sessionId, title: `${PICKS_LABEL} · ${date}` })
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
    session.append('luopan/picks-published', payload)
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
