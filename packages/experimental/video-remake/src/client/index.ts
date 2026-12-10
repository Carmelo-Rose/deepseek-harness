/** Client contribution for submitting and reading Baoluo video remake requests. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-file-drag/client'
import type {} from '@deepseek-ai/dsh-client-ui-generate-video/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import { deliveryDefinition, statusDefinition } from './definition.ts'
import { createDeliveryNotices } from './delivery-notices.ts'
import { DeliveryToast, DeliveryUnread, OperatorPending, OperatorToast } from './DeliveryNotices.tsx'
import { createOperatorNotices } from './operator-notices.ts'
import { startTabBadge } from './tab-badge.ts'
import { de, en, es, fr, ja, pt, ru, zh } from './locales.ts'
import { OperatorBar } from './OperatorBar.tsx'
import { OperatorCard } from './OperatorCard.tsx'
import { operatorDefinition } from './operator-definition.ts'
import { de as operatorDe, en as operatorEn, es as operatorEs, fr as operatorFr, ja as operatorJa, pt as operatorPt, ru as operatorRu, zh as operatorZh } from './operator-locales.ts'
import { createOperatorWorkspace, isOperatorSessionId, type OperatorFilter } from './operator-workspace.ts'
import { RemakeDelivery, RemakeStatus } from './RemakeCards.tsx'
import { RemakeAttachments, RemakeEntry, VideoRemakeMenu } from './RemakeEntry.tsx'
import { createRemakeDraft, remakeTool } from './draft.ts'

/** Browser services supplying composers and durable conversation nodes. */
export const inject = ['locale', 'slots', 'sessions', 'workspaces', 'uiConversation', 'conversation', 'uiWorkspace', 'fileDrag']

/** Register replay, delivery cards, and the video-entry remake menu.
 * @param ctx - scoped Client services.
 */
