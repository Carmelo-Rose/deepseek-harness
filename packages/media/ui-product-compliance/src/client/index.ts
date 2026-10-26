/** Product inspection browser entry binding the generated Remote contribution. */
import type { Context } from '@deepseek-ai/cordis'
import productComplianceRemote from '@deepseek-ai/dsh-product-compliance/remote'
import { mountProductCompliance } from './mount.ts'

export { inject } from './mount.ts'

/**
 * Mount the generated Host face and register intake, reports, and resources.
 * @param ctx - browser plugin context.
 * @returns after the generated Remote contribution is available.
 */
export async function apply(ctx: Context): Promise<void> {
  await mountProductCompliance(ctx, productComplianceRemote)
}
