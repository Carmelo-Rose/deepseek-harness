/**
 * Package-owned invariant companion for the local managed-workspace provider.
 * @module @deepseek-ai/dsh-managed-workspaces-local/invariant
 */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-managed-workspaces-local'
export const name = 'managed-workspaces-local-invariant'
export const inject = ['invariants']

/** No runtime invariant: the provider validates filesystem relationships during startup and each public operation. */
const install: InvariantInstaller = Object.assign(() => {}, { inject: ['managedWorkspaces'] })

/** Register the package invariant companion. */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
