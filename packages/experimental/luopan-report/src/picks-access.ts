/** Optional tenant grant for recommendation delivery and access. */
import type { Context } from '@deepseek-ai/cordis'

/** A mounted grant permits the tenant to use published recommendations. */
export interface LuopanPicksAccess {
  readonly granted: true
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    luopanPicksAccess: LuopanPicksAccess
  }
}

/** Cordis plugin name. */
export const name = 'luopan-picks-access'

/**
 * Grant access for the lifetime of this plugin.
 * @param ctx - plugin context.
 */
export function apply(ctx: Context): void {
  ctx.provide('luopanPicksAccess', { granted: true })
}
