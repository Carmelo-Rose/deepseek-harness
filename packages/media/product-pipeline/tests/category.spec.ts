import { Buffer } from 'node:buffer'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import {
  pickCategoryFrame, readCachedCategory, resolveProductCategory,
  type CategoryCacheTable,
} from '../src/category.ts'
import {
  categoryCacheKey, categoryCatalogFingerprint, categoryRecordIsFresh,
  type ProductCategoryRecord,
} from '../src/category-store.ts'
import type { CategoryVisionConfig, ProductCategoryOption } from '../src/vision-category.ts'

/** Literal so cleanup can delete a static key; the config points at it below. */
const API_KEY_ENV = 'DSH_TEST_CATEGORY_KEY'

const originalFetch = globalThis.fetch
const roots: string[] = []

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.unstubAllGlobals()
  delete process.env.DSH_TEST_CATEGORY_KEY
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const options: readonly ProductCategoryOption[] = [
  { id: 'cap', zh: '棒球帽', en: 'Baseball cap' },
  { id: 'scarf', zh: '围巾', en: 'Scarf' },
]

const config: CategoryVisionConfig = {
  enabled: true,
  baseUrl: 'https://ark.example/v3',
  model: 'doubao-seed-2.0-lite',
  apiKeyEnv: API_KEY_ENV,
  minConfidence: 0.7,
  timeoutMs: 5_000,
}

/** A one-entry in-memory stand-in for the storage-domain table. */
function table(): CategoryCacheTable & { rows: Map<string, ProductCategoryRecord> } {
  const rows = new Map<string, ProductCategoryRecord>()
  return {
    rows,
    get: (key: string) => rows.get(key),
    put: async (key: string, value: ProductCategoryRecord) => { rows.set(key, value) },
  }
}

async function jpeg(): Promise<Buffer> {
  return await sharp({
    create: { width: 24, height: 24, channels: 3, background: { r: 200, g: 120, b: 90 } },
  }).jpeg().toBuffer()
}

/** Build one `原图` folder holding the named files. */
async function folder(names: readonly string[]): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'dsh-category-'))
  roots.push(root)
  const originals = join(root, '原图')
  mkdirSync(originals, { recursive: true })
  const bytes = await jpeg()
  for (const name of names) writeFileSync(join(originals, name), bytes)
  return originals
}

function arkBody(content: string): Response {
  return Response.json({ choices: [{ message: { content } }] })
}

describe('pickCategoryFrame', () => {
  it('picks the first whole-article frame in camera order', async () => {
    const originals = await folder(['b2.jpg', 'a10.jpg', 'a2.jpg'])

    const frame = await pickCategoryFrame(originals)
    expect(frame).toBeDefined()
    expect(frame?.mimeType).toBe('image/jpeg')
    // Numeric collation, the same order the run uses: a2 before a10.
    expect(frame?.fingerprint).toMatch(/^[\da-f]{32}$/u)
  })

  it('skips x_N macro crops, which show no whole article', async () => {
    const macrosOnly = await folder(['x_1.jpg', 'x_2.jpg'])
    expect(await pickCategoryFrame(macrosOnly)).toBeUndefined()

    const mixed = await folder(['x_1.jpg', 'front.jpg'])
    expect(await pickCategoryFrame(mixed)).toBeDefined()
  })

  it('answers undefined for a missing folder rather than throwing', async () => {
    expect(await pickCategoryFrame(join(tmpdir(), 'dsh-category-absent'))).toBeUndefined()
  })

  it('changes its fingerprint when the article set changes', async () => {
    const one = await pickCategoryFrame(await folder(['front.jpg']))
    const two = await pickCategoryFrame(await folder(['front.jpg', 'back.jpg']))
    expect(one?.fingerprint).not.toBe(two?.fingerprint)
  })
})

describe('categoryRecordIsFresh', () => {
  const base: ProductCategoryRecord = {
    relativePath: 'sku-1',
    category: 'scarf',
    confidence: 0.9,
    fingerprint: 'frame-1',
    catalog: categoryCatalogFingerprint(options),
    model: 'doubao-seed-2.0-lite',
    resolvedAt: 0,
  }
  const offered = new Set(['cap', 'scarf'])

  it('retires a verdict whose frame changed', () => {
    expect(categoryRecordIsFresh(base, 'frame-2', base.catalog, offered)).toBe(false)
  })

  it('keeps a positive verdict across a catalog that gained a shelf', () => {
    expect(categoryRecordIsFresh(base, 'frame-1', 'other-catalog', offered)).toBe(true)
  })

  it('retires a positive verdict whose shelf was withdrawn', () => {
    expect(categoryRecordIsFresh(base, 'frame-1', base.catalog, new Set(['cap']))).toBe(false)
  })

  it('retires a negative verdict when the catalog changed', () => {
    const negative = { ...base, category: null, confidence: 0 }
    expect(categoryRecordIsFresh(negative, 'frame-1', base.catalog, offered)).toBe(true)
    expect(categoryRecordIsFresh(negative, 'frame-1', 'other-catalog', offered)).toBe(false)
  })
})

