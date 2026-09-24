/** Gate registration, LiteLLM preflight, and the failure cooldown. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import AgentModelRouter, { CONFIG_SCHEMA } from '../src/index.ts'
import type { ModelRouteRequest } from '../src/index.ts'
import { LitellmModelRouter } from '../src/litellm.ts'

const REQUEST: ModelRouteRequest = {
  sessionId: SessionId('session-1'),
  promptText: 'hello',
  hasImages: false,
  hasFiles: false,
}

/** One complete enabled entry; individual tests override fields. */
const ENTRY = {
  enabled: true,
  provider: 'litellm',
  model: 'smart-router',
  baseUrl: 'http://litellm:4000',
  apiKeyEnv: 'LITELLM_API_KEY',
  timeoutMs: 3000,
  failureCooldownMs: 60_000,
}

/** A model-list response body naming the given model ids. */
const modelList = (ids: string[]): Response =>
  new Response(JSON.stringify({ data: ids.map(id => ({ id })) }), { status: 200 })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe('AgentModelRouter gate', () => {
  it('registers no service when disabled', async () => {
    const ctx = new Context()
    await ctx.plugin(AgentModelRouter, { ...ENTRY, enabled: false })
    expect(ctx.get('modelRouter')).toBeUndefined()
    await ctx.fiber.dispose()
  })

  it('fails loud when enabled with an empty provider', async () => {
    const ctx = new Context()
    await expect(ctx.plugin(AgentModelRouter, { ...ENTRY, provider: '' }))
      .rejects.toThrow('agent-model-router: "provider" must be a non-empty string when enabled')
    await ctx.fiber.dispose()
  })

  it('fails loud when enabled with an empty model', async () => {
    const ctx = new Context()
    await expect(ctx.plugin(AgentModelRouter, { ...ENTRY, model: '' }))
      .rejects.toThrow('agent-model-router: "model" must be a non-empty string when enabled')
    await ctx.fiber.dispose()
  })

  it('fails loud when enabled with an empty baseUrl', async () => {
    const ctx = new Context()
    await expect(ctx.plugin(AgentModelRouter, { ...ENTRY, baseUrl: '' }))
      .rejects.toThrow('agent-model-router: "baseUrl" must be a non-empty string when enabled')
    await ctx.fiber.dispose()
  })

  it('fills schema defaults for omitted fields', () => {
    expect(CONFIG_SCHEMA({ enabled: false, provider: 'p', model: 'm', baseUrl: 'http://x' })).toEqual({
      enabled: false,
      provider: 'p',
      model: 'm',
      baseUrl: 'http://x',
      apiKeyEnv: 'LITELLM_API_KEY',
      timeoutMs: 3000,
      failureCooldownMs: 60_000,
    })
  })

  it('registers the LiteLLM router when enabled and complete', async () => {
    const ctx = new Context()
    await ctx.plugin(AgentModelRouter, ENTRY)
    const router = ctx.get('modelRouter')
    expect(router).toBeInstanceOf(LitellmModelRouter)
    const fetchMock = vi.fn(async () => modelList(['smart-router']))
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('LITELLM_API_KEY', 'key-1')
    await expect(router?.route(REQUEST)).resolves.toEqual({
      provider: 'litellm',
      model: 'smart-router',
      router: 'litellm',
      routeReason: 'virtual-model',
    })
    expect(fetchMock).toHaveBeenCalledWith('http://litellm:4000/v1/models', {
      method: 'GET',
      headers: { accept: 'application/json', authorization: 'Bearer key-1' },
      signal: expect.any(AbortSignal),
    })
    await ctx.fiber.dispose()
  })
})

describe('LitellmModelRouter', () => {
  /** Boot the router service directly over a stubbed fetch. */
  const boot = async (
    fetchMock: ReturnType<typeof vi.fn>,
  ): Promise<{ ctx: Context, router: LitellmModelRouter }> => {
    const ctx = new Context()
    vi.stubGlobal('fetch', fetchMock)
    await ctx.plugin(LitellmModelRouter, ENTRY)
    const router = ctx.get('modelRouter')
    expect(router).toBeInstanceOf(LitellmModelRouter)
    return { ctx, router: router as LitellmModelRouter }
  }

  it('sends no authorization header when the key env is unset', async () => {
    const fetchMock = vi.fn(async () => modelList(['smart-router']))
    const { ctx, router } = await boot(fetchMock)
    vi.stubEnv('LITELLM_API_KEY', undefined)
    await expect(router.route(REQUEST)).resolves.toMatchObject({ model: 'smart-router' })
    expect(fetchMock).toHaveBeenCalledWith('http://litellm:4000/v1/models', {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: expect.any(AbortSignal),
    })
    await ctx.fiber.dispose()
  })

  it('throws and enters the cooldown when the proxy is unreachable', async () => {
    const fetchMock = vi.fn(async () => { throw new Error('connect ECONNREFUSED') })
    const { ctx, router } = await boot(fetchMock)
    await expect(router.route(REQUEST)).rejects.toThrow('preflight could not reach http://litellm:4000')
    await expect(router.route(REQUEST)).rejects.toThrow('failure cooldown')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await ctx.fiber.dispose()
  })

  it('throws when the proxy answers non-2xx', async () => {
    const fetchMock = vi.fn(async () => new Response('oops', { status: 503 }))
    const { ctx, router } = await boot(fetchMock)
    await expect(router.route(REQUEST)).rejects.toThrow('preflight answered HTTP 503')
    await ctx.fiber.dispose()
  })

  it('throws when the model list omits the virtual model', async () => {
    const fetchMock = vi.fn(async () => modelList(['other-model']))
    const { ctx, router } = await boot(fetchMock)
    await expect(router.route(REQUEST)).rejects.toThrow('model list does not include "smart-router"')
    await ctx.fiber.dispose()
  })

  it('rejects a body without a model list', async () => {
    const fetchMock = vi.fn(async () => new Response('null', { status: 200 }))
    const { ctx, router } = await boot(fetchMock)
    await expect(router.route(REQUEST)).rejects.toThrow('model list does not include "smart-router"')
    await ctx.fiber.dispose()
  })

  it('recovers after the cooldown window elapses', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('oops', { status: 500 }))
      .mockResolvedValueOnce(modelList(['smart-router']))
    const { ctx, router } = await boot(fetchMock)
    await expect(router.route(REQUEST)).rejects.toThrow('preflight answered HTTP 500')
    vi.advanceTimersByTime(60_001)
    await expect(router.route(REQUEST)).resolves.toMatchObject({ model: 'smart-router' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await ctx.fiber.dispose()
  })
})
