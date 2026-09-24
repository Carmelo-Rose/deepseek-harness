/**
 * Tests for the collector-facing luopan delivery endpoint.
 *
 * The properties that matter are the fences: no loopback, no token, no
 * configured lane — no delivery. And on the happy path the recipient's
 * backend must receive the lane's pinned mapping (user, workspace, scope
 * prefixes) rather than anything the collector asked for, because the
 * collector is never allowed to name a tenant.
 */

import { createServer, type IncomingMessage, type Server } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { loadGatewayConfig, type GatewayConfig } from '../src/config.ts'
import {
  BACKEND_DELIVERIES_PATH, handleLuopanDelivery, LUOPAN_TOKEN_HEADER,
} from '../src/luopan-deliveries.ts'
import { proxyHttp } from '../src/proxy.ts'
import type { Supervisor, TenantBackend } from '../src/supervisor.ts'

const TOKEN = 'collector-shared-token'

const roots: string[] = []
const servers: Server[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>(settle => { server.close(() => { settle() }) })
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function deployment(options: { lanes?: GatewayConfig['luopan'] extends infer T ? T : never, noTokenFile?: boolean } = {}): GatewayConfig {
  const root = mkdtempSync(join(tmpdir(), 'dsh-gw-luopan-'))
  roots.push(root)
  const tokenFile = join(root, 'token')
  writeFileSync(tokenFile, `${TOKEN}\n`)
  return {
    luopan: options.noTokenFile === true
      ? { tokenFile: '', lanes: {} }
      : {
        tokenFile,
        lanes: options.lanes?.lanes ?? {
          main: { recipients: [{ user: 'dashen', workspace: 'luopan' }], scopePrefixes: ['video_order'] },
          acc: { recipients: [{ user: 'fupei', workspace: 'luopan' }], scopePrefixes: ['video_acc'] },
        },
      },
  } as GatewayConfig
}

function request(
  method: string,
  body: unknown,
  options: { token?: string, remoteAddress?: string, raw?: string } = {},
): IncomingMessage {
  const payload = options.raw ?? JSON.stringify(body)
  const stream = Readable.from(payload === '' ? [] : [Buffer.from(payload)]) as unknown as IncomingMessage & {
    headers: Record<string, string>
  }
  stream.method = method
  stream.url = '/__gw/internal/luopan-deliveries'
  stream.headers = options.token === undefined ? {} : { [LUOPAN_TOKEN_HEADER]: options.token }
  Object.defineProperty(stream, 'socket', { value: { remoteAddress: options.remoteAddress ?? '127.0.0.1' } })
  return stream
}

class Recorder {
  status = 0
  headers: Record<string, string> = {}
  body = ''
  headersSent = false

  writeHead(status: number, headers: Record<string, string> = {}): this {
    this.status = status
    Object.assign(this.headers, headers)
    this.headersSent = true
    return this
  }

  end(chunk?: Buffer | string): void {
    if (chunk !== undefined) this.body += chunk.toString('utf8')
  }
}

interface CapturedDelivery {
  path: string | undefined
  token: string | undefined
  cookie: string | undefined
  body: string
}

/** A stand-in tenant backend: captures the forwarded delivery, replies 200. */
async function fakeBackend(replyStatus = 200, replyBody = '{"reportId":"r1","sessionId":"s1","url":"/s/s1?report=r1"}'): Promise<{ backend: TenantBackend, captured: CapturedDelivery }> {
  const captured: CapturedDelivery = { path: undefined, token: undefined, cookie: undefined, body: '' }
  const server = createServer((req, res) => {
    captured.path = req.url
    captured.token = req.headers[LUOPAN_TOKEN_HEADER] as string | undefined
    captured.cookie = req.headers.cookie
    req.on('data', (chunk: Buffer) => { captured.body += chunk.toString('utf8') })
    req.once('end', () => {
      res.writeHead(replyStatus, { 'content-type': 'application/json; charset=utf-8' })
      res.end(replyBody)
    })
  })
  servers.push(server)
  await new Promise<void>(settle => { server.listen(0, '127.0.0.1', settle) })
  const { port } = server.address() as AddressInfo
  const backend: TenantBackend = {
    user: 'dashen',
    home: '',
    port,
    cookies: new Map([['dsh-auth-x', 'backend-cookie']]),
    activeSockets: 0,
    lastActivity: 0,
    ready: true,
  }
  return { backend, captured }
}

function supervisorFor(backend: TenantBackend, seen: string[]): Supervisor {
  return {
    ensureReady: async (user: string) => {
      seen.push(user)
      return backend
    },
    touch: () => undefined,
  } as unknown as Supervisor
}

describe('handleLuopanDelivery', () => {
  it('rejects non-POST methods', async () => {
    const res = new Recorder()
    const seen: string[] = []
    const { backend } = await fakeBackend()
    await handleLuopanDelivery(request('GET', {}, { token: TOKEN }), res as never, {
      config: deployment(), supervisor: supervisorFor(backend, seen),
    })
    expect(res.status).toBe(405)
    expect(seen).toEqual([])
  })

  it('answers 404 when the endpoint is not configured', async () => {
    const res = new Recorder()
    const { backend } = await fakeBackend()
    await handleLuopanDelivery(request('POST', { version: 1, lane: 'main', batchId: 'b1' }, { token: TOKEN }), res as never, {
      config: deployment({ noTokenFile: true }), supervisor: supervisorFor(backend, []),
    })
    expect(res.status).toBe(404)
  })

  it('answers 404 to a non-loopback caller even with a valid token', async () => {
    const res = new Recorder()
    const { backend } = await fakeBackend()
    await handleLuopanDelivery(
      request('POST', { version: 1, lane: 'main', batchId: 'b1' }, { token: TOKEN, remoteAddress: '192.168.1.66' }),
      res as never,
      { config: deployment(), supervisor: supervisorFor(backend, []) },
    )
    expect(res.status).toBe(404)
  })

  it('answers 401 without a token, and to a wrong token, saying nothing more', async () => {
    const { backend } = await fakeBackend()
    const config = deployment()
    for (const token of [undefined, 'wrong-token']) {
      const res = new Recorder()
      await handleLuopanDelivery(request('POST', { version: 1, lane: 'main', batchId: 'b1' }, { token }), res as never, {
        config, supervisor: supervisorFor(backend, []),
      })
      expect(res.status).toBe(401)
      expect(res.body).toBe('{"error":"unauthorized"}')
    }
  })

  it('rejects malformed bodies, wrong versions, and bad batch ids', async () => {
    const { backend } = await fakeBackend()
    const config = deployment()
    const cases: Array<{ body?: unknown, raw?: string }> = [
      { raw: 'not json' },
      { body: { version: 2, lane: 'main', batchId: 'b1' } },
      { body: { version: 1, lane: 'main' } },
      { body: { version: 1, lane: 'main', batchId: 'has space' } },
      { body: { version: 1, lane: 'main', batchId: '' } },
      { body: ['version', 1] },
    ]
    for (const entry of cases) {
      const res = new Recorder()
      await handleLuopanDelivery(
        request('POST', entry.body, { token: TOKEN, raw: entry.raw }), res as never,
        { config, supervisor: supervisorFor(backend, []) },
      )
      expect(res.status).toBe(400)
    }
  })

  it('rejects a lane the config does not define', async () => {
    const res = new Recorder()
    const seen: string[] = []
    const { backend } = await fakeBackend()
    await handleLuopanDelivery(request('POST', { version: 1, lane: 'root', batchId: 'b1' }, { token: TOKEN }), res as never, {
      config: deployment(), supervisor: supervisorFor(backend, seen),
    })
    expect(res.status).toBe(400)
    expect(seen).toEqual([])
  })

  it('forwards the lane\u2019s pinned mapping to the recipient backend and relays the reply', async () => {
    const { backend, captured } = await fakeBackend()
    const seen: string[] = []
    const res = new Recorder()
    await handleLuopanDelivery(request('POST', { version: 1, lane: 'main', batchId: 'main:run42:abc' }, { token: TOKEN }), res as never, {
      config: deployment(), supervisor: supervisorFor(backend, seen),
    })
    expect(seen).toEqual(['dashen'])
    expect(captured.path).toBe(BACKEND_DELIVERIES_PATH)
    expect(captured.token).toBe(TOKEN)
    expect(captured.cookie).toBe('dsh-auth-x=backend-cookie')
    expect(JSON.parse(captured.body)).toEqual({
      version: 1,
      lane: 'main',
      batchId: 'main:run42:abc',
      user: 'dashen',
      workspace: 'luopan',
      scopePrefixes: ['video_order'],
    })
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual({ reportId: 'r1', sessionId: 's1', url: '/s/s1?report=r1' })
  })

  it('routes the acc lane to its own recipient and scope', async () => {
    const { backend, captured } = await fakeBackend()
    const seen: string[] = []
    const res = new Recorder()
    await handleLuopanDelivery(request('POST', { version: 1, lane: 'acc', batchId: 'b-acc' }, { token: TOKEN }), res as never, {
      config: deployment(), supervisor: supervisorFor(backend, seen),
    })
    expect(res.status).toBe(200)
    expect(seen).toEqual(['fupei'])
    expect(JSON.parse(captured.body).scopePrefixes).toEqual(['video_acc'])
  })

  it('relays a backend failure status rather than inventing success', async () => {
    const { backend } = await fakeBackend(500, '{"error":"duplicate batch"}')
    const res = new Recorder()
    await handleLuopanDelivery(request('POST', { version: 1, lane: 'main', batchId: 'b1' }, { token: TOKEN }), res as never, {
      config: deployment(), supervisor: supervisorFor(backend, []),
    })
    expect(res.status).toBe(500)
    expect(res.body).toBe('{"error":"duplicate batch"}')
  })

  it('delivers to every recipient of a lane, each with its own workspace, and relays the first reply', async () => {
    const first = await fakeBackend(200, '{"reportId":"1","sessionId":"luopan-main-2026-09-23","url":"/?session=luopan-main-2026-09-23&report=1"}')
    const second = await fakeBackend(200, '{"reportId":"4","sessionId":"luopan-main-2026-09-23","url":"/?session=luopan-main-2026-09-23&report=4"}')
    const seen: string[] = []
    const supervisor = {
      ensureReady: async (user: string) => {
        seen.push(user)
        return user === 'admin' ? first.backend : second.backend
      },
      touch: () => undefined,
    } as unknown as Supervisor
    const res = new Recorder()
    const config = deployment({
      lanes: {
        tokenFile: '',
        lanes: {
          main: {
            recipients: [{ user: 'admin', workspace: 'D:/t/admin/罗盘报告' }, { user: 'jalen', workspace: 'D:/t/jalen/罗盘报告' }],
            scopePrefixes: ['video_order'],
          },
        },
      },
    })
    await handleLuopanDelivery(request('POST', { version: 1, lane: 'main', batchId: 'b-two' }, { token: TOKEN }), res as never, { config, supervisor })
    expect(seen).toEqual(['admin', 'jalen'])
    expect(JSON.parse(first.captured.body)).toMatchObject({ user: 'admin', workspace: 'D:/t/admin/罗盘报告', batchId: 'b-two' })
    expect(JSON.parse(second.captured.body)).toMatchObject({ user: 'jalen', workspace: 'D:/t/jalen/罗盘报告', batchId: 'b-two' })
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toMatchObject({ reportId: '1' })
  })

  it('fails the whole delivery when a later recipient refuses it, so the collector retries', async () => {
    const first = await fakeBackend()
    const second = await fakeBackend(400, '{"error":"workspace resolves to nothing"}')
    const supervisor = {
      ensureReady: async (user: string) => user === 'admin' ? first.backend : second.backend,
      touch: () => undefined,
    } as unknown as Supervisor
    const res = new Recorder()
    const config = deployment({
      lanes: {
        tokenFile: '',
        lanes: { main: { recipients: [{ user: 'admin', workspace: '' }, { user: 'jalen', workspace: '' }], scopePrefixes: ['video_order'] } },
      },
    })
    await handleLuopanDelivery(request('POST', { version: 1, lane: 'main', batchId: 'b1' }, { token: TOKEN }), res as never, { config, supervisor })
    expect(first.captured.body).not.toBe('')
    expect(res.status).toBe(400)
    expect(res.body).toBe('{"error":"workspace resolves to nothing"}')
  })

  it('answers 502 when the recipient backend will not start', async () => {
    const res = new Recorder()
    const supervisor = {
      ensureReady: async () => { throw new Error('role typo') },
      touch: () => undefined,
    } as unknown as Supervisor
    await handleLuopanDelivery(request('POST', { version: 1, lane: 'main', batchId: 'b1' }, { token: TOKEN }), res as never, {
      config: deployment(), supervisor,
    })
    expect(res.status).toBe(502)
    expect(res.body).toContain('role typo')
  })
})

describe('luopan lane config', () => {
  function configFile(body: string): string {
    const root = mkdtempSync(join(tmpdir(), 'dsh-gw-luopan-config-'))
    roots.push(root)
    const file = join(root, 'gateway.config.yaml')
    writeFileSync(file, body)
    return file
  }

  it('reads a recipients list and the inline single-recipient form', () => {
    const config = loadGatewayConfig(configFile([
      'luopan:',
      '  tokenFile: token',
      '  lanes:',
      '    main:',
      '      scopePrefixes: [video_order]',
      '      recipients:',
      '        - { user: admin, workspace: "D:/t/admin/罗盘报告" }',
      '        - { user: jalen }',
      '    acc:',
      '      user: admin',
      '      workspace: w',
      '      scopePrefixes: [video_acc]',
      '',
    ].join('\n')))
    expect(config.luopan?.lanes).toEqual({
      main: { recipients: [{ user: 'admin', workspace: 'D:/t/admin/罗盘报告' }, { user: 'jalen', workspace: '' }], scopePrefixes: ['video_order'] },
      acc: { recipients: [{ user: 'admin', workspace: 'w' }], scopePrefixes: ['video_acc'] },
    })
  })

  it('refuses a lane with no recipient or a duplicated one', () => {
    expect(() => loadGatewayConfig(configFile('luopan:\n  lanes:\n    main:\n      recipients: []\n')))
      .toThrow(/at least one recipient/)
    expect(() => loadGatewayConfig(configFile('luopan:\n  lanes:\n    main:\n      recipients: [{ user: a }, { user: a }]\n')))
      .toThrow(/twice/)
  })
})

describe('proxyHttp header stripping', () => {
  it('never relays a browser\u2019s authorization or luopan token header to a backend', async () => {
    let seenAuthorization: string | undefined = 'unset'
    let seenToken: string | undefined = 'unset'
    const server = createServer((req, res) => {
      seenAuthorization = req.headers.authorization
      seenToken = req.headers[LUOPAN_TOKEN_HEADER] as string | undefined
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('ok')
    })
    servers.push(server)
    await new Promise<void>(settle => { server.listen(0, '127.0.0.1', settle) })
    const { port } = server.address() as AddressInfo
    const backend: TenantBackend = {
      user: 'dashen', home: '', port, cookies: new Map(), activeSockets: 0, lastActivity: 0, ready: true,
    }
    const supervisor = {
      touch: () => undefined,
      storeCookies: () => undefined,
    } as unknown as Supervisor

    const stream = Readable.from([]) as unknown as IncomingMessage & { headers: Record<string, string> }
    stream.method = 'GET'
    stream.url = '/__luopan/internal/deliveries'
    stream.headers = {
      authorization: `Bearer ${TOKEN}`,
      [LUOPAN_TOKEN_HEADER]: TOKEN,
      accept: 'application/json',
    }
    // A real stream sink: proxyHttp pipes the upstream response into it.
    const sink = new PassThrough() as PassThrough & {
      writeHead: (status: number, headers?: Record<string, string>) => PassThrough
      headersSent: boolean
    }
    sink.headersSent = false
    sink.writeHead = () => {
      sink.headersSent = true
      return sink
    }
    const done = new Promise<void>(settle => { sink.once('end', settle) })
    sink.resume()
    proxyHttp(stream, sink as never, backend, supervisor)
    await done
    expect(seenAuthorization).toBeUndefined()
    expect(seenToken).toBeUndefined()
  })
})
