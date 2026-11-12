/** Performance detail preference, live immediately and reconciled with accepted Host settings. */
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { DEFAULT_PERFORMANCE_USAGE, type ChatSettings, type PerformanceUsageMode } from '../chat-settings.ts'

/** Shared live preference for the settings row and chat statistics. */
export class PerformanceUsagePolicy {
  private readonly unsubscribe: () => void
  private readonly unsubscribeLock: (() => void) | undefined
  /** Current choice, reconciled with accepted Host settings when available. */
  readonly mode = createSnapshotStore<PerformanceUsageMode>(DEFAULT_PERFORMANCE_USAGE)

  /**
   * @param host - Chat settings scope persisted through the Host.
   * @param locked - member lock. While true, the live value is Compact and {@link setMode} leaves the document unchanged.
   */
  constructor(
    private readonly host: ConfigForm<ChatSettings>,
    private readonly locked?: ObservableSnapshot<boolean>,
  ) {
    const adopt = (): void => { this.adopt() }
    this.unsubscribe = host.subscribe(adopt)
    this.unsubscribeLock = locked?.subscribe(adopt)
    adopt()
  }

  /** Release the accepted-value subscription. */
  dispose(): void {
    this.unsubscribe()
    this.unsubscribeLock?.()
  }

  /**
   * Publish a choice immediately and queue its Host write.
   * A member lock leaves the live value and the document unchanged.
   * @param mode - Statistics detail selected by the user.
   */
  setMode(mode: PerformanceUsageMode): void {
    if (this.forced() || mode === this.mode.getSnapshot()) return
    this.mode.set(mode)
    void this.host.set('performanceUsage', mode)
  }

  /** True while this tenant's General settings are locked. */
  private forced(): boolean {
    return this.locked?.getSnapshot() === true
  }

  /** Adopt Compact while locked, otherwise the accepted Host choice. */
  private adopt(): void {
    if (this.forced()) {
      if (this.mode.getSnapshot() !== 'compact') this.mode.set('compact')
      return
    }
    const accepted = this.host.getSnapshot().value?.performanceUsage
    if (accepted !== undefined && this.mode.getSnapshot() !== accepted) this.mode.set(accepted)
  }
}
