/**
 * Resolve one product folder's category: pick a frame, serve the cache, and
 * otherwise ask Ark once and remember the answer.
 *
 * Every failure here is soft. The picker's documented behavior when no
 * category is known is to show every template, so an unreadable folder, a
 * missing API key, or an Ark outage all resolve to "no category, and here is
 * why" rather than to a rejected request.
 * @module @deepseek-ai/dsh-product-pipeline/category
 */

import { createHash } from 'node:crypto'
import path from 'node:path'
import { readFile, readdir } from 'node:fs/promises'
import {
  categoryCacheKey, categoryCatalogFingerprint, categoryRecordIsFresh,
  type ProductCategoryRecord,
} from './category-store.ts'
import { DETAIL_SHOT_PATTERN, IMAGE_EXTENSIONS } from './prepare.ts'
import type { ProductCategorySource } from './types.ts'
import {
  classifyProductCategoryVision, resolveCategoryVisionApiKey,
  type CategoryVisionConfig, type ProductCategoryOption,
} from './vision-category.ts'

/** One folder's resolved category, as `listCandidates` and the picker read it. */
export interface ProductCategoryResolution {
  /** Taxonomy id shared with `ProductTemplateChoice.category.id`, or null. */
  readonly category: string | null
  /** Confidence in `category`; 0 when none was named. */
  readonly confidence: number
  /** Whether the answer was remembered, freshly asked, or never obtainable. */
  readonly source: ProductCategorySource
  /** Why no category was named. */
  readonly reason?: string
}

/** The one frame a folder is classified on, and what pins it. */
export interface CategoryFrame {
  readonly bytes: Buffer
  readonly mimeType: string
  /** Digest over the article frame names and the classified bytes. */
  readonly fingerprint: string
}

/** The subset of a storage-domain table this module needs. */
export interface CategoryCacheTable {
  get(key: string): ProductCategoryRecord | undefined
  put(key: string, value: ProductCategoryRecord): Promise<void>
}

/**
 * Choose the frame a folder is classified on.
 *
 * `x_N` macro crops are excluded: they show a strap or a tassel, which is
 * exactly the view a category classifier cannot read. The first whole-article
 * frame in camera order is the same frame the operator sees first.
 * @param originalDir - absolute `原图` directory.
 * @returns the frame and its fingerprint, or undefined when the folder holds none.
 */
export async function pickCategoryFrame(originalDir: string): Promise<CategoryFrame | undefined> {
  let entries
  try {
    entries = await readdir(originalDir, { withFileTypes: true })
  } catch {
    return undefined
  }

  const article = entries
    .filter(entry => entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))
    .map(entry => entry.name)
    .filter(name => DETAIL_SHOT_PATTERN.exec(path.basename(name, path.extname(name))) === null)
    .sort((left, right) => left.localeCompare(right, 'en', { numeric: true }))

  const chosen = article[0]
  if (chosen === undefined) return undefined

  let bytes: Buffer
  try {
    bytes = await readFile(path.join(originalDir, chosen))
  } catch {
    return undefined
  }

  // The frame digest alone would miss a folder that gained or lost siblings
  // while keeping its first file; the names alone would miss a replacement
  // under the same name. Both together pin the set this verdict describes.
  const fingerprint = createHash('sha256')
    .update(article.join('\u0000'))
    .update('\u0000')
    .update(bytes)
    .digest('hex')
    .slice(0, 32)

  return {
    bytes,
    mimeType: path.extname(chosen).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg',
    fingerprint,
  }
}

/**
 * Read a folder's remembered verdict without calling Ark.
 * @param table - the opened cache table, or undefined when storage is absent.
 * @param relativePath - product folder path relative to `sourceRoot`.
 * @param options - the categories the template catalog currently offers.
 * @returns the cached resolution, or undefined when nothing fresh is stored.
 */
export function readCachedCategory(
  table: CategoryCacheTable | undefined,
  relativePath: string,
  options: readonly ProductCategoryOption[],
): ProductCategoryResolution | undefined {
  if (table === undefined) return undefined
  const record = table.get(categoryCacheKey(relativePath))
  if (record === undefined) return undefined
  const offered = new Set(options.map(option => option.id))
  // Without the frame in hand this read cannot check the frame fingerprint, so
  // it checks everything else and lets `resolveProductCategory` — which does
  // read the frame — be the one that retires a stale verdict.
  if (!categoryRecordIsFresh(record, record.fingerprint, categoryCatalogFingerprint(options), offered)) {
    return undefined
  }
  return {
    category: record.category,
    confidence: record.confidence,
    source: 'cache',
    ...record.reason === undefined ? {} : { reason: record.reason },
  }
}

/**
 * Resolve one folder's category, serving the cache when it still answers.
 * @param input - folder location, classifier configuration, and the cache table.
 * @returns the resolution; never throws for a folder or vendor failure.
 */
export async function resolveProductCategory(input: {
  readonly originalDir: string
  readonly relativePath: string
  readonly options: readonly ProductCategoryOption[]
  readonly config: CategoryVisionConfig
  readonly table: CategoryCacheTable | undefined
  readonly signal: AbortSignal
  /** Ignore any stored verdict and ask again. */
  readonly refresh?: boolean
}): Promise<ProductCategoryResolution> {
  const { originalDir, relativePath, options, config, table, signal, refresh = false } = input

  if (options.length === 0) {
    return {
      category: null,
      confidence: 0,
      source: 'unavailable',
      reason: 'product-pipeline: no template declares a category to classify into',
    }
  }

  const frame = await pickCategoryFrame(originalDir)
  if (frame === undefined) {
    return {
      category: null,
      confidence: 0,
      source: 'unavailable',
      reason: 'product-pipeline: 原图 has no whole-article frame to classify',
    }
  }

  const key = categoryCacheKey(relativePath)
  const catalog = categoryCatalogFingerprint(options)
  const offered = new Set(options.map(option => option.id))

  if (!refresh) {
    const record = table?.get(key)
    if (record !== undefined && categoryRecordIsFresh(record, frame.fingerprint, catalog, offered)) {
      return {
        category: record.category,
        confidence: record.confidence,
        source: 'cache',
        ...record.reason === undefined ? {} : { reason: record.reason },
      }
    }
  }

  if (!config.enabled) {
    return {
      category: null,
      confidence: 0,
      source: 'unavailable',
      reason: 'product-pipeline: category vision is disabled',
    }
  }

  const apiKey = resolveCategoryVisionApiKey(config)
  if (apiKey === undefined) {
    return {
      category: null,
      confidence: 0,
      source: 'unavailable',
      reason: `product-pipeline: category vision key ${config.apiKeyEnv} is not set`,
    }
  }

  const verdict = await classifyProductCategoryVision(
    config, apiKey, frame.bytes, frame.mimeType, options, signal,
  )

  const record: ProductCategoryRecord = {
    relativePath,
    category: verdict.category ?? null,
    confidence: verdict.category === undefined ? 0 : verdict.confidence ?? 1,
    fingerprint: frame.fingerprint,
    catalog,
    model: config.model,
    resolvedAt: Date.now(),
    ...verdict.fallbackReason === undefined ? {} : { reason: verdict.fallbackReason },
  }
  // A verdict that could not be remembered is still a verdict; losing the
  // write only costs one repeated call the next time this folder is picked.
  try {
    await table?.put(key, record)
  } catch { /* cache write is best effort */ }

  return {
    category: record.category,
    confidence: record.confidence,
    source: 'vision',
    ...record.reason === undefined ? {} : { reason: record.reason },
  }
}
