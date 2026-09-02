/** Package-owned invariant companion for the managed-workspace UI. @module @deepseek-ai/dsh-client-ui-workspace-managed/invariant */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'
const PACKAGE_NAME = '@deepseek-ai/dsh-client-ui-workspace-managed'
export const name = 'client-ui-workspace-managed-invariant'
export const inject = ['invariants']
/** No runtime invariant: slot ownership and Remote results are checked by their owning packages. */
const install: InvariantInstaller = () => {}
/** Register the package invariant companion. */
export const apply = (ctx: Context): Promise<() => void> => Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
