import { describe, expect, it } from 'vitest'
import { fileGitHubIssue, type GitHubFailure, type GitHubFileRequest } from '../src/github.ts'
import { renderIssueBody } from '../src/text.ts'

const TOKEN = 'test-token-not-real'

interface Seen {
  url: string
  method: string
  authorization: string
  body: string
}

function request(overrides: Partial<GitHubFileRequest> = {}): GitHubFileRequest {
  return {
    repository: 'Carmelo-Rose/deepseek-harness',
    token: TOKEN,
    title: '导出',
    body: renderIssueBody({
      description: '请加一个导出',
      submitterName: 'ada',
      submitterDisplayName: 'Ada',
      submittedAt: '2026-10-11T00:00:00.000Z',
      page: '/chat',
    }),
    label: '用户需求',
    ...overrides,
  }
}

function json(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })
}

/** Route GitHub calls through one function and record them. */
function routed(answer: (seen: Seen) => Response | Promise<Response>): { fetch: typeof fetch; seen: Seen[] } {
  const seen: Seen[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers)
    const raw = init?.body
    const body = typeof raw === 'string' ? raw : raw instanceof Uint8Array ? Buffer.from(raw).toString('utf8') : ''
    const call = { url: String(input), method: init?.method ?? 'GET', authorization: headers.get('authorization') ?? '', body }
    seen.push(call)
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    return answer(call)
  }
  return { fetch: fetchImpl, seen }
}

function expectSecretFree(value: unknown): void {
  const text = JSON.stringify(value)
  expect(text).not.toContain(TOKEN)
  expect(text).not.toContain('github.com')
  expect(text).not.toContain('/issues/')
}

