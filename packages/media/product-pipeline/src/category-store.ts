/**
 * Durable storage-domain declaration for product-folder category verdicts.
 *
 * Classification costs one Ark call, so a verdict is remembered rather than
 * re-derived every time the picker opens. The cache lives Host-side through
 * `ctx.storageDomain`; nothing is written to the product shares, and no
 * operator is expected to maintain a marker file.
 *
 * Two fingerprints decide whether a stored verdict still answers today's
 * question. `fingerprint` pins the frame that was classified, so replacing
 * `原图` re-asks. `catalog` pins the set of categories that were on offer, so
 * a *negative* verdict recorded before a new template shelf existed is re-asked
 * instead of hiding the shelf forever; a positive verdict survives as long as
 * the category it named is still offered.
 * @module @deepseek-ai/dsh-product-pipeline/category-store
 */

import { createHash } from 'node:crypto'
import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { ProductCategoryOption } from './vision-category.ts'

/** One remembered classification verdict for one product folder. */
export interface ProductCategoryRecord {
  /** Product folder path relative to `sourceRoot`; the key is its digest. */
  readonly relativePath: string
  /** Taxonomy id the classifier named, or null when it named none. */
  readonly category: string | null
  /** Normalized confidence in `category`; 0 for a negative verdict. */
  readonly confidence: number
  /** Digest of the classified frame; a different `原图` set re-asks. */
  readonly fingerprint: string
  /** Digest of the offered category ids when the verdict was recorded. */
  readonly catalog: string
  /** Ark model that answered, kept for diagnosis rather than for logic. */
  readonly model: string
  /** Epoch milliseconds the verdict was recorded. */
  readonly resolvedAt: number
  /** Why no category was named, for a negative verdict. */
  readonly reason?: string
}

const productCategoryRecordSchema = z.object({
  relativePath: z.string().min(1).max(1024),
  category: z.union([z.string().min(1).max(200), z.null()]),
  confidence: z.number().min(0).max(1),
  fingerprint: z.string().min(1).max(128),
  catalog: z.string().min(1).max(128),
  model: z.string().min(1).max(200),
  resolvedAt: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  reason: z.string().max(2000).optional(),
}) as unknown as z.ZodType<ProductCategoryRecord>

/**
 * Workspace-level category verdicts keyed by the product folder's path digest.
 *
 * Verdicts are disposable: a record that no longer satisfies the schema is
 * backed up and skipped rather than failing the open, because losing one
 * cached answer only costs one re-classification.
 */
export const productCategoryDomainSpec = defineDomain({
  name: 'product_category',
  version: 1,
  invalidRecords: 'backup-and-skip',
  tables: {
    folders: domainTable<string, ProductCategoryRecord>(productCategoryRecordSchema),
  },
})

/**
 * Key one product folder's verdict.
 *
 * The relative path is digested rather than used directly: it carries `/` and
 * non-ASCII article names, and a backend is free to project a key onto a file
 * name.
 * @param relativePath - product folder path relative to `sourceRoot`.
 * @returns a stable, filesystem-safe key.
 */
export function categoryCacheKey(relativePath: string): string {
  return createHash('sha256').update(relativePath).digest('hex').slice(0, 32)
}

/**
 * Digest the categories currently on offer.
 * @param options - taxonomy values read off the verified template catalog.
 * @returns a stable digest that changes when the offered id set changes.
 */
export function categoryCatalogFingerprint(options: readonly ProductCategoryOption[]): string {
  const ids = [...options.map(option => option.id)].sort((left, right) => left.localeCompare(right))
  return createHash('sha256').update(ids.join('\u0000')).digest('hex').slice(0, 32)
}

/**
 * Whether a stored verdict still answers today's question.
 *
 * A positive verdict survives a catalog change as long as its category is
 * still offered; a negative one does not, because a new shelf is exactly the
 * thing it could not have chosen.
 * @param record - the stored verdict.
 * @param fingerprint - digest of the frame that would be classified now.
 * @param catalog - digest of the categories on offer now.
 * @param offered - the ids on offer now.
 * @returns true when the verdict may be served without calling Ark.
 */
export function categoryRecordIsFresh(
  record: ProductCategoryRecord,
  fingerprint: string,
  catalog: string,
  offered: ReadonlySet<string>,
): boolean {
  if (record.fingerprint !== fingerprint) return false
  if (record.category === null) return record.catalog === catalog
  return offered.has(record.category)
}
