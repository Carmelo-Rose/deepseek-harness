import { Buffer } from 'node:buffer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ARK_VISION_ATTEMPTS,
} from '../src/ark-vision.ts'
import {
  categoryClassifierInstruction, classifyProductCategoryVision,
  type CategoryVisionConfig, type ProductCategoryOption,
} from '../src/vision-category.ts'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.unstubAllGlobals()
})

const config: CategoryVisionConfig = {
  enabled: true,
  baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
  model: 'doubao-seed-2.0-lite',
  apiKeyEnv: 'ARK_API_KEY',
  minConfidence: 0.7,
  timeoutMs: 5_000,
}

const options: readonly ProductCategoryOption[] = [
  { id: 'cap', zh: '棒球帽', en: 'Baseball cap' },
  { id: 'scarf', zh: '围巾', en: 'Scarf' },
]

function arkBody(content: string): Response {
  return Response.json({ choices: [{ message: { content } }] })
}

function classify(): ReturnType<typeof classifyProductCategoryVision> {
  return classifyProductCategoryVision(
    config, 'test-key', Buffer.from('jpeg'), 'image/jpeg', options, new AbortController().signal,
  )
}

describe('categoryClassifierInstruction', () => {
  it('names every offered category and the unknown escape', () => {
    const instruction = categoryClassifierInstruction(options)
    expect(instruction).toContain('cap|scarf|unknown')
    expect(instruction).toContain('- cap：棒球帽（Baseball cap）')
    expect(instruction).toContain('- scarf：围巾（Scarf）')
  })

  it('grows with the catalog rather than with a code change', () => {
    const instruction = categoryClassifierInstruction([
      ...options, { id: 'gloves', zh: '手套', en: 'Gloves' },
    ])
    expect(instruction).toContain('cap|scarf|gloves|unknown')
    expect(instruction).toContain('- gloves：手套（Gloves）')
  })
})

describe('classifyProductCategoryVision', () => {
  it('maps an offered category from Ark chat/completions', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => arkBody('{"category":"scarf","confidence":0.94}')))

    await expect(classify()).resolves.toEqual({ category: 'scarf', confidence: 0.94 })
  })

  it('defaults a body without a confidence to full confidence', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => arkBody('{"category":"cap"}')))

    await expect(classify()).resolves.toEqual({ category: 'cap', confidence: 1 })
  })

  it('reads a category out of a body the model wrapped in prose', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => arkBody('```json\n{"category":"cap","confidence":0.8}\n```')))

    await expect(classify()).resolves.toEqual({ category: 'cap', confidence: 0.8 })
  })

  it('names no category when the model answers unknown', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => arkBody('{"category":"unknown","confidence":0.4}')))

    const result = await classify()
    expect(result.category).toBeUndefined()
    expect(result.confidence).toBe(0.4)
    expect(result.fallbackReason).toContain('could not name an offered category')
  })

  it('refuses a category the catalog does not offer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => arkBody('{"category":"gloves","confidence":0.99}')))

    const result = await classify()
    expect(result.category).toBeUndefined()
    expect(result.fallbackReason).toContain("unoffered category 'gloves'")
  })

  it('withholds a category below the confidence floor', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => arkBody('{"category":"scarf","confidence":0.42}')))

    const result = await classify()
    expect(result.category).toBeUndefined()
    expect(result.confidence).toBe(0.42)
    expect(result.fallbackReason).toContain('below 0.7')
  })

  it('reports an unparseable body rather than guessing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => arkBody('no idea')))

    const result = await classify()
    expect(result.category).toBeUndefined()
    expect(result.fallbackReason).toContain('unparseable JSON')
  })

  it('retries a 5xx within the budget and reports the last failure', async () => {
    const fetchMock = vi.fn(async () => new Response('upstream down', { status: 503 }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await classify()
    expect(fetchMock).toHaveBeenCalledTimes(ARK_VISION_ATTEMPTS)
    expect(result.fallbackReason).toContain('category vision API 503')
  })

  it('does not retry a 4xx', async () => {
    const fetchMock = vi.fn(async () => new Response('bad key', { status: 401 }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await classify()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result.fallbackReason).toContain('category vision API 401')
  })

  it('answers without a request when the catalog offers nothing', async () => {
    const fetchMock = vi.fn(async () => arkBody('{"category":"cap","confidence":1}'))
    vi.stubGlobal('fetch', fetchMock)

    const result = await classifyProductCategoryVision(
      config, 'test-key', Buffer.from('jpeg'), 'image/jpeg', [], new AbortController().signal,
    )
    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.fallbackReason).toContain('no template categories')
  })
})
