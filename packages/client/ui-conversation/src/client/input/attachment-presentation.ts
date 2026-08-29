/**
 * Per-session composer attachment presentation: Image2 structured dual
 * slots versus the default rail. The composer cannot import Image2, so
 * that plugin writes here and InputBar reads the same session store.
 */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Default rail, or Image2's labeled dual-slot presenter. */
export type ComposerAttachmentKind = 'rail' | 'structured'

/** Owner-visible presentation the attachment chain selectors match on. */
export interface ComposerAttachmentPresentation {
  readonly kind: ComposerAttachmentKind
  /**
   * Intake cap when tighter than the host `imageLimits` count. Structured
   * presenters ignore this and use two slots.
   */
  readonly maxImages?: number
}

/** Default rail using the host image-limit projection. */
export const DEFAULT_ATTACHMENT_PRESENTATION: ComposerAttachmentPresentation = Object.freeze({
  kind: 'rail',
})

/** Registry face other plugins reach through `ctx.conversation.attachmentPresentation`. */
export interface AttachmentPresentationRegistry {
  /**
   * Replace one session's presentation. Same kind and cap is a no-op.
   * @param sessionId - session whose composer rail to restyle.
   * @param presentation - next rail or structured presenter.
   */
  set(sessionId: SessionId, presentation: ComposerAttachmentPresentation): void
  /**
   * Identity-stable observable for one session (created on first read).
   * @param sessionId - session whose presentation to observe.
   * @returns the session's presentation store.
   */
  storeFor(sessionId: SessionId): SnapshotStore<ComposerAttachmentPresentation>
  /**
   * Drop one session's store after its scope ends.
   * @param sessionId - session whose presentation to forget.
   */
  forget(sessionId: SessionId): void
}

/** Per-session attachment-presentation registry. */
export class ComposerAttachmentPresentationRegistry implements AttachmentPresentationRegistry {
  private readonly stores = new Map<SessionId, SnapshotStore<ComposerAttachmentPresentation>>()

  /** @inheritdoc */
  set(sessionId: SessionId, presentation: ComposerAttachmentPresentation): void {
    const store = this.storeFor(sessionId)
    const current = store.getSnapshot()
    if (current.kind === presentation.kind && current.maxImages === presentation.maxImages) return
    store.set(presentation)
  }

  /** @inheritdoc */
  storeFor(sessionId: SessionId): SnapshotStore<ComposerAttachmentPresentation> {
    const existing = this.stores.get(sessionId)
    if (existing !== undefined) return existing
    const created = createSnapshotStore<ComposerAttachmentPresentation>(DEFAULT_ATTACHMENT_PRESENTATION)
    this.stores.set(sessionId, created)
    return created
  }

  /** @inheritdoc */
  forget(sessionId: SessionId): void {
    this.stores.delete(sessionId)
  }
}
