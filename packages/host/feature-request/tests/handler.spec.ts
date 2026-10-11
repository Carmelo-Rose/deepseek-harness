import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import {
  createFeatureRequestHandler, readProcessToken, type FeatureRequestDependencies,
} from '../src/handler.ts'

const TOKEN = 'test-token-not-real'

interface Captured {
  statusCode: number
  headers: Record<string, string>
  payload: string
}

function capture(): { res: ServerResponse; state: Captured } {
  const state: Captured = { statusCode: 0, headers: {}, payload: '' }
  const res = {
    get statusCode() { return state.statusCode },
    set statusCode(value: number) { state.statusCode = value },
    setHeader(name: string, value: string | number | readonly string[]) {
      state.headers[name.toLowerCase()] = String(value)
      return res
    },
    end(chunk?: string) {
      state.payload = typeof chunk === 'string' ? chunk : ''
      return res
    },
  } as ServerResponse
  return { res, state }
}

function request(method: string, headers: IncomingMessage['headers'] = {}, body = ''): IncomingMessage {
  const stream = Readable.from(body === '' ? [] : [Buffer.from(body)])
  Object.assign(stream, { method, headers })
  return stream as IncomingMessage
}

function settings(enabled = true): FeatureRequestDependencies['config'] {
  return {
    enabled,
    repository: 'Carmelo-Rose/deepseek-harness',
    tokenEnv: { get: () => 'DSH_FEATURE_REQUEST_GITHUB_TOKEN' },
    label: '用户需求',
  }
}

function deps(overrides: Partial<FeatureRequestDependencies> = {}): FeatureRequestDependencies {
  return {
    config: settings(true),
    connection: { requestRejection: () => undefined },
    readToken: () => TOKEN,
    fetch: async () => new Response(JSON.stringify({ number: 7, html_url: 'https://github.com/o/r/issues/7' }), { status: 201 }),
    now: () => new Date('2026-10-11T00:00:00.000Z'),
    log: () => {},
    maxBodyBytes: 4096,
    ...overrides,
  }
}

const postBody = JSON.stringify({
  title: '导出',
  description: '请加一个导出',
  page: '/chat?token=secret',
  submitterName: 'ada',
  submitterDisplayName: 'Ada',
})

async function run(handlerDeps: FeatureRequestDependencies, req: IncomingMessage): Promise<Captured> {
  const captured = capture()
  await createFeatureRequestHandler(handlerDeps)(req, captured.res)
  return captured.state
}

