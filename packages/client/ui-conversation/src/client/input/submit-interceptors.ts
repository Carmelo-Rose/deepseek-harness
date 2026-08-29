/**
 * Session-scoped composer submit interceptors: Image2 (and future modes)
 * can swallow Send without replacing the InputBar or the agent loop.
 */

import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { DraftAttachmentId, SubmitOutcome } from '../contract/input.ts'
import type { InputSubmitMode } from '../contract/composer-submission.ts'

/** One Send attempt the default sink is about to deliver. */
export interface ComposerSubmitRequest {
  readonly sessionId: SessionId
  readonly text: string
  readonly imageIds: readonly DraftAttachmentId[]
  readonly mode: InputSubmitMode
  readonly signal: AbortSignal
}

/** Return a settled outcome to swallow Send, or `null` to fall through. */
export type ComposerSubmitInterceptor = (request: ComposerSubmitRequest) => Promise<SubmitOutcome | null>

/** Registry face other plugins reach through `ctx.conversation.registerSubmitInterceptor`. */
export interface SubmitInterceptorRegistry {
  /**
   * Install one interceptor at the front of this session's chain.
   * @param sessionId - session whose Send to intercept.
   * @param interceptor - handler; first non-null outcome wins.
   * @returns disposer that removes this interceptor.
   */
  register(sessionId: SessionId, interceptor: ComposerSubmitInterceptor): () => void
  /**
   * Run interceptors until one handles the request.
   * @param request - the Send attempt about to reach the default sink.
   * @returns the interceptor outcome, or `null` when none handled it.
   */
  dispatch(request: ComposerSubmitRequest): Promise<SubmitOutcome | null>
}

/** Per-session interceptor chain (newest registration runs first). */
export class ComposerSubmitInterceptorRegistry implements SubmitInterceptorRegistry {
  private readonly bySession = new Map<SessionId, ComposerSubmitInterceptor[]>()

  /** @inheritdoc */
  register(sessionId: SessionId, interceptor: ComposerSubmitInterceptor): () => void {
    const existing = this.bySession.get(sessionId) ?? []
    this.bySession.set(sessionId, [interceptor, ...existing])
    return () => {
      const current = this.bySession.get(sessionId)
      if (current === undefined) return
      const next = current.filter(candidate => candidate !== interceptor)
      if (next.length === 0) this.bySession.delete(sessionId)
      else this.bySession.set(sessionId, next)
    }
  }

  /** @inheritdoc */
  async dispatch(request: ComposerSubmitRequest): Promise<SubmitOutcome | null> {
    const interceptors = this.bySession.get(request.sessionId)
    if (interceptors === undefined) return null
    for (const interceptor of interceptors) {
      const handled = await interceptor(request)
      if (handled !== null) return handled
    }
    return null
  }
}
