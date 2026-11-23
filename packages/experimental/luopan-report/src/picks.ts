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
 * images are joined from the collector's `compass.db` by product id; a product
 * the collector never saw, or an unreadable `compass.db`, only drops images.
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
import { getPickBatch, latestProductImages, listPickItems } from './picks-db.ts'
import { PICKS_ITEMS_PATH, type PickItemView, type PicksItemsReply } from './report-api.ts'
import { serve } from './report-data.ts'
import type { LuopanPicksPublished, LuopanPicksState } from './types.ts'

export { PICKS_LANE } from './picks-import.ts'
/** Daily Session title prefix of the picks lane. */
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
  /** Fold one validated `picks` delivery. */
  deliver: (delivery: DeliveryRequest, defaultWorkspace: string) => Promise<DeliveryReply>
}

/**
 * Register the `luopanPicks` projection and the card-data route.
 * @param ctx - plugin context carrying the injected services.
 * @param picksDatabase - lazy read-only `picks.db` connection.
 * @param compassDatabase - lazy read-only `compass.db` connection, used for images only.
 * @returns the delivery half for the shared deliveries route.
 */
export function registerPicks(
  ctx: Context,
  picksDatabase: () => DatabaseSync,
  compassDatabase: () => DatabaseSync,
): PicksLane {
  let handle: ProjectionHandle<LuopanPicksState> | undefined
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
    }, (error: unknown) => { ctx.logger.warn(`luopan-report: picks projection unavailable: ${String(error)}`) })
    return () => {
      live = false
      handle = undefined
    }
  }, 'luopan-report: picks projection reader')
  const picksOf = (session: Session): readonly LuopanPicksPublished[] => handle?.stateOf(session).picks ?? []

  // Images are a nicety: a missing or locked compass.db must not fail the card.
  const images = (productIds: readonly string[]): Map<string, string> => {
    try {
      return latestProductImages(compassDatabase(), productIds)
    } catch (error) {
      ctx.logger.warn('luopan-report: pick images unavailable: %s', String(error))
      return new Map()
    }
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: PICKS_ITEMS_PATH,
    handler: (req, res) => serve(ctx, req, res, async (body): Promise<PicksItemsReply> => {
      const { sessionId, pickId } = body
      if (typeof sessionId !== 'string' || typeof pickId !== 'string') {
        throw new DeliveryError(400, 'expected { sessionId, pickId }')
      }
      if (!PICKS_SESSION_ID.test(sessionId) || !/^\d{1,9}$/.test(pickId)) throw new DeliveryError(404, 'not found')
      const session = await existingSession(ctx, brandString<SessionId>(sessionId))
      const card = picksOf(session).find(entry => entry.pickId === pickId)
      if (card === undefined) throw new DeliveryError(404, 'not found')
      const rows = listPickItems(picksDatabase(), card.batchId)
      const imageOf = images(rows.map(row => row.productId))
      const items: PickItemView[] = rows.map(row => ({ ...row, image: imageOf.get(row.productId) ?? '' }))
      return { card, items }
    }),
  }), `luopan-report: POST ${PICKS_ITEMS_PATH}`)

  const deliver = async (delivery: DeliveryRequest, defaultWorkspace: string): Promise<DeliveryReply> => {
    const batch = getPickBatch(picksDatabase(), delivery.batchId)
    if (batch === undefined) throw new DeliveryError(404, `batch ${delivery.batchId} not found in picks.db`)
    const date = beijingDate(batch.beijingTime)
    const { session, sessionId } = await openDailySession(ctx, defaultWorkspace, delivery, date)
    const picks = picksOf(session)
    const existing = picks.find(ref => ref.batchId === delivery.batchId)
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

  return { ready: registration.then(() => undefined, () => undefined), deliver }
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
