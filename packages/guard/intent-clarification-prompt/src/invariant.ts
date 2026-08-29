/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-intent-clarification-prompt`.
 * @module @deepseek-ai/dsh-intent-clarification-prompt/invariant
 */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-intent-clarification-prompt'

/** Cordis companion plugin name. */
export const name = 'intent-clarification-prompt-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: the prompt section is registered once at load and
 * exposes no package-owned event or snapshot beyond the shared system-prompt registry.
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
