import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ANGLE_VISION_ATTEMPTS, classifyProductAngleVision, resolveManagedAngleVision } from '../src/vision-angle.ts'
import { classifyCloudMainSource } from '../src/cloud-main-source.ts'

const originalFetch = globalThis.fetch

const requestBody = (fetchMock: ReturnType<typeof vi.fn>, call = 0): {
  model: string
  enable_thinking?: boolean
  thinking?: unknown
} => JSON.parse((fetchMock.mock.calls[call]?.[1] as { body?: string } | undefined)?.body as string) as never

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.unstubAllGlobals()
})

describe('classifyProductAngleVision', () => {
  const config = {
    enabled: true,
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    model: 'doubao-seed-2.0-lite',
    apiKeyEnv: 'ARK_API_KEY',
    minConfidence: 0.7,
    timeoutMs: 5_000,
  }

  it('maps slot JSON from Ark chat/completions', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      choices: [{
        message: {
          content: '{"slot":2,"label":"左斜视角","confidence":0.92}',
        },
      }],
    })))

    const result = await classifyProductAngleVision(
      config,
      'test-key',
      Buffer.from('jpeg'),
      'image/jpeg',
      new AbortController().signal,
    )
    expect(result).toMatchObject({
      angleSlot: 2,
      source: 'vision',
      label: '左斜视角',
      confidence: 0.92,
    })
  })

  it('sends Qianwen thinking control on a managed angle request', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({
      choices: [{ message: { content: '{"slot":2,"label":"左斜视角","confidence":0.92}' } }],
    }))
    vi.stubGlobal('fetch', fetchMock)
    await classifyProductAngleVision({ ...config, qianwen: true }, 'key', Buffer.from('jpeg'), 'image/jpeg', new AbortController().signal)
    const body = requestBody(fetchMock)
    expect(body.enable_thinking).toBe(false)
    expect(body.thinking).toBeUndefined()
  })

  it('keeps whole-product classification on its original route when angle routing changes', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'angle-route-'))
    const policy = join(directory, 'policy.json')
    const key = join(directory, 'key')
    process.env.DSH_MODEL_ROUTING_FILE = policy
    process.env.DSH_QIANWEN_KEY_FILE = key
    writeFileSync(key, 'managed-key')
    writeFileSync(policy, JSON.stringify({ version: 1, routes: { productAngle: { provider: 'qianwen', model: 'qwen3.8-flash' } } }))
    const mock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ choices: [{ message: { content: '{"kind":"full","confidence":0.9,"reason":"ok","slot":2,"label":"左斜视角"}' } }] }))
    vi.stubGlobal('fetch', mock)
    try {
      const angle = resolveManagedAngleVision(config)
      await classifyCloudMainSource(config, Buffer.from('image'), new AbortController().signal, 256, 'image/jpeg', 'legacy-key')
      await classifyProductAngleVision(angle, angle.apiKey!, Buffer.from('image'), 'image/jpeg', new AbortController().signal)
      expect(mock.mock.calls[0]?.[0]).toBe(`${config.baseUrl}/chat/completions`)
      expect(requestBody(mock).model).toBe(config.model)
      expect(mock.mock.calls[1]?.[0]).toBe('https://maas.qianwenaiapi.com/compatible-mode/v1/chat/completions')
      expect(requestBody(mock, 1).model).toBe('qwen3.8-flash')
    } finally {
      delete process.env.DSH_MODEL_ROUTING_FILE
      delete process.env.DSH_QIANWEN_KEY_FILE
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('accepts slot 6 from the main classifier', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      choices: [{
        message: {
          content: '{"slot":6,"label":"右斜视角","confidence":0.88}',
        },
      }],
    })))

    const result = await classifyProductAngleVision(
      config,
      'test-key',
      Buffer.from('jpeg'),
      'image/jpeg',
      new AbortController().signal,
    )
    expect(result).toMatchObject({
      angleSlot: 6,
      source: 'vision',
      label: '右斜视角',
    })
  })

  it('falls back when confidence is below the threshold', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      choices: [{
        message: {
          content: '{"slot":3,"label":"正面","confidence":0.4}',
        },
      }],
    })))

    const result = await classifyProductAngleVision(
      config,
      'test-key',
      Buffer.from('jpeg'),
      'image/jpeg',
      new AbortController().signal,
    )
    expect(result.fallbackReason).toMatch(/confidence 0\.40 below 0\.7/u)
  })

  it('reports unparseable JSON without retrying a well-formed response', async () => {
    const fetchMock = vi.fn(async () => Response.json({
      choices: [{ message: { content: 'thinking…' } }],
    }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await classifyProductAngleVision(
      config,
      'test-key',
      Buffer.from('jpeg'),
      'image/jpeg',
      new AbortController().signal,
    )
    expect(result.fallbackReason).toMatch(/returned unparseable JSON/u)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('classifyProductAngleVision retries', () => {
  const config = {
    enabled: true,
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    model: 'doubao-seed-2.0-lite',
    apiKeyEnv: 'ARK_API_KEY',
    minConfidence: 0.7,
    timeoutMs: 5_000,
  }

  const classify = async (signal?: AbortSignal): Promise<Awaited<ReturnType<typeof classifyProductAngleVision>>> =>
    classifyProductAngleVision(
      config,
      'test-key',
      Buffer.from('jpeg'),
      'image/jpeg',
      signal ?? new AbortController().signal,
    )

  it('retries a timed-out attempt and accepts the next answer', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(Object.assign(
        new Error('The operation was aborted due to timeout'),
        { name: 'TimeoutError' },
      ))
      .mockResolvedValueOnce(Response.json({
        choices: [{ message: { content: '{"slot":3,"label":"正面","confidence":0.98}' } }],
      }))
    vi.stubGlobal('fetch', fetchMock)

    expect(await classify()).toMatchObject({ angleSlot: 3, source: 'vision', confidence: 0.98 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('reports the last failure when every attempt times out', async () => {
    const fetchMock = vi.fn().mockRejectedValue(Object.assign(
      new Error('The operation was aborted due to timeout'),
      { name: 'TimeoutError' },
    ))
    vi.stubGlobal('fetch', fetchMock)

    const result = await classify()
    expect(result.angleSlot).toBeUndefined()
    expect(result.fallbackReason).toMatch(/angle vision request failed: The operation was aborted due to timeout/u)
    expect(fetchMock).toHaveBeenCalledTimes(ANGLE_VISION_ATTEMPTS)
  })

  it('rethrows caller cancellation instead of retrying', async () => {
    const fetchMock = vi.fn().mockRejectedValue(Object.assign(
      new Error('This operation was aborted'),
      { name: 'AbortError' },
    ))
    vi.stubGlobal('fetch', fetchMock)

    await expect(classify()).rejects.toThrow(/aborted/u)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('stops retrying once the caller signal aborts', async () => {
    const controller = new AbortController()
    const fetchMock = vi.fn(async () => {
      controller.abort()
      throw Object.assign(new Error('socket hang up'), { name: 'TypeError' })
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await classify(controller.signal)
    expect(result.fallbackReason).toMatch(/socket hang up/u)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([408, 429, 503])('retries a transient %i from Ark', async (status) => {
    const fetchMock = vi.fn(async () => new Response('busy', { status }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await classify()
    expect(result.fallbackReason).toMatch(new RegExp(`angle vision API ${String(status)}: busy`, 'u'))
    expect(fetchMock).toHaveBeenCalledTimes(ANGLE_VISION_ATTEMPTS)
  })

  it('does not retry a rejected key', async () => {
    const fetchMock = vi.fn(async () => new Response('bad key', { status: 401 }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await classify()
    expect(result.fallbackReason).toMatch(/angle vision API 401: bad key/u)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('keeps the status alone when the error body cannot be read', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 400,
      text: async () => { throw new Error('stream closed') },
    }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await classify()
    expect(result.fallbackReason).toBe('product-pipeline: angle vision API 400: ')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('retries an unprocessable body', async () => {
    const fetchMock = vi.fn(async () => new Response('not json', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await classify()
    expect(result.fallbackReason).toMatch(/angle vision API returned an unprocessable body/u)
    expect(fetchMock).toHaveBeenCalledTimes(ANGLE_VISION_ATTEMPTS)
  })
})

describe('classifyProductAngleSlot12Vision', () => {
  const config = {
    enabled: true,
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    model: 'doubao-seed-2.0-lite',
    apiKeyEnv: 'ARK_API_KEY',
    minConfidence: 0.7,
    timeoutMs: 5_000,
  }

  it('accepts slot 2 from the binary classifier', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      choices: [{
        message: {
          content: '{"slot":2,"label":"左斜视角","confidence":0.91}',
        },
      }],
    })))

    const { classifyProductAngleSlot12Vision } = await import('../src/vision-angle.ts')
    const result = await classifyProductAngleSlot12Vision(
      config,
      'test-key',
      Buffer.from('jpeg'),
      'image/jpeg',
      new AbortController().signal,
    )
    expect(result).toMatchObject({
      angleSlot: 2,
      source: 'vision',
      label: '左斜视角',
    })
  })

  it('surfaces the transport failure reason', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('bad key', { status: 401 })))

    const { classifyProductAngleSlot12Vision } = await import('../src/vision-angle.ts')
    const result = await classifyProductAngleSlot12Vision(
      config,
      'test-key',
      Buffer.from('jpeg'),
      'image/jpeg',
      new AbortController().signal,
    )
    expect(result.angleSlot).toBeUndefined()
    expect(result.fallbackReason).toMatch(/slot 1\/2 vision API 401: bad key/u)
  })

  it('falls back when the binary confidence is below the threshold', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      choices: [{ message: { content: '{"slot":1,"confidence":0.3}' } }],
    })))

    const { classifyProductAngleSlot12Vision } = await import('../src/vision-angle.ts')
    const result = await classifyProductAngleSlot12Vision(
      config,
      'test-key',
      Buffer.from('jpeg'),
      'image/jpeg',
      new AbortController().signal,
    )
    expect(result).toMatchObject({ label: '主图斜视角', confidence: 0.3 })
    expect(result.fallbackReason).toMatch(/slot 1\/2 vision confidence 0\.30 below 0\.7/u)
  })
})

describe('classifyProductAngleSlot56Vision', () => {
  const config = {
    enabled: true,
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    model: 'doubao-seed-2.0-lite',
    apiKeyEnv: 'ARK_API_KEY',
    minConfidence: 0.7,
    timeoutMs: 5_000,
  }

  it('accepts slot 5 from the binary classifier', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      choices: [{
        message: {
          content: '{"slot":5,"label":"右侧主图斜视角","confidence":0.9}',
        },
      }],
    })))

    const { classifyProductAngleSlot56Vision } = await import('../src/vision-angle.ts')
    const result = await classifyProductAngleSlot56Vision(
      config,
      'test-key',
      Buffer.from('jpeg'),
      'image/jpeg',
      new AbortController().signal,
    )
    expect(result).toMatchObject({
      angleSlot: 5,
      source: 'vision',
      label: '右侧主图斜视角',
    })
  })

  it('rejects a slot outside the pair', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      choices: [{ message: { content: '{"slot":2,"label":"左斜视角","confidence":0.9}' } }],
    })))

    const { classifyProductAngleSlot56Vision } = await import('../src/vision-angle.ts')
    const result = await classifyProductAngleSlot56Vision(
      config,
      'test-key',
      Buffer.from('jpeg'),
      'image/jpeg',
      new AbortController().signal,
    )
    expect(result.angleSlot).toBeUndefined()
    expect(result).toMatchObject({ label: '左斜视角', confidence: 0.9 })
    expect(result.fallbackReason).toBe('product-pipeline: slot 5/6 vision did not return slot 5 or 6')
  })
})