describe('GitHub issue filing', () => {
  it('creates an issue and returns only its number', async () => {
    const route = routed(() => json(201, { number: 12, html_url: 'https://github.com/Carmelo-Rose/deepseek-harness/issues/12' }))
    const result = await fileGitHubIssue(request(), route.fetch)
    expect(result).toEqual({ ok: true, number: 12 })
    expectSecretFree(result)
    expect(route.seen[0]?.authorization).toBe(`Bearer ${TOKEN}`)
    expect(route.seen[0]?.body).toContain('"labels":["用户需求"]')
    expect(route.seen[0]?.url).toBe('https://api.github.com/repos/Carmelo-Rose/deepseek-harness/issues')
  })

  it.each([
    [401, 'unauthorized'],
    [403, 'forbidden'],
    [404, 'rejected'],
    [422, 'rejected'],
    [500, 'unreachable'],
  ] as const)('maps HTTP %s to %s', async (status, code: GitHubFailure) => {
    const route = routed(() => json(status, { message: 'no' }))
    const result = await fileGitHubIssue(request(), route.fetch)
    expect(result).toEqual({ ok: false, code })
    expectSecretFree(result)
  })

  it('treats a success without an issue number, an empty body, and a non-JSON body as rejected', async () => {
    for (const response of [json(201, { html_url: 'https://github.com/o/r/issues/1' }), new Response('', { status: 201 }), new Response('nope', { status: 201 })]) {
      const route = routed(() => response)
      const result = await fileGitHubIssue(request(), route.fetch)
      expect(result).toEqual({ ok: false, code: 'rejected' })
      expectSecretFree(result)
    }
  })

  it('creates a missing label and retries the issue once', async () => {
    const route = routed((seen) => {
      if (seen.url.endsWith('/labels')) return json(201, { name: '用户需求' })
      if (seen.url.endsWith('/issues') && route.seen.filter(call => call.url.endsWith('/issues')).length === 1) {
        return json(422, { errors: [{ field: 'labels' }] })
      }
      return json(201, { number: 3 })
    })
    const result = await fileGitHubIssue(request(), route.fetch)
    expect(result).toEqual({ ok: true, number: 3 })
    expect(route.seen.map(call => call.url.endsWith('/labels') ? 'label' : 'issue')).toEqual(['issue', 'label', 'issue'])
    expect(route.seen[1]?.body).toContain('"color":"1D4ED8"')
  })

  it('retries the issue when the label already exists', async () => {
    let issues = 0
    const route = routed((seen) => {
      if (seen.url.endsWith('/labels')) return json(422, { message: 'already_exists' })
      issues += 1
      return issues === 1 ? json(422, { errors: [{ field: 'labels' }] }) : json(201, { number: 8 })
    })
    expect(await fileGitHubIssue(request(), route.fetch)).toEqual({ ok: true, number: 8 })
  })

  it('stops when creating the label is refused or unreachable', async () => {
    const unauthorized = routed(seen => seen.url.endsWith('/labels') ? json(401, {}) : json(422, { errors: [{ field: 'labels' }] }))
    expect(await fileGitHubIssue(request(), unauthorized.fetch)).toEqual({ ok: false, code: 'unauthorized' })
    expect(unauthorized.seen.filter(call => call.url.endsWith('/issues'))).toHaveLength(1)
    const down = routed(seen => seen.url.endsWith('/labels') ? json(503, {}) : json(422, { errors: [{ field: 'labels' }] }))
    expect(await fileGitHubIssue(request(), down.fetch)).toEqual({ ok: false, code: 'unreachable' })
  })

  it('does not loop when the retried issue still rejects the label', async () => {
    const route = routed(seen => seen.url.endsWith('/labels') ? json(201, {}) : json(422, { errors: [{ field: 'labels' }, 'nope'] }))
    expect(await fileGitHubIssue(request(), route.fetch)).toEqual({ ok: false, code: 'rejected' })
    expect(route.seen.filter(call => call.url.endsWith('/issues'))).toHaveLength(2)
  })

  it('ignores a 422 that does not name the labels field', async () => {
    const route = routed(() => json(422, { errors: [{ field: 'title' }] }))
    expect(await fileGitHubIssue(request(), route.fetch)).toEqual({ ok: false, code: 'rejected' })
    const notArray = routed(() => json(422, { errors: 'labels' }))
    expect(await fileGitHubIssue(request(), notArray.fetch)).toEqual({ ok: false, code: 'rejected' })
    expect(notArray.seen).toHaveLength(1)
  })

  it('uploads a screenshot before creating the issue and skips the issue when upload fails', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const shot = { bytes: png, mediaType: 'image/png' as const }
    const ok = routed((seen) => {
      if (seen.url.includes('/repos/') && seen.method === 'GET') return json(200, { id: 99 })
      if (seen.url.startsWith('https://uploads.github.com/')) return json(201, { url: 'https://github.com/user-attachments/assets/abc' })
      return json(201, { number: 5 })
    })
    const filed = await fileGitHubIssue(request({ screenshot: shot }), ok.fetch)
    expect(filed).toEqual({ ok: true, number: 5 })
    expectSecretFree(filed)
    expect(ok.seen[1]?.url).toContain('name=screenshot.png')
    expect(ok.seen[1]?.url).toContain('repository_id=99')
    expect(ok.seen[2]?.body).toContain('![screenshot](https://github.com/user-attachments/assets/abc)')
    const failed = routed((seen) => seen.method === 'GET' ? json(200, { id: 99 }) : json(404, {}))
    expect(await fileGitHubIssue(request({ screenshot: shot }), failed.fetch)).toEqual({ ok: false, code: 'screenshot' })
    expect(failed.seen.some(call => call.url.endsWith('/issues'))).toBe(false)
  })

  it('reports repository and upload failures without creating an issue', async () => {
    const shot = { bytes: new Uint8Array([1, 2, 3]), mediaType: 'image/png' as const }
    const denied = routed(() => json(401, {}))
    expect(await fileGitHubIssue(request({ screenshot: shot }), denied.fetch)).toEqual({ ok: false, code: 'unauthorized' })
    expect(denied.seen).toHaveLength(1)
    const missingId = routed(() => json(200, { id: 0 }))
    expect(await fileGitHubIssue(request({ screenshot: shot }), missingId.fetch)).toEqual({ ok: false, code: 'screenshot' })
    const insecure = routed(seen => seen.method === 'GET' ? json(200, { id: 4 }) : json(201, { url: 'http://example.test/a' }))
    expect(await fileGitHubIssue(request({ screenshot: shot }), insecure.fetch)).toEqual({ ok: false, code: 'screenshot' })
    const thrown = routed(() => { throw new Error('down') })
    expect(await fileGitHubIssue(request({ screenshot: shot }), thrown.fetch)).toEqual({ ok: false, code: 'unreachable' })
    const textOnly = routed(() => { throw new Error('down') })
    expect(await fileGitHubIssue(request(), textOnly.fetch)).toEqual({ ok: false, code: 'unreachable' })
  })
})
