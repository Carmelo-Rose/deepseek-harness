/**
 * Experimental browser entry for product-pipeline folder picking.
 * @module @deepseek-ai/dsh-experimental-ui-product-pipeline/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import productPipelineRemote from '@deepseek-ai/dsh-experimental-product-pipeline/remote'
import { mountProductPipelineUi } from './mount.ts'

export { inject } from './mount.ts'

/**
 * Mount the generated product-pipeline Remote contribution and its browser UI.
 * @param ctx - browser client context.
 * @returns disposer that withdraws the Remote namespace after slot registrations.
 */
export async function apply(ctx: ClientContext): Promise<() => Promise<void>> {
  return await mountProductPipelineUi(ctx, productPipelineRemote)
}
