/**
 * Composer tool placeholder: a focused composer tool can replace the ordinary
 * draft hint with mode-specific copy (for example Image2's next-image prompt)
 * without the InputBar importing that tool.
 */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Registry face composer tool plugins reach through `ctx.conversation.toolPlaceholder`. */
export interface ComposerToolPlaceholder {
  /**
   * Publish or clear this session's tool-owned composer placeholder.
   * @param sessionId - the session whose draft hint is affected.
   * @param text - localized placeholder, or null to restore the ordinary hint.
   */
  set(sessionId: SessionId, text: string | null): void
  /**
   * The store InputBar subscribes to for one session.
   * @param sessionId - the session to observe.
   */
  storeFor(sessionId: SessionId): SnapshotStore<string | null>
  /**
   * Drop one session's store.
   * @param sessionId - the session being torn down.
   */
  forget(sessionId: SessionId): void
}

/** Per-session composer tool placeholder registry (one instance per plugin fiber). */
export class ComposerToolPlaceholderRegistry implements ComposerToolPlaceholder {
  private readonly stores = new Map<SessionId, SnapshotStore<string | null>>()

  /** @inheritdoc */
  set(sessionId: SessionId, text: string | null): void {
    const store = this.storeFor(sessionId)
    if (store.getSnapshot() === text) return
    store.set(text)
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
  forget(sessionId: SessionId): void {
    this.stores.delete(sessionId)
  }
}
