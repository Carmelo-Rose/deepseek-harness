// @vitest-environment jsdom

import { contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  CandidatesOutcomeRequest,
  CandidatesPreferencesRequest,
  CandidatesPutRequest,
  ReportEventsRequest,
} from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import type { PaneId, SidebarRightNavigationParams, SidebarRightTabInfo, TabId } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import * as HostEntry from '../src/index.ts'
import * as ClientEntry from '../src/client/index.ts'
import {
  parseReportAddress,
  parseReportView,
  reportApi,
  webUrl,
  type CandidateItem,
  type PreferenceSummary,
  type RecommendedItem,
  type ReportApi,
} from '../src/client/api.ts'
import { reportDefinition } from '../src/client/report-definition.ts'
import {
  boardLabel,
  candidateInputFromRecommendation,
  candidateInputFromRow,
  cautionCopy,
  compactBand,
  computeOutcomeAttribution,
  dismissReasonCopy,
  formatTrajectory,
  liveBoardPresentation,
  outcomeCopy,
  recommendationBasis,
  signalPresentation,
} from '../src/client/report-format.ts'
import { ReportAutoOpen, ReportLink } from '../src/client/ReportLink.tsx'
import { ReportPanel } from '../src/client/ReportPanel.tsx'
import { zh } from '../src/client/locales.ts'

const SESSION_ID = 'luopan-main-2026-09-22'
const RUN_OLD = '2026-09-21T17:00:00+08:00'
const RUN_ID = '2026-09-22T01:00:00+08:00'
const ADDRESS = `dsh-resource://luopan-report/${SESSION_ID}/1`

type PanelProps = Parameters<typeof ReportPanel>[0]

function unused(): never {
  throw new Error('unused framework seat')
}

const dictionary: Record<string, string | undefined> = zh

const t: PanelProps['t'] = (key, params) => Object.entries(params ?? {}).reduce(
  (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
  dictionary[key] ?? key,
)

const standardSeat: Omit<PanelProps, 'useTabInfo' | 'api' | 'prefill' | 't'> = {
  sessionId: brandString<SessionId>(SESSION_ID),
  useSession: unused,
  useProjection: unused,
  useChat: unused,
  useConversation: unused,
  useInput: unused,
  inputActions: {
    captureInsertion: unused,
    insertText: unused,
    insertQuote: () => false,
    setDraft: unused,
    persistDraft: unused,
    addAttachments: unused,
    removeAttachment: unused,
    pruneAttachments: unused,
    submit: unused,
  },
  useSessions: unused,
  useSessionStatus: unused,
  useSessionRetainInfo: unused,
  useWorkspaces: unused,
  useTrajectory: unused,
  useResource: unused,
  usePanelInfo: unused,
  useRemoteAccess: () => true,
  useAccess: () => true,
  useSessionAccess: () => true,
  useWorkspaceAccess: () => true,
  useContextMenu: contextMenuHook(),
}

function tabInfo(
  address: string,
  params?: SidebarRightNavigationParams,
  revision = 1,
): SidebarRightTabInfo {
  return {
    sidebar: { expanded: true, fullscreen: false },
    panel: { id: brandString<PaneId>('luopan-report-pane'), isFloating: false },
    tab: {
      id: brandString<TabId>('luopan-report-tab'),
      kind: 'luopan-report',
      contentId: address,
      title: '大盘 · 2026-09-22',
      visible: true,
      navigation: { address, params, revision },
      signal: new AbortController().signal,
      actions: { openResource: unused, openTab: unused, close: unused, bindCommands: () => () => {} },
    },
  }
}

function makeRecItem(overrides: Partial<RecommendedItem> = {}): RecommendedItem {
  return {
    productId: '1001',
    scopeKey: 'video_order_丝巾',
    runId: RUN_ID,
    title: '真丝小方巾',
    shop: '梵奇旗舰店',
    url: 'https://example.test/1001',
    image: 'https://example.test/1001.jpg',
    price: '¥39-¥59',
    payAmount: '2500~5000',
    clicks: '500~750',
    cardOrderCount: '50~75',
    leafCategory: '丝巾',
    category: '配饰',
    industry: '服饰内衣',
    rankCurrent: 8,
    rankPrevious: 42,
    rankDelta: 34,
    recentRanks: [
      { runId: 'r0', label: '09-21 09:00', rank: 96 },
      { runId: RUN_OLD, label: '09-21 17:00', rank: 42 },
      { runId: RUN_ID, label: '09-22 01:00', rank: 8 },
    ],
    consecutiveRounds: 3,
    signal: 'steady_climber',
    cautions: ['flagship_shop'],
    baseScore: 84,
    adjustedScore: 92,
    categoryAdjustment: 'boosted',
    ...overrides,
  }
}

function makeCandidate(overrides: Partial<CandidateItem> = {}): CandidateItem {
  return {
    lane: 'main',
    productId: '1001',
    scopeKey: 'video_order_丝巾',
    title: '真丝小方巾',
    shop: '梵奇旗舰店',
    category: '丝巾',
    url: 'https://example.test/1001',
    image: 'https://example.test/1001.jpg',
    rank: 8,
    runId: RUN_ID,
    payAmount: '2500~5000',
    price: '¥39-¥59',
    signal: 'steady_climber',
    cautions: ['flagship_shop'],
    status: 'picked',
    outcome: 'pending',
    addedAt: 1_700_000_000_000,
    source: { sessionId: SESSION_ID, reportId: '1', date: '2026-09-22' },
    liveCheck: { status: 'still_climbing', latestRank: 3, rankDeltaFromPick: 5 },
    followUpDue: true,
    ...overrides,
  }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
})

