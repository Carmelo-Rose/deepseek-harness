/** One accepted preference drives every developer-tool consumer. */
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { DeveloperToolsSettings } from '../developer-tools-settings.ts'
import type { ConfigForm } from './config-form-types.ts'

/** Shared preference; Host-backed features stay disabled until an accepted value arrives. */
export class DeveloperToolsPreference {
  /** Accepted enablement, observable through renderer-bound hooks. */
  readonly enabled: ObservableSnapshot<boolean>

  /**
   * @param scope - settings-owned namespace controller.
   * @param locked - member lock. While true, the snapshot stays false and {@link setEnabled} leaves the document unchanged.
   */
  constructor(
    private readonly scope: ConfigForm<DeveloperToolsSettings>,
    private readonly locked?: ObservableSnapshot<boolean>,
  ) {
    this.enabled = {
      getSnapshot: () => this.locked?.getSnapshot() === true ? false : (scope.getSnapshot().value?.enabled ?? false),
      subscribe: (listener) => {
        let previous = this.enabled.getSnapshot()
        const notify = (): void => {
          const next = this.enabled.getSnapshot()
          if (next === previous) return
          previous = next
          listener()
        }
        const unsubscribeScope = scope.subscribe(notify)
        const unsubscribeLock = this.locked?.subscribe(notify)
        return () => {
          unsubscribeScope()
          unsubscribeLock?.()
        }
      },
    }
  }

  /**
   * Persist the choice on the Host with ordered writes.
   * A member lock leaves the document unchanged and resolves without writing.
   * @param enabled - requested developer-tool mode.
   * @returns settlement after Host acceptance; rejects after a refused write recovers.
   */
  async setEnabled(enabled: boolean): Promise<void> {
    if (this.locked?.getSnapshot() === true) return
    if (!await this.scope.set('enabled', enabled)) throw new Error('Developer tools preference was not saved')
  }
}
