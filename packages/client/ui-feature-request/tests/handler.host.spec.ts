/** Mock-only GitHub submission regressions; no real API writes. */
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Config } from '../src/index.ts'
import { RequestHandler } from '../src/host/handler.ts'

const handlers: RequestHandler[] = []
afterEach(async () => {
  for (const handler of handlers) await handler.dispose()
  handlers.length = 0
  vi.useRealTimers()
})

function input(overrides: Record<string, unknown> = {}) {
  return { id: randomUUID(), title: '需求标题', description: '用户输入\n第二行', ...overrides }
}

function request(body: unknown, type = 'application/json') {
  return new Request('http://localhost/api/feature-requests/submit', {
    method: 'POST', headers: { 'content-type': type }, body: JSON.stringify(body),
  })
}

function posted(init: RequestInit | undefined): unknown {
  if (typeof init?.body !== 'string') throw new Error('fixture expected a JSON string body')
  return JSON.parse(init.body)
}

function bench(overrides: Partial<Config> = {}, credential: () => Promise<string | undefined> = async () => 'mock-only-secret') {
  let time = 1000
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ number: 42 }, { status: 201 }))
  const handler = new RequestHandler({ enabled: true, repository: 'Carmelo-Rose/deepseek-harness', issueLabel: '用户需求',
    titleLimit: 200, descriptionLimit: 10000, timeoutMs: 15000, rateWindowMs: 60000,
    maxSubmissions: 3, dedupeMs: 3600000, maxRecords: 1000, ...overrides }, credential, fetcher, () => time)
  handlers.push(handler)
  return { handler, fetcher, advance: (ms: number) => { time += ms } }
}

