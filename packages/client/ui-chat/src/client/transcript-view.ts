/** Independent work-details preferences backed by the same Host configuration form. */

import { createSnapshotStore, type ObservableSnapshot, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { CollapseTiming, FoldedReplies } from './presentation-policy.ts'
import {
  COLLAPSE_TIMING_FIELD, DEFAULT_COLLAPSE_TIMING, DEFAULT_FOLDED_REPLIES, FOLDED_REPLIES_FIELD,
  DEFAULT_TRANSCRIPT_VIEW_MODE, LEGACY_TRANSCRIPT_VIEW_MODE, LEGACY_EXPANDED_TRANSCRIPT_VIEW_MODE, TRANSCRIPT_VIEW_FIELD,
  type ChatSettings, type TranscriptViewMode,
} from '../chat-settings.ts'

/** Live work-details preference consumed by Chat and its Settings row. */
export class TranscriptViewPolicy {
  private readonly unsubscribe: () => void
  private readonly unsubscribeLock: (() => void) | undefined
  /** Reactive current mode, including the client default before Host settings arrive. */
  readonly mode: SnapshotStore<TranscriptViewMode>
  /** Reactive collapse timing, defaulting to completion until Host settings arrive. */
  readonly collapseTiming: SnapshotStore<CollapseTiming> = createSnapshotStore<CollapseTiming>(DEFAULT_COLLAPSE_TIMING)
  /** Reactive folded-reply choice, keeping every reply until Host settings arrive. */
  readonly foldedReplies: SnapshotStore<FoldedReplies> = createSnapshotStore<FoldedReplies>(DEFAULT_FOLDED_REPLIES)

  /**
   * @param host - durable Chat settings scope.
   * @param defaultMode - presentation used without an explicit saved mode.
   * @param locked - member lock. While true, the live values are Compact,
   * completion, and all replies, and setters leave the document unchanged.
   */
  constructor(
    private readonly host: ConfigForm<ChatSettings>,
    private readonly defaultMode: TranscriptViewMode = DEFAULT_TRANSCRIPT_VIEW_MODE,
    private readonly locked?: ObservableSnapshot<boolean>,
  ) {
    this.mode = createSnapshotStore(defaultMode)
    this.unsubscribe = host.subscribe(() => { this.adopt() })
    this.unsubscribeLock = locked?.subscribe(() => { this.adopt() })
    this.adopt()
  }

  /** Release the accepted-value subscription. */
  dispose(): void {
    this.unsubscribe()
    this.unsubscribeLock?.()
  }

  /**
   * Publish and persist one explicit user choice.
   * A member lock leaves the live value and the document unchanged.
   * @param mode - Compact, Standard, Detailed, or Verbose work details.
   */
  setMode(mode: TranscriptViewMode): void {
    if (this.forced() || this.mode.getSnapshot() === mode) return
    this.mode.set(mode)
    void this.host.set(TRANSCRIPT_VIEW_FIELD, mode)
  }

  /**
   * Publish and persist collapse timing without changing the work-details mode.
   * A member lock leaves the live value and the document unchanged.
   * @param timing - immediate completion folding or deferred folding at the next input.
   */
  setCollapseTiming(timing: CollapseTiming): void {
    if (this.forced() || this.collapseTiming.getSnapshot() === timing) return
    this.collapseTiming.set(timing)
    void this.host.set(COLLAPSE_TIMING_FIELD, timing)
  }

  /**
   * Publish and persist which Assistant replies stay visible in a folded Turn.
   * A member lock leaves the live value and the document unchanged.
   * @param replies - every reply, or only the final answer.
   */
  setFoldedReplies(replies: FoldedReplies): void {
    if (this.forced() || this.foldedReplies.getSnapshot() === replies) return
    this.foldedReplies.set(replies)
    void this.host.set(FOLDED_REPLIES_FIELD, replies)
  }

  /** True while this tenant's General settings are locked. */
  private forced(): boolean {
    return this.locked?.getSnapshot() === true
  }

  /** Adopt the latest accepted Host section without writing it back. */
  private adopt(): void {
    if (this.forced()) {
      this.publish('compact', DEFAULT_COLLAPSE_TIMING, DEFAULT_FOLDED_REPLIES)
      return
    }
    const section = this.host.getSnapshot().value
    if (section === undefined) return
    const saved = section.transcriptView
    const mode = saved === LEGACY_TRANSCRIPT_VIEW_MODE || saved === LEGACY_EXPANDED_TRANSCRIPT_VIEW_MODE
      ? 'detailed' : saved ?? this.defaultMode
    const timing = section.collapseTiming ?? DEFAULT_COLLAPSE_TIMING
    const replies = section.foldedReplies ?? DEFAULT_FOLDED_REPLIES
    this.publish(mode, timing, replies)
  }

  /**
   * Publish the three live values when any of them differs.
   * @param mode - work-details mode.
   * @param timing - collapse timing.
   * @param replies - folded replies.
   */
  private publish(mode: TranscriptViewMode, timing: CollapseTiming, replies: FoldedReplies): void {
    if (this.mode.getSnapshot() !== mode) this.mode.set(mode)
    if (this.collapseTiming.getSnapshot() !== timing) this.collapseTiming.set(timing)
    if (this.foldedReplies.getSnapshot() !== replies) this.foldedReplies.set(replies)
  }
}
