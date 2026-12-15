/**
 * File-intake claims: a plugin can take a dropped, pasted, or picked batch
 * before the composer uploads it or turns it into a path reference.
 */

import type { SessionId } from '@deepseek-ai/dsh-session/types'

/**
 * Inspect one session's file batch. Return true to own every file in it.
 * Return false to leave the batch for a later claim and then the composer.
 */
export type ComposerFileIntakeClaim = (sessionId: SessionId, files: readonly File[]) => boolean

/** Registry face plugins reach through `ctx.conversation.registerFileIntakeClaim`. */
export interface FileIntakeClaimRegistry {
  /**
   * Register one claim. Newer claims run first.
   * @param claim - predicate for one session's files, in source order.
   * @returns disposer that drops this claim.
   */
  register(claim: ComposerFileIntakeClaim): () => void
  /**
   * Offer the batch until one claim owns it.
   * @param sessionId - session that received the batch.
   * @param files - browser files in source order.
   * @returns true when a claim owns the batch.
   */
  claim(sessionId: SessionId, files: readonly File[]): boolean
}

/** Root-scoped registry of composer file-intake claims. */
export class ComposerFileIntakeClaimRegistry implements FileIntakeClaimRegistry {
  private readonly claims: ComposerFileIntakeClaim[] = []

  /** @inheritdoc */
  register(claim: ComposerFileIntakeClaim): () => void {
    this.claims.unshift(claim)
    return () => {
      const index = this.claims.indexOf(claim)
      if (index !== -1) this.claims.splice(index, 1)
    }
  }

  /** @inheritdoc */
  claim(sessionId: SessionId, files: readonly File[]): boolean {
    for (const take of this.claims) {
      if (take(sessionId, files)) return true
    }
    return false
  }
}
