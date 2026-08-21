/**
 * Session-scoped composer submit interceptors: Image2 (and future modes)
 * can swallow Send without replacing the InputBar or the agent loop.
 */

import type { SessionId } from '@deepseek-ai/dsh-client-runtime/client'
import type { SubmitOutcome } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { DraftAttachmentId } from './contract.ts'
import type { InputSubmitMode } from '../contract/composer-submission.ts'

/** One Send attempt the default sink is about to deliver. */
export interface ComposerSubmitRequest {
  readonly sessionId: SessionId
  readonly text: string
  readonly imageIds: readonly DraftAttachmentId[]
  readonly mode: InputSubmitMode
  readonly signal: AbortSignal
}

/**
 * Return a settled outcome to skip the agent prompt path, or `null` to
 * leave this attempt to later interceptors and the default sink.
 */
export type ComposerSubmitInterceptor = (request: ComposerSubmitRequest) => Promise<SubmitOutcome | null>

/** Registry face other plugins reach through `ctx.conversation.registerSubmitInterceptor`. */
export interface SubmitInterceptorRegistry {
  /**
   * Register one interceptor for a session. Later registrations run first.
   * @param sessionId - session whose Send this interceptor may claim.
   * @param interceptor - handler; `null` means not this mode.
   * @returns disposer that drops this interceptor.
   */
  register(sessionId: SessionId, interceptor: ComposerSubmitInterceptor): () => void
  /**
   * Run interceptors until one claims the attempt.
   * @param request - the pending Send.
   * @returns the claimed outcome, or `null` when every interceptor declined.
   */
  dispatch(request: ComposerSubmitRequest): Promise<SubmitOutcome | null>
}

/** Per-session interceptor list (newest first). */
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
