/**
 * Reader of the per-Session `luopanReports` fold. The registration resolves
 * asynchronously, so the plugin records its handle here once it is ready and
 * the delivery and report-data routes read through it.
 * @module @deepseek-ai/dsh-experimental-luopan-report/report-projection
 */
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import type { LuopanReportRef, LuopanReportState } from './types.ts'

/** Composition-scoped handle holder registered by the plugin entry. */
interface LuopanReportProjectionHolder {
  handle: ProjectionHandle<LuopanReportState> | undefined
}

const PROJECTION_SERVICE = 'luopanReportProjection'

/**
 * Install the per-composition projection handle holder on the plugin context.
 * @param ctx - the plugin context that owns the registration.
 */
export function provideLuopanReportProjection(ctx: Context): void {
  ctx.provide(PROJECTION_SERVICE, { handle: undefined } satisfies LuopanReportProjectionHolder)
}

/**
 * Record the ready `luopanReports` reader for one plugin context.
 * @param ctx - the plugin context that owns the registration.
 * @param handle - the awaited registration's reader, or undefined on release.
 */
export function setLuopanReportProjection(ctx: Context, handle: ProjectionHandle<LuopanReportState> | undefined): void {
  const holder = ctx.get(PROJECTION_SERVICE, false) as LuopanReportProjectionHolder | undefined
  if (holder !== undefined) holder.handle = handle
}

/**
 * Read the published report index of one Session.
 * @param ctx - any context of the plugin's composition.
 * @param session - the daily Session holding the reports.
 * @returns the published cards in append order; empty before the projection is ready.
 */
export function luopanReportsOf(ctx: Context, session: Session): readonly LuopanReportRef[] {
  const holder = ctx.get(PROJECTION_SERVICE) as LuopanReportProjectionHolder | undefined
  return holder?.handle?.stateOf(session).reports ?? []
}
