/** Gateway share posts one report and accepts a copy only for this Host's login. */
import { createServer } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  gatewayLogin, gatewayReportTitle, gatewayShareTarget, handleShareDelivery, postGatewayReport,
  type AcceptedShare,
} from '../src/gateway-share.ts'
import type { ComplianceProductId, ComplianceReport, ComplianceReportId } from '../src/types.ts'

const reportId = '11111111-1111-4111-8111-111111111111' as ComplianceReportId
const token = 'share-token-value'

/** Read the request URL from the stubbed fetch arguments. */
function requestUrl(input: Parameters<typeof fetch>[0]): string {
  if (input instanceof URL) return input.href
  return typeof input === 'string' ? input : input.url
}

/** Parse the JSON text this client posts; every stubbed fetch body is a JSON string. */
function postedBody(init: Parameters<typeof fetch>[1]): unknown {
  const body: unknown = init?.body
  if (typeof body !== 'string') throw new Error('expected a JSON string request body')
  const parsed: unknown = JSON.parse(body)
  return parsed
}

function saved(name = '帽子'): ComplianceReport {
  return {
    version: 1, id: reportId, owner: 'owner-session' as SessionId, createdAt: 1, updatedAt: 2,
    rulesVersion: 'rules', model: 'test', state: 'completed',
    products: name === '' ? [] : [{
      id: 'product-1' as ComplianceProductId, name, state: 'completed', assets: [], coverage: [], findings: [],
    }],
  }
}

function env(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return { DSH_GATEWAY_USER: 'alice', DSH_GATEWAY_SHARE_TOKEN: token, DSH_GATEWAY_INTERNAL_URL: 'http://127.0.0.1:9', ...extra }
}

function envelope(report = saved(), extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    from: { name: 'sender', displayName: '发送人' },
    report: { id: report.id, title: '帽子', payload: report },
    ...extra,
  })
}

async function post(base: string, body: string, headers: Record<string, string> = {}, method = 'POST'): Promise<Response> {
  return fetch(base, { method, headers: { 'content-type': 'application/json', ...headers }, body })
}

async function serve(
  deps: Parameters<typeof handleShareDelivery>[2],
  run: (base: string) => Promise<void>,
): Promise<void> {
  const server = createServer((req, res) => { void handleShareDelivery(req, res, deps) })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', () => { resolve() }) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('expected a port')
  try {
    await run(`http://127.0.0.1:${String(address.port)}`)
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => { if (error === undefined) resolve(); else reject(error) })
    })
  }
}

