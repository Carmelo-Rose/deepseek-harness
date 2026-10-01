/**
 * Durable, append-only operator parameter confirmations under the configured source root.
 * @module @deepseek-ai/dsh-product-pipeline/parameter-history
 */
import { randomUUID, createHash } from 'node:crypto'
import { z } from 'zod'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import { normalizeProductParameters } from './parameters.ts'
import type { ProductParameters, ProductParameterVersion, ProductParameterVersionId } from './types.ts'

/** JSON and durable-read validator for the complete five-field snapshot. */
export const productParametersSchema = z.object({
  code: z.string(), brand: z.string(), name: z.string(), material: z.string(), size: z.string(),
}).strict()

const versionSchema = z.object({
  id: z.uuid().transform(value => value as ProductParameterVersionId),
  confirmedAt: z.number(), parameters: productParametersSchema,
})

/** Domain declaration owned by the product-set kernel. */
export const productParameterDomain = defineDomain({
  name: 'product_parameters', version: 1,
  tables: { products: domainTable(z.object({ sourceRoot: z.string(), relativePath: z.string(), versions: z.array(versionSchema) })) },
})

/**
 * Identify one contained source folder independently of its publication layout.
 * @param sourceFolder - canonical absolute product folder.
 * @returns an opaque storage key.
 */
export function productParameterKey(sourceFolder: string): string {
  return createHash('sha256').update(sourceFolder).digest('hex')
}

/**
 * Append only changed snapshots; calls must be serialized by the owning service.
 * @param domain - open product-parameter domain.
 * @param key - canonical product identity.
 * @param sourceRoot - canonical configured source root.
 * @param relativePath - canonical source-relative product path.
 * @param parameters - confirmed facts, including an intentional empty snapshot.
 * @returns the latest durable revision after the write succeeds.
 */
export async function saveProductParameters(
  domain: Domain<typeof productParameterDomain>, key: string, sourceRoot: string, relativePath: string, parameters: ProductParameters,
): Promise<ProductParameterVersion> {
  const table = domain.table('products')
  const previous = table.get(key)
  const snapshot = normalizeProductParameters(parameters)
  const latest = previous?.versions[0]
  if (latest !== undefined && JSON.stringify(latest.parameters) === JSON.stringify(snapshot)) return latest
  const version: ProductParameterVersion = { id: randomUUID() as ProductParameterVersionId, confirmedAt: Date.now(), parameters: snapshot }
  await table.put(key, { sourceRoot, relativePath, versions: [version, ...previous?.versions ?? []] })
  return version
}
