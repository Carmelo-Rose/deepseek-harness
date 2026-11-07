/**
 * Gateway workbench sharing.
 * The browser reads `GET /__gw/directory` itself. This module sends one report
 * to the gateway and accepts the copy the gateway posts back to this Host.
 * `DSH_GATEWAY_SHARE_TOKEN` stays in the process environment.
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { z } from 'zod'
import { complianceReportSchema } from './schema.ts'
import type { ComplianceReport } from './types.ts'

/** Recipient backend route. The gateway posts here with the recipient's share token. */
export const SHARE_DELIVERIES_PATH = '/__share/internal/deliveries'
/** Gateway route that copies one report into each named tenant. */
export const REPORT_SHARES_PATH = '/__gw/internal/report-shares'
/** Browser route for the tenant directory. The dialog requests it; this process does not. */
export const GATEWAY_DIRECTORY_PATH = '__gw/directory'

const USER_ENV = 'DSH_GATEWAY_USER'
const TOKEN_ENV = 'DSH_GATEWAY_SHARE_TOKEN'
const URL_ENV = 'DSH_GATEWAY_INTERNAL_URL'
/** A copied report is text and attachment references, not image bytes. */
const DEFAULT_MAX_BODY_BYTES = 8 * 1024 * 1024
const LOGIN_NAME = /^[^\s\p{C}]{1,128}$/u

/** One gateway login and the loopback call that can spend its share token. */
export interface GatewayShareTarget {
  readonly user: string
  readonly token: string
  readonly endpoint: string
}

/** A report the gateway asked this Host to keep for its own login. */
export interface AcceptedShare {
  readonly from: { readonly name: string; readonly displayName: string }
  readonly report: ComplianceReport
  readonly recipient: string
}

const shareReply = z.object({
  results: z.array(z.object({
    name: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
  }).strict()),
}).strict()

const deliveryEnvelope = z.object({
  from: z.object({ name: z.string(), displayName: z.string() }).strict(),
  report: z.object({ id: z.string(), title: z.string(), payload: z.unknown() }).strict(),
}).strict()

/**
 * Login name injected for this Host. Empty and whitespace are absent.
 * @param env - process environment. Browser headers are not a source.
 * @returns the gateway login, or absence outside a gateway launch.
 */
export function gatewayLogin(env: NodeJS.ProcessEnv): string | undefined {
  const value = env[USER_ENV]?.trim()
  return value === undefined || value === '' ? undefined : value
}

/**
 * Loopback target for one share post. A missing token or a non-loopback URL is not a target.
 * @param env - process environment.
 * @returns the login, token, and report-shares URL, or absence when the launch is incomplete.
 */
export function gatewayShareTarget(env: NodeJS.ProcessEnv): GatewayShareTarget | undefined {
  const secret = shareSecret(env)
  const endpoint = shareEndpoint(env[URL_ENV])
  if (secret === undefined || endpoint === undefined) return undefined
  return { user: secret.user, token: secret.token, endpoint }
}

/** Login and share token for the receive route. The outbound URL is not required to accept a copy. */
function shareSecret(env: NodeJS.ProcessEnv): { readonly user: string; readonly token: string } | undefined {
  const user = gatewayLogin(env)
  const token = env[TOKEN_ENV]?.trim()
  if (user === undefined || token === undefined || token === '') return undefined
  return { user, token }
}

/**
 * Title stored with the one report being forwarded. The browser does not supply it.
 * @param report - the owned report.
 * @returns product names, or the report title when every product name is blank.
 */
export function gatewayReportTitle(report: ComplianceReport): string {
  const names = report.products.map(product => product.name.trim()).filter(name => name !== '')
  return names.length === 0 ? '商品检测报告' : names.join('、')
}

/**
 * Post one report to the gateway for the named logins.
 * The body contains that report only. The token is the Authorization value and is not returned.
 * @param input - owned report, selected logins, and the gateway target.
 * @returns one result per requested login. People omitted by the gateway are failures.
 */