describe('hosted feature requests', () => {
  it('uses the server target and default label with exactly entered title and description', async () => {
    const { handler, fetcher } = bench()
    const data = input()
    const response = await handler.submit(request(data))
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({ ok: true, number: 42, url: 'https://github.com/Carmelo-Rose/deepseek-harness/issues/42' })
    const [url, init] = fetcher.mock.calls[0]!
    expect(url).toBe('https://api.github.com/repos/Carmelo-Rose/deepseek-harness/issues')
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', headers: { authorization: 'Bearer mock-only-secret' } })
    expect(posted(init)).toEqual({ title: data.title, body: data.description, labels: ['用户需求'] })
    expect(JSON.stringify(await (await handler.availability()).json())).not.toContain('mock-only-secret')
  })

  it('uses a configured repository and existing label without creating labels', async () => {
    const { handler, fetcher } = bench({ repository: 'example-org/requests', issueLabel: 'Feature requests' })
    const data = input()
    expect(await (await handler.submit(request(data))).json()).toEqual({
      ok: true, number: 42, url: 'https://github.com/example-org/requests/issues/42',
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0]?.[0]).toBe('https://api.github.com/repos/example-org/requests/issues')
    expect(posted(fetcher.mock.calls[0]?.[1])).toEqual({
      title: data.title, body: data.description, labels: ['Feature requests'],
    })
  })

  it.each([
    { title: '' }, { description: '   ' }, { title: 'x'.repeat(201) },
    { description: 'x'.repeat(10001) }, { title: 'first\nsecond' }, { description: '\x00' },
    { id: 'not-a-uuid' }, { repository: 'other/repo' }, { issueLabel: 'override' }, { labels: ['override'] },
    { identity: 'user' }, { attachments: [] }, { logs: 'private' },
  ])('rejects invalid or extra fields before GitHub: %j', async (invalid) => {
    const { handler, fetcher } = bench()
    expect((await handler.submit(request(input(invalid)))).status).toBe(400)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('admits exact limits, rejects malformed JSON/media and an oversized streamed body', async () => {
    const { handler, fetcher } = bench({ titleLimit: 4, descriptionLimit: 4 })
    expect((await handler.submit(request(input({ title: '需求标题', description: '1234' })))).status).toBe(201)
    expect((await handler.submit(request(input(), 'text/plain'))).status).toBe(415)
    expect((await handler.submit(new Request('http://localhost/api/feature-requests/submit', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{',
    }))).status).toBe(400)
    expect((await handler.submit(request(input({ description: 'x'.repeat(128 * 1024) })))).status).toBe(400)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('shares pending and completed submissions by id and exact content, including new ids', async () => {
    const { handler, fetcher } = bench()
    let release: ((r: Response) => void) | undefined
    fetcher.mockImplementation(() => new Promise((resolve) => { release = resolve }))
    const first = input()
    const a = handler.submit(request(first))
    await vi.waitFor(() => { expect(release).toBeDefined() })
    const b = handler.submit(request(first))
    const c = handler.submit(request({ ...first, id: randomUUID() }))
    release!(Response.json({ number: 42 }, { status: 201 }))
    expect(await Promise.all([a, b, c].map(async (response) => {
      const value: unknown = await (await response).json()
      return value
    }))).toEqual([
      { ok: true, number: 42, url: 'https://github.com/Carmelo-Rose/deepseek-harness/issues/42' },
      { ok: true, number: 42, url: 'https://github.com/Carmelo-Rose/deepseek-harness/issues/42' },
      { ok: true, number: 42, url: 'https://github.com/Carmelo-Rose/deepseek-harness/issues/42' },
    ])
    expect((await handler.submit(request({ ...first, title: 'changed' }))).status).toBe(409)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('limits all admitted callers together while allowing duplicate recovery', async () => {
    const { handler, fetcher, advance } = bench({ maxSubmissions: 1, rateWindowMs: 100 })
    const first = input()
    await handler.submit(request(first))
    expect((await handler.submit(request(first))).status).toBe(200)
    expect((await handler.submit(request(input({ title: 'different' })))).status).toBe(429)
    advance(100)
    expect((await handler.submit(request(input({ title: 'different' })))).status).toBe(201)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('keeps successful ids after content retention expires and fails closed at capacity', async () => {
    const { handler, fetcher, advance } = bench({ maxRecords: 1, dedupeMs: 100, rateWindowMs: 1 })
    const first = input()
    await handler.submit(request(first))
    advance(1)
    expect((await handler.submit(request(input({ title: 'different' })))).status).toBe(429)
    advance(100)
    expect((await handler.submit(request(first))).status).toBe(200)
    expect((await handler.submit(request(input({ title: 'different' })))).status).toBe(429)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('expires content deduplication without losing the original successful id or conflict protection', async () => {
    const { handler, fetcher, advance } = bench({ dedupeMs: 100, rateWindowMs: 1 })
    const first = input()
    await handler.submit(request(first))
    advance(101)
    expect((await handler.submit(request(first))).status).toBe(200)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect((await handler.submit(request({ ...first, id: randomUUID() }))).status).toBe(201)
    expect((await handler.submit(request(first))).status).toBe(200)
    expect((await handler.submit(request({ ...first, title: 'changed' }))).status).toBe(409)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it.each([500, 502, 503])('retains uncertain %i outcomes without another write or expiry', async (status) => {
    const { handler, fetcher, advance } = bench({ dedupeMs: 1 })
    fetcher.mockResolvedValue(new Response('secret upstream body', { status }))
    const data = input()
    expect(await (await handler.submit(request(data))).json()).toEqual({ ok: false, code: 'unknown' })
    advance(100000)
    expect(await (await handler.submit(request(data))).json()).toEqual({ ok: false, code: 'unknown' })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('allows a known GitHub rejection to be retried without leaking its body', async () => {
    const { handler, fetcher } = bench()
    fetcher.mockResolvedValueOnce(new Response('mock-only-secret upstream details', { status: 422 }))
    const data = input()
    expect(await (await handler.submit(request(data))).json()).toEqual({ ok: false, code: 'upstream' })
    expect((await handler.submit(request(data))).status).toBe(201)
  })

  it('treats network errors and invalid successful responses as uncertain', async () => {
    const { handler, fetcher } = bench()
    fetcher.mockRejectedValueOnce(new Error('mock-only-secret'))
    expect(await (await handler.submit(request(input()))).json()).toEqual({ ok: false, code: 'unknown' })
    fetcher.mockResolvedValueOnce(Response.json({ html_url: 'https://evil.invalid', number: '42' }, { status: 201 }))
    expect(await (await handler.submit(request(input({ title: 'other' })))).json()).toEqual({ ok: false, code: 'unknown' })
  })

  it('aborts a stalled upstream at the configured deadline and waits on disposal', async () => {
    vi.useFakeTimers()
    const { handler, fetcher } = bench({ timeoutMs: 10 })
    let entered: (() => void) | undefined
    const ready = new Promise<void>((resolve) => { entered = resolve })
    fetcher.mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true })
      entered!()
    }))
    const pending = handler.submit(request(input()))
    await ready
    await vi.advanceTimersByTimeAsync(10)
    expect(await (await pending).json()).toEqual({ ok: false, code: 'unknown' })
    await handler.dispose()
    expect((await handler.submit(request(input()))).status).toBe(503)
  })

  it('hides unavailable credentials and resolves changes for each operation', async () => {
    let token: string | undefined = undefined
    const { handler, fetcher } = bench({}, async () => token)
    expect(await (await handler.availability()).json()).toMatchObject({ enabled: false })
    token = 'first-mock'
    expect(await (await handler.availability()).json()).toMatchObject({ enabled: true })
    await handler.submit(request(input()))
    token = 'second-mock'
    await handler.submit(request(input({ title: 'second' })))
    expect(fetcher.mock.calls[1]?.[1]).toMatchObject({ headers: { authorization: 'Bearer second-mock' } })
    token = undefined
    expect(await (await handler.submit(request(input({ title: 'third' })))).json()).toEqual({ ok: false, code: 'unavailable' })
  })

  it('fails closed for default opt-out and credential resolution errors', async () => {
    const { handler, fetcher } = bench({ enabled: false })
    expect(await (await handler.availability()).json()).toMatchObject({ enabled: false })
    expect((await handler.submit(request(input()))).status).toBe(503)
    expect(fetcher).not.toHaveBeenCalled()
    const failed = bench({}, async () => { throw new Error('mock-only-secret') })
    expect(await (await failed.handler.availability()).json()).toMatchObject({ enabled: false })
  })
})
