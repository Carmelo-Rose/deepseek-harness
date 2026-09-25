/**
 * The admin console's HTTP surface, mounted under `/__gw/admin`.
 *
 * TWO GATES ON EVERY REQUEST. This module calls {@link assertAdmin} before
 * dispatching, and every function it dispatches to calls it again before
 * touching a file. The second call is the load-bearing one: a route added here
 * later that forgets the first still cannot write. {@link assertSameOrigin}
 * runs on every state-changing method as a second barrier behind the
 * `SameSite=Strict` cookie.
 *
 * A caller who is not an admin gets 404, never 403. A tenant must not be able
 * to learn that this console exists, and a 403 announces it.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { createReadStream, statSync, watchFile, unwatchFile } from 'node:fs'
import { join } from 'node:path'
import {
  AdminAuthorizationError, applyUserRoleChange, assertAdmin, assertSameOrigin, effectiveRole, isAdmin,
} from './admin-authorization.ts'
import { appendAudit, readAudit } from './admin-audit.ts'
import {
  consoleRoleBases, createRole, deleteRole, listRoles, loadConsoleState,
  loadEntitlementCatalog, resolveEntitlementSources, toEntitlementDraft, writeRoleEntitlements,
} from './admin-entitlements.ts'
import { renderAdminPage, renderNotFoundPage } from './admin-page.ts'
import type { GatewayConfig } from './config.ts'
import { readBody } from './http-body.ts'
import { resolveRolePatches, type Supervisor } from './supervisor.ts'
import { loadUsers, upsertUser } from './users.ts'

/** Path prefix this module owns. */
export const ADMIN_PATH = '/__gw/admin'

/** Cap on an admin API body; a permission edit is a few kilobytes of JSON at most. */
const MAX_BODY_BYTES = 256 * 1024

/** How much of a tenant log to replay before streaming new lines. */
const LOG_TAIL_BYTES = 64 * 1024

/** How often an open log stream checks for appended bytes. */
const LOG_POLL_MS = 500

/** What a route needs from the running gateway. */
export interface AdminContext {
  /** Resolved deployment settings. */
  readonly config: GatewayConfig
  /** The backend pool, for status and restarts. */
  readonly supervisor: Supervisor
  /** Login name from the verified session cookie. */
  readonly user: string
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
  })
  res.end(text)
}

function sendNotFound(res: ServerResponse): void {
  res.writeHead(404, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
  })
  res.end(renderNotFoundPage())
}

