/** Install one settings row while a member lock is off. */
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'

/* jscpd:ignore-start */
// ui-chat, ui-conversation, and ui-settings-general keep the same helper.
// Feature plugins do not import each other's runtime values.

/**
 * Install an entry while a lock snapshot is not true, and remove it while the lock is on.
 * A missing snapshot leaves the entry installed.
 * @param locked - current member lock. True hides the entry.
 * @param register - install the entry and return its remover.
 * @returns stop observing and remove the entry when it is installed.
 */
export function registerWhileUnlocked(
  locked: ObservableSnapshot<boolean> | undefined,
  register: () => () => void,
): () => void {
  const source = locked ?? { getSnapshot: () => false, subscribe: () => () => {} }
  let remove: (() => void) | undefined
  let shown = false
  const sync = (): void => {
    const visible = !source.getSnapshot()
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
  const unsubscribe = source.subscribe(sync)
  return () => {
    unsubscribe()
    remove?.()
  }
}
/* jscpd:ignore-end */
