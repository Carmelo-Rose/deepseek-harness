/** Browser-owned product compliance controls. */
import type { Context } from '@deepseek-ai/cordis'

/** Cordis plugin name. */
export const name = 'ui-product-compliance'
/** The Host entry contributes no services. */
export const inject: readonly string[] = []
/**
 * Leave Host behavior to the compliance kernel.
 * @param _ctx - plugin context.
 */
export function apply(_ctx: Context): void {}
