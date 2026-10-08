/** Script-cut composer, persistent tool cards, closing-reply review entry and right-sidebar review. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type {} from '@deepseek-ai/dsh-api-job-controller/client'
import type { JobId } from '@deepseek-ai/dsh-jobs/brand'
import { Intake } from './Intake.tsx'
import { Review } from './Review.tsx'
import { Card } from './Card.tsx'
import { Title } from './Title.tsx'
import { Tail } from './Tail.tsx'
import { scriptCutTurnDefinition } from './turn.ts'
import { recentSchema, viewSchema } from './wire.ts'
import { en, zh } from './locales.ts'
import { Config } from '../config.ts'
import { prefillDraft, type PrefillResult } from './prefill.ts'
export { Config } from '../config.ts'

/** Required browser capabilities. */
export const inject = ['slots', 'conversation', 'uiConversation', 'locale', 'sessions', 'sidebarRight', 'sidebarRightTabs', 'jobs']
/**
 * Register native intake and review controls.
 * @param ctx - browser context carrying composer and sidebar services.
 * @param config - validated task refresh cadence.
 */
export function apply(ctx: Context, config: Config): void {
  const previewId = '@deepseek-ai/dsh-ui-script-cut'
  ctx.effect(() => ctx.locale.register('scriptCut', { zh, en }), 'ui-script-cut: copy')
  const t = ctx.locale.bind('scriptCut')
  ctx.effect(() => ctx.sidebarRightTabs.register({ id: previewId, kind: 'script-cut', patterns: ['dsh-resource://script-cut/**'], priority: 'builtin', title: () => t('review') }), 'ui-script-cut: sidebar type')
  const callbacks = (sessionId: SessionId) => ({
    prefill: (text: string, withVideo = false, creation = false): PrefillResult => {
      const scope = ctx.sessions.scope(sessionId)
      if (scope === undefined) return 'unavailable'
      const input = ctx.conversation.input.for(scope)
      const focus = ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot()
      return prefillDraft(input, focus, text, withVideo, creation)
    },
    focusInput: (): void => {
      const scope = ctx.sessions.scope(sessionId)
      if (scope !== undefined) ctx.conversation.input.for(scope).focus()
    },
    pollIntervalMs: config.pollIntervalMs,
    openReview: (id: string): void => {
      if (ctx.sidebarRight.mounted.getSnapshot() === sessionId) ctx.sidebarRight.openResource(`dsh-resource://script-cut/${id}`)
    },
    read: async (id: string, version?: number) => {
      const query = new URLSearchParams({ session: sessionId, task: id })
      if (version !== undefined) query.set('version', String(version))
      const response = await fetch(`api/script-cut?${query}`)
      if (!response.ok) throw new Error('script-cut: task query failed')
      return viewSchema.parse(await response.json())
    },
    recent: async () => {
      const response = await fetch(`api/script-cut?${new URLSearchParams({ session: sessionId })}`)
      if (!response.ok) throw new Error('script-cut: recent query failed')
      const sessions = ctx.sessions.list.getSnapshot().byId
      return recentSchema.parse(await response.json()).map(row => ({
        ...row, sessionTitle: row.sessionId === sessionId ? t('recent.here') : sessions[row.sessionId as SessionId]?.displayTitle ?? t('recent.other'),
      }))
    },
    send: async (message: string, steer = false, jobId?: string): Promise<void> => {
      const binding = ctx.sessions.binding(sessionId)
      if (binding === undefined) throw new Error('script-cut: session is unavailable')
      const result = await binding.session.prompt([{ type: 'text', text: message }], steer ? 'steer' : 'queue')
      if (!result.ok) throw new Error(result.error.message)
      if (steer && jobId !== undefined) {
        const stopped = await ctx.jobs.kill(sessionId, jobId as JobId)
        if (!stopped.ok) throw new Error(stopped.error.message)
      }
    },
  })
  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left', id: 'script-cut', order: 52, locale: 'scriptCut', label: () => t('label'),
    inject: (sessionId: SessionId) => {
      const { recent, openReview, prefill, focusInput } = callbacks(sessionId)
      return {
        ...ctx.conversation.composerToolChip(sessionId), recent, openReview, focusInput,
        prefill: (text: string, withVideo: boolean) => prefill(text, withVideo, true),
      }
    },
  }, Intake))
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({ name: 'tool.call.toolview', key: 'script_cut', locale: 'scriptCut',
    inject: (sessionId: SessionId) => {
      const { openReview, read, pollIntervalMs } = callbacks(sessionId)
      return { openReview, read, pollIntervalMs }
    },
  }, Card))
  ctx.uiConversation.events.register(scriptCutTurnDefinition)
  ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({ name: 'conversation.chat.turnTail', id: 'script-cut', locale: 'scriptCut',
    inject: (sessionId: SessionId) => ({ openReview: callbacks(sessionId).openReview }),
  }, Tail))
  ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: previewId, locale: 'scriptCut',
    inject: (sessionId: SessionId) => {
      const { read, send, pollIntervalMs, prefill, focusInput } = callbacks(sessionId)
      return { read, send, pollIntervalMs, prefill, focusInput }
    },
  }, Review))
  ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key: previewId, locale: 'scriptCut' }, Title))
}