describe('feature-request route', () => {
  it('reads a token only when the variable holds non-whitespace text', () => {
    expect(readProcessToken('MISSING', {})).toBeUndefined()
    expect(readProcessToken('EMPTY', { EMPTY: '   ' })).toBeUndefined()
    expect(readProcessToken('SET', { SET: ' test-token-not-real ' })).toBe(' test-token-not-real ')
  })

  it('stops at the connection fence before reading a body', async () => {
    const rejected = await run(deps({ connection: { requestRejection: () => 401 } }), request('POST', { 'content-type': 'application/json' }, postBody))
    expect(rejected).toMatchObject({ statusCode: 401, payload: '' })
    const forbidden = await run(deps({ connection: { requestRejection: () => 403 } }), request('GET'))
    expect(forbidden.statusCode).toBe(403)
    expect(forbidden.payload).toBe('')
  })

  it('reports availability without revealing why the entry is hidden', async () => {
    expect(JSON.parse((await run(deps(), request('GET'))).payload)).toEqual({ available: true })
    expect(JSON.parse((await run(deps({ config: settings(false) }), request('GET'))).payload)).toEqual({ available: false })
    expect(JSON.parse((await run(deps({ readToken: () => undefined }), request('GET'))).payload)).toEqual({ available: false })
  })

  it('refuses other methods and an unconfigured submit', async () => {
    const method = await run(deps(), request('PUT'))
    expect(method.statusCode).toBe(405)
    expect(method.headers.allow).toBe('GET, POST')
    const hidden = await run(deps({ config: settings(false) }), request('POST', { 'content-type': 'application/json' }, postBody))
    expect(JSON.parse(hidden.payload)).toEqual({ ok: false, code: 'unavailable' })
    expect(hidden.statusCode).toBe(404)
  })

  it('rejects a malformed submit and keeps the token out of the response', async () => {
    const header = { 'content-type': 'text/plain' }
    expect((await run(deps(), request('POST', header, postBody))).statusCode).toBe(400)
    expect((await run(deps(), request('POST', { 'content-type': ['application/json; charset=utf-8'] }, postBody))).statusCode).toBe(200)
    const huge = await run(deps({ maxBodyBytes: 8 }), request('POST', { 'content-type': 'application/json' }, postBody))
    expect(JSON.parse(huge.payload)).toEqual({ ok: false, code: 'invalid' })
    expect(JSON.parse((await run(deps(), request('POST', { 'content-type': 'application/json' }, '{'))).payload)).toEqual({ ok: false, code: 'invalid' })
    expect(JSON.parse((await run(deps(), request('POST', { 'content-type': 'application/json' }, 'null'))).payload)).toEqual({ ok: false, code: 'invalid' })
    expect(JSON.parse((await run(deps(), request('POST', { 'content-type': 'application/json' }, '{"title":1}'))).payload)).toEqual({ ok: false, code: 'invalid' })
    expect(JSON.parse((await run(deps(), request('POST', { 'content-type': 'application/json' }, JSON.stringify({ title: '  ', description: 'x' })))).payload)).toEqual({ ok: false, code: 'invalid' })
    const badShot = JSON.stringify({ title: '导出', description: '正文', screenshot: { mediaType: 1, data: 'aa' } })
    expect(JSON.parse((await run(deps(), request('POST', { 'content-type': 'application/json' }, badShot))).payload)).toEqual({ ok: false, code: 'invalid' })
    const badBytes = JSON.stringify({ title: '导出', description: '正文', screenshot: { mediaType: 'image/png', data: '****' } })
    expect(JSON.parse((await run(deps(), request('POST', { 'content-type': 'application/json' }, badBytes))).payload)).toEqual({ ok: false, code: 'screenshot' })
  })

  it('files an issue and answers with ok and nothing else', async () => {
    const lines: string[] = []
    let sent = ''
    const state = await run(deps({
      fetch: async (_input, init) => {
        sent = typeof init?.body === 'string' ? init.body : ''
        return new Response(JSON.stringify({ number: 7, html_url: 'https://github.com/o/r/issues/7' }), { status: 201 })
      },
      log: line => { lines.push(line) },
    }), request('POST', { 'content-type': 'application/json' }, postBody))
    expect(state.statusCode).toBe(200)
    expect(state.payload).toBe('{"ok":true}')
    expect(state.payload).not.toContain(TOKEN)
    expect(state.payload).not.toContain('github.com')
    expect(sent).toContain('页面：/chat')
    expect(sent).not.toContain('token=secret')
    expect(sent).toContain('提交人：Ada（ada）')
    expect(lines).toEqual(['feature-request: filed #7'])
  })

  it('maps a GitHub refusal to 502 and keeps the form reason free of the token', async () => {
    const lines: string[] = []
    const state = await run(deps({
      fetch: async () => new Response(JSON.stringify({ message: 'bad credentials' }), { status: 401 }),
      log: line => { lines.push(line) },
    }), request('POST', { 'content-type': 'application/json' }, postBody))
    expect(state.statusCode).toBe(502)
    expect(JSON.parse(state.payload)).toEqual({ ok: false, code: 'unauthorized' })
    expect(state.payload).not.toContain(TOKEN)
    expect(lines).toEqual(['feature-request: unauthorized'])
  })

  it('hides the route when the token disappears between the availability check and the read', async () => {
    let reads = 0
    const state = await run(deps({
      readToken: () => {
        reads += 1
        return reads === 1 ? TOKEN : undefined
      },
    }), request('POST', { 'content-type': 'application/json' }, postBody))
    expect(JSON.parse(state.payload)).toEqual({ ok: false, code: 'unavailable' })
  })
})
