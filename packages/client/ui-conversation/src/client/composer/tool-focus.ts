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

import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { sessionSnapshotStore } from './session-store.ts'

/** Options an entry passes when it takes composer tool focus. */
export interface ComposerToolFocusOptions {
  /**
   * The focused tool submits through its own path, not an LLM turn, so the
   * model + reasoning seats do not apply while it is held. Defaults to false.
   */
  readonly hidesModelSeat?: boolean
  /** Require the focused entry to claim Send even when it uses the model seat. */
  readonly requiresSubmitInterceptor?: boolean
  /** Give slash-prefixed draft text to the focused tool as ordinary content. */
  readonly literalInput?: true
  /** Registered tool feature the composer attaches to prompts sent while this entry holds focus. */
  readonly promptToolFeature?: string
}

/** Registry face composer tool plugins reach through `ctx.conversation.toolFocus`. */
export interface ComposerToolFocus {
  /**
   * Take or release this session's composer tool focus.
   * @param sessionId - the session whose composer tool row is affected.
   * @param id - the requesting entry's `conversation.input.left` id, or null to release.
   * @param options - focus-time declarations; omitted declarations and null focus clear previous values.
   */
  set(sessionId: SessionId, id: string | null, options?: ComposerToolFocusOptions): void
  /**
   * Release every session still focused on an entry whose input slot is withdrawn.
   * Other entries' focus and previously captured Send selections remain unchanged.
   * @param id - the withdrawing entry's `conversation.input.left` id.
   */
  release(id: string): void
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
   * Whether Send must be claimed by a focused-entry interceptor.
   * @param sessionId - The session submitting its prompt.
   * @returns A session-scoped flag.
   */
  submitInterceptorRequiredFor(sessionId: SessionId): SnapshotStore<boolean>
  /**
   * Read whether the focused entry interprets all input as ordinary text.
   * @param sessionId - The session submitting its draft.
   * @returns Whether to skip command adjudication for this send.
   */
  literalInputFor(sessionId: SessionId): boolean
  /**
   * Read the focused entry's prompt-local tool selection for a Send attempt.
   * @param sessionId - the session submitting its prompt.
   * @returns the feature to capture, or undefined for ordinary tools.
   */
  promptToolFeatureFor(sessionId: SessionId): string | undefined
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
  private readonly submitInterceptorRequired = new Map<SessionId, SnapshotStore<boolean>>()
  private readonly literalInputs = new Set<SessionId>()
  private readonly promptToolFeatures = new Map<SessionId, string>()

  /** @inheritdoc */
  set(sessionId: SessionId, id: string | null, options?: ComposerToolFocusOptions): void {
    if (id === null || options?.promptToolFeature === undefined) this.promptToolFeatures.delete(sessionId)
    else this.promptToolFeatures.set(sessionId, options.promptToolFeature)
    if (id !== null && options?.literalInput === true) this.literalInputs.add(sessionId)
    else this.literalInputs.delete(sessionId)
    const hidden = id !== null && options?.hidesModelSeat === true
    const required = id !== null && (hidden || options?.requiresSubmitInterceptor === true || options?.literalInput === true)
    const requiredStore = this.submitInterceptorRequiredFor(sessionId)
    if (requiredStore.getSnapshot() !== required) requiredStore.set(required)
    const seatStore = this.modelSeatHiddenFor(sessionId)
    if (seatStore.getSnapshot() !== hidden) seatStore.set(hidden)
    const store = this.storeFor(sessionId)
    if (store.getSnapshot() === id) return
    store.set(id)
  }

  /** @inheritdoc */
  release(id: string): void {
    for (const [sessionId, store] of this.stores) {
      if (store.getSnapshot() === id) this.set(sessionId, null)
    }
  }

  /** @inheritdoc */
  storeFor(sessionId: SessionId): SnapshotStore<string | null> {
    return sessionSnapshotStore(this.stores, sessionId, null)
  }

  /** @inheritdoc */
  modelSeatHiddenFor(sessionId: SessionId): SnapshotStore<boolean> {
    return sessionSnapshotStore(this.modelSeatHidden, sessionId, false)
  }

  /** @inheritdoc */
  submitInterceptorRequiredFor(sessionId: SessionId): SnapshotStore<boolean> {
    return sessionSnapshotStore(this.submitInterceptorRequired, sessionId, false)
  }

  /** @inheritdoc */
  literalInputFor(sessionId: SessionId): boolean {
    return this.literalInputs.has(sessionId)
  }

  /** @inheritdoc */
  promptToolFeatureFor(sessionId: SessionId): string | undefined {
    return this.promptToolFeatures.get(sessionId)
  }

  /** @inheritdoc */
  forget(sessionId: SessionId): void {
    this.stores.delete(sessionId)
    this.modelSeatHidden.delete(sessionId)
    this.submitInterceptorRequired.delete(sessionId)
    this.literalInputs.delete(sessionId)
    this.promptToolFeatures.delete(sessionId)
  }
}
