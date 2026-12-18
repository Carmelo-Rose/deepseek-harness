/** Role overlay shared by all finance presets in one gateway tenant. */
import type { Context } from '@deepseek-ai/cordis'

declare module '@deepseek-ai/cordis' {
  interface Context {
    invoiceTrackingAccess: { readonly granted: true }
  }
}

/** Name used by the BC tenant overlay. */
export const name = 'invoice-tracking-access'

/** Grant access only while the role overlay is mounted.
 * @param ctx - Host context owned by the role.
 */
export function apply(ctx: Context): void {
  ctx.provide('invoiceTrackingAccess', { granted: true })
}
