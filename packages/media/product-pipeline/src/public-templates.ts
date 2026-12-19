/** Public catalog rows contain validated preview references and no tenant-specific labels. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-unified-storage'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { listProductTemplates } from './template.ts'
import type { ProductTemplateChoice } from './types.ts'

const component = z.string().min(1).refine(value => !/[\\/\0]/u.test(value) && value !== '..' && value !== '.')
const image = z.tuple([component, component, z.string().regex(/^[\da-f]{64}$/u), z.boolean()])
const text = z.strictObject({ zh: z.string(), en: z.string() })
const taxon = text.extend({ id: z.string(), order: z.number() })
const data = z.strictObject({
  workflowId: component, name: text, description: text, brand: taxon, category: taxon,
  release: z.enum(['stable', 'beta']).optional(), provider: z.string().optional(),
  supportedRanges: z.array(z.enum(['main-sku', 'images', 'all'])),
  preview: z.string(), previews: z.array(z.string()), paidCount: z.number().int(), informationCount: z.number().int(),
  parameterPage: z.strictObject({
    width: z.number(), height: z.number(), alwaysPresent: z.boolean().optional(),
    layout: z.strictObject({
      left: z.number(), top: z.number(), width: z.number(), rowHeight: z.number(), fontSize: z.number(),
    }).optional(),
  }).optional(),
})

/** Public profile validator, deliberately isolated from task execution. */
export const name = 'product-template-catalog'

/**
 * Publish only the normal validated picker list. Review and naming options stay private.
 * @param ctx - Publisher context.
 */
export function apply(ctx: Context): void {
  ctx.provide('storageTemplateCatalog', {
    async build(root: string) {
      const rows = await listProductTemplates(root, undefined, (...ref) => JSON.stringify(ref))
      return z.array(data).parse(rows)
    },
  })
}

function bundled(root: string): boolean {
  return resolve(root) === resolve(fileURLToPath(new URL('../templates', import.meta.url)))
}

/**
 * Check access before serving a preview or using a custom template.
 * @param ctx - Tenant context.
 * @param root - Configured template root.
 */
export function authorizeTemplateRoot(ctx: Context, root: string): void {
  if (!bundled(root)) ctx.get('unifiedStorage')?.authorizeRoot(root)
}

/**
 * Rebuild tenant-local preview URLs from a verified snapshot.
 * @param ctx - Tenant context.
 * @param root - Configured template root.
 * @param reviewWorkflowId - Private review selection, never read from the shared list.
 * @param imageUrl - Tenant preview registration callback.
 * @returns Public choices before applying tenant label overrides, or the ordinary private catalog.
 */
export async function listIndexedTemplates(
  ctx: Context, root: string, reviewWorkflowId?: string,
  imageUrl?: (workflow: string, file: string, digest: string, thumbnail: boolean) => string,
): Promise<ProductTemplateChoice[]> {
  const storage = ctx.get('unifiedStorage')
  if (!storage || bundled(root)) return listProductTemplates(root, reviewWorkflowId, imageUrl)
  const rows = await storage.templates(root)
  if (rows === undefined) return listProductTemplates(root, reviewWorkflowId, imageUrl)
  if (reviewWorkflowId !== undefined) throw /* plain-error: listIndexedTemplates throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Template review requires a private directory')
  return rows.map((raw) => {
    const parsed = data.parse(raw)
    const register = (encoded: string) => {
      const ref = image.parse(JSON.parse(encoded))
      if (ref[0] !== parsed.workflowId) throw /* plain-error: register throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Template preview owner mismatch')
      return imageUrl ? imageUrl(...ref) : ''
    }
    const { provider, release, parameterPage, ...choice } = parsed
    let parameterPageValue: ProductTemplateChoice['parameterPage']
    if (parameterPage !== undefined) {
      parameterPageValue = {
        width: parameterPage.width, height: parameterPage.height,
        ...(parameterPage.layout === undefined ? {} : { layout: parameterPage.layout }),
        ...(parameterPage.alwaysPresent === undefined ? {} : { alwaysPresent: parameterPage.alwaysPresent }),
      }
    }
    return {
      ...choice, preview: register(parsed.preview), previews: parsed.previews.map(register),
      ...(provider === undefined ? {} : { provider }),
      ...(release === undefined ? {} : { release }),
      ...(parameterPageValue === undefined ? {} : { parameterPage: parameterPageValue }),
    }
  })
}