/** Read and parse a JSON body, or undefined when it is absent or malformed. */
async function readJson(req: IncomingMessage): Promise<Record<string, unknown> | undefined> {
  const body = await readBody(req, MAX_BODY_BYTES)
  if (body === undefined || body.trim() === '') return undefined
  try {
    const parsed: unknown = JSON.parse(body)
    return typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}

/** Human-readable duration, for the status table. */
function humanizeMs(ms: number): string {
  if (ms < 60_000) return `${String(Math.round(ms / 1000))} 秒`
  if (ms < 3_600_000) return `${String(Math.round(ms / 60_000))} 分钟`
  return `${(ms / 3_600_000).toFixed(1)} 小时`
}

/**
 * One role's complete overlay stack, in the order the supervisor applies it.
 *
 * The shared `harness.patches` come first and are NOT part of
 * `resolveRolePatches`, which returns only the role's own layers. Leaving them
 * out would hide the shared tenant overlay from the per-value source display — the
 * exact layer an operator is most likely to be confused by, because nothing in
 * the role's own files explains a value it sets.
 * @param config - resolved deployment settings.
 * @param role - the role to resolve.
 * @param bases - console-created roles and their bases.
 * @returns absolute overlay paths, shared layer first.
 */
function patchesOf(config: GatewayConfig, role: string, bases: Map<string, string>): readonly string[] {
  try {
    return [...config.patches, ...resolveRolePatches(config, `role:${role}`, role, bases)]
  } catch {
    // A role whose overlays do not resolve is still worth showing — that is
    // exactly the state an operator opened the console to fix.
    return [...config.patches]
  }
}

/** The `GET /api/roles` payload: catalog and data together, in one round trip. */
function rolesPayload(context: AdminContext): Record<string, unknown> {
  const { config } = context
  const state = loadConsoleState(config)
  const bases = consoleRoleBases(state)
  const users = loadUsers(config.usersFile)
  const running = new Map(context.supervisor.running.map(backend => [backend.user, backend]))

  const holders = new Map<string, number>()
  for (const user of users.values()) {
    const role = effectiveRole(config, user)
    if (role !== undefined) holders.set(role, (holders.get(role) ?? 0) + 1)
  }

  return {
    writable: config.consoleOverlayDir !== '' && loadEntitlementCatalog(config) !== undefined,
    catalog: loadEntitlementCatalog(config) ?? { keys: [] },
    roles: listRoles(config, state).map((role) => {
      const patches = patchesOf(config, role.name, bases)
      const entitlementSources = resolveEntitlementSources(config, patches)
      return {
        name: role.name,
        ...role.base === undefined ? {} : { base: role.base },
        isProtected: role.isProtected,
        holders: holders.get(role.name) ?? 0,
        layers: entitlementSources.layers,
        entitlementSources,
      }
    }),
    users: [...users.values()].map(user => ({
      name: user.name,
      role: effectiveRole(config, user),
      explicit: user.role !== undefined,
      running: running.has(user.name),
      port: running.get(user.name)?.port ?? 0,
    })),
  }
}

/** Login names whose effective role is this one. */
function holdersOf(config: GatewayConfig, role: string): string[] {
  return [...loadUsers(config.usersFile).values()]
    .filter(user => effectiveRole(config, user) === role)
    .map(user => user.name)
    .sort()
}

/** `GET /api/status`: the gateway itself and every running backend. */
function statusPayload(context: AdminContext): Record<string, unknown> {
  const { config, supervisor } = context
  const users = loadUsers(config.usersFile)
  const now = Date.now()
  return {
    gateway: {
      listen: `${config.listenHost}:${String(config.listenPort)}`,
      uptime: humanizeMs(Math.round(process.uptime() * 1000)),
      tenantRoot: config.tenantRoot,
      repoRoot: config.repoRoot,
    },
    tenants: supervisor.running.map(backend => ({
      user: backend.user,
      role: effectiveRole(config, users.get(backend.user)) ?? config.defaultRole,
      port: backend.port,
      pid: backend.child?.pid,
      ready: backend.ready,
      activeSockets: backend.activeSockets,
      idleFor: humanizeMs(now - backend.lastActivity),
    })),
  }
}

/** Stream one tenant's backend log as Server-Sent Events. */
function streamLog(res: ServerResponse, config: GatewayConfig, user: string): void {
  const file = join(config.tenantRoot, user, 'gateway-backend.log')
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'keep-alive',
  })
  let offset = 0
  try {
    const { size } = statSync(file)
    offset = Math.max(0, size - LOG_TAIL_BYTES)
  } catch {
    res.write('data: [还没有日志文件，后端可能从未启动过]\n\n')
  }
  let reading = false
  const pump = (): void => {
    if (reading) return
    let size: number
    try {
      size = statSync(file).size
    } catch {
      return
    }
    // A truncated or replaced file restarts from its new beginning rather than
    // seeking past the end and going silent.
    if (size < offset) offset = 0
    if (size === offset) return
    reading = true
    const from = offset
    offset = size
    const stream = createReadStream(file, { start: from, end: size - 1, encoding: 'utf8' })
    let buffered = ''
    stream.on('data', (chunk: string | Buffer) => { buffered += String(chunk) })
    stream.once('close', () => {
      reading = false
      for (const line of buffered.split('\n')) {
        if (line !== '') res.write(`data: ${line.replace(/\r$/, '')}\n\n`)
      }
    })
    stream.once('error', () => { reading = false })
  }
  pump()
  const timer = setInterval(pump, LOG_POLL_MS)
  watchFile(file, { interval: LOG_POLL_MS }, pump)
  const stop = (): void => {
    clearInterval(timer)
    unwatchFile(file, pump)
  }
  res.once('close', stop)
  res.once('error', stop)
}

/** Apply `PUT /api/users/<name>`: a role change, a password reset, or both. */
async function putUser(context: AdminContext, name: string, body: Record<string, unknown>): Promise<string[]> {
  const { config, user: actor } = context
  const done: string[] = []
  if (typeof body.password === 'string') {
    assertAdmin(config, actor)
    await upsertUser(config.usersFile, name, body.password)
    appendAudit(config, {
      actor,
      action: 'user.password',
      target: name,
      summary: 'password reset from the admin console; existing sessions were NOT revoked',
    })
    done.push('密码已重置')
  }
  if ('role' in body) {
    const role = body.role
    if (role !== undefined && typeof role !== 'string') throw new Error('gateway admin: "role" must be a string')
    const before = effectiveRole(config, loadUsers(config.usersFile).get(name))
    applyUserRoleChange(config, actor, name, role === '' ? undefined : role, consoleRoleBases(loadConsoleState(config)))
    const after = effectiveRole(config, loadUsers(config.usersFile).get(name))
    appendAudit(config, {
      actor,
      action: 'user.role',
      target: name,
      summary: `role ${String(before)} → ${String(after)}; takes effect when their backend restarts`,
    })
    done.push('角色已更新')
  }
  if (done.length === 0) throw new Error('gateway admin: nothing to change')
  return done
}

/**
 * Serve one `/__gw/admin*` request.
 *
 * @param req - the incoming request.
 * @param res - the response, owned by this call.
 * @param context - config, backend pool, and the verified session subject.
 */
