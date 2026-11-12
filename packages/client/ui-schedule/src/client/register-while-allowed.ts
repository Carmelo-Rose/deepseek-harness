/** Install and remove one registration from a boolean snapshot. */
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'

/* jscpd:ignore-start */
// ui-settings-session-log keeps the same helper. Feature plugins do not import
// each other's runtime values, and the two call sites share this rule.

/**
 * Install an entry while a snapshot is true and remove it when the snapshot is false.
 * The snapshot is read before later changes, so a false value registers nothing.
 * @param allowed - current visibility. False hides the entry.
 * @param register - install the entry and return its remover.
 * @returns stop observing and remove the entry when it is installed.
 */
export function registerWhileAllowed(
  allowed: ObservableSnapshot<boolean>,
  register: () => () => void,
): () => void {
  let remove: (() => void) | undefined
  let shown = false
  const sync = (): void => {
    const visible = allowed.getSnapshot()
    if (visible === shown) return
    if (visible) {
      remove = register()
      shown = true
      return
    }
    remove?.()
    remove = undefined
    shown = false
  }
  sync()
  const unsubscribe = allowed.subscribe(sync)
  return () => {
    unsubscribe()
    remove?.()
  }
}
/* jscpd:ignore-end */
