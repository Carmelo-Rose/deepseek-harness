import { afterEach, describe, expect, it, vi } from 'vitest'
import { classifyCloudMainSource, CLOUD_MAIN_CLASSIFIER_INSTRUCTION } from '../src/cloud-main-source.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

const config = {
  enabled: true, baseUrl: 'https://vision.example/v3', model: 'doubao-seed-2.0-lite',
  apiKeyEnv: 'DSH_TEST_CLOUD_MAIN_VISION_KEY', minConfidence: 0.7, timeoutMs: 5_000,
}

describe('cloud full/detail source vision', () => {
  it('sends the explicit full-rear-view rule and configured token budget', async () => {
    vi.stubEnv(config.apiKeyEnv, 'test-key')
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body: unknown = JSON.parse(typeof init?.body === 'string' ? init.body : '{}')
      expect(body).toMatchObject({ model: config.model, max_tokens: 321 })
      expect(JSON.stringify(body)).toContain(CLOUD_MAIN_CLASSIFIER_INSTRUCTION.replaceAll('"', '\\"'))
      expect(CLOUD_MAIN_CLASSIFIER_INSTRUCTION).toContain('完整背面没有正面Logo也必须是full')
      return Response.json({ choices: [{ message: { content: '{"kind":"full","confidence":0.95,"reason":"完整背面"}' } }] })
    })
    vi.stubGlobal('fetch', fetch)
    await expect(classifyCloudMainSource(config, Buffer.from('admitted-reference'), new AbortController().signal, 321, 'image/jpeg'))
      .resolves.toEqual({ kind: 'full', confidence: 0.95, reason: '完整背面' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('sends thinking:disabled only when the config opts in', async () => {
    vi.stubEnv(config.apiKeyEnv, 'test-key')
    const bodies: unknown[] = []
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(typeof init?.body === 'string' ? init.body : '{}'))
      return Response.json({ choices: [{ message: { content: '{"kind":"full","confidence":0.95,"reason":"完整"}' } }] })
    })
    vi.stubGlobal('fetch', fetch)
    const signal = new AbortController().signal
    await classifyCloudMainSource(config, Buffer.from('reference'), signal, 256, 'image/jpeg')
    await classifyCloudMainSource({ ...config, disableThinking: true }, Buffer.from('reference'), signal, 256, 'image/jpeg')
    expect(bodies[0]).not.toHaveProperty('thinking')
    expect(bodies[1]).toMatchObject({ thinking: { type: 'disabled' }, max_tokens: 256 })
  })

  it('retries once when the token budget ran out before any content', async () => {
    vi.stubEnv(config.apiKeyEnv, 'test-key')
    const truncated = () => Response.json({ choices: [{ message: { content: '' }, finish_reason: 'length' }] })
    const fetch = vi.fn()
      .mockResolvedValueOnce(truncated())
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"kind":"full","confidence":0.9,"reason":"完整"}' }, finish_reason: 'stop' }] }))
    vi.stubGlobal('fetch', fetch)
    const signal = new AbortController().signal
    await expect(classifyCloudMainSource(config, Buffer.from('reference'), signal, 256, 'image/jpeg'))
      .resolves.toMatchObject({ kind: 'full' })
    expect(fetch).toHaveBeenCalledTimes(2)
    fetch.mockClear().mockImplementation(async () => truncated())
    const result = await classifyCloudMainSource(config, Buffer.from('reference'), signal, 256, 'image/jpeg')
    expect(result).toMatchObject({ kind: 'unknown', confidence: 0 })
    expect(result.reason).toContain('ran out of tokens before answering')
    expect(result.reason).not.toContain('invalid classification JSON')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('does not retry an empty answer that was not cut off by the token limit', async () => {
    vi.stubEnv(config.apiKeyEnv, 'test-key')
    const fetch = vi.fn(async () => Response.json({ choices: [{ message: { content: '' }, finish_reason: 'stop' }] }))
    vi.stubGlobal('fetch', fetch)
    const result = await classifyCloudMainSource(config, Buffer.from('reference'), new AbortController().signal, 256, 'image/jpeg')
    expect(result.reason).toContain('invalid classification JSON')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('keeps detail crops excluded and converts low-confidence decisions to manual selection', async () => {
    vi.stubEnv(config.apiKeyEnv, 'test-key')
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"kind":"detail","confidence":0.9,"reason":"局部刺绣"}' } }] }))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"kind":"full","confidence":0.4,"reason":"遮挡"}' } }] }))
    vi.stubGlobal('fetch', fetch)
    expect((await classifyCloudMainSource(config, Buffer.from('reference'), new AbortController().signal, 256, 'image/png')).kind).toBe('detail')
    expect((await classifyCloudMainSource(config, Buffer.from('reference'), new AbortController().signal, 256, 'image/png')).kind).toBe('unknown')
  })

  it('reports missing credentials and invalid responses without approving paid generation', async () => {
    vi.stubEnv(config.apiKeyEnv, '')
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    expect((await classifyCloudMainSource(config, Buffer.from('reference'), new AbortController().signal, 256, 'image/jpeg')).kind).toBe('unknown')
    expect(fetch).not.toHaveBeenCalled()
    vi.stubEnv(config.apiKeyEnv, 'test-key')
    fetch.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: 'not JSON' } }] }))
      .mockResolvedValueOnce(new Response('rejected', { status: 401 }))
    expect((await classifyCloudMainSource(config, Buffer.from('reference'), new AbortController().signal, 256, 'image/jpeg')).reason).toContain('invalid classification JSON')
    expect((await classifyCloudMainSource(config, Buffer.from('reference'), new AbortController().signal, 256, 'image/jpeg')).reason).toContain('HTTP 401')
  })

  it('uses a stored credential before the environment and respects a missing provider decision', async () => {
    vi.stubEnv(config.apiKeyEnv, 'environment-test-key')
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.headers).toMatchObject({ authorization: 'Bearer stored-test-key' })
      return Response.json({ choices: [{ message: { content: '{"kind":"full","confidence":0.95,"reason":"完整背面"}' } }] })
    })
    vi.stubGlobal('fetch', fetch)
    const signal = new AbortController().signal
    expect((await classifyCloudMainSource(config, Buffer.from('reference'), signal, 256, 'image/jpeg', 'stored-test-key')).kind).toBe('full')
    expect(fetch).toHaveBeenCalledTimes(1)
    fetch.mockClear()
    expect((await classifyCloudMainSource(config, Buffer.from('reference'), signal, 256, 'image/jpeg', undefined)).kind).toBe('unknown')
    expect(fetch).not.toHaveBeenCalled()
  })
})
