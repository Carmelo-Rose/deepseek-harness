/**
 * Durable template-start counters grouped by Workbench workspace.
 * @module @deepseek-ai/dsh-product-pipeline/template-usage
 */
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'

/** Storage declaration for cumulative usage; template removal retains its record. */
export const productTemplateUsageDomain = defineDomain({
  name: 'product_template_usage', version: 1,
  tables: { templates: domainTable(z.object({
    workspaceId: z.string().min(1), workflowId: z.string().min(1),
    useCount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    firstUsedAt: z.number().int().nonnegative(), lastUsedAt: z.number().int().nonnegative(),
  }).strict()) },
})

/**
 * Commit one template start. The caller serializes updates and awaits durability before generation.
 * @param domain - open usage domain.
 * @param workspaceId - configured Workbench tenant.
 * @param workflowId - validated template bundle id.
 */
export async function recordProductTemplateUsage(
  domain: Domain<typeof productTemplateUsageDomain>, workspaceId: string, workflowId: string,
): Promise<void> {
  const key = createHash('sha256').update(JSON.stringify([workspaceId, workflowId])).digest('hex')
  const table = domain.table('templates')
  const previous = table.get(key)
  const now = Date.now()
  await table.put(key, {
    workspaceId, workflowId, useCount: (previous?.useCount ?? 0) + 1,
    firstUsedAt: previous?.firstUsedAt ?? now, lastUsedAt: now,
  })
}

/** One template's summed starts. `omitted` counts homes whose file was present but unreadable. */
export interface ProductTemplateUsageTotal {
  readonly useCount: number
  readonly firstUsedAt: number
  readonly lastUsedAt: number
}

const usageFile = z.object({
  unit: z.object({ name: z.literal('product_template_usage'), version: z.literal(1) }),
  tables: z.object({
    templates: z.record(z.string(), z.object({
      workspaceId: z.string().min(1), workflowId: z.string().min(1),
      useCount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      firstUsedAt: z.number().int().nonnegative(), lastUsedAt: z.number().int().nonnegative(),
    }).strict()),
  }),
})

/**
 * Sum each login's `storages/product_template_usage.json`, the same total Baoluo Console shows.
 * A missing file is a login with no record. A present file that does not match the domain document is omitted.
 * @param root - directory whose children are tenant homes.
 * @returns totals keyed by template id, plus how many homes were omitted.
 */
export async function sumProductTemplateUsage(root: string): Promise<{
  readonly totals: ReadonlyMap<string, ProductTemplateUsageTotal>
  readonly omitted: number
}> {
  const entries = await readdir(root, { withFileTypes: true })
  const totals = new Map<string, ProductTemplateUsageTotal>()
  let omitted = 0
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === '.' || entry.name === '..') continue
    let parsed: z.infer<typeof usageFile>
    try {
      parsed = usageFile.parse(JSON.parse(await readFile(join(root, entry.name, 'storages', 'product_template_usage.json'), 'utf8')))
    } catch (error: unknown) {
      const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
      if (code === 'ENOENT') continue
      omitted += 1
      continue
    }
    for (const record of Object.values(parsed.tables.templates)) {
      const previous = totals.get(record.workflowId)
      const useCount = (previous?.useCount ?? 0) + record.useCount
      if (!Number.isSafeInteger(useCount)) throw /* plain-error: sumProductTemplateUsage throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: template usage total exceeds the safe integer range')
      totals.set(record.workflowId, {
        useCount,
        firstUsedAt: Math.min(previous?.firstUsedAt ?? record.firstUsedAt, record.firstUsedAt),
        lastUsedAt: Math.max(previous?.lastUsedAt ?? record.lastUsedAt, record.lastUsedAt),
      })
    }
  }
  return { totals, omitted }
}
