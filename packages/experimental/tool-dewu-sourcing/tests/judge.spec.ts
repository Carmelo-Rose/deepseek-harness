/**
 * Direct unit coverage for the Ark same-product judge: empty candidates,
 * transport failures, AbortError rethrow, malformed JSON, out-of-range ranks,
 * and content-array flattening.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { judgeSameProduct, resolveJudgeApiKey } from '@deepseek-ai/dsh-experimental-tool-dewu-sourcing'

const settings = {
  baseUrl: 'https://ark.example/api/v3/',
  model: 'test-model',
  timeoutMs: 5_000,
}
const query = { data: new Uint8Array([1, 2, 3]), mediaType: 'image/jpeg' }
const candidates = [
  { rank: 1, data: new Uint8Array([4]), mediaType: 'image/jpeg' },
  { rank: 2, data: new Uint8Array([5]), mediaType: 'image/png' },
]

afterEach(() => {
  vi.unstubAllGlobals()
})

const requestBody = (fetchMock: ReturnType<typeof vi.fn>): { enable_thinking?: boolean; thinking?: unknown } =>
  JSON.parse((fetchMock.mock.calls[0]?.[1] as { body?: string } | undefined)?.body as string) as never

describe('resolveJudgeApiKey', () => {
  it('returns undefined for a missing or empty env value', () => {
    expect(resolveJudgeApiKey('ARK_API_KEY', {})).toBeUndefined()
    expect(resolveJudgeApiKey('ARK_API_KEY', { ARK_API_KEY: '' })).toBeUndefined()
    expect(resolveJudgeApiKey('ARK_API_KEY', { ARK_API_KEY: 'k' })).toBe('k')
  })
})

describe('judgeSameProduct', () => {
  it('uses Qianwen thinking control on the Qianwen endpoint', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ choices: [{ message: { content: '{"match_rank":null}' } }] }))
    vi.stubGlobal('fetch', fetchMock)
    await judgeSameProduct({ ...settings, baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1' }, 'key', query, candidates, new AbortController().signal)
    const body = requestBody(fetchMock)
    expect(body.enable_thinking).toBe(false)
    expect(body.thinking).toBeUndefined()
  })
  it('short-circuits an empty candidate list to none', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    await expect(judgeSameProduct(settings, 'key', query, [], new AbortController().signal))
      .resolves.toEqual({ kind: 'none' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('returns match and none with optional confidence', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(
      JSON.stringify({ choices: [{ message: { content: '{"match_rank":2,"confidence":1.5}' } }] }),
      { status: 200 },
    )))
    await expect(judgeSameProduct(settings, 'key', query, candidates, new AbortController().signal))
      .resolves.toEqual({ kind: 'match', rank: 2, confidence: 1 })

    vi.stubGlobal('fetch', () => Promise.resolve(new Response(
      JSON.stringify({ choices: [{ message: { content: [{ type: 'text', text: '{"match_rank":null}' }] } }] }),
      { status: 200 },
    )))
    await expect(judgeSameProduct(settings, 'key', query, candidates, new AbortController().signal))
      .resolves.toEqual({ kind: 'none' })

    vi.stubGlobal('fetch', () => Promise.resolve(new Response(
      JSON.stringify({ choices: [{ message: { content: 'noise {"match_rank":null,"confidence":0.4} trailing' } }] }),
      { status: 200 },
    )))
    await expect(judgeSameProduct(settings, 'key', query, candidates, new AbortController().signal))
      .resolves.toEqual({ kind: 'none', confidence: 0.4 })

    vi.stubGlobal('fetch', () => Promise.resolve(new Response(
      JSON.stringify({ choices: [{ message: { content: '{"match_rank":1}' } }] }),
      { status: 200 },
    )))
    await expect(judgeSameProduct(settings, 'key', query, candidates, new AbortController().signal))
      .resolves.toEqual({ kind: 'match', rank: 1 })
  })

  it('fails on transport errors, HTTP errors, and unusable replies', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('socket down')))
    await expect(judgeSameProduct(settings, 'key', query, candidates, new AbortController().signal))
      .resolves.toEqual({ kind: 'failed', reason: '同款判定请求失败：socket down' })

    vi.stubGlobal('fetch', () => Promise.reject(new Error('dns')))
    await expect(judgeSameProduct(settings, 'key', query, candidates, new AbortController().signal))
      .resolves.toMatchObject({ kind: 'failed', reason: expect.stringContaining('dns') as string })

    vi.stubGlobal('fetch', () => Promise.resolve(new Response('quota', { status: 429 })))
    await expect(judgeSameProduct(settings, 'key', query, candidates, new AbortController().signal))
      .resolves.toMatchObject({ kind: 'failed', reason: expect.stringContaining('429') as string })

    vi.stubGlobal('fetch', () => Promise.resolve(new Response('{', { status: 200, headers: { 'content-type': 'application/json' } })))
    await expect(judgeSameProduct(settings, 'key', query, candidates, new AbortController().signal))
      .resolves.toEqual({ kind: 'failed', reason: '同款判定 API 返回了无法解析的响应体' })

    vi.stubGlobal('fetch', () => Promise.resolve(new Response(
      JSON.stringify({ choices: [{ message: { content: 'no json here' } }] }),
      { status: 200 },
    )))
    await expect(judgeSameProduct(settings, 'key', query, candidates, new AbortController().signal))
      .resolves.toEqual({ kind: 'failed', reason: '同款判定返回了无法解析的 JSON' })

    vi.stubGlobal('fetch', () => Promise.resolve(new Response(
      JSON.stringify({ choices: [{ message: { content: '{"match_rank":9}' } }] }),
      { status: 200 },
    )))
    await expect(judgeSameProduct(settings, 'key', query, candidates, new AbortController().signal))
      .resolves.toMatchObject({ kind: 'failed', reason: expect.stringContaining('match_rank 9') as string })

    vi.stubGlobal('fetch', () => Promise.resolve(new Response(
      JSON.stringify({ choices: [{ message: { content: '{"match_rank":1.5}' } }] }),
      { status: 200 },
    )))
    await expect(judgeSameProduct(settings, 'key', query, candidates, new AbortController().signal))
      .resolves.toMatchObject({ kind: 'failed' })

    vi.stubGlobal('fetch', () => Promise.resolve(new Response(
      JSON.stringify({ choices: [{ message: { content: [{ type: 'image_url', image_url: { url: 'x' } }] } }] }),
      { status: 200 },
    )))
    await expect(judgeSameProduct(settings, 'key', query, candidates, new AbortController().signal))
      .resolves.toEqual({ kind: 'failed', reason: '同款判定返回了无法解析的 JSON' })

    vi.stubGlobal('fetch', () => Promise.resolve(new Response(
      JSON.stringify({ choices: [{ message: { content: '{not-json}' } }] }),
      { status: 200 },
    )))
    await expect(judgeSameProduct(settings, 'key', query, candidates, new AbortController().signal))
      .resolves.toEqual({ kind: 'failed', reason: '同款判定返回了无法解析的 JSON' })

    vi.stubGlobal('fetch', () => Promise.resolve(new Response(
      JSON.stringify({ choices: [{ message: { content: 12 } }] }),
      { status: 200 },
    )))
    await expect(judgeSameProduct(settings, 'key', query, candidates, new AbortController().signal))
      .resolves.toEqual({ kind: 'failed', reason: '同款判定返回了无法解析的 JSON' })
  })

  it('sends reasoning_effort only when configured', async () => {
    const bodies: Array<Record<string, unknown>> = []
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
      if (typeof init.body !== 'string') throw new Error('expected JSON request body')
      bodies.push(JSON.parse(init.body) as Record<string, unknown>)
      return Promise.resolve(new Response(
        JSON.stringify({ choices: [{ message: { content: '{"match_rank":null}' } }] }),
        { status: 200 },
      ))
    })
    await judgeSameProduct({ ...settings, reasoningEffort: 'low' }, 'key', query, candidates, new AbortController().signal)
    await judgeSameProduct({ ...settings, reasoningEffort: ' ' }, 'key', query, candidates, new AbortController().signal)
    expect(bodies[0]?.reasoning_effort).toBe('low')
    expect(bodies[1]).not.toHaveProperty('reasoning_effort')
  })

  it('retries a timeout or 5xx up to attempts, but not a 4xx', async () => {
    const timeout = new Error('The operation was aborted due to timeout')
    timeout.name = 'AbortError'
    const ok = new Response(JSON.stringify({ choices: [{ message: { content: '{"match_rank":1}' } }] }), { status: 200 })
    const retried = vi.fn()
      .mockRejectedValueOnce(timeout)
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(ok)
    vi.stubGlobal('fetch', retried)
    await expect(judgeSameProduct({ ...settings, attempts: 3 }, 'key', query, candidates, new AbortController().signal))
      .resolves.toEqual({ kind: 'match', rank: 1 })
    expect(retried).toHaveBeenCalledTimes(3)

    const exhausted = vi.fn().mockRejectedValue(timeout)
    vi.stubGlobal('fetch', exhausted)
    await expect(judgeSameProduct({ ...settings, attempts: 2 }, 'key', query, candidates, new AbortController().signal))
      .resolves.toMatchObject({ kind: 'failed', reason: expect.stringContaining('timeout') as string })
    expect(exhausted).toHaveBeenCalledTimes(2)

    const badRequest = vi.fn().mockResolvedValue(new Response('bad image', { status: 400 }))
    vi.stubGlobal('fetch', badRequest)
    await expect(judgeSameProduct({ ...settings, attempts: 3 }, 'key', query, candidates, new AbortController().signal))
      .resolves.toMatchObject({ kind: 'failed', reason: expect.stringContaining('400') as string })
    expect(badRequest).toHaveBeenCalledTimes(1)
  })

  it('rethrows AbortError when the caller signal aborted the request', async () => {
    const controller = new AbortController()
    const abortError = new Error('aborted')
    abortError.name = 'AbortError'
    vi.stubGlobal('fetch', () => {
      controller.abort()
      return Promise.reject(abortError)
    })
    await expect(judgeSameProduct(settings, 'key', query, candidates, controller.signal))
      .rejects.toBe(abortError)
  })

  it('absorbs AbortError from a timed-out request when the caller did not abort', async () => {
    const abortError = new Error('timeout')
    abortError.name = 'AbortError'
    vi.stubGlobal('fetch', () => Promise.reject(abortError))
    await expect(judgeSameProduct(settings, 'key', query, candidates, new AbortController().signal))
      .resolves.toMatchObject({ kind: 'failed', reason: expect.stringContaining('timeout') as string })
  })

  it('covers the response.text failure arm on a non-OK reply', async () => {
    const body = new ReadableStream({
      start: (controller) => { controller.error(new Error('body gone')) },
    })
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(body, { status: 503 })))
    await expect(judgeSameProduct(settings, 'key', query, candidates, new AbortController().signal))
      .resolves.toEqual({ kind: 'failed', reason: '同款判定 API 503：' })
  })

  it('rethrows AbortError while reading a JSON body after the caller aborted', async () => {
    const controller = new AbortController()
    const abortError = new Error('aborted body')
    abortError.name = 'AbortError'
    const body = new ReadableStream({
      pull: () => {
        controller.abort()
        return Promise.reject(abortError)
      },
    })
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(body)))
    await expect(judgeSameProduct(settings, 'key', query, candidates, controller.signal))
      .rejects.toBe(abortError)
  })
})
