/**
 * Reader of the per-Session `luopanReports` fold. The registration resolves
 * asynchronously, so the plugin records its handle here once it is ready and
 * the delivery and report-data routes read through it.
 * @module @deepseek-ai/dsh-experimental-luopan-report/report-projection
 */
import { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import type { LuopanReportRef, LuopanReportState } from './types.ts'

const handles = new WeakMap<Context, ProjectionHandle<LuopanReportState>>()

/**
 * Record the ready `luopanReports` reader for one plugin context.
 * @param ctx - the plugin context that owns the registration.
 * @param handle - the awaited registration's reader, or undefined on release.
 */
export function setLuopanReportProjection(ctx: Context, handle: ProjectionHandle<LuopanReportState> | undefined): void {
  if (handle === undefined) handles.delete(ctx[Context.root])
  else handles.set(ctx[Context.root], handle)
}

/**
 * Read the published report index of one Session.
 * @param ctx - any context of the plugin's composition.
 * @param session - the daily Session holding the reports.
 * @returns the published cards in append order; empty before the projection is ready.
 */
export function luopanReportsOf(ctx: Context, session: Session): readonly LuopanReportRef[] {
  return handles.get(ctx[Context.root])?.stateOf(session).reports ?? []
}