describe('Pure formatters, wire client, and conversation definition', () => {
  it('formats signals, cautions, trajectories, live statuses, outcomes, and attributions exhaustively', () => {
    expect(compactBand('250~500')).toBe('250–500')
    expect(boardLabel('video_order_配饰', ['video_order'])).toBe('配饰')
    expect(boardLabel('video_order_', ['video_order_'])).toBe('video_order_')
    expect(boardLabel('other_board', ['video_order'])).toBe('other_board')

    const singleNoPrev = makeRecItem({ recentRanks: [], rankPrevious: undefined, signal: 'high_new_entry' })
    expect(formatTrajectory(singleNoPrev)).toBe('#8')
    const singleWithPrev = makeRecItem({
      recentRanks: [{ runId: RUN_ID, label: 'l', rank: 8 }],
      rankPrevious: 50,
      rankDelta: undefined,
      signal: 'surging_dark_horse',
    })
    expect(formatTrajectory(singleWithPrev)).toBe('#50 → #8')
    expect(recommendationBasis(singleNoPrev, t)).toContain('#8')
    expect(recommendationBasis(singleWithPrev, t)).toContain('#50 → #8')

    expect(signalPresentation('steady_climber', t).tone).toBe('steady')
    expect(signalPresentation('surging_dark_horse', t).tone).toBe('surge')
    expect(signalPresentation('high_new_entry', t).tone).toBe('fresh')

    for (const code of [
      'single_round_spike',
      'new_entry_unverified',
      'flagship_shop',
      'low_price_margin',
      'high_price_ticket',
    ] as const) {
      expect(cautionCopy(code, t).length).toBeGreaterThan(0)
    }
    for (const reason of [
      'shop_unfollowable',
      'no_supply_margin',
      'category_mismatch',
      'already_selling',
      'other',
    ] as const) {
      expect(dismissReasonCopy(reason, t).length).toBeGreaterThan(0)
    }
    for (const outcome of ['pending', 'hit', 'clicks_no_orders', 'no_traffic'] as const) {
      expect(outcomeCopy(outcome, t).length).toBeGreaterThan(0)
    }

    expect(liveBoardPresentation(makeCandidate({ liveCheck: undefined }), t).tone).toBe('muted')
    expect(liveBoardPresentation(makeCandidate({ liveCheck: { status: 'awaiting_next_round', latestRank: 12 } }), t).copy).toContain('#12')
    expect(liveBoardPresentation(makeCandidate({ liveCheck: { status: 'still_climbing', latestRank: 2, rankDeltaFromPick: 6 } }), t).tone).toBe('up')
    expect(liveBoardPresentation(makeCandidate({ liveCheck: { status: 'holding', latestRank: 8 } }), t).tone).toBe('steady')
    expect(liveBoardPresentation(makeCandidate({ liveCheck: { status: 'slipping', latestRank: 30, rankDeltaFromPick: -22 } }), t).tone).toBe('warn')
    expect(liveBoardPresentation(makeCandidate({ liveCheck: { status: 'dropped' } }), t).tone).toBe('danger')
    expect(liveBoardPresentation(makeCandidate({ liveCheck: { status: 'still_climbing' } }), t).copy).toContain('—')

    expect(computeOutcomeAttribution(makeCandidate({ outcome: 'pending' }), t)).toBeUndefined()
    expect(computeOutcomeAttribution(makeCandidate({ outcome: 'hit' }), t)).toMatchObject({
      tone: 'positive',
      offerOptimizeAsk: false,
    })
    expect(computeOutcomeAttribution(makeCandidate({
      outcome: 'no_traffic',
      liveCheck: { status: 'dropped' },
    }), t)).toMatchObject({ tone: 'reassure', offerOptimizeAsk: false })
    expect(computeOutcomeAttribution(makeCandidate({
      outcome: 'clicks_no_orders',
      liveCheck: { status: 'slipping', latestRank: 45 },
    }), t)).toMatchObject({ tone: 'reassure', offerOptimizeAsk: false })
    expect(computeOutcomeAttribution(makeCandidate({
      outcome: 'no_traffic',
      rank: undefined,
      liveCheck: { status: 'holding' },
    }), t)).toMatchObject({ tone: 'diagnose', offerOptimizeAsk: true })
    expect(computeOutcomeAttribution(makeCandidate({
      outcome: 'clicks_no_orders',
      liveCheck: { status: 'still_climbing', latestRank: 4 },
    }), t)).toMatchObject({ tone: 'diagnose', offerOptimizeAsk: true })
    expect(computeOutcomeAttribution(makeCandidate({
      outcome: 'no_traffic',
      liveCheck: undefined,
    }), t)).toMatchObject({ tone: 'diagnose', offerOptimizeAsk: true })
    expect(computeOutcomeAttribution(makeCandidate({
      outcome: 'clicks_no_orders',
      liveCheck: { status: 'awaiting_next_round' },
    }), t)).toMatchObject({ tone: 'diagnose', offerOptimizeAsk: true })

    expect(candidateInputFromRecommendation(makeRecItem({ leafCategory: '' }), { status: 'picked' }).category).toBe('配饰')
    expect(candidateInputFromRow({
      scopeKey: 'video_order_帽子',
      productId: '2002',
      title: '',
      shop: '',
      url: '',
      image: '',
      leafCategory: '',
      categoryL3: '',
      category: '帽子',
      industry: '',
      payAmount: '',
      rank: 5,
      priceRange: '¥29',
      clicks: '100~250',
      cardOrderCount: '10~25',
      change: 'up',
    }, '')).toMatchObject({ title: '2002', category: '帽子', rank: 5, price: '¥29' })
    expect(candidateInputFromRow({
      scopeKey: 'video_order_帽子',
      productId: '2003',
      title: '无名次异动',
      shop: '',
      url: '',
      image: '',
      leafCategory: '帽子',
      categoryL3: '',
      category: '帽子',
      industry: '',
      payAmount: '',
      eventType: 'OTHER',
      price: '¥19',
    })).toEqual({
      productId: '2003',
      scopeKey: 'video_order_帽子',
      title: '无名次异动',
      shop: '',
      category: '帽子',
      url: '',
      image: '',
      payAmount: '',
      price: '¥19',
      status: 'picked',
    })
  })

  it('validates reportApi endpoints, URL helpers, and reportDefinition folds', async () => {
    expect(parseReportView('recommendations')).toBe('recommendations')
    expect(parseReportView('events')).toBe('events')
    expect(parseReportView('board')).toBe('board')
    expect(parseReportView('candidates')).toBe('candidates')
    expect(parseReportView('other')).toBeUndefined()
    expect(parseReportView(null)).toBeUndefined()

    expect(parseReportAddress('invalid')).toBeUndefined()
    expect(parseReportAddress(`dsh-resource://luopan-report/${SESSION_ID}/1`)).toEqual({
      sessionId: SESSION_ID,
      reportId: '1',
    })
    expect(webUrl('javascript:alert(1)')).toBeUndefined()
    expect(webUrl('not a url')).toBeUndefined()
    expect(webUrl('https://example.test/x')).toBe('https://example.test/x')

    const emptyPrefs: PreferenceSummary = {
      mutedShops: [],
      downweightedCategories: [],
      boostedCategories: [],
      spikePenalty: 0,
      dismissedCount: 0,
    }
    const fetchMock = vi.fn(async (path: string) => {
      if (path === '/__luopan/report/meta') {
        return new Response(JSON.stringify({
          batchId: 'b1', reportId: '1', lane: 'main', laneLabel: '大盘', date: '2026-09-22',
          executedAt: RUN_ID, runIds: [RUN_ID], eventCount: 1, categoriesCollected: 1,
          failedCount: 0, baselineCount: 0, noEventCount: 0, l1Counts: {}, includesBacklog: false,
          scopePrefixes: ['video'], scopes: [], eventTypes: [], scopeCounts: {}, candidatesEnabled: true,
        }), { status: 200 })
      }
      if (path === '/__luopan/report/events') {
        return new Response(JSON.stringify({ rows: [], total: 0, nextCursor: null }), { status: 200 })
      }
      if (path === '/__luopan/report/board') {
        return new Response(JSON.stringify({ rows: [], total: 0, nextCursor: null, runId: RUN_ID }), { status: 200 })
      }
      if (path === '/__luopan/report/recommendations') {
        return new Response(JSON.stringify({
          items: [], backups: [], totalEligible: 0, candidatesEnabled: true,
          pickedCount: 0, pendingFollowUpCount: 0, dueFollowUpCount: 0, feedbackReminderDays: 3,
          preferences: emptyPrefs,
        }), { status: 200 })
      }
      if (path === '/__luopan/candidates/list') {
        return new Response(JSON.stringify({
          candidates: [], feedbackReminderDays: 3, preferences: emptyPrefs,
        }), { status: 200 })
      }
      if (path === '/__luopan/candidates/put' || path === '/__luopan/candidates/outcome') {
        return new Response(JSON.stringify({ candidate: makeCandidate(), preferences: emptyPrefs }), { status: 200 })
      }
      if (path === '/__luopan/candidates/preferences') {
        return new Response(JSON.stringify({ preferences: emptyPrefs }), { status: 200 })
      }
      if (path === '/__luopan/candidates/remove') {
        return new Response(JSON.stringify({ removed: true, preferences: emptyPrefs }), { status: 200 })
      }
      return new Response('nope', { status: 500 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const sig = new AbortController().signal
    const coords = { sessionId: SESSION_ID, reportId: '1' }
    await expect(reportApi.meta(coords, sig)).resolves.toMatchObject({ reportId: '1' })
    await expect(reportApi.events(coords, sig)).resolves.toMatchObject({ total: 0 })
    await expect(reportApi.board(coords, sig)).resolves.toMatchObject({ total: 0 })
    await expect(reportApi.recommendations(coords, sig)).resolves.toMatchObject({ totalEligible: 0 })
    await expect(reportApi.candidatesList(coords, sig)).resolves.toMatchObject({ candidates: [] })
    await expect(reportApi.candidatesPut({ ...coords, candidate: candidateInputFromRecommendation(makeRecItem(), { status: 'picked' }) })).resolves.toMatchObject({ candidate: { productId: '1001' } })
    await expect(reportApi.candidatesOutcome({ ...coords, productId: '1001', outcome: 'hit' })).resolves.toMatchObject({ candidate: { productId: '1001' } })
    await expect(reportApi.candidatesPreferences({ ...coords, reset: true })).resolves.toMatchObject({ preferences: emptyPrefs })
    await expect(reportApi.candidatesRemove({ ...coords, productId: '1001' })).resolves.toMatchObject({ removed: true })

    fetchMock.mockResolvedValueOnce(new Response('bad', { status: 403 }))
    await expect(reportApi.meta(coords, sig)).rejects.toThrow('Report request failed (403)')

    // reportDefinition coverage
    expect(reportDefinition.match({ type: 'user/message', seq: 1, data: {} } as never)).toBeNull()
    const pubData = {
      batchId: 'b1', reportId: '1', lane: 'main', laneLabel: '大盘', date: '2026-09-22',
      executedAt: RUN_ID, runIds: [RUN_ID], eventCount: 1, categoriesCollected: 1,
      failedCount: 0, baselineCount: 0, noEventCount: 0, l1Counts: {}, includesBacklog: false,
      scopePrefixes: ['video'],
    }
    const matched = reportDefinition.match({ type: 'luopan/report-published', seq: 2, data: pubData } as never)
    expect(matched).toEqual({ id: '1', role: 'start' })
    expect(() => reportDefinition.start({} as never, { event: { type: 'other' } } as never)).toThrow('unexpected event')
    const started = reportDefinition.start({} as never, { event: { type: 'luopan/report-published', data: pubData } } as never)
    expect(started).toBe(pubData)
    expect(reportDefinition.update({ state: pubData } as never, {} as never)).toBe(pubData)
    expect(reportDefinition.buildViewNode({ start: undefined, state: undefined } as never)).toBeNull()
    expect(reportDefinition.buildViewNode({
      key: 'luopan-report:1',
      id: '1',
      start: { event: { seq: 5 }, location: { kind: 'session' } },
      state: pubData,
    } as never)).toMatchObject({ kind: 'luopan-report', anchorSeq: 5, data: pubData })
  })

  it('covers Host and Client plugin entries, prefill states, and ReportLink / ReportAutoOpen flows', async () => {
    const hostCtx = new Context()
    expect(HostEntry.name).toBe('ui-luopan-report')
    expect(HostEntry.inject).toEqual([])
    HostEntry.apply(hostCtx)

    // ReportLink retry & dismiss + null destination + abort before settle
    const { unmount: unmountNull } = render(<ReportLink destination={null} navigate={vi.fn()} t={t} />)
    unmountNull()
    let rejectPendingLink!: (err: unknown) => void
    const { unmount: unmountInFlightLink } = render(
      <ReportLink destination="s/1" navigate={() => new Promise((_res, rej) => { rejectPendingLink = rej })} t={t} />,
    )
    unmountInFlightLink()
    rejectPendingLink(new Error('late'))

    let linkCalls = 0
    const navFn = vi.fn(async () => {
      linkCalls++
      if (linkCalls === 1) throw new Error('offline')
    })
    render(<ReportLink destination="s/1" navigate={navFn} t={t} />)
    const retryBtn = await screen.findByRole('button', { name: zh.retry })
    fireEvent.click(retryBtn)
    await waitFor(() => { expect(navFn).toHaveBeenCalledTimes(2) })
    cleanup()

    render(<ReportLink destination="s/1" navigate={() => Promise.reject(new Error('denied'))} t={t} />)
    fireEvent.click(await screen.findByRole('button', { name: zh.dismiss }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    cleanup()

    // ReportAutoOpen null, abort before settle, failure + retry
    const { unmount: unmountAutoNull } = render(<ReportAutoOpen reportId={null} openReport={vi.fn()} t={t} />)
    unmountAutoNull()
    let rejectPendingAuto!: (err: unknown) => void
    const { unmount: unmountInFlightAuto } = render(
      <ReportAutoOpen reportId="1" openReport={() => new Promise((_res, rej) => { rejectPendingAuto = rej })} t={t} />,
    )
    unmountInFlightAuto()
    rejectPendingAuto(new Error('late'))
    let autoCalls = 0
    const openAuto = vi.fn(async () => {
      autoCalls++
      if (autoCalls === 1) throw new Error('fail')
    })
    render(<ReportAutoOpen reportId="1" openReport={openAuto} t={t} />)
    fireEvent.click(await screen.findByRole('button', { name: zh.retry }))
    await waitFor(() => { expect(openAuto).toHaveBeenCalledTimes(2) })
    cleanup()

    // ClientEntry.apply wiring with URL params (?session=...&report=1&view=recommendations)
    window.history.replaceState(null, '', `/?session=${SESSION_ID}&report=1&view=recommendations`)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      batchId: 'b1', reportId: '1', lane: 'main', laneLabel: '大盘', date: '2026-09-22',
      executedAt: RUN_ID, runIds: [RUN_ID], eventCount: 1, categoriesCollected: 1,
      failedCount: 0, baselineCount: 0, noEventCount: 0, l1Counts: {}, includesBacklog: false,
      scopePrefixes: ['video'], scopes: [], eventTypes: [], scopeCounts: {}, candidatesEnabled: false,
    }), { status: 200 })))

    const registeredSlots = new Map<string, { inject: (...args: unknown[]) => unknown }>()
    let registeredTabSpec: { canOpen: (addr: string) => boolean; title: () => string } | undefined
    const openResourceIn = vi.fn()
    const openSession = vi.fn()
    const refresh = vi.fn(async () => {})
    const setDraft = vi.fn()
    const focus = vi.fn()
    let inputSnapshot = { draft: '', attachmentIds: [] as string[], phase: 'plain' }
    let focusedTool: string | null = null
    let scopeAvailable = true

    const clientCtx = new Context()
    clientCtx.provide('locale', {
      register: () => () => {},
      bind: () => (key: string) => key,
    } as never)
    clientCtx.provide('uiConversation', { events: { register: () => () => {} } } as never)
    clientCtx.provide('sidebarRightTabs', {
      register: (spec: typeof registeredTabSpec) => {
        registeredTabSpec = spec
        return () => {}
      },
    } as never)
    clientCtx.provide('sidebarRight', { openResourceIn } as never)
    clientCtx.provide('uiWorkspace', { openSession } as never)
    clientCtx.provide('sessions', {
      refresh,
      scope: () => (scopeAvailable ? {} : undefined),
    } as never)
    clientCtx.provide('conversation', {
      input: {
        for: () => ({
          state: { getSnapshot: () => inputSnapshot },
          setDraft,
          focus,
        }),
      },
      toolFocus: {
        storeFor: () => ({ getSnapshot: () => focusedTool }),
      },
    } as never)
    clientCtx.provide('slots', {
      inject: (name: string, fn: () => unknown) => {
        void name
        fn()
      },
      register: (spec: { name: string; inject: (...args: unknown[]) => unknown }) => {
        registeredSlots.set(spec.name, spec)
        return () => {}
      },
    } as never)

    ClientEntry.apply(clientCtx)
    expect(registeredTabSpec?.canOpen(ADDRESS)).toBe(true)
    expect(registeredTabSpec?.canOpen('invalid')).toBe(false)
    expect(registeredTabSpec?.title()).toBe('title')

    const cardInjected = registeredSlots.get('conversation.chat.node')?.inject(brandString<SessionId>(SESSION_ID)) as {
      openReport: (id: string, view?: string) => void
    }
    cardInjected.openReport('1', 'recommendations')
    expect(openResourceIn).toHaveBeenLastCalledWith(SESSION_ID, ADDRESS, { params: { view: 'recommendations' } })
    cardInjected.openReport('1')
    expect(openResourceIn).toHaveBeenLastCalledWith(SESSION_ID, ADDRESS, { params: { view: 'events' } })

    const tabInjected = registeredSlots.get('sidebar.right.pane.tab')?.inject() as {
      prefill: (sid: string, text: string) => 'filled' | 'occupied'
    }
    expect(tabInjected.prefill(SESSION_ID, 'hello')).toBe('filled')
    expect(setDraft).toHaveBeenCalledWith('hello')
    inputSnapshot = { draft: 'existing', attachmentIds: [], phase: 'plain' }
    expect(tabInjected.prefill(SESSION_ID, 'hello')).toBe('occupied')
    inputSnapshot = { draft: '', attachmentIds: [], phase: 'plain' }
    focusedTool = 'some-tool'
    expect(tabInjected.prefill(SESSION_ID, 'hello')).toBe('occupied')
    focusedTool = null
    scopeAvailable = false
    expect(() => tabInjected.prefill(SESSION_ID, 'hello')).toThrow('no input scope')

    const overlayInjected = registeredSlots.get('shell.overlay')?.inject() as {
      destination: string | null
      navigate: (signal: AbortSignal) => Promise<void>
    }
    expect(overlayInjected.destination).toBe(`${SESSION_ID}/1`)
    await overlayInjected.navigate(new AbortController().signal)
    expect(openSession).toHaveBeenCalledWith(SESSION_ID)
    // Aborted signal before openSession
    const abortedCtrl = new AbortController()
    refresh.mockImplementationOnce(async () => { abortedCtrl.abort() })
    await overlayInjected.navigate(abortedCtrl.signal)
    expect(openSession).toHaveBeenCalledTimes(1)

    const headerInjected = registeredSlots.get('conversation.session.header.actions')?.inject(
      brandString<SessionId>(SESSION_ID),
    ) as { reportId: string | null; openReport: (id: string, sig: AbortSignal) => Promise<void> }
    expect(headerInjected.reportId).toBe('1')
    await headerInjected.openReport('1', new AbortController().signal)
    expect(openResourceIn).toHaveBeenLastCalledWith(SESSION_ID, ADDRESS, { params: { view: 'recommendations' } })
    const preAborted = new AbortController()
    preAborted.abort()
    await headerInjected.openReport('1', preAborted.signal).catch((_error: unknown) => {})
    // URL without ?view= passes no params object to openResourceIn
    window.history.replaceState(null, '', `/?session=${SESSION_ID}&report=1`)
    ClientEntry.apply(clientCtx)
    const plainHeader = registeredSlots.get('conversation.session.header.actions')?.inject(
      brandString<SessionId>(SESSION_ID),
    ) as { openReport: (id: string, sig: AbortSignal) => Promise<void> }
    await plainHeader.openReport('1', new AbortController().signal)
    expect(openResourceIn).toHaveBeenLastCalledWith(SESSION_ID, ADDRESS, {})
    // Abort signal mid-flight during meta fetch
    const midAbort = new AbortController()
    vi.stubGlobal('fetch', vi.fn(async () => {
      midAbort.abort()
      return new Response(JSON.stringify({
        batchId: 'b1', reportId: '1', lane: 'main', laneLabel: '大盘', date: '2026-09-22',
        executedAt: RUN_ID, runIds: [RUN_ID], eventCount: 1, categoriesCollected: 1,
        failedCount: 0, baselineCount: 0, noEventCount: 0, l1Counts: {}, includesBacklog: false,
        scopePrefixes: ['video'], scopes: [], eventTypes: [], scopeCounts: {}, candidatesEnabled: false,
      }), { status: 200 })
    }))
    const callsBefore = openResourceIn.mock.calls.length
    await plainHeader.openReport('1', midAbort.signal)
    expect(openResourceIn.mock.calls.length).toBe(callsBefore)

    const otherHeader = registeredSlots.get('conversation.session.header.actions')?.inject(
      brandString<SessionId>('luopan-main-2026-09-23'),
    ) as { reportId: string | null }
    expect(otherHeader.reportId).toBeNull()

    // Also cover ClientEntry.apply when URL has no ?session/&report params
    window.history.replaceState(null, '', '/')
    ClientEntry.apply(clientCtx)
    const emptyOverlay = registeredSlots.get('shell.overlay')?.inject() as {
      destination: string | null
      navigate: (signal: AbortSignal) => Promise<void>
    }
    expect(emptyOverlay.destination).toBeNull()
    await emptyOverlay.navigate(new AbortController().signal)
    await clientCtx.fiber.dispose()
  })
})

describe('Recommendations, two-stage feedback, preferences, and attribution UI', () => {
  it('supports Stage 1 pick & 1-click skip with backup fill, shop muting, preference management, and Stage 2 outcome attribution', async () => {
    const item1 = makeRecItem({
      productId: '1001',
      title: '真丝小方巾',
      shop: '梵奇旗舰店',
      signal: 'steady_climber',
      cautions: ['flagship_shop'],
      categoryAdjustment: 'boosted',
    })
    const item2 = makeRecItem({
      productId: '1002',
      title: '急升防晒帽',
      scopeKey: 'video_order_帽子',
      leafCategory: '帽子',
      shop: '海风专供店',
      url: '',
      image: '',
      price: '',
      payAmount: '',
      signal: 'surging_dark_horse',
      cautions: ['single_round_spike'],
      categoryAdjustment: 'downweighted',
      consecutiveRounds: 1,
    })
    const item3 = makeRecItem({
      productId: '1003',
      title: '',
      scopeKey: 'video_order_太阳镜',
      leafCategory: '',
      category: '太阳镜',
      shop: '',
      signal: 'high_new_entry',
      cautions: [],
      categoryAdjustment: undefined,
    })
    const backup1 = makeRecItem({
      productId: '1004',
      title: '同店备份款',
      shop: '海风专供店',
    })
    const backup2 = makeRecItem({
      productId: '1005',
      title: '递补冰袖款',
      scopeKey: 'video_order_冰袖',
      leafCategory: '冰袖',
      shop: '清凉源头厂',
      categoryAdjustment: undefined,
    })

    let prefs: PreferenceSummary = {
      mutedShops: [],
      downweightedCategories: ['帽子'],
      boostedCategories: ['丝巾'],
      spikePenalty: 8,
      dismissedCount: 0,
    }
    const existingPendingDue = makeCandidate({
      productId: '9000',
      title: '待回填老款围巾',
      shop: '',
      rank: undefined,
      price: '',
      url: '',
      image: '',
      outcome: 'pending',
      followUpDue: true,
      liveCheck: { status: 'dropped' },
    })

    const api: ReportApi = {
      meta: vi.fn(async () => ({
        batchId: 'b1', reportId: '1', lane: 'main', laneLabel: '大盘', date: '2026-09-22',
        executedAt: RUN_ID, runIds: [RUN_OLD, RUN_ID], eventCount: 5, categoriesCollected: 3,
        failedCount: 0, baselineCount: 0, noEventCount: 0, l1Counts: {}, includesBacklog: true,
        scopePrefixes: ['video_order'], scopes: ['video_order_丝巾', 'video_order_帽子'],
        scopeCounts: { video_order_丝巾: 2, video_order_帽子: 2 },
        eventTypes: ['NEW_ENTRY', 'RANK_UP_50'],
        candidatesEnabled: true,
      })),
      events: vi.fn(async () => ({
        rows: [{
          scopeKey: 'video_order_丝巾', productId: '3001', title: '列表丝巾款', shop: '好店',
          url: 'https://example.test/3001', image: 'https://example.test/3001.jpg', leafCategory: '丝巾', categoryL3: '', category: '配饰',
          industry: '服饰', payAmount: '500~750', rankPrevious: 20, rankDelta: -5, eventType: 'OTHER',
          rankCurrent: 25, price: '¥39', runId: RUN_OLD,
        }, {
          scopeKey: 'video_order_丝巾', productId: '1001', title: '已出单丝巾异动行', shop: '',
          url: '', image: '', leafCategory: '丝巾', categoryL3: '', category: '配饰',
          industry: '服饰', payAmount: '', eventType: 'OTHER', rankCurrent: 8, price: '¥59', runId: RUN_ID,
        }, {
          scopeKey: 'video_order_丝巾', productId: '3002', title: '持平丝巾款', shop: '',
          url: '', image: '', leafCategory: '', categoryL3: '', category: '',
          industry: '', payAmount: '', rankPrevious: 30, rankDelta: 0, eventType: 'OTHER',
          rankCurrent: 30, price: '',
        }, {
          scopeKey: 'video_order_丝巾', productId: '3003', title: '无名次异动款', shop: '',
          url: '', image: '', leafCategory: '', categoryL3: '', category: '',
          industry: '', payAmount: '', eventType: 'OTHER', price: '',
        }],
        total: 4,
        nextCursor: null,
      })),
      board: vi.fn(async () => ({
        rows: [{
          scopeKey: 'video_order_丝巾', productId: '4001', title: '榜单真丝款', shop: '榜单店',
          url: '', image: '', leafCategory: '丝巾', categoryL3: '', category: '配饰',
          industry: '服饰', payAmount: '1000~2500', rank: 6, priceRange: '¥69',
          clicks: '500~750', cardOrderCount: '50~75', change: 'unchanged', rankPrevious: 6, rankDelta: 0,
        }, {
          scopeKey: 'video_order_丝巾', productId: '4002', title: '榜单空指标款', shop: '',
          url: '', image: '', leafCategory: '', categoryL3: '', category: '',
          industry: '', payAmount: '', rank: 9, priceRange: '¥29',
          clicks: '', cardOrderCount: '', change: 'new',
        }],
        total: 2,
        nextCursor: null,
        runId: RUN_ID,
      })),
      recommendations: vi.fn(async () => ({
        items: [item1, item2, item3],
        backups: [backup1, backup2],
        totalEligible: 5,
        candidatesEnabled: true,
        pickedCount: 1,
        pendingFollowUpCount: 1,
        dueFollowUpCount: 1,
        feedbackReminderDays: 3,
        preferences: prefs,
      })),
      candidatesList: vi.fn(async () => ({
        candidates: [existingPendingDue],
        feedbackReminderDays: 3,
        preferences: prefs,
      })),
      candidatesPut: vi.fn(async ({ candidate }: CandidatesPutRequest) => {
        if (candidate.status === 'dismissed') {
          prefs = {
            ...prefs,
            mutedShops: candidate.dismissReason === 'shop_unfollowable' && candidate.shop !== ''
              ? [...prefs.mutedShops, candidate.shop]
              : prefs.mutedShops,
            downweightedCategories: candidate.dismissReason === 'category_mismatch'
              ? [...new Set([...prefs.downweightedCategories, candidate.category])]
              : prefs.downweightedCategories,
            dismissedCount: prefs.dismissedCount + 1,
          }
          return {
            candidate: makeCandidate({
              productId: candidate.productId,
              title: candidate.title,
              shop: candidate.shop,
              category: candidate.category,
              status: 'dismissed',
              dismissReason: candidate.dismissReason ?? 'other',
            }),
            preferences: prefs,
          }
        }
        return {
          candidate: makeCandidate({
            productId: candidate.productId,
            title: candidate.title,
            shop: candidate.shop,
            category: candidate.category,
            ...(candidate.rank === undefined ? {} : { rank: candidate.rank }),
            price: candidate.price,
            status: 'picked',
            outcome: 'pending',
            followUpDue: false,
            liveCheck: { status: 'holding', latestRank: candidate.rank ?? 10 },
          }),
          preferences: prefs,
        }
      }),
      candidatesOutcome: vi.fn(async ({ productId, outcome }: CandidatesOutcomeRequest) => ({
        candidate: makeCandidate({
          productId,
          title: productId === '9000' ? '待回填老款围巾' : '真丝小方巾',
          outcome,
          liveCheck: productId === '9000'
            ? { status: 'dropped' }
            : { status: 'holding', latestRank: 8 },
        }),
        preferences: prefs,
      })),
      candidatesPreferences: vi.fn(async (req: CandidatesPreferencesRequest) => {
        if (req.reset === true) {
          prefs = { ...prefs, mutedShops: [], downweightedCategories: [] }
        } else {
          if (req.unmuteShop !== undefined) {
            prefs = { ...prefs, mutedShops: prefs.mutedShops.filter(s => s !== req.unmuteShop) }
          }
          if (req.restoreCategory !== undefined) {
            prefs = { ...prefs, downweightedCategories: prefs.downweightedCategories.filter(c => c !== req.restoreCategory) }
          }
        }
        return { preferences: prefs }
      }),
      candidatesRemove: vi.fn(async () => ({ removed: true, preferences: prefs })),
    }

    const prefill = vi.fn(() => 'filled' as const)
    let navParams: SidebarRightNavigationParams = { view: 'recommendations' }
    let navRev = 1

    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600)

    const recordUiAction = vi.fn()
    const { rerender } = render(
      <ReportPanel
        {...standardSeat}
        useTabInfo={() => tabInfo(ADDRESS, navParams, navRev)}
        api={api}
        prefill={prefill}
        recordUiAction={recordUiAction}
        t={t}
      />,
    )

    // Opens directly on 推荐选品 view because params.view === 'recommendations'
    expect(await screen.findByText('真丝小方巾')).toBeTruthy()
    expect(screen.getByText('稳步连涨')).toBeTruthy()
    expect(screen.getByText('黑马急升')).toBeTruthy()
    expect(screen.getByText('高开新进')).toBeTruthy()
    const card1 = screen.getByText('真丝小方巾').closest('article')!
    expect(within(card1).getByText('#96 → #42 → #8')).toBeTruthy()
    // Due follow-up banner is shown for 9000
    expect(screen.getByText(/已满 3 天待回填/)).toBeTruthy()

    // Enlarge recommendation thumbnail
    fireEvent.click(screen.getByRole('button', { name: '放大查看 真丝小方巾 主图' }))
    const dialog = await screen.findByRole('dialog', { name: '商品主图预览' })
    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })

    // Ask about product on item1
    fireEvent.click(within(card1).getByRole('button', { name: '追问此品' }))
    expect(prefill).toHaveBeenLastCalledWith(SESSION_ID, expect.stringContaining('productId="1001"'))

    // Pick item1 -> transitions to ✓ 已在测款库 & updates 测款库 (2) badge!
    fireEvent.click(within(card1).getByRole('button', { name: '✓ 加入测款' }))
    expect(await within(card1).findByRole('button', { name: '✓ 已在测款库' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '测款库 (2)' })).toBeTruthy()

    // Skip item2: open inline pills, cancel first, then skip with shop_unfollowable
    // Skipping '海风专供店' skips backup1 (same muted shop) and fills backup2 ('递补冰袖款')!
    const card2 = screen.getByText('急升防晒帽').closest('article')!
    fireEvent.click(within(card2).getByRole('button', { name: '✕ 跳过' }))
    fireEvent.click(within(card2).getByRole('button', { name: '取消' }))
    fireEvent.click(within(card2).getByRole('button', { name: '✕ 跳过' }))
    fireEvent.click(within(card2).getByRole('button', { name: '品牌/专供跟不了' }))

    expect(await screen.findByText('递补冰袖款')).toBeTruthy()
    expect(screen.queryByText('急升防晒帽')).toBeNull()
    expect(screen.queryByText('同店备份款')).toBeNull()

    // Skip item3 (empty title -> renders productId '1003', empty shop) with category_mismatch, and skip backup2 with 'other'
    const card3 = screen.getByText('1003').closest('article')!
    fireEvent.click(within(card3).getByRole('button', { name: '✕ 跳过' }))
    fireEvent.click(within(card3).getByRole('button', { name: '品类/风格不做' }))
    await waitFor(() => { expect(screen.queryByText('1003')).toBeNull() })

    const card5 = screen.getByText('递补冰袖款').closest('article')!
    fireEvent.click(within(card5).getByRole('button', { name: '✕ 跳过' }))
    fireEvent.click(within(card5).getByRole('button', { name: '直接跳过' }))
    await waitFor(() => { expect(screen.queryByText('递补冰袖款')).toBeNull() })

    // Manage preferences drawer: unmute shop, restore category, and reset preferences
    fireEvent.click(screen.getByRole('button', { name: '管理偏好' }))
    fireEvent.click(screen.getByRole('button', { name: '取消屏蔽店铺：海风专供店' }))
    await waitFor(() => { expect(api.candidatesPreferences).toHaveBeenCalledWith(expect.objectContaining({ unmuteShop: '海风专供店' })) })
    fireEvent.click(screen.getByRole('button', { name: '恢复类目权重：帽子' }))
    await waitFor(() => { expect(api.candidatesPreferences).toHaveBeenCalledWith(expect.objectContaining({ restoreCategory: '帽子' })) })
    fireEvent.click(screen.getByRole('button', { name: '重置偏好' }))
    await waitFor(() => { expect(api.candidatesPreferences).toHaveBeenCalledWith(expect.objectContaining({ reset: true })) })

    // Jump to 测款库 via clicking '✓ 已在测款库' on card1!
    const refreshedCard1 = (await screen.findByText('真丝小方巾')).closest('article')!
    fireEvent.click(within(refreshedCard1).getByRole('button', { name: '✓ 已在测款库' }))

    // Now in 测款库: verify dropped-off warning on '9000' and Stage 2 outcome attribution!
    const droppedCard = (await screen.findByText('待回填老款围巾')).closest('article')!
    expect(within(droppedCard).getByText(/掉榜预警/)).toBeTruthy()
    fireEvent.click(within(droppedCard).getByRole('button', { name: '✕ 没流量/测不动' }))
    // Dropped item + no_traffic -> reassuring market-faded attribution (NOT operational fault!)
    expect(await within(droppedCard).findByText(/短期投流\/直播脉冲熄火/)).toBeTruthy()
    expect(within(droppedCard).queryByRole('button', { name: '追问优化建议' })).toBeNull()

    // Active market item ('1001' holding #8) + clicks_no_orders -> conversion diagnosis + 1-click 追问优化建议!
    const activeCard = screen.getByText('真丝小方巾').closest('article')!
    fireEvent.click(within(activeCard).getByRole('button', { name: '有点击没转化' }))
    const optimizeBtn = await within(activeCard).findByRole('button', { name: '追问优化建议' })
    fireEvent.click(optimizeBtn)
    expect(prefill).toHaveBeenLastCalledWith(SESSION_ID, expect.stringContaining('有点击没转化'))

    // Toggle active outcome button again resets to pending; clicking '✓ 起量出单' shows positive hit note
    fireEvent.click(within(activeCard).getByRole('button', { name: '有点击没转化' }))
    await waitFor(() => { expect(within(activeCard).queryByRole('button', { name: '追问优化建议' })).toBeNull() })
    fireEvent.click(within(activeCard).getByRole('button', { name: '✓ 起量出单' }))
    expect(await within(activeCard).findByText(/高转化偏好/)).toBeTruthy()

    // Zoom image & Ask about product & Remove candidate in 测款库
    fireEvent.click(within(activeCard).getByRole('button', { name: '放大查看 真丝小方巾 主图' }))
    fireEvent.keyDown(await screen.findByRole('dialog', { name: '商品主图预览' }), { key: 'Escape' })
    fireEvent.click(within(activeCard).getByRole('button', { name: '追问此品' }))
    fireEvent.click(within(droppedCard).getByRole('button', { name: '追问此品' }))
    fireEvent.click(within(droppedCard).getByRole('button', { name: '移出' }))
    await waitFor(() => { expect(screen.queryByText('待回填老款围巾')).toBeNull() })

    // Expand skipped history: restore one to testing pool, undo skip on another
    fireEvent.click(screen.getByRole('button', { name: /已跳过记录/ }))
    const restoreBtns = screen.getAllByRole('button', { name: '改为加入测款' })
    fireEvent.click(restoreBtns[0]!)
    await waitFor(() => {
      const lastArg = vi.mocked(api.candidatesPut!).mock.calls.at(-1)?.[0]
      expect(lastArg?.candidate.status).toBe('picked')
    })
    const undoBtns = screen.getAllByRole('button', { name: '撤销跳过' })
    fireEvent.click(undoBtns[0]!)
    await waitFor(() => { expect(api.candidatesRemove).toHaveBeenCalled() })

    // Switch to 异动明细 via external navigation revision update (and test undefined params revision too!)
    navParams = undefined
    navRev = 2
    rerender(
      <ReportPanel
        {...standardSeat}
        useTabInfo={() => tabInfo(ADDRESS, navParams, navRev)}
        api={api}
        prefill={prefill}
        recordUiAction={recordUiAction}
        t={t}
      />,
    )
    navParams = { view: 'events' }
    navRev = 3
    rerender(
      <ReportPanel
        {...standardSeat}
        useTabInfo={() => tabInfo(ADDRESS, navParams, navRev)}
        api={api}
        prefill={prefill}
        recordUiAction={recordUiAction}
        t={t}
      />,
    )
    expect(await screen.findByText('列表丝巾款')).toBeTruthy()
    // Click 全部 chip & 全部 option inside 全部品类 listbox
    const catGroup = screen.getByRole('group', { name: '品类' })
    fireEvent.click(within(catGroup).getByRole('button', { name: '全部' }))
    fireEvent.click(within(catGroup).getByRole('button', { name: '全部品类' }))
    fireEvent.click(within(screen.getByRole('listbox', { name: '全部品类' })).getByRole('option', { name: '全部' }))

    // Multi-round selector + eventType filter + remove chip + catalog outside click / Escape
    const roundSelect = screen.getByRole('combobox', { name: '采集轮次' })
    fireEvent.change(roundSelect, { target: { value: RUN_ID } })
    const filterSelect = screen.getByRole('combobox', { name: '异动类型' })
    fireEvent.change(filterSelect, { target: { value: 'NEW_ENTRY' } })
    fireEvent.click(await screen.findByRole('button', { name: '移除筛选：新进榜' }))

    fireEvent.click(screen.getByRole('button', { name: '全部品类' }))
    expect(screen.getByRole('listbox', { name: '全部品类' })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Enter' })
    expect(screen.getByRole('listbox', { name: '全部品类' })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('listbox', { name: '全部品类' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '全部品类' }))
    fireEvent.pointerDown(screen.getByRole('listbox', { name: '全部品类' }))
    expect(screen.getByRole('listbox', { name: '全部品类' })).toBeTruthy()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('listbox', { name: '全部品类' })).toBeNull()

    // Quick-pick toggle & ask on 异动明细 row (with explicit round selected & unranked row '3003') and grid tile zoom!
    fireEvent.change(roundSelect, { target: { value: RUN_OLD } })
    const rowUnranked = (await screen.findByText('无名次异动款')).closest('article')!
    fireEvent.click(within(rowUnranked).getByRole('button', { name: '详情' }))
    fireEvent.click(within(rowUnranked).getByRole('button', { name: '追问此品' }))

    // Under 全部轮次 an event row is picked against its own round, not the batch's latest
    fireEvent.change(roundSelect, { target: { value: '' } })
    const row1 = (await screen.findByText('列表丝巾款')).closest('article')!
    fireEvent.click(within(row1).getByRole('button', { name: '✓ 加入测款' }))
    const pickedRowBtn = await within(row1).findByRole('button', { name: '✓ 已在测款库' })
    expect(vi.mocked(api.candidatesPut!).mock.calls.at(-1)?.[0].candidate).toMatchObject({ productId: '3001', runId: RUN_OLD })

    // A picked row whose outcome is already recorded (1001 → 起量出单) is not removed by the quick toggle
    const removeCallsBefore = vi.mocked(api.candidatesRemove!).mock.calls.length
    const hitRow = screen.getByText('已出单丝巾异动行').closest('article')!
    fireEvent.click(within(hitRow).getByRole('button', { name: '✓ 已在测款库' }))
    expect(await screen.findByText('该商品已回填测款结果，请到测款库管理')).toBeTruthy()
    expect(vi.mocked(api.candidatesRemove!).mock.calls.length).toBe(removeCallsBefore)
    expect(within(hitRow).getByRole('button', { name: '✓ 已在测款库' })).toBeTruthy()
    fireEvent.click(within(row1).getByRole('button', { name: '追问此品' }))
    // Clicking again unpicks it!
    fireEvent.click(pickedRowBtn)
    await waitFor(() => { expect(within(row1).getByRole('button', { name: '✓ 加入测款' })).toBeTruthy() })

    fireEvent.click(screen.getByRole('button', { name: '网格' }))
    const tile1 = (await screen.findByText('列表丝巾款')).closest('article')!
    fireEvent.click(within(tile1).getByRole('button', { name: '放大查看 列表丝巾款 主图' }))
    fireEvent.keyDown(await screen.findByRole('dialog', { name: '商品主图预览' }), { key: 'Escape' })
    fireEvent.click(within(tile1).getByRole('button', { name: '✓ 加入测款' }))

    // Switch to 榜单快照 and expand Details (both populated and empty clicks/cardOrderCount)
    fireEvent.click(screen.getByRole('button', { name: '列表' }))
    fireEvent.click(screen.getByRole('button', { name: '榜单快照' }))
    const boardArticle = (await screen.findByText('榜单真丝款')).closest('article')!
    fireEvent.click(within(boardArticle).getByRole('button', { name: '详情' }))
    expect(within(boardArticle).getByText('500~750')).toBeTruthy()
    expect(within(boardArticle).getByText('50~75')).toBeTruthy()
    const emptyMetricBoard = screen.getByText('榜单空指标款').closest('article')!
    fireEvent.click(within(emptyMetricBoard).getByRole('button', { name: '详情' }))
  })

  it('handles invalid addresses, loading/error retries, occupied/throwing prefill, blocked storage, and empty/pending states', async () => {
    // Invalid address alert
    render(
      <ReportPanel
        {...standardSeat}
        useTabInfo={() => tabInfo('dsh-resource://luopan-report/invalid')}
        api={{ meta: vi.fn(), events: vi.fn(), board: vi.fn() }}
        prefill={vi.fn()}
        t={t}
      />,
    )
    expect(screen.getByRole('alert').textContent).toBe(zh.unavailable)
    cleanup()

    // Blocked localStorage fallback
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })

    let metaCalls = 0
    let recCalls = 0
    let eventCalls = 0
    const emptyPrefs: PreferenceSummary = {
      mutedShops: [], downweightedCategories: [], boostedCategories: [], spikePenalty: 0, dismissedCount: 0,
    }
    const pendingCandidate = makeCandidate({
      productId: '8001',
      title: '',
      price: '',
      rank: undefined,
      outcome: 'no_traffic',
      followUpDue: false,
      liveCheck: undefined,
    })
    const climbingCandidate = makeCandidate({
      productId: '8002',
      title: '连涨款',
      outcome: 'pending',
      followUpDue: false,
      liveCheck: { status: 'still_climbing', latestRank: 2, rankDeltaFromPick: 6 },
    })
    const slippingCandidate = makeCandidate({
      productId: '8003',
      title: '滑落款',
      outcome: 'pending',
      followUpDue: false,
      liveCheck: { status: 'slipping', latestRank: 45, rankDeltaFromPick: -30 },
    })

    const api: ReportApi = {
      meta: vi.fn(async () => {
        metaCalls++
        if (metaCalls === 1) throw new Error('network')
        return {
          batchId: 'b1', reportId: '1', lane: 'main', laneLabel: '大盘', date: 'rawdate',
          executedAt: RUN_ID, runIds: ['not-iso'], eventCount: 0, categoriesCollected: 0,
          failedCount: 0, baselineCount: 0, noEventCount: 0, l1Counts: {}, includesBacklog: false,
          scopePrefixes: ['video_order'], scopes: ['video_order_配饰'],
          scopeCounts: {}, eventTypes: ['UNKNOWN_EVENT'], candidatesEnabled: true,
        }
      }),
      events: vi.fn(async () => {
        eventCalls++
        if (eventCalls === 1) throw new Error('events fail')
        return { rows: [], total: 0, nextCursor: null }
      }),
      board: vi.fn(async () => ({ rows: [], total: 0, nextCursor: null, runId: '' })),
      recommendations: vi.fn(async () => {
        recCalls++
        if (recCalls === 1) throw new Error('rec fail')
        return {
          items: [], backups: [], totalEligible: 0, candidatesEnabled: true,
          pickedCount: 1, pendingFollowUpCount: 1, dueFollowUpCount: 0, feedbackReminderDays: 3,
          preferences: emptyPrefs,
        }
      }),
      candidatesList: vi.fn(async () => ({
        candidates: [pendingCandidate, climbingCandidate, slippingCandidate],
        feedbackReminderDays: 3,
        preferences: { ...emptyPrefs, mutedShops: ['店A'] },
      })),
      candidatesPut: vi.fn(async () => { throw new Error('put fail') }),
      candidatesOutcome: vi.fn(async () => { throw new Error('outcome fail') }),
      candidatesPreferences: vi.fn(async () => { throw new Error('pref fail') }),
      candidatesRemove: vi.fn(async () => { throw new Error('remove fail') }),
    }

    let prefillMode: 'occupied' | 'throw' = 'occupied'
    const prefill = vi.fn(() => {
      if (prefillMode === 'throw') throw new Error('boom')
      return 'occupied' as const
    })

    render(
      <ReportPanel
        {...standardSeat}
        useTabInfo={() => tabInfo(ADDRESS)}
        api={api}
        prefill={prefill}
        t={t}
      />,
    )

    // Meta fails first -> click Retry
    fireEvent.click(await screen.findByRole('button', { name: '重试' }))
    // Events fails first -> click Retry -> empty state
    fireEvent.click(await screen.findByRole('button', { name: '重试' }))
    expect(await screen.findByText('没有匹配的商品')).toBeTruthy()

    // Occupied prefill toast & throwing prefill toast + Toast onDone
    fireEvent.click(screen.getByRole('button', { name: '追问报告' }))
    expect(await screen.findByText(zh.draftOccupied)).toBeTruthy()
    prefillMode = 'throw'
    fireEvent.click(screen.getByRole('button', { name: '追问报告' }))
    expect(await screen.findByText(zh.prefillFailed)).toBeTruthy()

    // Search open, non-Escape keydown, & blur
    fireEvent.click(screen.getByRole('button', { name: '搜索商品标题' }))
    const sbox = screen.getByRole('searchbox', { name: '搜索商品标题' })
    fireEvent.keyDown(sbox, { key: 'a' })
    fireEvent.blur(sbox)

    // Switch to 推荐选品: fails first -> Retry -> shows card, failed skip retains card, and failing preference update
    fireEvent.click(screen.getByRole('button', { name: '推荐选品' }))
    fireEvent.click(await screen.findByRole('button', { name: '重试' }))
    expect(await screen.findByText(zh['rec.empty'])).toBeTruthy()
    expect(screen.getByText(/跟进中/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '管理偏好' }))
    fireEvent.click(screen.getByRole('button', { name: '重置偏好' }))
    expect(await screen.findByText(zh['toast.actionFailed'])).toBeTruthy()

    // Jump to 测款库 via pending banner and exercise askOptimize, askProduct without rank, and failing outcome/remove
    fireEvent.click(screen.getByRole('button', { name: '查看测款库' }))
    const candArticle = (await screen.findByText('8001')).closest('article')!
    fireEvent.click(within(candArticle).getByRole('button', { name: '追问优化建议' }))
    fireEvent.click(within(candArticle).getByRole('button', { name: '追问此品' }))
    fireEvent.click(within(candArticle).getByRole('button', { name: '✓ 起量出单' }))
    await waitFor(() => { expect(api.candidatesOutcome).toHaveBeenCalled() })
    fireEvent.click(within(candArticle).getByRole('button', { name: '移出' }))
    await waitFor(() => { expect(api.candidatesRemove).toHaveBeenCalled() })
    cleanup()

    // Cover RecommendationsView without api.recommendations, failed skip keeping item, loadMoreFailed, and unmount during in-flight reads
    let failPage2 = true
    const apiPagedFail: ReportApi = {
      meta: vi.fn(async () => ({
        batchId: 'b1', reportId: '1', lane: 'main', laneLabel: '大盘', date: '2026-09-22',
        executedAt: RUN_ID, runIds: [], eventCount: 2, categoriesCollected: 1,
        failedCount: 0, baselineCount: 0, noEventCount: 0, l1Counts: {}, includesBacklog: false,
        scopePrefixes: ['video_order'], scopes: [], scopeCounts: {}, eventTypes: [], candidatesEnabled: true,
      })),
      events: vi.fn(async (body: ReportEventsRequest, signal: AbortSignal) => {
        await Promise.resolve()
        if (signal.aborted) throw new Error('aborted')
        if (body.cursor === '0') {
          return {
            rows: [{
              scopeKey: 'video_order_丝巾', productId: '5001', title: '分页第一行', shop: '',
              url: '', image: '', leafCategory: '丝巾', categoryL3: '', category: '配饰',
              industry: '', payAmount: '', eventType: 'NEW_ENTRY', rankCurrent: 1, price: '¥39',
            }],
            total: 2,
            nextCursor: '1',
          }
        }
        if (failPage2) {
          failPage2 = false
          throw new Error('page 2 failed')
        }
        return {
          rows: [{
            scopeKey: 'video_order_丝巾', productId: '5002', title: '分页第二行', shop: '',
            url: '', image: '', leafCategory: '丝巾', categoryL3: '', category: '配饰',
            industry: '', payAmount: '', eventType: 'NEW_ENTRY', rankCurrent: 2, price: '¥39',
          }],
          total: 2,
          nextCursor: null,
        }
      }),
      board: vi.fn(async () => ({ rows: [], total: 0, nextCursor: null, runId: '' })),
      recommendations: vi.fn(async () => ({
        items: [makeRecItem({ productId: '7001', title: '跳失败保留款' })],
        backups: [],
        totalEligible: 1,
        candidatesEnabled: true,
        pickedCount: 0,
        pendingFollowUpCount: 0,
        dueFollowUpCount: 0,
        feedbackReminderDays: 3,
        preferences: emptyPrefs,
      })),
      candidatesList: vi.fn(async () => ({
        candidates: [
          makeCandidate({
            productId: '7002',
            title: '',
            rank: undefined,
            runId: undefined,
            signal: undefined,
            cautions: undefined,
            status: 'dismissed',
            dismissReason: undefined,
          }),
        ],
        feedbackReminderDays: 3,
        preferences: emptyPrefs,
      })),
      candidatesPut: vi.fn(async () => { throw new Error('put fail') }),
      candidatesOutcome: vi.fn(async () => { throw new Error('fail') }),
      candidatesPreferences: vi.fn(async () => ({ preferences: emptyPrefs })),
      candidatesRemove: vi.fn(async () => ({ removed: true, preferences: emptyPrefs })),
    }
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600)
    render(
      <ReportPanel
        {...standardSeat}
        useTabInfo={() => tabInfo(ADDRESS)}
        api={apiPagedFail}
        prefill={() => 'filled'}
        t={t}
      />,
    )
    expect(await screen.findByText('载入失败')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('分页第二行')).toBeTruthy()

    // Failed row pick & failed recommendation pick + skip retain visible item
    const failRow = screen.getByText('分页第一行').closest('article')!
    fireEvent.click(within(failRow).getByRole('button', { name: '✓ 加入测款' }))
    expect(await screen.findByText(zh['toast.actionFailed'])).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '推荐选品' }))
    const failSkipCard = (await screen.findByText('跳失败保留款')).closest('article')!
    fireEvent.click(within(failSkipCard).getByRole('button', { name: '✓ 加入测款' }))
    await waitFor(() => { expect(apiPagedFail.candidatesPut).toHaveBeenCalledTimes(2) })
    fireEvent.click(within(failSkipCard).getByRole('button', { name: '✕ 跳过' }))
    fireEvent.click(within(failSkipCard).getByRole('button', { name: '直接跳过' }))
    expect(await screen.findByText(zh['toast.actionFailed'])).toBeTruthy()
    expect(screen.getByText('跳失败保留款')).toBeTruthy()

    // Bare dismissed candidate in 测款库 (title='', no rank/runId/signal/cautions/dismissReason)
    fireEvent.click(screen.getByRole('button', { name: '测款库' }))
    expect(await screen.findByText(zh['cand.empty'])).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /已跳过记录/ }))
    expect(screen.getByText('7002')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '改为加入测款' }))
    await waitFor(() => { expect(apiPagedFail.candidatesPut).toHaveBeenCalledTimes(4) })
    cleanup()

    // Large first page (40 rows, total 80) pauses auto-load while lastIndex < rows.length - LOAD_AHEAD
    const fortyRows = Array.from({ length: 40 }, (_, idx) => ({
      scopeKey: 'video_order_丝巾',
      productId: String(60_000 + idx),
      title: `长列表商品${String(idx)}`,
      shop: '',
      url: '',
      image: '',
      leafCategory: '丝巾',
      categoryL3: '',
      category: '配饰',
      industry: '',
      payAmount: '',
      eventType: 'NEW_ENTRY',
      rankCurrent: idx + 1,
      price: '¥39',
    }))
    const eventsLarge = vi.fn(async () => ({ rows: fortyRows, total: 80, nextCursor: '40' }))
    render(
      <ReportPanel
        {...standardSeat}
        useTabInfo={() => tabInfo(ADDRESS)}
        api={{
          meta: vi.fn(async () => ({
            batchId: 'b1', reportId: '1', lane: 'main', laneLabel: '大盘', date: '2026-09-22',
            executedAt: RUN_ID, runIds: [RUN_ID], eventCount: 80, categoriesCollected: 1,
            failedCount: 0, baselineCount: 0, noEventCount: 0, l1Counts: {}, includesBacklog: false,
            scopePrefixes: ['video_order'], scopes: [], scopeCounts: {}, eventTypes: [], candidatesEnabled: false,
          })),
          events: eventsLarge,
          board: vi.fn(async () => ({ rows: [], total: 0, nextCursor: null, runId: '' })),
        }}
        prefill={() => 'filled'}
        t={t}
      />,
    )
    expect(await screen.findByText('已加载 40 / 80')).toBeTruthy()
    expect(eventsLarge).toHaveBeenCalledTimes(1)
    cleanup()

    // RecommendationsView opened via params when api.recommendations is undefined
    render(
      <ReportPanel
        {...standardSeat}
        useTabInfo={() => tabInfo(ADDRESS, { view: 'recommendations' })}
        api={{
          meta: vi.fn(async () => ({
            batchId: 'b1', reportId: '1', lane: 'main', laneLabel: '大盘', date: '2026-09-22',
            executedAt: RUN_ID, runIds: [], eventCount: 0, categoriesCollected: 0,
            failedCount: 0, baselineCount: 0, noEventCount: 0, l1Counts: {}, includesBacklog: false,
            scopePrefixes: ['video_order'], scopes: [], scopeCounts: {}, eventTypes: [], candidatesEnabled: false,
          })),
          events: vi.fn(async () => ({ rows: [], total: 0, nextCursor: null })),
          board: vi.fn(async () => ({ rows: [], total: 0, nextCursor: null, runId: '' })),
        }}
        prefill={() => 'filled'}
        t={t}
      />,
    )
    expect(await screen.findByText(zh['rec.empty'])).toBeTruthy()
    cleanup()

    // Unmount during in-flight meta, candidatesList, recommendations, and events (aborted branches + candidatesList catch)
    let resolveMeta!: (v: unknown) => void
    let rejectMeta!: (e: unknown) => void
    const u1 = render(
      <ReportPanel
        {...standardSeat}
        useTabInfo={() => tabInfo(ADDRESS)}
        api={{
          meta: () => new Promise((res) => { resolveMeta = res }) as never,
          events: vi.fn(),
          board: vi.fn(),
        }}
        prefill={() => 'filled'}
        t={t}
      />,
    )
    u1.unmount()
    resolveMeta({})

    const u2 = render(
      <ReportPanel
        {...standardSeat}
        useTabInfo={() => tabInfo(ADDRESS)}
        api={{
          meta: () => new Promise((_res, rej) => { rejectMeta = rej }) as never,
          events: vi.fn(),
          board: vi.fn(),
        }}
        prefill={() => 'filled'}
        t={t}
      />,
    )
    u2.unmount()
    rejectMeta(new Error('aborted'))

    let resolveRecs!: (v: unknown) => void
    let rejectRecs!: (e: unknown) => void
    let resolveList!: (v: unknown) => void
    let resolveEvents!: (v: unknown) => void
    let rejectEvents!: (e: unknown) => void
    const u3 = render(
      <ReportPanel
        {...standardSeat}
        useTabInfo={() => tabInfo(ADDRESS, { view: 'recommendations' })}
        api={{
          meta: vi.fn(async () => ({
            batchId: 'b1', reportId: '1', lane: 'main', laneLabel: '大盘', date: '2026-09-22',
            executedAt: RUN_ID, runIds: [], eventCount: 0, categoriesCollected: 0,
            failedCount: 0, baselineCount: 0, noEventCount: 0, l1Counts: {}, includesBacklog: false,
            scopePrefixes: ['video_order'], scopes: [], scopeCounts: {}, eventTypes: [], candidatesEnabled: true,
          })),
          events: () => new Promise((res) => { resolveEvents = res }) as never,
          board: vi.fn(),
          recommendations: () => new Promise((res) => { resolveRecs = res }) as never,
          candidatesList: () => new Promise((res) => { resolveList = res }) as never,
          candidatesPut: vi.fn(),
          candidatesOutcome: vi.fn(),
          candidatesPreferences: vi.fn(),
          candidatesRemove: vi.fn(),
        }}
        prefill={() => 'filled'}
        t={t}
      />,
    )
    await screen.findByRole('heading', { name: '大盘 · 09-22' })
    u3.unmount()
    resolveRecs({
      items: [], backups: [], totalEligible: 0, candidatesEnabled: true,
      pickedCount: 0, pendingFollowUpCount: 0, dueFollowUpCount: 0,
      feedbackReminderDays: 3, preferences: emptyPrefs,
    })
    resolveList({ candidates: [], feedbackReminderDays: 3, preferences: emptyPrefs })

    const u4 = render(
      <ReportPanel
        {...standardSeat}
        useTabInfo={() => tabInfo(ADDRESS, { view: 'recommendations' })}
        api={{
          meta: vi.fn(async () => ({
            batchId: 'b1', reportId: '1', lane: 'main', laneLabel: '大盘', date: '2026-09-22',
            executedAt: RUN_ID, runIds: [], eventCount: 0, categoriesCollected: 0,
            failedCount: 0, baselineCount: 0, noEventCount: 0, l1Counts: {}, includesBacklog: false,
            scopePrefixes: ['video_order'], scopes: [], scopeCounts: {}, eventTypes: [], candidatesEnabled: true,
          })),
          events: () => new Promise((_res, rej) => { rejectEvents = rej }) as never,
          board: vi.fn(),
          recommendations: () => new Promise((_res, rej) => { rejectRecs = rej }) as never,
          candidatesList: () => Promise.reject(new Error('list err')),
          candidatesPut: vi.fn(),
          candidatesOutcome: vi.fn(),
          candidatesPreferences: vi.fn(),
          candidatesRemove: vi.fn(),
        }}
        prefill={() => 'filled'}
        t={t}
      />,
    )
    await screen.findByRole('heading', { name: '大盘 · 09-22' })
    fireEvent.click(screen.getByRole('button', { name: '异动明细' }))
    u4.unmount()
    rejectRecs(new Error('aborted'))
    rejectEvents(new Error('aborted'))

    const u5 = render(
      <ReportPanel
        {...standardSeat}
        useTabInfo={() => tabInfo(ADDRESS)}
        api={{
          meta: vi.fn(async () => ({
            batchId: 'b1', reportId: '1', lane: 'main', laneLabel: '大盘', date: '2026-09-22',
            executedAt: RUN_ID, runIds: [], eventCount: 0, categoriesCollected: 0,
            failedCount: 0, baselineCount: 0, noEventCount: 0, l1Counts: {}, includesBacklog: false,
            scopePrefixes: ['video_order'], scopes: [], scopeCounts: {}, eventTypes: [], candidatesEnabled: false,
          })),
          events: () => new Promise((res) => { resolveEvents = res }) as never,
          board: vi.fn(),
        }}
        prefill={() => 'filled'}
        t={t}
      />,
    )
    await screen.findByRole('heading', { name: '大盘 · 09-22' })
    u5.unmount()
    resolveEvents({ rows: [], total: 0, nextCursor: null })

    // Toast hold expiration calls onDone
    vi.useFakeTimers()
    try {
      render(
        <ReportPanel
          {...standardSeat}
          useTabInfo={() => tabInfo(ADDRESS)}
          api={{
            meta: vi.fn(async () => ({
              batchId: 'b1', reportId: '1', lane: 'main', laneLabel: '大盘', date: '2026-09-22',
              executedAt: RUN_ID, runIds: [], eventCount: 0, categoriesCollected: 0,
              failedCount: 0, baselineCount: 0, noEventCount: 0, l1Counts: {}, includesBacklog: false,
              scopePrefixes: ['video_order'], scopes: [], scopeCounts: {}, eventTypes: [], candidatesEnabled: false,
            })),
            events: vi.fn(async () => ({ rows: [], total: 0, nextCursor: null })),
            board: vi.fn(async () => ({ rows: [], total: 0, nextCursor: null, runId: '' })),
          }}
          prefill={() => 'occupied'}
          t={t}
        />,
      )
      await vi.runAllTimersAsync()
      fireEvent.click(screen.getByRole('button', { name: '追问报告' }))
      await vi.runAllTimersAsync()
    } finally {
      vi.useRealTimers()
    }
  })

  it('re-reads the testing pool when the reader returns, marks chat-written records, and drops a read overtaken by a write', async () => {
    const prefs: PreferenceSummary = {
      mutedShops: [], downweightedCategories: [], boostedCategories: [], spikePenalty: 0, dismissedCount: 0,
    }
    const panelPick = makeCandidate({ productId: '1001', title: '面板选入款', followUpDue: false })
    const chatPick = makeCandidate({ productId: '2002', title: '对话选入款', followUpDue: false, via: 'chat' })
    let listed: CandidateItem[] = [panelPick]
    const candidatesList = vi.fn(async () => ({ candidates: listed, feedbackReminderDays: 3, preferences: prefs }))
    const api: ReportApi = {
      meta: vi.fn(async () => ({
        batchId: 'b1', reportId: '1', lane: 'main', laneLabel: '大盘', date: '2026-09-22',
        executedAt: RUN_ID, runIds: [], eventCount: 0, categoriesCollected: 0,
        failedCount: 0, baselineCount: 0, noEventCount: 0, l1Counts: {}, includesBacklog: false,
        scopePrefixes: ['video_order'], scopes: [], scopeCounts: {}, eventTypes: [], candidatesEnabled: true,
      })),
      events: vi.fn(async () => ({ rows: [], total: 0, nextCursor: null })),
      board: vi.fn(async () => ({ rows: [], total: 0, nextCursor: null, runId: '' })),
      candidatesList,
      candidatesPut: vi.fn(),
      candidatesOutcome: vi.fn(async ({ productId, outcome }: CandidatesOutcomeRequest) => ({
        candidate: makeCandidate({ productId, title: '面板选入款', outcome, followUpDue: false }),
        preferences: prefs,
      })),
      candidatesPreferences: vi.fn(),
      candidatesRemove: vi.fn(),
    }
    render(
      <ReportPanel
        {...standardSeat}
        useTabInfo={() => tabInfo(ADDRESS, { view: 'candidates' })}
        api={api}
        prefill={() => 'filled'}
        t={t}
      />,
    )
    const panelCard = (await screen.findByText('面板选入款')).closest('article')!
    expect(within(panelCard).queryByText('对话写入')).toBeNull()
    const panelRoot = screen.getByRole('heading', { name: '大盘 · 09-22' }).closest('section')!

    // The Agent picked a product from the conversation; the pool is read again when the pointer returns
    listed = [chatPick, panelPick]
    fireEvent.pointerEnter(panelRoot)
    const chatCard = (await screen.findByText('对话选入款')).closest('article')!
    expect(within(chatCard).getByText('对话写入')).toBeTruthy()

    // Returning to the window reads it again
    const readsBeforeFocus = candidatesList.mock.calls.length
    fireEvent.focus(window)
    await waitFor(() => { expect(candidatesList.mock.calls.length).toBe(readsBeforeFocus + 1) })

    // A read that started before an outcome write must not overwrite the write's newer state
    let releaseStaleRead = (): void => {}
    let staleReadStarted = false
    candidatesList.mockImplementationOnce(() => new Promise((resolve) => {
      staleReadStarted = true
      releaseStaleRead = () => { resolve({ candidates: [chatPick, panelPick], feedbackReminderDays: 3, preferences: prefs }) }
    }))
    fireEvent.pointerEnter(panelRoot)
    await waitFor(() => { expect(staleReadStarted).toBe(true) })
    fireEvent.click(within(panelCard).getByRole('button', { name: '✓ 起量出单' }))
    expect(await within(panelCard).findByText(/高转化偏好/)).toBeTruthy()
    releaseStaleRead()
    await Promise.resolve()
    await Promise.resolve()
    expect(within(panelCard).getByText(/高转化偏好/)).toBeTruthy()
  })
})
