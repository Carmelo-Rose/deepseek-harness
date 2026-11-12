/**
 * Composer submission policy. It owns the live busy-Enter preference and
 * resolves submission gestures into queue/steer delivery modes; Host and
 * Agent keep the actual delivery-window authority.
 */
import {
  createSnapshotStore, type ObservableSnapshot, type SnapshotStore,
} from '@deepseek-ai/dsh-client-store'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type {
  BusyEnterBehavior, ComposerSubmitGesture, InputSubmitMode,
} from '../contract/composer-submission.ts'
import { BUSY_ENTER_FIELD, DEFAULT_BUSY_ENTER_BEHAVIOR } from '../../submission-settings.ts'
import type { ConversationSettings } from '../../submission-settings.ts'

export { DEFAULT_BUSY_ENTER_BEHAVIOR } from '../../submission-settings.ts'

/**
 * Resolve one submission gesture against the busy-Enter preference. Plain
 * Enter and the primary Send button share the `enter` gesture, so the button
 * delivers exactly what Enter would. Direct `steer` is intentionally
 * best-effort: AgentLoop turns a closed-window submission into the next waking
 * Queue item.
 * @param preferred - the live busy-Enter preference.
 * @param running - whether the addressed agent currently reports busy.
 * @param gesture - plain Enter (or the Send button) or the Cmd/Ctrl-accelerated chord.
 * @param steeringAvailable - whether this session transport supports steering.
 * @returns Queue outside steer-capable busy state; otherwise the preferred mode or its opposite.
 */
export function resolveSubmitMode(
  preferred: BusyEnterBehavior,
  running: boolean,
  gesture: ComposerSubmitGesture,
  steeringAvailable: boolean,
): InputSubmitMode {
  if (!running || !steeringAvailable) return 'queue'
  if (gesture === 'enter') return preferred
  return preferred === 'queue' ? 'steer' : 'queue'
}

/**
 * Busy-Enter preference shared by the composer bar inject face and its
 * Settings row: one live store the bar's submission gestures and Send label
 * read, backed by the Host user-settings document when one is composed.
 */
export class ComposerSubmissionPolicy {
  /** Reactive preference source for the composer bar and the Settings row. */
  readonly busyEnter: SnapshotStore<BusyEnterBehavior> = createSnapshotStore(DEFAULT_BUSY_ENTER_BEHAVIOR)
  private readonly unsubscribe: (() => void) | undefined
  private readonly unsubscribeLock: (() => void) | undefined
  private readonly host: ConfigForm<ConversationSettings> | undefined
  private readonly locked: ObservableSnapshot<boolean> | undefined

  /**
   * @param host Shared configuration form; omitted keeps the browser-local default.
   * @param locked Member lock. While true, the live value is Steer (插话发送) and {@link setBusyEnter} leaves the document unchanged.
   */
  constructor(host?: ConfigForm<ConversationSettings>, locked?: ObservableSnapshot<boolean>) {
    this.host = host
    this.locked = locked
    if (host !== undefined) this.unsubscribe = host.subscribe(() => { this.adopt() })
    this.unsubscribeLock = locked?.subscribe(() => { this.adopt() })
    this.adopt()
  }

  /** Release the preference subscription. */
  dispose(): void {
    this.unsubscribe?.()
    this.unsubscribeLock?.()
  }

  /**
   * Change the busy-state submission behavior; the live value publishes
   * before the durable write starts. A member lock leaves both unchanged.
   * @param behavior - Queue or Steer.
   */
  setBusyEnter(behavior: BusyEnterBehavior): void {
    if (this.forced() || this.busyEnter.getSnapshot() === behavior) return
    this.busyEnter.set(behavior)
    void this.host?.set(BUSY_ENTER_FIELD, behavior)
  }

  /** True while this tenant's General settings are locked. */
  private forced(): boolean {
    return this.locked?.getSnapshot() === true
  }

  /** Adopt Steer while locked, otherwise the scope's accepted behavior, without writing it back. */
  private adopt(): void {
    if (this.forced()) {
      if (this.busyEnter.getSnapshot() !== 'steer') this.busyEnter.set('steer')
      return
    }
    const host = this.host
    if (host === undefined) return
    const section = host.getSnapshot().value
    if (section === undefined || this.busyEnter.getSnapshot() === section.busyEnter) return
    this.busyEnter.set(section.busyEnter)
  }
}