export function apply(ctx: Context): void {
  const locale = 'videoRemake'
  const t = ctx.locale.bind(locale)
  ctx.effect(() => ctx.locale.register(locale, { en, zh, ja, es, fr, de, ru, pt }), 'video-remake: locale')
  ctx.effect(() => ctx.locale.register('videoRemakeOperator', { en: operatorEn, zh: operatorZh, ja: operatorJa, es: operatorEs, fr: operatorFr, de: operatorDe, ru: operatorRu, pt: operatorPt }), 'video-remake: operator locale')
  ctx.effect(() => ctx.uiConversation.events.register(statusDefinition()), 'video-remake: status node')
  ctx.effect(() => ctx.uiConversation.events.register(deliveryDefinition()), 'video-remake: delivery node')
  ctx.effect(() => ctx.uiConversation.events.register(operatorDefinition), 'video-remake: operator node')
  const notices = createDeliveryNotices(ctx)
  ctx.effect(notices.start, 'video-remake: delivery notices')
  const operatorNotices = createOperatorNotices(ctx)
  ctx.effect(operatorNotices.start, 'video-remake: operator notices')
  const workspace = createOperatorWorkspace(ctx)
  const hooks = { deliveries: notices.state }
  const operatorHooks = { operator: operatorNotices.state }
  ctx.slots.inject('sidebar.session.row.trailing', function* () {
    yield ctx.slots.register({
      name: 'sidebar.session.row.trailing', id: 'video-remake-unread', locale, inject: () => ({ hooks }),
    }, DeliveryUnread)
    yield ctx.slots.register({
      name: 'sidebar.session.row.trailing', id: 'video-remake-pending', locale: 'videoRemakeOperator',
      inject: () => ({ hooks: operatorHooks }),
    }, OperatorPending)
  })
  ctx.slots.inject('shell.overlay', function* () {
    yield ctx.slots.register({
      name: 'shell.overlay', id: 'video-remake-delivery-toast', locale,
      inject: () => ({ hooks, reveal: notices.reveal, dismiss: notices.dismiss }),
    }, DeliveryToast)
    yield ctx.slots.register({
      name: 'shell.overlay', id: 'video-remake-operator-toast', locale: 'videoRemakeOperator',
      inject: () => ({ hooks: operatorHooks, reveal: operatorNotices.reveal, dismiss: operatorNotices.dismiss }),
    }, OperatorToast)
  })
  ctx.effect(() => startTabBadge({
    get: () => {
      const archived = new Set(ctx.workspaces.list.getSnapshot().archivedSessionIds)
      let count = notices.state.getSnapshot().unread.filter(job => !archived.has(SessionId(job.sessionId))).length
      for (const [sessionId, pending] of operatorNotices.state.getSnapshot().pending) {
        if (!archived.has(sessionId)) count += pending
      }
      return count
    },
    subscribe(listener) {
      const unsubDeliveries = notices.state.subscribe(listener)
      const unsubOperator = operatorNotices.state.subscribe(listener)
      const unsubWorkspaces = ctx.workspaces.list.subscribe(listener)
      return () => { unsubDeliveries(); unsubOperator(); unsubWorkspaces() }
    },
  }), 'video-remake: tab badge')
  ctx.slots.inject('conversation.chat.node', function* () {
    yield ctx.slots.register({ name: 'conversation.chat.node', key: 'video-remake-status', locale }, RemakeStatus)
    yield ctx.slots.register({
      name: 'conversation.chat.node', key: 'video-remake-delivery', locale,
      inject: (sessionId: SessionId) => ({ hooks, sessionId, seen: notices.seen, landed: notices.landed }),
    }, RemakeDelivery)
    yield ctx.slots.register({
      name: 'conversation.chat.node', key: 'video-remake-operator', locale: 'videoRemakeOperator',
      inject: (sessionId: SessionId) => ({ hooks: { filter: workspace.filterSource(sessionId) } }),
    }, OperatorCard)
  })
  ctx.slots.inject('conversation.composer', () => ctx.slots.register({
    name: 'conversation.composer',
    priority: 0,
    locale: 'videoRemakeOperator',
    select: ({ sessionId }) => (isOperatorSessionId(sessionId) ? true as const : null),
    inject: (sessionId: SessionId) => ({
      hooks: { counts: workspace.countsSource(sessionId), filter: workspace.filterSource(sessionId) },
      setFilter: (filter: OperatorFilter) => { workspace.setFilter(sessionId, filter) },
      jumpToPending: () => { workspace.jumpToPending(sessionId) },
    }),
  }, OperatorBar))
  const requested = new URLSearchParams(window.location.search).get('session')
  if (requested !== null && /^video-remake-\d{4}-\d{2}-\d{2}$/u.test(requested)) openDailyLink(ctx, SessionId(requested))
  registerComposer(ctx, t)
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
    inject: (sessionId: SessionId) => ({ openRemake: draftFor(sessionId).openRemake }),
  }, VideoRemakeMenu))
  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left', id: remakeTool, order: 46, locale, label: () => t('title'), focusedOnly: true,
    inject: (sessionId: SessionId) => {
      const { select, backToGeneration, exit, setPlaceholder, state } = draftFor(sessionId)
      return { select, backToGeneration, exit, setPlaceholder, hooks: { remake: state } }
    },
  }, RemakeEntry))
  ctx.slots.inject('conversation.input.attachments.presentation', () => ctx.slots.register({
    name: 'conversation.input.attachments.presentation', locale,
    select: owner => owner.composerTool === remakeTool ? true as const : null,
    inject: (sessionId: SessionId) => {
      const { replace, addImages, retryImage, assignImage, removePendingImage, moveImage, state } = draftFor(sessionId)
      return { replace, addImages, retryImage, assignImage, removePendingImage, moveImage,
        readFileDrag: ctx.fileDrag.read, hooks: { remake: state } }
    },
  }, RemakeAttachments))
}
