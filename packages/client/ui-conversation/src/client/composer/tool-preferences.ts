/** Accepted pinned-composer-tool preferences and their Host write outcomes. */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { ConversationSettings } from '../../submission-settings.ts'

/** Current accepted pin ids and write availability. */
export interface ToolPreferencesSnapshot {
  /** Accepted ids, including ids whose tools are not currently registered. */
  ids: readonly string[]
  /** Configuration form availability. */
  status: 'loading' | 'ready' | 'unavailable'
  /** Whether the Host settings document accepts writes. */
  writable: boolean
  /** Whether a preference write is pending. */
  busy: boolean
}

/** Outcome shown by the app-wide save toast. */
export interface ToolPreferencesNotice {
  /** Identifies the toast instance that may clear this notice. */
  sequence: number
  /** Whether the last write was accepted. */
  kind: 'saved' | 'failed'
}

/** Host-backed ordering and outcomes for pinned composer-tool chips. */
export class ComposerToolPreferences {
  /** Accepted preference and mutation state shared by settings consumers. */
  readonly snapshot: SnapshotStore<ToolPreferencesSnapshot> = createSnapshotStore({
    ids: [], status: 'loading', writable: false, busy: false,
  })
  /** Latest save outcome, held by the root shell toast. */
  readonly notices: SnapshotStore<ToolPreferencesNotice | null> = createSnapshotStore<ToolPreferencesNotice | null>(null)
  private readonly unsubscribe: () => void
  private disposed = false
  private noticeSequence = 0

  /**
   * @param scope - accepted Host settings and serialized writes.
   */
  constructor(private readonly scope: ConfigForm<ConversationSettings>) {
    this.unsubscribe = scope.subscribe(() => { this.adopt() })
    this.adopt()
  }

  /** Stop observing the Host configuration form. */
  dispose(): void {
    this.disposed = true
    this.unsubscribe()
  }

  /**
   * Pin or unpin one registered tool; only accepted scope values change `ids`.
   * @param id - composer slot id.
   * @param enabled - whether the tool should stay pinned.
   */
  async setPinned(id: string, enabled: boolean): Promise<void> {
    const current = this.snapshot.getSnapshot()
    if (!this.canWrite(current)) return
    const pinned = current.ids.includes(id)
    if (pinned === enabled) return
    const ids = enabled ? [...current.ids, id] : current.ids.filter(currentId => currentId !== id)
    await this.write(() => this.scope.set('pinnedToolIds', ids))
  }

  /** Clear the saved override so the Host composition defaults apply again. */
  async reset(): Promise<void> {
    if (!this.canWrite(this.snapshot.getSnapshot())) return
    await this.write(() => this.scope.unset('pinnedToolIds'))
  }

  /**
   * Clear a toast only when it still owns the current notice.
   * @param sequence - sequence carried by the completed toast.
   */
  clearNotice(sequence: number): void {
    if (this.notices.getSnapshot()?.sequence === sequence) this.notices.set(null)
  }

  private canWrite(snapshot: ToolPreferencesSnapshot): boolean {
    return !this.disposed && snapshot.status === 'ready' && snapshot.writable && !snapshot.busy
  }

  private async write(operation: () => Promise<boolean>): Promise<void> {
    this.snapshot.set({ ...this.snapshot.getSnapshot(), busy: true })
    this.notices.set(null)
    let accepted = false
    try {
      accepted = await operation()
    } catch (_error) {
      // The shell toast reports the outcome without exposing transport details.
    }
    if (this.disposed) return
    this.adopt()
    this.snapshot.set({ ...this.snapshot.getSnapshot(), busy: false })
    this.notices.set({ sequence: ++this.noticeSequence, kind: accepted ? 'saved' : 'failed' })
  }

  private adopt(): void {
    if (this.disposed) return
    const scope = this.scope.getSnapshot()
    const current = this.snapshot.getSnapshot()
    const ids = scope.value?.pinnedToolIds ?? []
    const sameIds = ids.length === current.ids.length && ids.every((id, index) => id === current.ids[index])
    if (scope.status === current.status && scope.writable === current.writable && sameIds) return
    this.snapshot.set({
      ids: sameIds ? current.ids : [...ids],
      status: scope.status,
      writable: scope.writable,
      busy: current.busy,
    })
  }
}
