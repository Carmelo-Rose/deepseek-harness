/**
 * The daily-Session half every delivery lane shares: the validated envelope,
 * the Beijing date of a frozen instant, and creating or resuming the
 * deterministic `luopan-<lane>-<date>` Session in the right workspace.
 * @module @deepseek-ai/dsh-experimental-luopan-report/daily-session
 */

import { mkdir } from 'node:fs/promises'
import { basename, isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import { WorkspaceId, type Workspace } from '@deepseek-ai/dsh-workspace'
import { DeliveryError } from './http-util.ts'

/** One validated delivery envelope as the gateway forwards it. */
export interface DeliveryRequest {
  lane: string
  batchId: string
  user: string
  workspace: string
  scopePrefixes: string[]
}

/** The JSON answer both the gateway and the collector relay back. */
export interface DeliveryReply {
  reportId: string
  sessionId: string
  url: string
  duplicate: boolean
}

/**
 * The Beijing calendar date (`YYYY-MM-DD`) one frozen instant belongs to.
 * @param iso - ISO instant with any offset.
 * @returns the Beijing date.
 */
export function beijingDate(iso: string): string {
  const time = Date.parse(iso)
  if (Number.isNaN(time)) throw new DeliveryError(400, 'invalid batch timestamp')
  // UTC clock shifted one zone east: the UTC calendar fields of the shifted
  // instant are exactly Beijing's, with no Intl/locale dependence.
  return new Date(time + 8 * 3_600_000).toISOString().slice(0, 10)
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
 * Create the lane's daily Session on its first delivery, or resume it.
 * @param ctx - plugin context carrying the injected services.
 * @param defaultWorkspace - workspace used when the delivery names none.
 * @param delivery - the validated envelope.
 * @param date - Beijing date owning the Session.
 * @returns the live Session and its id.
 */
export async function openDailySession(
  ctx: Context,
  defaultWorkspace: string,
  delivery: DeliveryRequest,
  date: string,
): Promise<{ session: Session; sessionId: SessionId }> {
  const sessionId = brandString<SessionId>(`luopan-${delivery.lane}-${date}`)
  const workspaceName = delivery.workspace !== '' ? delivery.workspace : defaultWorkspace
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
  return { session, sessionId }
}

/**
 * Load an existing daily Session for a browser read; never create one, since
 * existence on disk is what separates a resumable card from a cross-tenant guess.
 * @param ctx - plugin context carrying the injected services.
 * @param sessionId - Session id from the request.
 * @returns the live Session.
 * @throws DeliveryError 404 when no such Session exists.
 */
export async function existingSession(ctx: Context, sessionId: SessionId): Promise<Session> {
  const live = ctx.sessions.get(sessionId)
  if (live !== undefined) return live
  const stat = await ctx.sessionPersistence.stat(sessionId)
  if (stat === undefined) throw new DeliveryError(404, 'not found')
  const result = await ctx.sessionController.resolveAgent(sessionId)
  if ('error' in result) throw result.error
  return result.agent.session
}
