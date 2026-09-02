/** Package-owned invariant companion for the managed-workspace Service Definition. @module @deepseek-ai/dsh-managed-workspaces/invariant */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-managed-workspaces'
export const name = 'managed-workspaces-invariant'
export const inject = ['invariants']

/** No runtime invariant: providers own filesystem and registry relationships. */
const install: InvariantInstaller = () => {}

/** Register the package invariant companion. */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
