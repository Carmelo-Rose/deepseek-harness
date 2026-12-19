/** Report summary cards, right-sidebar reading, and authorized report navigation. */
import type { Context } from '@deepseek-ai/cordis'
import { uiActionRecorderFrom, uiActionTarget } from '@deepseek-ai/dsh-ui-action-log/src/record.ts'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { picksApi, reportApi, parseReportAddress } from './api.ts'
import { reportDefinition } from './report-definition.ts'
import { picksDefinition } from './picks-definition.ts'
import { ReportCard } from './ReportCard.tsx'
import { PicksCard } from './PicksCard.tsx'
import { PicksBoard } from './PicksBoard.tsx'
import { PicksPanel } from './PicksPanel.tsx'
import { createPickSelection, parsePicksAddress, picksAddress } from './picks-view.ts'
import { createPickReview, reviewKey, type RowKey } from './picks-review.ts'
import { ReportPanel, type ReportPanelActions } from './ReportPanel.tsx'
import { ReportLink, ReportAutoOpen } from './ReportLink.tsx'
import { zh, en, ja, es, fr, de, ru, pt } from './locales.ts'

/** How many Session-list pulls a deep link tries before reporting the Session unavailable. */
const NAVIGATE_ATTEMPTS = 10
/** Pause between those pulls, in milliseconds. */
const NAVIGATE_RETRY_MS = 500

