/** Client contribution for submitting and reading Baoluo video remake requests. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { definitionFor } from './definition.ts'
import { en, zh } from './locales.ts'
import { RemakeDelivery, RemakeStatus } from './RemakeCards.tsx'
import { RemakeEntry, type RemakeEntryActions } from './RemakeEntry.tsx'
import { canSubmitRemake, submitRemake } from './submit.ts'

/** Browser services supplying composers and durable conversation nodes. */
export const inject = ['locale', 'slots', 'sessions', 'uiConversation']

/** Register replay and show the submit shortcut only to an eligible gateway account.
 * @param ctx - scoped Client services.
 */
export function apply(ctx: Context): void {
  const locale = 'videoRemake'
  const t = ctx.locale.bind(locale)
  ctx.effect(() => ctx.locale.register(locale, { en, zh }), 'video-remake: locale')
  ctx.effect(() => ctx.uiConversation.events.register(definitionFor('video-remake-status')), 'video-remake: status node')
  ctx.effect(() => ctx.uiConversation.events.register(definitionFor('video-remake-delivery')), 'video-remake: delivery node')
  ctx.slots.inject('conversation.chat.node', function* () {
    yield ctx.slots.register({ name: 'conversation.chat.node', key: 'video-remake-status', locale }, RemakeStatus)
    yield ctx.slots.register({ name: 'conversation.chat.node', key: 'video-remake-delivery', locale }, RemakeDelivery)
  })
  ctx.slots.inject('conversation.input.left', () => {
    const controller = new AbortController()
    let unregister: (() => void) | undefined
    void canSubmitRemake(controller.signal).then(enabled => {
      if (!enabled || controller.signal.aborted) return
      unregister = ctx.slots.register({
        name: 'conversation.input.left', id: 'video-remake', order: 46, locale,
        label: () => t('title'),
        inject: (sessionId: SessionId): RemakeEntryActions => ({
          submit: async (submission, signal) => {
            const binding = ctx.sessions.binding(sessionId)
            if (binding === undefined) return 'unavailable'
            await submitRemake(sessionId, submission, signal)
            binding.session.engage()
            return 'submitted'
          },
        }),
      }, RemakeEntry)
    }).catch(error => { if (!controller.signal.aborted) ctx.logger.warn(`video-remake access unavailable: ${String(error)}`) })
    return () => { controller.abort(); unregister?.() }
  })
}