export async function handleAdminRequest(
  req: IncomingMessage,
  res: ServerResponse,
  context: AdminContext,
): Promise<void> {
  const { config } = context
  const path = new URL(req.url ?? '/', 'http://gateway.invalid').pathname
  const method = (req.method ?? 'GET').toUpperCase()
  try {
    // Gate one. Gate two lives inside each function that writes.
    assertAdmin(config, context.user)
    assertSameOrigin(req.headers, method)

    if (path === ADMIN_PATH || path === `${ADMIN_PATH}/`) {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
      })
      res.end(renderAdminPage(context.user))
      return
    }

    if (path === `${ADMIN_PATH}/api/roles` && method === 'GET') {
      sendJson(res, 200, rolesPayload(context))
      return
    }

    if (path === `${ADMIN_PATH}/api/roles` && method === 'POST') {
      const body = await readJson(req)
      const name = body?.name
      const copyFrom = body?.copyFrom
      if (typeof name !== 'string' || typeof copyFrom !== 'string') {
        sendJson(res, 400, { error: 'gateway admin: "name" and "copyFrom" are required' })
        return
      }
      createRole(config, context.user, name, copyFrom)
      sendJson(res, 200, { ok: true })
      return
    }

    const roleMatch = /^\/__gw\/admin\/api\/roles\/([^/]+)$/u.exec(path)
    if (roleMatch?.[1] !== undefined) {
      const role = decodeURIComponent(roleMatch[1])
      if (method === 'PUT') {
        const body = await readJson(req)
        if (body === undefined) {
          sendJson(res, 400, { error: 'gateway admin: a JSON body is required' })
          return
        }
        const draft = toEntitlementDraft(body)
        if (draft === undefined) {
          sendJson(res, 400, { error: 'gateway admin: a draft needs "allow" as a key-to-value-list mapping, "dailyLimits" as a key-to-number mapping, and an optional string "resetTimezone"' })
          return
        }
        const file = writeRoleEntitlements(config, context.user, role, draft)
        sendJson(res, 200, { ok: true, file, affected: holdersOf(config, role) })
        return
      }
      if (method === 'DELETE') {
        deleteRole(config, context.user, role)
        sendJson(res, 200, { ok: true })
        return
      }
    }

    const userMatch = /^\/__gw\/admin\/api\/users\/([^/]+)$/u.exec(path)
    if (userMatch?.[1] !== undefined && method === 'PUT') {
      const body = await readJson(req)
      if (body === undefined) {
        sendJson(res, 400, { error: 'gateway admin: a JSON body is required' })
        return
      }
      const done = await putUser(context, decodeURIComponent(userMatch[1]), body)
      sendJson(res, 200, { ok: true, done })
      return
    }

    if (path === `${ADMIN_PATH}/api/status` && method === 'GET') {
      sendJson(res, 200, statusPayload(context))
      return
    }

    if (path === `${ADMIN_PATH}/api/audit` && method === 'GET') {
      sendJson(res, 200, readAudit(config))
      return
    }

    const logMatch = /^\/__gw\/admin\/api\/logs\/([^/]+)$/u.exec(path)
    if (logMatch?.[1] !== undefined && method === 'GET') {
      streamLog(res, config, decodeURIComponent(logMatch[1]))
      return
    }

    const restartMatch = /^\/__gw\/admin\/api\/restart\/([^/]+)$/u.exec(path)
    if (restartMatch?.[1] !== undefined && method === 'POST') {
      const target = decodeURIComponent(restartMatch[1])
      const stopped = context.supervisor.stopTenant(target, `restarted from the admin console by ${context.user}`)
      appendAudit(config, {
        actor: context.user,
        action: 'tenant.restart',
        target,
        summary: stopped ? 'backend stopped; it respawns on their next request' : 'no backend was running',
      })
      sendJson(res, 200, { ok: true, stopped })
      return
    }

    sendNotFound(res)
  } catch (error) {
    if (error instanceof AdminAuthorizationError && error.refusal === 'not-admin') {
      // Indistinguishable from any other unserved path, by design.
      sendNotFound(res)
      return
    }
    const status = error instanceof AdminAuthorizationError ? error.status : 400
    const message = error instanceof Error ? error.message : String(error)
    if (!res.headersSent) sendJson(res, status, { error: message })
    else res.end()
  }
}

/**
 * Whether a request path belongs to the admin console.
 * @param path - the request pathname.
 * @returns true when this module owns it.
 */
export function isAdminPath(path: string): boolean {
  return path === ADMIN_PATH || path.startsWith(`${ADMIN_PATH}/`)
}

/**
 * Whether the signed-in user should be offered the console entry point.
 * @param config - resolved deployment settings.
 * @param user - the session subject.
 * @returns true when they currently hold an admin role.
 */
export function shouldOfferConsole(config: GatewayConfig, user: string): boolean {
  return isAdmin(config, user)
}