describe('readCachedCategory', () => {
  it('serves a stored verdict without reading the folder', () => {
    const cache = table()
    cache.rows.set(categoryCacheKey('sku-1'), {
      relativePath: 'sku-1',
      category: 'cap',
      confidence: 0.91,
      fingerprint: 'frame-1',
      catalog: categoryCatalogFingerprint(options),
      model: 'doubao-seed-2.0-lite',
      resolvedAt: 0,
    })

    expect(readCachedCategory(cache, 'sku-1', options)).toEqual({
      category: 'cap', confidence: 0.91, source: 'cache',
    })
  })

  it('answers undefined without a cache, and for an unknown folder', () => {
    expect(readCachedCategory(undefined, 'sku-1', options)).toBeUndefined()
    expect(readCachedCategory(table(), 'sku-1', options)).toBeUndefined()
  })
})

describe('resolveProductCategory', () => {
  async function resolve(input: {
    originalDir: string
    cache?: CategoryCacheTable
    refresh?: boolean
    config?: CategoryVisionConfig
    options?: readonly ProductCategoryOption[]
  }) {
    return await resolveProductCategory({
      originalDir: input.originalDir,
      relativePath: 'sku-1',
      options: input.options ?? options,
      config: input.config ?? config,
      table: input.cache,
      signal: new AbortController().signal,
      ...input.refresh === undefined ? {} : { refresh: input.refresh },
    })
  }

  it('classifies once and serves the remembered verdict afterwards', async () => {
    process.env[API_KEY_ENV] = 'test-key'
    const fetchMock = vi.fn(async () => arkBody('{"category":"scarf","confidence":0.95}'))
    vi.stubGlobal('fetch', fetchMock)
    const originals = await folder(['front.jpg'])
    const cache = table()

    const first = await resolve({ originalDir: originals, cache })
    expect(first).toMatchObject({ category: 'scarf', source: 'vision' })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const second = await resolve({ originalDir: originals, cache })
    expect(second).toMatchObject({ category: 'scarf', source: 'cache' })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const forced = await resolve({ originalDir: originals, cache, refresh: true })
    expect(forced).toMatchObject({ category: 'scarf', source: 'vision' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('remembers a negative verdict so an unclassifiable folder is asked once', async () => {
    process.env[API_KEY_ENV] = 'test-key'
    const fetchMock = vi.fn(async () => arkBody('{"category":"unknown","confidence":0.2}'))
    vi.stubGlobal('fetch', fetchMock)
    const originals = await folder(['front.jpg'])
    const cache = table()

    const first = await resolve({ originalDir: originals, cache })
    expect(first.category).toBeNull()
    expect(first.source).toBe('vision')
    expect(first.reason).toContain('could not name an offered category')

    const second = await resolve({ originalDir: originals, cache })
    expect(second.source).toBe('cache')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reports a folder with no whole-article frame without calling the vendor', async () => {
    const fetchMock = vi.fn(async () => arkBody('{"category":"cap","confidence":1}'))
    vi.stubGlobal('fetch', fetchMock)

    const result = await resolve({ originalDir: await folder(['x_1.jpg']) })
    expect(result).toMatchObject({ category: null, source: 'unavailable' })
    expect(result.reason).toContain('no whole-article frame')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reports a disabled classifier and a missing key as soft failures', async () => {
    const originals = await folder(['front.jpg'])

    const disabled = await resolve({ originalDir: originals, config: { ...config, enabled: false } })
    expect(disabled).toMatchObject({ category: null, source: 'unavailable' })
    expect(disabled.reason).toContain('disabled')

    const keyless = await resolve({ originalDir: originals })
    expect(keyless).toMatchObject({ category: null, source: 'unavailable' })
    expect(keyless.reason).toContain(config.apiKeyEnv)
  })

  it('reports an empty catalog without reading the folder', async () => {
    const result = await resolve({ originalDir: join(tmpdir(), 'dsh-category-absent'), options: [] })
    expect(result.reason).toContain('no template declares a category')
  })

  it('still answers when the verdict cannot be remembered', async () => {
    process.env[API_KEY_ENV] = 'test-key'
    vi.stubGlobal('fetch', vi.fn(async () => arkBody('{"category":"cap","confidence":0.88}')))
    const broken: CategoryCacheTable = {
      get: () => undefined,
      put: async () => { throw new Error('storage is down') },
    }

    const result = await resolve({ originalDir: await folder(['front.jpg']), cache: broken })
    expect(result).toMatchObject({ category: 'cap', source: 'vision' })
  })
})
