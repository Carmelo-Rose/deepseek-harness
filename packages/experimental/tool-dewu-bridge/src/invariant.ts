/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-experimental-tool-dewu-bridge`.
 * @module @deepseek-ai/dsh-experimental-tool-dewu-bridge/invariant
 */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-experimental-tool-dewu-bridge'

/** Cordis companion plugin name. */
export const name = 'tool-dewu-bridge-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: this package registers one stateless tool whose only
 * side effects are the bridge subprocess and durable attachment writes owned
 * by their own services, beyond the tool registry's own contracts.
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
