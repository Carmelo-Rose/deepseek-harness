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
 *
 * The focused id and its declarations are written to localStorage so a reload
 * of the page restores the mode. The record is not a session-log event.
 */

import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { sessionSnapshotStore } from './session-store.ts'

/**
 * localStorage prefix for one session's composer tool focus.
 * The key is `${prefix}.${sessionId}`. ui-workspace reads the same string
 * and does not import this package at runtime.
 */
export const TOOL_FOCUS_STORAGE_PREFIX = 'dsh.conversation.toolFocus.v1'

/** Options an entry passes when it takes composer tool focus. */
export interface ComposerToolFocusOptions {
  /**
   * The focused tool submits through its own path, not an LLM turn, so the
   * model + reasoning seats do not apply while it is held. Defaults to false.
   */
  readonly hidesModelSeat?: boolean
  /** Require the focused entry to claim Send even when it uses the model seat. */
  readonly requiresSubmitInterceptor?: boolean
  /** Registered tool feature the composer attaches to prompts sent while this entry holds focus. */
  readonly promptToolFeature?: string
  /**
   * Send stays disabled until the composer has an attachment.
   * The string is the tooltip and the accessible name of that disabled Send button.
   */
  readonly attachmentHint?: string
}

/** Saved focus record for one session. */
interface StoredToolFocus {
  readonly id: string
  readonly hidesModelSeat: boolean
  readonly requiresSubmitInterceptor: boolean
  readonly promptToolFeature?: string
  readonly attachmentHint: string | null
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
   * Read the focused entry's prompt-local tool selection for a Send attempt.
   * @param sessionId - the session submitting its prompt.
   * @returns the feature to capture, or undefined for ordinary tools.
   */
  promptToolFeatureFor(sessionId: SessionId): string | undefined
  /**
   * Hint that holds Send until an attachment is present, or null when Send is not held.
   * @param sessionId - the session whose composer is sending.
   * @returns the session-scoped hint. A non-empty string is the tooltip.
   */
  attachmentHoldFor(sessionId: SessionId): SnapshotStore<string | null>
  /**
   * Drop one session's in-memory stores. The saved focus record stays, so a new
   * registry can restore it; this registry does not load that record again.
   * @param sessionId - the session being torn down.
   */
  forget(sessionId: SessionId): void
}

/** Per-session composer tool focus registry (one instance per plugin fiber). */
export class ComposerToolFocusRegistry implements ComposerToolFocus {
  private readonly stores = new Map<SessionId, SnapshotStore<string | null>>()
  private readonly modelSeatHidden = new Map<SessionId, SnapshotStore<boolean>>()
  private readonly submitInterceptorRequired = new Map<SessionId, SnapshotStore<boolean>>()
  private readonly attachmentHold = new Map<SessionId, SnapshotStore<string | null>>()
  private readonly promptToolFeatures = new Map<SessionId, string>()
  /** Sessions whose saved record was already applied, or that were forgotten in this registry. */
  private readonly hydrated = new Set<SessionId>()

  /** @inheritdoc */
  set(sessionId: SessionId, id: string | null, options?: ComposerToolFocusOptions): void {
    this.hydrated.add(sessionId)
    if (id === null || options?.promptToolFeature === undefined) this.promptToolFeatures.delete(sessionId)
    else this.promptToolFeatures.set(sessionId, options.promptToolFeature)
    const hint = id !== null && typeof options?.attachmentHint === 'string' && options.attachmentHint !== ''
      ? options.attachmentHint
      : null
    const hold = this.attachmentHoldFor(sessionId)
    if (hold.getSnapshot() !== hint) hold.set(hint)
    const hidden = id !== null && options?.hidesModelSeat === true
    const required = id !== null && (hidden || options?.requiresSubmitInterceptor === true)
    const requiredStore = this.submitInterceptorRequiredFor(sessionId)
    if (requiredStore.getSnapshot() !== required) requiredStore.set(required)
    const seatStore = this.modelSeatHiddenFor(sessionId)
    if (seatStore.getSnapshot() !== hidden) seatStore.set(hidden)
    const store = this.storeFor(sessionId)
    if (store.getSnapshot() !== id) store.set(id)
    this.persist(sessionId)
  }

  /** @inheritdoc */
  release(id: string): void {
    for (const [sessionId, store] of this.stores) {
      if (store.getSnapshot() === id) this.set(sessionId, null)
    }
  }

  /** @inheritdoc */
  storeFor(sessionId: SessionId): SnapshotStore<string | null> {
    this.hydrate(sessionId)
    return sessionSnapshotStore(this.stores, sessionId, null)
  }

  /** @inheritdoc */
  modelSeatHiddenFor(sessionId: SessionId): SnapshotStore<boolean> {
    this.hydrate(sessionId)
    return sessionSnapshotStore(this.modelSeatHidden, sessionId, false)
  }

