/**
 * Composer send hold: a focused tool can keep Send disabled, with a reason
 * the InputBar shows, without the bar importing that tool.
 */

import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { sessionSnapshotStore } from './session-store.ts'

/** Registry face composer tool plugins reach through `ctx.conversation.sendHold`. */
export interface ComposerSendHold {
  /**
   * Publish or clear this session's reason for holding Send.
   * @param sessionId - the session whose Send button is affected.
   * @param text - localized reason, or null when Send may proceed.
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

/** Per-session Send hold registry (one instance per plugin fiber). */
export class ComposerSendHoldRegistry implements ComposerSendHold {
  private readonly stores = new Map<SessionId, SnapshotStore<string | null>>()

  /** @inheritdoc */
  set(sessionId: SessionId, text: string | null): void {
    const store = this.storeFor(sessionId)
    if (store.getSnapshot() === text) return
    store.set(text)
  }

  /** @inheritdoc */
  storeFor(sessionId: SessionId): SnapshotStore<string | null> {
    return sessionSnapshotStore(this.stores, sessionId, null)
  }

  /** @inheritdoc */
  forget(sessionId: SessionId): void {
    this.stores.delete(sessionId)
  }
}
