// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ChatNodeDataMap } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { LuopanReportPublished } from '@deepseek-ai/dsh-experimental-luopan-report/types'
import type { CandidatesPutRequest } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import type { PaneId, SidebarRightTabInfo, TabId } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { ReportApi } from '../src/client/api.ts'
import { ReportCard } from '../src/client/ReportCard.tsx'
import { ReportLink } from '../src/client/ReportLink.tsx'
import { ReportPanel } from '../src/client/ReportPanel.tsx'
import { zh } from '../src/client/locales.ts'

const SESSION_ID = 'luopan-main-2026-09-22'
const RUN_ID = '2026-09-22T01:00:00+08:00'

const report: LuopanReportPublished = {
  batchId: 'batch-1',
  reportId: '1',
  lane: 'main',
  laneLabel: '大盘',
  date: '2026-09-22',
  executedAt: RUN_ID,
  runIds: [RUN_ID],
  eventCount: 3,
  categoriesCollected: 4,
  failedCount: 1,
  baselineCount: 2,
  noEventCount: 0,
  l1Counts: { 配饰: 2 },
  includesBacklog: true,
  scopePrefixes: ['video'],
}

const chatPayload: ChatNodeDataMap['luopan-report'] = report

type CardProps = Parameters<typeof ReportCard>[0]
type PanelProps = Parameters<typeof ReportPanel>[0]

/** Stand-in for a framework seat neither report component invokes. */
function unused(): never {
  throw new Error('the report components read no framework seat')
}

/** Report namespace dictionary; `t` resolves a key the namespace lacks to the key itself, as the locale chain does. */
const dictionary: Record<string, string | undefined> = zh

