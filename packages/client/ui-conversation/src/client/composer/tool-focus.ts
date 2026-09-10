/**
 * Composer tool focus: which composer tool plugin currently owns the input.
 *
 * The tool row shows one chip per registered `conversation.input.left` entry
 * until a plugin takes focus; from then on the row shows that entry alone,
 * so a mode's own controls have the width they need. At most one entry holds
 * focus per session. The composer cannot import the plugins that would know
 * — the dependency runs plugin -> ui-conversation, never back — so an entry
 * pushes its own id here and InputBar reads its session's store.
 *
 * A focused entry may also declare that it drives its own generation without
 * an LLM turn (Image2's direct-vendor path); the composer then hides the
 * model + reasoning seats, which that turn would not consult. The fact rides
 * the same `set` call as focus so seat visibility is a pure function of the
 * current focus and clears atomically when focus is released.
 */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Options an entry passes when it takes composer tool focus. */
export interface ComposerToolFocusOptions {
  /**
   * The focused tool submits through its own path, not an LLM turn, so the
   * model + reasoning seats do not apply while it is held. Defaults to false.
   */
  readonly hidesModelSeat?: boolean
}

/** Registry face composer tool plugins reach through `ctx.conversation.toolFocus`. */
export interface ComposerToolFocus {
  /**
   * Take or release this session's composer tool focus.
   * @param sessionId - the session whose composer tool row is affected.
   * @param id - the requesting entry's `conversation.input.left` id, or null to release.
   * @param options - focus-time declarations; `hidesModelSeat` is reset whenever `id` is null.
   */
  set(sessionId: SessionId, id: string | null, options?: ComposerToolFocusOptions): void
  /**
   * The store InputBar subscribes to for one session.
   * @param sessionId - the session to observe.
   */
  storeFor(sessionId: SessionId): SnapshotStore<string | null>
  /**
   * Whether the focused entry has asked the composer to hide the model +
   * reasoning seats. Always false while no entry holds focus.
   * @param sessionId - the session to observe.
   */
  modelSeatHiddenFor(sessionId: SessionId): SnapshotStore<boolean>
  /**
   * Drop one session's stores.
   * @param sessionId - the session being torn down.
   */
  forget(sessionId: SessionId): void
}

/** Per-session composer tool focus registry (one instance per plugin fiber). */
export class ComposerToolFocusRegistry implements ComposerToolFocus {
  private readonly stores = new Map<SessionId, SnapshotStore<string | null>>()
  private readonly modelSeatHidden = new Map<SessionId, SnapshotStore<boolean>>()

  /** @inheritdoc */
  set(sessionId: SessionId, id: string | null, options?: ComposerToolFocusOptions): void {
    const hidden = id !== null && options?.hidesModelSeat === true
    const seatStore = this.modelSeatHiddenFor(sessionId)
    if (seatStore.getSnapshot() !== hidden) seatStore.set(hidden)
    const store = this.storeFor(sessionId)
    if (store.getSnapshot() === id) return
    store.set(id)
  }

  /** @inheritdoc */
  storeFor(sessionId: SessionId): SnapshotStore<string | null> {
    const existing = this.stores.get(sessionId)
    if (existing !== undefined) return existing
    const created = createSnapshotStore<string | null>(null)
    this.stores.set(sessionId, created)
    return created
  }

  /** @inheritdoc */
  modelSeatHiddenFor(sessionId: SessionId): SnapshotStore<boolean> {
    const existing = this.modelSeatHidden.get(sessionId)
    if (existing !== undefined) return existing
    const created = createSnapshotStore<boolean>(false)
    this.modelSeatHidden.set(sessionId, created)
    return created
  }

  /** @inheritdoc */
  forget(sessionId: SessionId): void {
    this.stores.delete(sessionId)
    this.modelSeatHidden.delete(sessionId)
  }
}
