/**
 * Durable template-start counters grouped by Workbench workspace.
 * @module @deepseek-ai/dsh-product-pipeline/template-usage
 */
import { createHash } from 'node:crypto'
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