const t: CardProps['t'] = (key, params) => Object.entries(params ?? {}).reduce(
  (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
  dictionary[key] ?? key,
)

/** The Chat Node the report Definition publishes for one `luopan/report-published` event. */
const node: CardProps['node'] = {
  key: 'luopan-report:1',
  kind: 'luopan-report',
  id: '1',
  target: 'chat',
  data: chatPayload,
  anchorSeq: 8,
  location: { kind: 'session' },
  visibility: 'visible',
}

/** Session- and global-scope standard kit shared by both report seats. */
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

/** The tab body share `sidebar.right.pane.tab` dispatches for one opened report. */
function tabInfo(address: string): SidebarRightTabInfo {
  return {
    sidebar: { expanded: true, fullscreen: false },
    panel: { id: brandString<PaneId>('luopan-report-pane'), isFloating: false },
    tab: {
      id: brandString<TabId>('luopan-report-tab'),
      kind: 'luopan-report',
      contentId: address,
      title: '大盘 · 2026-09-22',
      visible: true,
      navigation: { address, params: undefined, revision: 1 },
      signal: new AbortController().signal,
      actions: { openResource: unused, openTab: unused, close: unused, bindCommands: () => () => {} },
    },
  }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('Luopan report Chat card', () => {
  it('renders the logged summary and opens the full report by its stable id', () => {
    const openReport = vi.fn()
    const props: CardProps = {
      ...standardSeat,
      node,
      openReport,
      t,
      openFile: unused,
      inspectCall: unused,
      forkAt: unused,
      loadImage: () => Promise.reject(new Error('the report card loads no image')),
      useTurnData: () => undefined,
      useDisclosure: unused,
      useGroupAction: () => { throw new Error('unused group action') },
    }
    render(<ReportCard {...props} />)

    expect(screen.getByText('大盘异动')).toBeTruthy()
    expect(screen.getByText('3 条异动 · 覆盖 4 个二级类目')).toBeTruthy()
    expect(screen.getByText('批次冻结 · 2026-09-22 01:00 · 北京时间')).toBeTruthy()
    expect(screen.getByText('1 个类目采集异常')).toBeTruthy()
    expect(screen.queryByText('含此前积压')).toBeNull()
    expect(screen.queryByText(/基线/)).toBeNull()
    expect(screen.getByRole('table', { name: '一级类目异动分布' }).textContent).toContain('配饰2')
    fireEvent.click(screen.getByRole('button', { name: '查看完整报告' }))
    expect(openReport).toHaveBeenCalledWith('1')

    cleanup()
    render(<ReportCard {...props} node={{ ...node, data: {
      ...report, executedAt: '2026-09-21T17:00:00.150099Z', failedCount: 0,
      eventCount: 2145, l1Counts: { 服饰内衣: 311, 智能家居: 1118, 玩具乐器: 225, 个护家清: 491 },
    } }} />)
    expect(screen.getByText('批次冻结 · 2026-09-22 01:00 · 北京时间')).toBeTruthy()
    expect(screen.getByText('2,145 条异动 · 覆盖 4 个二级类目')).toBeTruthy()
    expect(screen.queryByText(/采集异常/)).toBeNull()
    expect(screen.getAllByRole('row').slice(1).map(row => row.textContent)).toEqual([
      '智能家居1,118', '个护家清491', '服饰内衣311', '玩具乐器225',
    ])

    cleanup()
    render(<ReportCard {...props} node={{ ...node, data: { ...report, eventCount: 0, failedCount: 0, l1Counts: {} } }} />)
    expect(screen.getByText('0 条异动 · 覆盖 4 个二级类目')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByRole('button', { name: '查看完整报告' })).toBeTruthy()
  })
})

/** Meta reply of the report above, as the Host route returns it. */
function reportMeta(failedCount = report.failedCount) {
  return {
    batchId: report.batchId,
    reportId: report.reportId,
    lane: report.lane,
    laneLabel: report.laneLabel,
    date: report.date,
    executedAt: report.executedAt,
    runIds: report.runIds,
    eventCount: report.eventCount,
    categoriesCollected: report.categoriesCollected,
    failedCount,
    baselineCount: report.baselineCount,
    noEventCount: report.noEventCount,
    l1Counts: report.l1Counts,
    includesBacklog: report.includesBacklog,
    scopePrefixes: ['video_order'],
    scopes: ['video_order_配饰', 'video_order_帽子'],
    scopeCounts: { video_order_配饰: 2, video_order_帽子: 1 },
    eventTypes: ['NEW_ENTRY'],
  }
}

const eventRow = {
  scopeKey: 'video_order_配饰', productId: '3842026839694508335', title: '网纱蝴蝶结丝巾', shop: '梵奇烈服配',
  url: 'https://example.test/p', image: 'https://example.test/i.jpg', leafCategory: '丝巾', categoryL3: '', category: '配饰', industry: '服饰内衣',
  payAmount: '5000~7500', rankPrevious: 177, rankDelta: 165, eventType: 'RANK_UP_150', rankCurrent: 12, price: '¥21-¥44.8',
}

/** A row the collector left without media or link, so only its product id identifies it. */
const linklessRow = { ...eventRow, productId: '3842026839694508336', title: '', url: '', image: '' }

type EventRow = Omit<typeof eventRow, 'rankPrevious' | 'rankDelta'> & { rankPrevious?: number; rankDelta?: number }

const { rankPrevious: _rankPrevious, rankDelta: _rankDelta, ...unrankedRow } = eventRow

/** A product that entered the board this round, so it has no previous rank. */
const newRow: EventRow = {
  ...unrankedRow, productId: '3842026839694508337', title: '新款渔夫帽', eventType: 'NEW_ENTRY',
  rankCurrent: 30, payAmount: '750~1000', price: '¥59',
}

/** Report API double: the given event rows, and a lane candidate store kept in memory. */
function reportApi(rows: readonly EventRow[] = [eventRow], failedCount = report.failedCount): ReportApi {
  return {
    meta: vi.fn(async () => reportMeta(failedCount)),
    events: vi.fn(async () => ({ rows: [...rows], total: rows.length, nextCursor: null })),
    board: vi.fn(async () => ({ rows: [], total: 0, nextCursor: null, runId: RUN_ID })),
    candidates: vi.fn(async () => ({ candidates: [] })),
    addCandidate: vi.fn(async ({ candidate }: CandidatesPutRequest) => ({
      candidate: { ...candidate, lane: 'main', addedAt: 1, source: { sessionId: SESSION_ID, reportId: '1', date: '2026-09-22' } },
    })),
    removeCandidate: vi.fn(async () => ({ removed: true })),
  }
}

describe('Luopan report sidebar', () => {
  it('loads report pages and prefills an editable question with the report coordinates pinned', async () => {
    const api = reportApi()
    const prefill = vi.fn(() => 'filled' as const)
    const address = `dsh-resource://luopan-report/${SESSION_ID}/1`
    const props: PanelProps = {
      ...standardSeat,
      useTabInfo: () => tabInfo(address),
      api,
      prefill,
      t,
    }
    render(<ReportPanel {...props} />)

    expect(await screen.findByRole('heading', { name: '大盘 · 09-22' })).toBeTruthy()
    await waitFor(() => { expect(api.events).toHaveBeenCalled() })
    fireEvent.click(screen.getByRole('button', { name: '追问报告' }))

    expect(prefill).toHaveBeenCalledWith(SESSION_ID, expect.stringContaining('reportId="1"'))
    expect(prefill).toHaveBeenCalledWith(SESSION_ID, expect.stringContaining('当前名次靠前'))
    expect(prefill).toHaveBeenCalledWith(SESSION_ID, expect.stringContaining('不要换算倍数'))
    expect(api.meta).toHaveBeenCalledWith({ sessionId: SESSION_ID, reportId: '1' }, expect.any(AbortSignal))
  })

  it('filters by board chip and keeps a picked product as a lane candidate to ask about', async () => {
    const api = reportApi()
    const prefill = vi.fn(() => 'filled' as const)
    const address = `dsh-resource://luopan-report/${SESSION_ID}/1`
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('aria-label') === '异动明细' ? 600 : 0
    })
    render(<ReportPanel {...standardSeat} useTabInfo={() => tabInfo(address)} api={api} prefill={prefill} t={t} />)

    fireEvent.click(await screen.findByRole('button', { name: '帽子1' }))
    await waitFor(() => {
      expect(api.events).toHaveBeenLastCalledWith(expect.objectContaining({ scopeKey: 'video_order_帽子' }), expect.any(AbortSignal))
    })
    const pick = await screen.findByRole('button', { name: '加入候选' })
    expect(pick.textContent).toBe('＋ 候选')
    fireEvent.click(pick)
    await waitFor(() => {
      const call = vi.mocked(api.addCandidate).mock.calls.at(-1)
      expect(call?.[0]).toMatchObject({
        sessionId: SESSION_ID,
        reportId: '1',
        candidate: { productId: eventRow.productId, rank: 12, price: '¥21-¥44.8' },
      })
      expect(call?.[1]).toBeInstanceOf(AbortSignal)
    })
    expect(await screen.findByText('1 件候选')).toBeTruthy()
    expect(screen.getByRole('button', { name: '移出候选' }).textContent).toBe('✓ 已候选')
    fireEvent.click(screen.getByRole('button', { name: '追问 1 件' }))

    expect(prefill).toHaveBeenCalledWith(SESSION_ID, expect.stringContaining(`商品 ID ${eventRow.productId}，榜单 video_order_配饰`))
    expect(prefill).toHaveBeenCalledWith(SESSION_ID, expect.stringContaining('全文不超过 400 字'))
  })

  it('opens the product page from a row title and enlarges its main image', async () => {
    const api = reportApi([eventRow, linklessRow])
    const address = `dsh-resource://luopan-report/${SESSION_ID}/1`
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('aria-label') === '异动明细' ? 600 : 0
    })
    render(<ReportPanel {...standardSeat} useTabInfo={() => tabInfo(address)} api={api} prefill={() => 'filled' as const} t={t} />)

    const link = await screen.findByRole('link', { name: '网纱蝴蝶结丝巾' })
    expect(link.getAttribute('href')).toBe(eventRow.url)
    expect(link.getAttribute('target')).toBe('_blank')
    expect(screen.getByText(linklessRow.productId)).toBeTruthy()
    expect(screen.queryByRole('link', { name: linklessRow.productId })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '放大查看 网纱蝴蝶结丝巾 主图' }))
    const dialog = await screen.findByRole('dialog', { name: '商品主图预览' })
    expect(dialog.querySelector('img')?.getAttribute('src')).toBe(eventRow.image)
    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  })

  it('states the report in one line and hides the failure count when nothing failed', async () => {
    const address = `dsh-resource://luopan-report/${SESSION_ID}/1`
    const failing = render(<ReportPanel {...standardSeat} useTabInfo={() => tabInfo(address)} api={reportApi()} prefill={() => 'filled' as const} t={t} />)
    expect(await screen.findByText('失败 1')).toBeTruthy()
    expect(screen.getByRole('heading', { name: '大盘 · 09-22' }).parentElement?.textContent)
      .toContain('3 条异动 · 4 个类目 · 失败 1 · 01:00 完成 · 含此前积压')
    expect(await screen.findByText('已加载 1 / 1')).toBeTruthy()
    expect(screen.queryByRole('combobox', { name: '采集轮次' })).toBeNull()
    failing.unmount()

    render(<ReportPanel {...standardSeat} useTabInfo={() => tabInfo(address)} api={reportApi([eventRow], 0)} prefill={() => 'filled' as const} t={t} />)
    const heading = await screen.findByRole('heading', { name: '大盘 · 09-22' })
    expect(heading.parentElement?.textContent).toContain('3 条异动 · 4 个类目 · 01:00 完成')
    expect(screen.queryByText(/失败/)).toBeNull()
  })

  it('leads each row with the climb or the rank to match the sort and abbreviates thousands', async () => {
    const api = reportApi([eventRow, newRow])
    const address = `dsh-resource://luopan-report/${SESSION_ID}/1`
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('aria-label') === '异动明细' ? 600 : 0
    })
    render(<ReportPanel {...standardSeat} useTabInfo={() => tabInfo(address)} api={api} prefill={() => 'filled' as const} t={t} />)

    expect((await screen.findByText('↑165')).tagName).toBe('STRONG')
    expect(screen.getByText('#177 → #12').tagName).toBe('SMALL')
    const fresh = within(screen.getByText('#30').closest('article')!)
    expect(fresh.getByText('新进榜').tagName).toBe('STRONG')
    expect(fresh.getByText('#30').tagName).toBe('SMALL')
    expect(screen.queryByText(/上轮/)).toBeNull()
    expect(screen.getByText('¥21–44.8')).toBeTruthy()
    expect(screen.getByText('支付 5k–7.5k')).toBeTruthy()
    expect(screen.getByText('支付 750–1k')).toBeTruthy()
    expect(screen.queryByText('支付金额区间')).toBeNull()
    expect(screen.getByTitle(eventRow.title)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '名次' }))
    await waitFor(() => {
      expect(api.events).toHaveBeenLastCalledWith(expect.objectContaining({ sort: 'rank' }), expect.any(AbortSignal))
    })
    expect((await screen.findByText('#12')).tagName).toBe('STRONG')
    expect(screen.getByText('↑165').tagName).toBe('SMALL')
    expect(within(screen.getByText('#30').closest('article')!).getByText('新进榜').tagName).toBe('SMALL')
    expect(screen.queryByText('#177 → #12')).toBeNull()
  })

  it('remembers the grid layout and shows each product as a tile with its badge and pick control', async () => {
    const address = `dsh-resource://luopan-report/${SESSION_ID}/1`
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('aria-label') === '异动明细' ? 600 : 0
    })
    const first = render(<ReportPanel {...standardSeat} useTabInfo={() => tabInfo(address)} api={reportApi([eventRow, newRow])} prefill={() => 'filled' as const} t={t} />)
    await screen.findByText('↑165')
    expect(screen.getByRole('button', { name: '列表' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: '网格' }))
    expect(localStorage.getItem('dsh.luopanReport.layout')).toBe('grid')
    first.unmount()

    const api = reportApi([eventRow, newRow])
    render(<ReportPanel {...standardSeat} useTabInfo={() => tabInfo(address)} api={api} prefill={() => 'filled' as const} t={t} />)
    expect((await screen.findByRole('button', { name: '网格' })).getAttribute('aria-pressed')).toBe('true')
    const badge = (await screen.findByText('↑165')).parentElement
    expect(badge?.firstElementChild?.textContent).toBe('↑165')
    expect(badge?.textContent).toBe('↑165#12')
    expect(screen.getByRole('link', { name: eventRow.title }).getAttribute('href')).toBe(eventRow.url)
    expect(screen.getByText('支付 5k–7.5k')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: '追问' })).toHaveLength(2)

    const picks = await screen.findAllByRole('button', { name: '加入候选' })
    expect(picks).toHaveLength(2)
    fireEvent.click(picks[0]!)
    await waitFor(() => { expect(api.addCandidate).toHaveBeenCalled() })
    expect((await screen.findByRole('button', { name: '移出候选' })).getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: '名次' }))
    const rankBadge = (await screen.findByText('#12')).parentElement
    expect(rankBadge?.firstElementChild?.textContent).toBe('#12')
    expect(rankBadge?.textContent).toBe('#12↑165')
  })

  it('keeps only the ask action on tiles when the Host keeps no candidates', async () => {
    const api = { ...reportApi(), candidates: vi.fn(async () => { throw new Error('no candidate routes') }) }
    const address = `dsh-resource://luopan-report/${SESSION_ID}/1`
    localStorage.setItem('dsh.luopanReport.layout', 'grid')
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('aria-label') === '异动明细' ? 600 : 0
    })
    render(<ReportPanel {...standardSeat} useTabInfo={() => tabInfo(address)} api={api} prefill={() => 'filled' as const} t={t} />)

    await screen.findByText('↑165')
    await waitFor(() => { expect(api.candidates).toHaveBeenCalled() })
    expect(screen.getByRole('button', { name: '追问' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '加入候选' })).toBeNull()
  })

  it('opens the search field from its icon and closes it with Escape', async () => {
    const api = reportApi()
    const address = `dsh-resource://luopan-report/${SESSION_ID}/1`
    render(<ReportPanel {...standardSeat} useTabInfo={() => tabInfo(address)} api={api} prefill={() => 'filled' as const} t={t} />)

    fireEvent.click(await screen.findByRole('button', { name: '搜索商品标题' }))
    const input = screen.getByRole('searchbox', { name: '搜索商品标题' })
    fireEvent.change(input, { target: { value: '丝巾' } })
    await waitFor(() => {
      expect(api.events).toHaveBeenLastCalledWith(expect.objectContaining({ search: '丝巾' }), expect.any(AbortSignal))
    })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(screen.getByRole('button', { name: '搜索商品标题' })).toBeTruthy()
  })

  it('names the ask action and keeps it reachable by keyboard in both layouts', async () => {
    const prefill = vi.fn(() => 'filled' as const)
    const address = `dsh-resource://luopan-report/${SESSION_ID}/1`
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('aria-label') === '异动明细' ? 600 : 0
    })
    render(<ReportPanel {...standardSeat} useTabInfo={() => tabInfo(address)} api={reportApi()} prefill={prefill} t={t} />)

    for (const layout of ['列表', '网格']) {
      fireEvent.click(await screen.findByRole('button', { name: layout }))
      const ask = await screen.findByRole('button', { name: '追问' })
      expect(ask.getAttribute('title')).toBe('追问')
      ask.focus()
      expect(document.activeElement).toBe(ask)
      fireEvent.click(ask)
      expect(prefill).toHaveBeenLastCalledWith(SESSION_ID, expect.stringContaining(`商品 ID ${eventRow.productId}`))
    }
    expect(prefill).toHaveBeenCalledTimes(2)
  })
})

describe('ReportLink', () => {
  it('offers a localized account switch that survives a gateway mount prefix', async () => {
    render(<ReportLink destination="luopan/report-7" navigate={() => Promise.reject(new Error('not this account'))} t={t} />)
    const link = await screen.findByRole('link', { name: zh.account })
    // Document-relative, so a mount in front of the gateway still reaches /__gw/login.
    expect(link.getAttribute('href')).toBe('__gw/login')
    expect(screen.getByRole('button', { name: zh.retry })).toBeTruthy()
    expect(screen.getByRole('button', { name: zh.dismiss })).toBeTruthy()
  })
})
