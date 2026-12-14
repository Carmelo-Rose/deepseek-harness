/**
 * Experimental browser entry for product-pipeline folder picking.
 * @module @deepseek-ai/dsh-ui-product-pipeline/client
 */

import type { Context } from '@deepseek-ai/cordis'
import productPipelineRemote from '@deepseek-ai/dsh-product-pipeline/remote'
import { mountProductPipeline } from './mount.ts'

export { inject } from './mount.ts'
export type { ProductPipelineKey } from './locales.ts'
export type { ProductReleaseExperience, ReleaseExperience } from './release-experience.ts'

/**
 * Mount the experimental Remote and register the product-set composer chip.
 * @param ctx - browser client context.
 * @returns Completes after the Remote contribution is mounted.
 */
export async function apply(ctx: Context): Promise<void> {
  await mountProductPipeline(ctx, productPipelineRemote)
}
