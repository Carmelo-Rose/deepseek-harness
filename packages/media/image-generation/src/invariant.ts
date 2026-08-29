/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-image-generation`.
 * @module @deepseek-ai/dsh-image-generation/invariant
 */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-image-generation'

/** Cordis companion plugin name. */
export const name = 'image-generation-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: every run keeps its mutable state inside the handle
 * it returns, so the service owns no cross-call event sequence or shared
 * mutable data beyond the tool registry's and attachment store's own
 * contracts.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
/* jscpd:ignore-end */
