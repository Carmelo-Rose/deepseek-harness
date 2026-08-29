/**
 * Package-owned invariant companion for the experimental product-pipeline UI.
 * @module @deepseek-ai/dsh-experimental-ui-product-pipeline/invariant
 */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-experimental-ui-product-pipeline'

/** Cordis companion plugin name. */
export const name = 'experimental-ui-product-pipeline-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: browser slot registrations are effects owned by the
 * browser client and this package contributes no Host event/data relation.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
