/** Report summary cards, right-sidebar reading, and authorized report navigation. */
import type { Context } from '@deepseek-ai/cordis'
import { uiActionRecorderFrom, uiActionTarget } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { reportApi, parseReportAddress, parseReportView, type ReportPanelView } from './api.ts'
import { reportDefinition } from './report-definition.ts'
import { ReportCard } from './ReportCard.tsx'
import { ReportPanel, type ReportPanelActions } from './ReportPanel.tsx'
import { ReportLink, ReportAutoOpen } from './ReportLink.tsx'
import { zh, en, ja, es, fr, de, ru, pt } from './locales.ts'

/** Services used by the report UI. */
export const inject = ['slots', 'locale', 'uiConversation', 'conversation', 'sessions', 'uiWorkspace', 'sidebarRight', 'sidebarRightTabs']

/**
 * Register replayable report UI and same-origin data access.
 * @param ctx - browser plugin context.
 */
export function apply(ctx: Context): void {
  const recordUiAction = uiActionRecorderFrom(ctx)
  const id = '@deepseek-ai/dsh-experimental-ui-luopan-report'
  const locale = 'luopanReport'
  ctx.effect(() => ctx.locale.register(locale, {
    zh, en, ja, es, fr, de, ru, pt,
  }), 'luopan-report: dictionaries')
  const t = ctx.locale.bind(locale)
  ctx.effect(() => ctx.uiConversation.events.register(reportDefinition), 'luopan-report: Chat definition')
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id, kind: 'luopan-report', patterns: ['dsh-resource://luopan-report/**'], priority: 'builtin',
    canOpen: address => parseReportAddress(address) !== undefined,
    title: () => t('title'),
  }), 'luopan-report: sidebar type')
  const open = (sessionId: SessionId, reportId: string, view?: ReportPanelView): void => {
    ctx.sidebarRight.openResourceIn(
      sessionId,
      `dsh-resource://luopan-report/${sessionId}/${reportId}`,
      view === undefined ? {} : { params: { view } },
    )
  }
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node', key: 'luopan-report', locale,
    inject: (sessionId: SessionId) => ({
      openReport: (reportId: string, view?: ReportPanelView) => {
        recordUiAction(
          'luopan-report',
          view === 'recommendations' ? 'open-recommendations' : 'open',
          uiActionTarget(reportId),
        )
        open(sessionId, reportId, view ?? 'events')
      },
    }),
  }, ReportCard))
  const prefill: ReportPanelActions['prefill'] = (sessionId, text) => {
    const scope = ctx.sessions.scope(brandString<SessionId>(sessionId))
    if (scope === undefined) throw new Error(`luopan-report: Session ${sessionId} has no input scope`)
    const input = ctx.conversation.input.for(scope)
    const state = input.state.getSnapshot()
    const focusedTool = ctx.conversation.toolFocus.storeFor(brandString<SessionId>(sessionId)).getSnapshot()
    if (state.draft !== '' || state.attachmentIds.length > 0 || state.phase !== 'plain' || focusedTool !== null) {
      input.focus()
      return 'occupied'
    }
    input.setDraft(text)
    input.focus()
    return 'filled'
  }
  ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: id, locale, inject: () => ({ api: reportApi, prefill, recordUiAction }),
  }, ReportPanel))

  const params = new URLSearchParams(window.location.search)
  const session = params.get('session')
  const report = params.get('report')
  const initialView = parseReportView(params.get('view'))
  const target = session === null || report === null ? undefined : parseReportAddress(`dsh-resource://luopan-report/${session}/${report}`)
  const navigate = async (signal: AbortSignal): Promise<void> => {
    if (target === undefined) return
    await reportApi.meta(target, signal)
    await ctx.sessions.refresh()
    if (signal.aborted) return
    ctx.uiWorkspace.openSession(brandString<SessionId>(target.sessionId))
  }
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id, locale,
    inject: () => ({ destination: target === undefined ? null : `${target.sessionId}/${target.reportId}`, navigate }),
  }, ReportLink))
  ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
    name: 'conversation.session.header.actions', id, locale,
    inject: (sessionId: SessionId) => ({
      reportId: target?.sessionId === sessionId ? target.reportId : null,
      openReport: async (reportId: string, signal: AbortSignal) => {
        await reportApi.meta({ sessionId, reportId }, signal)
        if (!signal.aborted) open(sessionId, reportId, initialView)
      },
    }),
  }, ReportAutoOpen))
}
