/**
 * Session-scoped composer submit interceptors: Image2 (and future modes)
 * can swallow Send without replacing the InputBar or the agent loop.
 */

import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SubmitOutcome } from '../contract/input.ts'
import type { DraftAttachmentId } from '../contract/input.ts'
import type { InputSubmitMode } from '../contract/composer-submission.ts'

/**
 * One reference occurrence of the attempt, in document order. Offsets index
 * `ComposerSubmitRequest.draftText`, so an interceptor that wants a different
 * compilation than the default one can splice over exactly the spans the
 * chips occupied instead of re-parsing the sent text.
 */
export interface ComposerSubmitReference {
  /** Owning trigger source name. */
  readonly source: string
  /** Owner-scoped reference id. */
  readonly ref: string
  /** Offset into `draftText`. */
  readonly offset: number
  /** Length in `draftText`; the occurrence occupies exactly [offset, offset+length). */
  readonly length: number
  /** What the owner's codec serialized this occurrence to, already spliced into `text`. */
  readonly serializedText: string
}

/** Composer-tool routing captured synchronously when Send starts. */
export interface ComposerSubmitFocus {
  /** Focused composer entry, or null for ordinary chat. */
  readonly id: string | null
  /** Whether the focused entry requires an interceptor to handle Send. */
  readonly direct: boolean
  /** Skip command adjudication and give the focused tool slash-prefixed text. */
  readonly literal?: true
}

/** One Send attempt the default sink is about to deliver. */
export interface ComposerSubmitRequest {
  /** Send-time focus; production always supplies it. Omission retains legacy caller routing. */
  readonly composerFocus?: ComposerSubmitFocus
  readonly sessionId: SessionId
  /** The text the agent path would send: every chip already serialized. */
  readonly text: string
  /**
   * The composer's own clipboard projection, chips still in their
   * `clipboardText` form. `references` offsets index this string.
   */
  readonly draftText: string
  /** Reference occurrences in document order; empty for a chip-free draft. */
  readonly references: readonly ComposerSubmitReference[]
  /** Ordered draft attachments admitted with this send. */
  readonly attachmentIds: readonly DraftAttachmentId[]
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
      if (this.bySession.get(request.sessionId)?.includes(interceptor) !== true) continue
      const handled = await interceptor(request)
      if (handled !== null) return handled
    }
    return null
  }
}