  /** @inheritdoc */
  submitInterceptorRequiredFor(sessionId: SessionId): SnapshotStore<boolean> {
    this.hydrate(sessionId)
    return sessionSnapshotStore(this.submitInterceptorRequired, sessionId, false)
  }

  /** @inheritdoc */
  promptToolFeatureFor(sessionId: SessionId): string | undefined {
    this.hydrate(sessionId)
    return this.promptToolFeatures.get(sessionId)
  }

  /** @inheritdoc */
  attachmentHoldFor(sessionId: SessionId): SnapshotStore<string | null> {
    this.hydrate(sessionId)
    return sessionSnapshotStore(this.attachmentHold, sessionId, null)
  }

  /** @inheritdoc */
  forget(sessionId: SessionId): void {
    this.hydrated.add(sessionId)
    this.stores.delete(sessionId)
    this.modelSeatHidden.delete(sessionId)
    this.submitInterceptorRequired.delete(sessionId)
    this.attachmentHold.delete(sessionId)
    this.promptToolFeatures.delete(sessionId)
  }

  /** Apply the saved record once, before this registry's first read of the session. */
  private hydrate(sessionId: SessionId): void {
    if (this.hydrated.has(sessionId)) return
    this.hydrated.add(sessionId)
    const record = readStoredFocus(sessionId)
    if (record === undefined) return
    if (record.promptToolFeature !== undefined) this.promptToolFeatures.set(sessionId, record.promptToolFeature)
    if (record.attachmentHint !== null) sessionSnapshotStore(this.attachmentHold, sessionId, null).set(record.attachmentHint)
    if (record.hidesModelSeat) sessionSnapshotStore(this.modelSeatHidden, sessionId, false).set(true)
    if (record.requiresSubmitInterceptor) sessionSnapshotStore(this.submitInterceptorRequired, sessionId, false).set(true)
    sessionSnapshotStore(this.stores, sessionId, null).set(record.id)
  }

  /** Write the current focus, or remove it when the session has none. */
  private persist(sessionId: SessionId): void {
    if (typeof localStorage === 'undefined') return
    const id = this.stores.get(sessionId)?.getSnapshot() ?? null
    try {
      if (id === null) {
        localStorage.removeItem(toolFocusStorageKey(sessionId))
        return
      }
      const feature = this.promptToolFeatures.get(sessionId)
      const record: StoredToolFocus = {
        id,
        hidesModelSeat: this.modelSeatHidden.get(sessionId)?.getSnapshot() === true,
        requiresSubmitInterceptor: this.submitInterceptorRequired.get(sessionId)?.getSnapshot() === true,
        ...(feature === undefined ? {} : { promptToolFeature: feature }),
        attachmentHint: this.attachmentHold.get(sessionId)?.getSnapshot() ?? null,
      }
      localStorage.setItem(toolFocusStorageKey(sessionId), JSON.stringify(record))
    } catch (error: unknown) {
      // Quota and private-mode failures leave the in-memory focus in place.
      void error
    }
  }
}

/**
 * Storage key for one session's composer tool focus.
 * @param sessionId - the session the record belongs to.
 * @returns the localStorage key.
 */
export function toolFocusStorageKey(sessionId: string): string {
  return `${TOOL_FOCUS_STORAGE_PREFIX}.${sessionId}`
}

/** Read a saved focus record, or undefined when storage has nothing usable. */
function readStoredFocus(sessionId: SessionId): StoredToolFocus | undefined {
  if (typeof localStorage === 'undefined') return undefined
  try {
    const raw = localStorage.getItem(toolFocusStorageKey(sessionId))
    if (raw === null) return undefined
    return storedFocus(JSON.parse(raw))
  } catch (error: unknown) {
    // Malformed JSON or unavailable storage leaves the session unfocused.
    void error
    return undefined
  }
}

/** Narrow a parsed JSON value to a focus record. */
function storedFocus(value: unknown): StoredToolFocus | undefined {
  if (typeof value !== 'object' || value === null || !('id' in value)) return undefined
  if (typeof value.id !== 'string' || value.id === '') return undefined
  const feature = 'promptToolFeature' in value && typeof value.promptToolFeature === 'string'
    ? value.promptToolFeature
    : undefined
  const hint = 'attachmentHint' in value && typeof value.attachmentHint === 'string' && value.attachmentHint !== ''
    ? value.attachmentHint
    : null
  return {
    id: value.id,
    hidesModelSeat: 'hidesModelSeat' in value && value.hidesModelSeat === true,
    requiresSubmitInterceptor: 'requiresSubmitInterceptor' in value && value.requiresSubmitInterceptor === true,
    ...(feature === undefined ? {} : { promptToolFeature: feature }),
    attachmentHint: hint,
  }
}
