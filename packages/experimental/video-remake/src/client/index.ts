/** Client contribution for submitting and reading Baoluo video remake requests. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-generate-video/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import { definitionFor } from './definition.ts'
import { en, zh } from './locales.ts'
import { OperatorCard } from './OperatorCard.tsx'
import { operatorDefinition } from './operator-definition.ts'
import { en as operatorEn, zh as operatorZh } from './operator-locales.ts'
import { RemakeDelivery, RemakeStatus } from './RemakeCards.tsx'
import { RemakeAttachments, RemakeEntry, VideoRemakeMenu } from './RemakeEntry.tsx'
import { createRemakeDraft, remakeTool } from './draft.ts'
import { canSubmitRemake } from './submit.ts'

/** Browser services supplying composers and durable conversation nodes. */
export const inject = ['locale', 'slots', 'sessions', 'uiConversation', 'conversation', 'uiWorkspace']

/** Register replay and show the submit shortcut only to an eligible gateway account.
 * @param ctx - scoped Client services.
 */
export function apply(ctx: Context): void {
  const locale = 'videoRemake'
  const t = ctx.locale.bind(locale)
  ctx.effect(() => ctx.locale.register(locale, { en, zh }), 'video-remake: locale')
  ctx.effect(() => ctx.locale.register('videoRemakeOperator', { en: operatorEn, zh: operatorZh }), 'video-remake: operator locale')
  ctx.effect(() => ctx.uiConversation.events.register(definitionFor('video-remake-status')), 'video-remake: status node')
  ctx.effect(() => ctx.uiConversation.events.register(definitionFor('video-remake-delivery')), 'video-remake: delivery node')
  ctx.effect(() => ctx.uiConversation.events.register(operatorDefinition), 'video-remake: operator node')
  ctx.slots.inject('conversation.chat.node', function* () {
    yield ctx.slots.register({ name: 'conversation.chat.node', key: 'video-remake-status', locale }, RemakeStatus)
    yield ctx.slots.register({ name: 'conversation.chat.node', key: 'video-remake-delivery', locale }, RemakeDelivery)
    yield ctx.slots.register({ name: 'conversation.chat.node', key: 'video-remake-operator', locale: 'videoRemakeOperator' }, OperatorCard)
  })
  const requested = new URLSearchParams(window.location.search).get('session')
  if (requested !== null && /^video-remake-\d{4}-\d{2}-\d{2}$/u.test(requested)) openDailyLink(ctx, SessionId(requested))
  ctx.effect(() => {
    const controller = new AbortController()
    void canSubmitRemake(controller.signal).then((enabled) => {
      if (enabled && !controller.signal.aborted) registerComposer(ctx, t)
    }).catch((error: unknown) => { if (!controller.signal.aborted) ctx.logger.warn(`video-remake access unavailable: ${String(error)}`) })
    return () => { controller.abort() }
  }, 'video-remake: eligibility')
}

function openDailyLink(ctx: Context, sessionId: SessionId): void {
  ctx.effect(() => {
    let opened = false
    const open = (): void => {
      if (opened || ctx.sessions.list.getSnapshot().byId[sessionId] === undefined) return
      opened = true
      ctx.uiWorkspace.openSession(sessionId)
    }
    const unsubscribe = ctx.sessions.list.subscribe(open)
    open()
    return unsubscribe
  }, 'video-remake: daily conversation link')
}

function registerComposer(ctx: Context, t: TranslateNS<'videoRemake'>): void {
  const locale = 'videoRemake'
  const drafts = new Map<SessionId, { draft: ReturnType<typeof createRemakeDraft>; dispose: () => Promise<void> }>()
  const draftFor = (sessionId: SessionId): ReturnType<typeof createRemakeDraft> => {
    const current = drafts.get(sessionId)
    if (current !== undefined) return current.draft
    const binding = ctx.sessions.binding(sessionId)
    if (binding === undefined) throw new Error('video-remake: missing Session binding')
    const draft = createRemakeDraft(ctx, binding, t)
    const dispose = binding.ctx.effect(() => () => {
      drafts.delete(sessionId)
      draft.dispose()
    }, 'video-remake: draft')
    drafts.set(sessionId, { draft, dispose })
    return draft
  }
  ctx.effect(() => async () => {
    for (const { dispose } of drafts.values()) await dispose()
  }, 'video-remake: draft ownership')
  ctx.slots.inject('conversation.video-generation.identity', () => ctx.slots.register({
    name: 'conversation.video-generation.identity', locale,
    select: () => true as const,
    inject: (sessionId: SessionId) => ({ select: draftFor(sessionId).select }),
  }, VideoRemakeMenu))
  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left', id: remakeTool, order: 46, locale, label: () => t('title'), focusedOnly: true,
    inject: (sessionId: SessionId) => {
      const { select, backToGeneration, setPlaceholder, state } = draftFor(sessionId)
      return { select, backToGeneration, setPlaceholder, hooks: { remake: state } }
    },
  }, RemakeEntry))
  ctx.slots.inject('conversation.input.attachments.presentation', () => ctx.slots.register({
    name: 'conversation.input.attachments.presentation', locale,
    select: owner => owner.composerTool === remakeTool ? true as const : null,
    inject: (sessionId: SessionId) => {
      const { replace, state } = draftFor(sessionId)
      return { replace, hooks: { remake: state } }
    },
  }, RemakeAttachments))
}