describe('gateway share protocol', () => {
  it('reads a login only from the process environment', () => {
    expect(gatewayLogin({})).toBeUndefined()
    expect(gatewayLogin({ DSH_GATEWAY_USER: '  ' })).toBeUndefined()
    expect(gatewayLogin({ DSH_GATEWAY_USER: ' alice ' })).toBe('alice')
    expect(gatewayShareTarget({ DSH_GATEWAY_USER: 'alice', DSH_GATEWAY_SHARE_TOKEN: '  ', DSH_GATEWAY_INTERNAL_URL: 'http://127.0.0.1:9' })).toBeUndefined()
    expect(gatewayShareTarget(env())).toEqual({
      user: 'alice', token, endpoint: 'http://127.0.0.1:9/__gw/internal/report-shares',
    })
    for (const value of ['https://127.0.0.1:9/', 'http://localhost:9/', 'http://user:pass@127.0.0.1:9/',
      'http://127.0.0.1:9/?x=1', 'http://127.0.0.1:9/#x', 'http://127.0.0.1:9/gw', 'http://127.0.0.1:0/',
      'http://[::1]:9/', 'not a url', 'http://127.0.0.1:65536/']) {
      expect(gatewayShareTarget(env({ DSH_GATEWAY_INTERNAL_URL: value }))).toBeUndefined()
    }
    expect(gatewayShareTarget(env({ DSH_GATEWAY_INTERNAL_URL: 'http://127.0.0.1:65535' }))?.endpoint).toBe(
      'http://127.0.0.1:65535/__gw/internal/report-shares',
    )
    expect(gatewayReportTitle(saved())).toBe('帽子')
    expect(gatewayReportTitle(saved(''))).toBe('商品检测报告')
  })

  it('posts the token and one report, and drops the sender', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = []
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({ url: requestUrl(input), init })
      return Response.json({ results: [
        { name: 'bob', ok: true },
        { name: '张三', ok: false, reason: 'not-a-reason' },
      ] })
    }
    const target = gatewayShareTarget(env())
    if (target === undefined) throw new Error('expected a target')
    const results = await postGatewayReport({
      report: saved(), recipients: [' alice ', 'bob', 'bob', '张三', 'bad name', ''], target, fetch: fetchImpl,
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe('http://127.0.0.1:9/__gw/internal/report-shares')
    expect(calls[0]?.init?.redirect).toBe('error')
    const headers = calls[0]?.init?.headers
    expect(headers).toMatchObject({ authorization: `Bearer ${token}` })
    const body = postedBody(calls[0]?.init) as {
      kind: string
      protocol: number
      shareId: string
      recipients: string[]
      manifest: unknown[]
      report: { id: string; title: string; payload: { id: string } }
    }
    expect(Object.keys(body).sort()).toEqual(['kind', 'manifest', 'protocol', 'recipients', 'report', 'shareId'])
    expect(body.kind).toBe('report')
    expect(body.protocol).toBe(2)
    expect(body.manifest).toEqual([])
    expect(body.shareId).toMatch(/^[0-9a-f-]{36}$/u)
    expect(body.recipients).toEqual(['bob', '张三'])
    expect(body.report).toMatchObject({ id: reportId, title: '帽子', payload: { id: reportId } })
    expect(JSON.stringify(body)).not.toContain('other-report')
    expect(results).toEqual([
      { name: 'alice', ok: false, reason: 'self' },
      { name: 'bob', ok: true },
      { name: '张三', ok: false, reason: 'internal' },
      { name: 'bad name', ok: false, reason: 'unknown_user' },
    ])
    expect(JSON.stringify(results)).not.toContain('not-a-reason')
    expect(JSON.stringify(results)).not.toContain(token)
    await expect(postGatewayReport({ report: saved(), recipients: ['alice'], target, fetch: fetchImpl })).resolves.toEqual([
      { name: 'alice', ok: false, reason: 'self' },
    ])
    expect(calls).toHaveLength(1)
    const refused = vi.fn<typeof fetch>(async () => new Response('no', { status: 503 }))
    await expect(postGatewayReport({ report: saved(), recipients: ['bob'], target, fetch: refused })).rejects.toThrow('refused')
    const malformed = vi.fn<typeof fetch>(async () => new Response('not-json', { status: 200, headers: { 'content-type': 'application/json' } }))
    await expect(postGatewayReport({ report: saved(), recipients: ['bob'], target, fetch: malformed })).rejects.toThrow()
    const shaped = vi.fn<typeof fetch>(async () => Response.json({ results: [{ name: 'bob', ok: true, detail: 'extra' }] }))
    await expect(postGatewayReport({ report: saved(), recipients: ['bob'], target, fetch: shaped })).rejects.toThrow('refused')
    const missing = vi.fn<typeof fetch>(async () => Response.json({ results: [] }))
    await expect(postGatewayReport({ report: saved(), recipients: ['bob'], target, fetch: missing })).resolves.toEqual([
      { name: 'bob', ok: false, reason: 'internal' },
    ])
  })

  it('stores a delivery for the process login and ignores browser identity headers', async () => {
    const seen: AcceptedShare[] = []
    const logs: string[] = []
    const deps = {
      env: env(),
      log: (message: string) => { logs.push(message) },
      draining: () => false,
      acceptChunk: async () => 'stored' as const,
      accept: async (delivery: AcceptedShare) => {
        seen.push(delivery)
        return seen.length === 1 ? 'stored' as const : 'duplicate' as const
      },
    }
    await serve(deps, async (base) => {
      expect((await fetch(base, { method: 'GET' })).status).toBe(405)
      expect((await post(base, envelope())).status).toBe(401)
      expect((await post(base, envelope(), { authorization: 'Bearer wrong' })).status).toBe(401)
      const delivered = await post(base, envelope(), {
        authorization: `Bearer ${token}`, 'x-dsh-user': 'mallory', 'x-forwarded-user': 'mallory',
      })
      expect(delivered.status).toBe(200)
      expect(await delivered.json()).toEqual({ ok: true })
      expect(seen[0]).toMatchObject({ recipient: 'alice', from: { name: 'sender', displayName: '发送人' }, report: { id: reportId } })
      const again = await post(base, envelope(), { authorization: `Bearer ${token}` })
      expect(again.status).toBe(200)
      expect(await again.json()).toEqual({ ok: true, duplicate: true })
      expect((await post(base, envelope(saved(), { recipient: 'mallory' }), { authorization: `Bearer ${token}` })).status).toBe(400)
      const mismatched = saved()
      expect((await post(base, JSON.stringify({
        from: { name: 'sender', displayName: '' },
        report: { id: '22222222-2222-4222-8222-222222222222', title: '帽子', payload: mismatched },
      }), { authorization: `Bearer ${token}` })).status).toBe(400)
      expect((await post(base, '{', { authorization: `Bearer ${token}` })).status).toBe(400)
      expect((await post(base, JSON.stringify({
        from: { name: 'sender', displayName: '名'.repeat(129) },
        report: { id: reportId, title: '帽子', payload: saved() },
      }), { authorization: `Bearer ${token}` })).status).toBe(400)
      expect((await post(base, JSON.stringify({
        from: { name: 'bad name', displayName: '' },
        report: { id: reportId, title: '帽子', payload: saved() },
      }), { authorization: `Bearer ${token}` })).status).toBe(400)
    })
    expect(logs).toEqual([])
    expect(JSON.stringify(seen)).not.toContain(token)

    await serve({ ...deps, env: {} }, async (base) => {
      expect((await post(base, envelope(), { authorization: `Bearer ${token}` })).status).toBe(404)
    })
    await serve({ ...deps, env: { DSH_GATEWAY_USER: 'alice' } }, async (base) => {
      expect((await post(base, envelope(), { authorization: `Bearer ${token}` })).status).toBe(404)
    })
    await serve({ ...deps, env: { DSH_GATEWAY_USER: 'bad name', DSH_GATEWAY_SHARE_TOKEN: token } }, async (base) => {
      expect((await post(base, envelope(), { authorization: `Bearer ${token}` })).status).toBe(400)
    })
    await serve({
      ...deps, maxBytes: 8, accept: async () => 'conflict',
    }, async (base) => {
      const tooBig = await post(base, envelope(), { authorization: `Bearer ${token}` })
      expect(tooBig.status).toBe(413)
      expect(await tooBig.json()).toEqual({ error: 'payload too large' })
      expect(tooBig.headers.get('connection')).toBe('close')
    })
    await serve({
      ...deps, accept: async () => 'conflict',
    }, async (base) => {
      const conflict = await post(base, envelope(), { authorization: `Bearer ${token}` })
      expect(conflict.status).toBe(409)
      expect(await conflict.json()).toEqual({ error: 'conflict', reason: 'rejected' })
    })
    await serve({
      ...deps, accept: async () => { throw new Error(`boom ${token}`) },
    }, async (base) => {
      const failed = await post(base, envelope(), { authorization: `Bearer ${token}` })
      expect(failed.status).toBe(500)
      expect(await failed.text()).not.toContain(token)
    })
    expect(logs).toEqual(['share delivery failed step=other'])
    expect(logs.join('')).not.toContain(token)
  })
})