export async function postGatewayReport(input: {
  readonly report: ComplianceReport
  readonly recipients: readonly string[]
  readonly target: GatewayShareTarget
  readonly fetch: typeof fetch
}): Promise<readonly { readonly name: string; readonly ok: boolean }[]> {
  const requested = uniqueLogins(input.recipients)
  const accepted = requested.filter(name => name !== input.target.user && isLoginName(name))
  if (accepted.length === 0) return requested.map(name => ({ name, ok: false }))
  const response = await input.fetch(input.target.endpoint, {
    method: 'POST',
    redirect: 'error',
    headers: { authorization: `Bearer ${input.target.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      recipients: accepted,
      report: { id: input.report.id, title: gatewayReportTitle(input.report), payload: input.report },
    }),
  })
  if (!response.ok) throw new Error('Gateway share delivery was refused')
  const parsed = shareReply.safeParse(await response.json())
  if (!parsed.success) throw new Error('Gateway share delivery was refused')
  const byName = new Map(parsed.data.results.map(result => [result.name, result.ok]))
  return requested.map(name => ({ name, ok: accepted.includes(name) && byName.get(name) === true }))
}

/**
 * Accept or refuse `POST /__share/internal/deliveries`.
 * The route answers 404 when this Host has no share token, matching a disabled internal route.
 * The recipient is `DSH_GATEWAY_USER`. Request headers do not choose it.
 * @param req - the gateway's request.
 * @param res - response owned by this handler.
 * @param deps - process environment, a log line that must not include the token, and storage.
 */
export async function handleShareDelivery(
  req: IncomingMessage,
  res: ServerResponse,
  deps: {
    readonly env: NodeJS.ProcessEnv
    readonly log: (message: string) => void
    readonly accept: (delivery: AcceptedShare) => Promise<'stored' | 'duplicate' | 'conflict'>
    readonly maxBytes?: number
  },
): Promise<void> {
  if (req.method !== 'POST') {
    res.writeHead(405, { allow: 'POST' })
    res.end()
    return
  }
  const secret = shareSecret(deps.env)
  if (secret === undefined) {
    sendJson(res, 404, { error: 'not found' })
    return
  }
  const presented = bearer(req.headers.authorization)
  if (presented === undefined || !tokenMatches(secret.token, presented)) {
    sendJson(res, 401, { error: 'unauthorized' })
    return
  }
  const raw = await readBody(req, deps.maxBytes ?? DEFAULT_MAX_BODY_BYTES)
  if (raw === null) {
    sendJson(res, 413, { error: 'body too large' })
    return
  }
  const delivery = parseDelivery(raw, secret.user)
  if (delivery === undefined) {
    sendJson(res, 400, { error: 'invalid delivery' })
    return
  }
  try {
    const outcome = await deps.accept(delivery)
    if (outcome === 'conflict') {
      sendJson(res, 409, { error: 'conflict' })
      return
    }
    sendJson(res, 200, outcome === 'duplicate' ? { ok: true, duplicate: true } : { ok: true })
  } catch (error) {
    // The token and the request body stay out of the log. The gateway sees only this refusal.
    void error
    deps.log('share delivery failed')
    sendJson(res, 500, { error: 'delivery failed' })
  }
}

function uniqueLogins(recipients: readonly string[]): string[] {
  const names: string[] = []
  for (const recipient of recipients) {
    const name = recipient.trim()
    if (name !== '' && !names.includes(name)) names.push(name)
  }
  return names
}

function isLoginName(value: string): boolean {
  return LOGIN_NAME.test(value)
}

/**
 * `http://127.0.0.1:<port>` only, so the share token is not sent to another host.
 * @param value - `DSH_GATEWAY_INTERNAL_URL`.
 * @returns the report-shares URL, or absence when the value is not that loopback form.
 */
function shareEndpoint(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  let url: URL
  try {
    url = new URL(value)
  } catch (error) {
    // A value that is not a URL is not a gateway target.
    void error
    return undefined
  }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') return undefined
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') return undefined
  if (url.pathname !== '/') return undefined
  if (!/^[1-9]\d{0,4}$/u.test(url.port)) return undefined
  return `http://127.0.0.1:${url.port}${REPORT_SHARES_PATH}`
}

function bearer(header: string | string[] | undefined): string | undefined {
  if (typeof header !== 'string') return undefined
  const match = /^Bearer ([\x21-\x7e]{1,512})$/iu.exec(header.trim())
  return match?.[1]
}

function tokenMatches(expected: string, presented: string): boolean {
  const left = createHash('sha256').update(expected).digest()
  const right = createHash('sha256').update(presented).digest()
  return timingSafeEqual(left, right)
}

function parseDelivery(text: string, recipient: string): AcceptedShare | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    // A body that is not JSON is not a delivery.
    void error
    return undefined
  }
  const envelope = deliveryEnvelope.safeParse(parsed)
  if (!envelope.success) return undefined
  if (!isLoginName(envelope.data.from.name)) return undefined
  if (envelope.data.from.displayName.length > 128) return undefined
  const report = complianceReportSchema.safeParse(envelope.data.report.payload)
  if (!report.success || report.data.id !== envelope.data.report.id) return undefined
  if (!isLoginName(recipient)) return undefined
  return {
    from: { name: envelope.data.from.name, displayName: envelope.data.from.displayName },
    report: report.data,
    recipient,
  }
}

async function readBody(req: IncomingMessage, maxBytes: number): Promise<string | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk)
    size += buffer.byteLength
    if (size > maxBytes) {
      req.resume()
      return null
    }
    chunks.push(buffer)
  }
  return Buffer.concat(chunks, size).toString('utf8')
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': String(body.byteLength),
  })
  res.end(body)
}
