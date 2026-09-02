import { afterEach, describe, expect, it, vi } from 'vitest'
import { classifyProductAngleVision } from '../src/vision-angle.ts'

const originalFetch = globalThis.fetch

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
})
