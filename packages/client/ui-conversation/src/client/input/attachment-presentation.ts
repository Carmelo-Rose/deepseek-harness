/**
 * Per-session composer attachment presentation. Image2 writes `structured`
 * or a capped rail; video generation writes `leading`. The attachment entry
 * reads the same session store. The composer does not import those plugins.
 */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Default rail, Image2's labeled dual-slot presenter, or video's leading add tile. */
export type ComposerAttachmentKind = 'rail' | 'structured' | 'leading'

/** Owner-visible presentation the attachment chain selectors match on. */
export interface ComposerAttachmentPresentation {
  readonly kind: ComposerAttachmentKind
  /**
   * Intake cap when tighter than the host `imageLimits` count. Structured
   * presenters ignore this and use two slots.
   */
  readonly maxImages?: number
  /** A text-only draft cannot start this operation. */
  readonly requiresImage?: boolean
}

/** Default rail using the host image-limit projection. */
export const DEFAULT_ATTACHMENT_PRESENTATION: ComposerAttachmentPresentation = Object.freeze({
  kind: 'rail',
})

/** Registry face other plugins reach through `ctx.conversation.attachmentPresentation`. */
export interface AttachmentPresentationRegistry {
  /**
   * Replace this session's presentation. Equal values notify nobody.
   * @param sessionId - the session whose composer attachment hole is affected.
   * @param presentation - next presentation, or the default rail when omitted.
   */
  set(sessionId: SessionId, presentation: ComposerAttachmentPresentation): void
  /**
   * The store InputBar subscribes to for one session.
   * @param sessionId - the session to observe.
   */
  storeFor(sessionId: SessionId): SnapshotStore<ComposerAttachmentPresentation>
  /**
   * Drop one session's store.
   * @param sessionId - the session being torn down.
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
    if (current.kind === presentation.kind && current.maxImages === presentation.maxImages
      && current.requiresImage === presentation.requiresImage) return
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