/** Services used by the report UI. */
export const inject = ['layout', 'uiSession', 'slots', 'locale', 'uiConversation', 'conversation', 'sessions', 'uiWorkspace', 'sidebarRight', 'sidebarRightTabs']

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
  const open = (sessionId: SessionId, reportId: string): void => {
    ctx.sidebarRight.openResourceIn(sessionId, `dsh-resource://luopan-report/${sessionId}/${reportId}`)
  }
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node', key: 'luopan-report', locale,
    inject: (sessionId: SessionId) => ({
      openReport: (reportId: string) => {
        recordUiAction('luopan-report', 'open', uiActionTarget(reportId))
        open(sessionId, reportId)
      },
    }),
  }, ReportCard))
  ctx.effect(() => ctx.uiConversation.events.register(picksDefinition), 'luopan-report: picks Chat definition')
  // One sidebar tab per card; choosing another product of that card only switches what the tab shows.
  const picksPanelId = `${id}/picks`
  const selection = createPickSelection()
  const review = createPickReview()
  const prefill: ReportPanelActions['prefill'] = (sessionId, text) => {
    const scope = ctx.sessions.scope(brandString<SessionId>(sessionId))
    if (scope === undefined) throw /* plain-error: prefill throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`luopan-report: Session ${sessionId} has no input scope`)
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
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: picksPanelId, kind: 'luopan-picks', patterns: ['dsh-resource://luopan-picks/**'], priority: 'builtin',
    canOpen: address => parsePicksAddress(address) !== undefined,
    title: () => t('picks.panelTitle'),
  }), 'luopan-report: picks sidebar type')
  const openPick = (sessionId: SessionId, pickId: string, seq: RowKey): void => {
    const address = picksAddress(sessionId, pickId)
    recordUiAction('luopan-picks', 'open', uiActionTarget(`${pickId}/${String(seq)}`))
    selection.select(address, seq)
    ctx.sidebarRight.openResourceIn(sessionId, address)
  }
  const boardId = brandString<MainPanelId>('luopan-picks')
  let board: { sessionId: SessionId; pickId: string } | undefined
  const scopedBoard = /^luopan-picks-(?:main|acc)-\d{4}-\d{2}-\d{2}$/
  const showBoard = (sessionId: SessionId, pickId: string): void => {
    if (ctx.uiWorkspace.currentSessionId() !== sessionId) return
    board = { sessionId, pickId }
    ctx.layout.selectPanel(boardId)
  }
  // Workspace navigation clears the global panel after selecting the session.
  // Route in the same turn, before paint, without waiting for chat replay or card fetches.
  ctx.effect(() => {
    let live = true
    const route = (): void => {
      queueMicrotask(() => {
        if (!live) return
        const sessionId = ctx.uiWorkspace.currentSessionId()
        const active = ctx.layout.panelInfo.getSnapshot().activePanelId
        if (!sessionId || !scopedBoard.test(sessionId)) {
          if (active === boardId && board?.sessionId !== sessionId) ctx.layout.selectPanel(null)
          return
        }
        if (active === null || (active === boardId && board?.sessionId !== sessionId)) showBoard(sessionId, '1')
      })
    }
    const stopSession = ctx.uiSession.adapter.current.subscribe(route)
    const stopPanel = ctx.layout.panelInfo.subscribe(route)
    route()
    return () => { live = false; stopSession(); stopPanel() }
  }, 'luopan-report: route recommendation sessions directly')
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: boardId, locale,
    inject: () => ({
      review, getTarget: () => board, loadPicks: picksApi.items,
      watch: (sessionId: string, refresh: () => void) => {
        const id = brandString<SessionId>(sessionId)
        const summary = () => ctx.sessions.list.getSnapshot().byId[id]?.updatedAt
        let updated = summary()
        return ctx.sessions.list.subscribe(() => {
          const next = summary()
          if (next === updated) return
          updated = next
          refresh()
        })
      },
      dismissBoard: () => { ctx.layout.selectPanel(null) },
    }),
  }, PicksBoard))
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node', key: 'luopan-picks', locale,
    inject: (sessionId: SessionId) => ({
      sessionId,
      review,
      openBoard: (pickId: string) => { showBoard(sessionId, pickId) },
      loadPicks: (pickId: string, signal: AbortSignal) => picksApi.items({ sessionId, pickId }, signal),
      openPick: (pickId: string, seq: RowKey) => { openPick(sessionId, pickId, seq) },
      useSelectedPick: (pickId: string) => selection.useSelected(picksAddress(sessionId, pickId)),
    }),
  }, PicksCard))
  ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: picksPanelId, locale, inject: () => ({ loadPicks: picksApi.items, selection, review, prefill }),
  }, PicksPanel))
  ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: id, locale, inject: () => ({ api: reportApi, prefill, recordUiAction }),
  }, ReportPanel))

  const params = new URLSearchParams(window.location.search)
  const session = params.get('session')
  const report = params.get('report')
  const target = session === null || report === null ? undefined : parseReportAddress(`dsh-resource://luopan-report/${session}/${report}`)
  // Daily links open the board. Evidence links keep the original report and selected row.
  const pick = params.get('picks')
  const picksTarget = session !== null
    && pick !== null
    && /^luopan-picks-(?:(?:main|acc)-)?\d{4}-\d{2}-\d{2}$/.test(session)
    && /^[1-9]\d{0,8}$/.test(pick)
    ? { sessionId: session, pickId: pick }
    : undefined
  const navigate = async (signal: AbortSignal): Promise<void> => {
    let latestPickId: string | undefined
    if (target !== undefined) await reportApi.meta(target, signal)
    else if (picksTarget !== undefined) {
      const reply = await picksApi.items(picksTarget, signal)
      latestPickId = reply.latestPickId ?? picksTarget.pickId
    } else return
    const sessionId = brandString<SessionId>(target?.sessionId ?? picksTarget?.sessionId ?? '')
    // Right after page load the Session list pull can settle before the connection
    // is ready, so the authorized Session is not listed yet; pull again briefly.
    for (let attempt = 1; ; attempt++) {
      await ctx.sessions.refresh()
      if (signal.aborted) return
      try {
        ctx.uiWorkspace.openSession(sessionId)
        if (latestPickId !== undefined && (scopedBoard.test(sessionId) || params.get('view') !== 'report')) showBoard(sessionId, latestPickId)
        if (picksTarget !== undefined && !scopedBoard.test(sessionId) && params.get('view') === 'report') {
          review.setView(reviewKey(sessionId, picksTarget.pickId), 'report')
          const address = picksAddress(sessionId, picksTarget.pickId)
          const sequence = params.get('seq')
          if (sequence !== null && /^\d{1,9}$/.test(sequence)) selection.select(address, Number(sequence))
          ctx.sidebarRight.openResourceIn(sessionId, address)
        }
        return
      } catch (error) {
        if (attempt >= NAVIGATE_ATTEMPTS) throw error
      }
      // The next pass re-checks the signal right after its pull.
      await new Promise(resolve => setTimeout(resolve, NAVIGATE_RETRY_MS))
    }
  }
  let destination: string | null
  if (target !== undefined) destination = `${target.sessionId}/${target.reportId}`
  else if (picksTarget === undefined) destination = null
  else destination = `${picksTarget.sessionId}/picks/${picksTarget.pickId}`
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id, locale,
    inject: () => ({ destination, navigate }),
  }, ReportLink))
  ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
    name: 'conversation.session.header.actions', id, locale,
    inject: (sessionId: SessionId) => ({
      reportId: target?.sessionId === sessionId ? target.reportId : null,
      openReport: async (reportId: string, signal: AbortSignal) => {
        await reportApi.meta({ sessionId, reportId }, signal)
        if (!signal.aborted) open(sessionId, reportId)
      },
    }),
  }, ReportAutoOpen))
}
