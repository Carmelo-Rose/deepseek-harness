/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-experimental-tool-dewu-sourcing`.
 * @module @deepseek-ai/dsh-experimental-tool-dewu-sourcing/invariant
 */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-experimental-tool-dewu-sourcing'

/** Cordis companion plugin name. */
export const name = 'tool-dewu-sourcing-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: this package registers two tools whose only side
 * effects are the two external CLI subprocesses, the Ark HTTP judgement, and
 * report files under one run directory — each owned by its own service or by
 * the external tree, beyond the tool registry's and job registry's own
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
