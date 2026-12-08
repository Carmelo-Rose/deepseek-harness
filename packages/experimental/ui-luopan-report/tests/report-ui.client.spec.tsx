// @vitest-environment jsdom

import { contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ChatNodeDataMap } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { LuopanReportPublished } from '@deepseek-ai/dsh-experimental-luopan-report/types'
import type { PaneId, SidebarRightTabInfo, TabId } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { ReportApi } from '../src/client/api.ts'
import { ReportCard } from '../src/client/ReportCard.tsx'
import { PicksCard } from '../src/client/PicksCard.tsx'
import { PicksPanel } from '../src/client/PicksPanel.tsx'
import {
  cheapestLead, createPickSelection, groupItems, multipleOf, parsePicksAddress, picksAddress, sellingPriceOf, textSegments,
} from '../src/client/picks-view.ts'
import { assembleRows, climbTrajectory, createPickReview, groupLibrary, showClimbRounds } from '../src/client/picks-review.ts'
import type { LuopanPicksPublished } from '@deepseek-ai/dsh-experimental-luopan-report/types'
import type { PickItemView, PicksItemsReply, PicksLibraryReply } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import { applyPicksLibraryChange } from '@deepseek-ai/dsh-experimental-luopan-report/src/picks-library-state.ts'
import { ReportLink } from '../src/client/ReportLink.tsx'
import { ReportPanel } from '../src/client/ReportPanel.tsx'
import { zh } from '../src/client/locales.ts'

const SESSION_ID = 'luopan-main-2026-09-22'
const RUN_ID = '2026-09-22T01:00:00+08:00'

function testPickReview() {
  const cards = new Map<string, PicksLibraryReply>()
  return createPickReview(async ({ sessionId, pickId, action }) => {
    const key = `${sessionId}/${pickId}`
    const current = cards.get(key) ?? { entries: [] }
    if (action.kind === 'read') return current
    const next = { entries: applyPicksLibraryChange(current.entries, action) }
    cards.set(key, next)
    return next
  })
}

async function clickLibraryAction(button: HTMLElement): Promise<void> {
  await act(async () => { fireEvent.click(button) })
}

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

/** Report API double: the given event rows, with no candidate routes. */
function reportApi(rows: readonly EventRow[] = [eventRow], failedCount = report.failedCount): ReportApi {
  return {
    meta: vi.fn(async () => reportMeta(failedCount)),
    events: vi.fn(async () => ({ rows: [...rows], total: rows.length, nextCursor: null })),
    board: vi.fn(async () => ({ rows: [], total: 0, nextCursor: null, runId: RUN_ID })),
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

  it('filters from a visible category chip and from the last category in the full list', async () => {
    const scopes = ['video_order_配饰', 'video_order_帽子', 'video_order_丝巾', 'video_order_围巾', 'video_order_腰带']
    const api = reportApi()
    api.meta = vi.fn(async () => ({
      ...reportMeta(),
      scopes,
      scopeCounts: {
        video_order_配饰: 5, video_order_帽子: 4, video_order_丝巾: 3, video_order_围巾: 2, video_order_腰带: 1,
      },
    }))
    const address = `dsh-resource://luopan-report/${SESSION_ID}/1`
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('aria-label') === '异动明细' ? 600 : 0
    })
    render(<ReportPanel {...standardSeat} useTabInfo={() => tabInfo(address)} api={api} prefill={() => 'filled' as const} t={t} />)

    const group = await screen.findByRole('group', { name: '品类' })
    const all = within(group).getByRole('button', { name: '全部' })
    expect(all.textContent).toBe('全部')
    expect(all.getAttribute('aria-pressed')).toBe('true')
    expect(within(group).getByRole('button', { name: '配饰' }).textContent).toBe('配饰')
    expect(within(group).queryByRole('button', { name: '腰带' })).toBeNull()
    expect(screen.queryByRole('button', { name: '加入候选' })).toBeNull()
    expect(screen.queryByText(/件候选/)).toBeNull()
    expect(screen.queryByText(/条异动/)).toBeNull()

    fireEvent.click(within(group).getByRole('button', { name: '帽子' }))
    await waitFor(() => {
      expect(api.events).toHaveBeenLastCalledWith(expect.objectContaining({ scopeKey: 'video_order_帽子' }), expect.any(AbortSignal))
    })
    expect(within(group).getByRole('button', { name: '帽子' }).getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(within(group).getByRole('button', { name: '全部品类' }))
    const list = screen.getByRole('listbox', { name: '全部品类' })
    const options = within(list).getAllByRole('option')
    expect(options.at(-1)?.textContent).toBe('腰带')
    fireEvent.click(options.at(-1)!)
    await waitFor(() => {
      expect(api.events).toHaveBeenLastCalledWith(expect.objectContaining({ scopeKey: 'video_order_腰带' }), expect.any(AbortSignal))
    })
    expect(within(group).getByRole('button', { name: '腰带' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByRole('listbox', { name: '全部品类' })).toBeNull()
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

  it('keeps the header to the lane and date, with the loaded count under the list', async () => {
    const address = `dsh-resource://luopan-report/${SESSION_ID}/1`
    render(<ReportPanel {...standardSeat} useTabInfo={() => tabInfo(address)} api={reportApi()} prefill={() => 'filled' as const} t={t} />)
    const heading = await screen.findByRole('heading', { name: '大盘 · 09-22' })
    expect(heading.parentElement?.textContent).toBe('大盘 · 09-22')
    expect(screen.queryByText(/条异动/)).toBeNull()
    expect(await screen.findByText('已加载 1 / 1')).toBeTruthy()
    expect(screen.queryByRole('combobox', { name: '采集轮次' })).toBeNull()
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
    const article = screen.getByText('↑165').closest('article')
    const details = within(article!).getByRole('button', { name: '详情' })
    expect(details.getAttribute('aria-expanded')).toBe('true')
    expect(within(article!).getByText('梵奇烈服配')).toBeTruthy()
    expect(within(article!).getByText('5k–7.5k')).toBeTruthy()
    expect(within(article!).getByText('支付金额')).toBeTruthy()
    fireEvent.click(details)
    expect(details.getAttribute('aria-expanded')).toBe('false')
    expect(within(article!).queryByText('梵奇烈服配')).toBeNull()
    fireEvent.click(details)
    expect(within(article!).getByText('梵奇烈服配')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '名次' }))
    await waitFor(() => {
      expect(api.events).toHaveBeenLastCalledWith(expect.objectContaining({ sort: 'rank' }), expect.any(AbortSignal))
    })
    expect((await screen.findByText('#12')).tagName).toBe('STRONG')
    expect(screen.getByText('↑165').tagName).toBe('SMALL')
    expect(within(screen.getByText('#30').closest('article')!).getByText('新进榜').tagName).toBe('SMALL')
    expect(screen.queryByText('#177 → #12')).toBeNull()
  })

  it('remembers the grid layout and shows each product as a tile with its badge', async () => {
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
    expect(screen.getByText('¥21–44.8')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '追问' })).toBeNull()
    expect(screen.queryByRole('button', { name: '加入候选' })).toBeNull()
    expect(screen.getAllByRole('button', { name: '追问报告' })).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: '名次' }))
    const rankBadge = (await screen.findByText('#12')).parentElement
    expect(rankBadge?.firstElementChild?.textContent).toBe('#12')
    expect(rankBadge?.textContent).toBe('#12↑165')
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
    const prefill = vi.fn((_sessionId: string, _text: string) => 'filled' as const)
    const address = `dsh-resource://luopan-report/${SESSION_ID}/1`
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('aria-label') === '异动明细' ? 600 : 0
    })
    render(<ReportPanel {...standardSeat} useTabInfo={() => tabInfo(address)} api={reportApi()} prefill={prefill} t={t} />)

    for (const layout of ['列表', '网格']) {
      fireEvent.click(await screen.findByRole('button', { name: layout }))
      const asks = screen.getAllByRole('button', { name: '追问报告' })
      expect(asks).toHaveLength(1)
      const ask = asks[0]!
      expect(ask.getAttribute('title')).toBe('追问报告')
      ask.focus()
      expect(document.activeElement).toBe(ask)
      fireEvent.click(ask)
      expect(prefill).toHaveBeenLastCalledWith(SESSION_ID, expect.stringContaining('最值得关注的至多 5 个商品'))
      expect(prefill.mock.calls.at(-1)?.[1]).not.toContain(`商品 ID ${eventRow.productId}`)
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

const picksCard: LuopanPicksPublished = {
  batchId: 'picks-1', pickId: '1', category: '围巾', source: 'grok', date: '2026-11-24',
  importedAt: '2026-11-24T09:30:00.000+08:00', dataWindow: '11/15~11/21（近 7 天）',
  total: 4, counts: { 推荐: 2, 候补: 1, 需要人看: 1 }, revision: 1,
}

function pickItem(overrides: Partial<PickItemView>): PickItemView {
  return {
    seq: 1, verdict: '推荐', title: '刺绣围巾礼盒', productId: '3851330819125805497',
    compassUrl: 'https://compass.example/detail?product_id=3851330819125805497', image: 'https://img.example/1.jpg',
    productUrl: 'https://haohuo.example/detail?id=3851330819125805497',
    shop: '熹萦礼品', priceText: '¥129（详情最低¥59.9）', payBand: '¥2.5万–¥5万', ordersBand: '250–500', rankChange: '首次上榜',
    filmable: '容易（口播+开箱）', sourceGrade: '同款', sourcePrice: '¥52', sourceText: '52', sourceLinks: [],
    multiple: '2.5', peers: '3', review: '98%', season: '当季', reason: '送礼四件套', dataDate: '榜单2026/11/15～2026/11/21近7天', evidence: '',
    ...overrides,
  }
}

const pickRows: PickItemView[] = [
  pickItem({}),
  pickItem({
    seq: 2, productId: '3851330819125805498', title: '澳洲羊毛小围巾', image: '', sourceGrade: '疑似同款', sourcePrice: '', multiple: '未计算',
    sourceLinks: [
      { url: 'https://detail.1688.com/offer/1.html', label: '万佳', price: 21 },
      { url: 'https://detail.1688.com/offer/2.html', label: '之序', price: 18 },
    ],
  }),
  pickItem({ seq: 3, productId: '3851330819125805499', verdict: '需要人看', title: '纯色短围脖', compassUrl: '', sourceGrade: '未找到', sourcePrice: '' }),
  pickItem({ seq: 4, productId: '3851330819125805500', verdict: '候补', title: '条纹围巾', sourceGrade: '疑似同款', sourcePrice: '' }),
]

it('groups interleaved unknown verdicts once in first sheet order', () => {
  const rows = [
    pickItem({ seq: 1, verdict: '待定', title: 'A' }),
    pickItem({ seq: 2, verdict: '其他', title: 'B' }),
    pickItem({ seq: 3, verdict: '待定', title: 'C' }),
  ]
  expect(groupItems(rows).map(group => [group.verdict, group.items.map(item => item.title)])).toEqual([
    ['待定', ['A', 'C']],
    ['其他', ['B']],
  ])
})

describe('Luopan picks Chat card', () => {
  type PicksProps = Parameters<typeof PicksCard>[0]
  const picksNode = (data: LuopanPicksPublished): PicksProps['node'] => ({
    key: `luopan-picks:${data.pickId}`, kind: 'luopan-picks', id: data.pickId, target: 'chat',
    data, anchorSeq: 3, location: { kind: 'session' }, visibility: 'visible',
  })
  function renderPicks(loadPicks: PicksProps['loadPicks'], data = picksCard, extra: Partial<PicksProps> = {}) {
    const props: PicksProps = {
      ...standardSeat,
      node: picksNode(data),
      loadPicks,
      openPick: () => undefined,
      useSelectedPick: () => undefined,
      sessionId: brandString<SessionId>('luopan-picks-2026-11-24'),
      review: testPickReview(),
      t,
      openFile: unused,
      inspectCall: unused,
      forkAt: unused,
      loadImage: () => Promise.reject(new Error('the picks card loads no image')),
      useTurnData: () => undefined,
      useDisclosure: unused,
      useGroupAction: () => { throw new Error('unused group action') },
      ...extra,
    }
    return render(<PicksCard {...props} />)
  }
  const detailOf = (title: string): HTMLElement => screen.getByRole('button', { name: `查看 ${title} 详情` })
  const rowOf = (title: string): HTMLElement => {
    const row = detailOf(title).parentElement
    if (row == null) throw new Error('the detail control left its row')
    return row
  }
  const cells = (title: string): Array<string | null> => [...rowOf(title).querySelectorAll(':scope > span')].slice(-3).map(cell => cell.textContent)

  it('lists 推荐 with a thumbnail on every row, and keeps other verdicts folded', async () => {
    const openPick = vi.fn()
    const loadPicks = vi.fn(async (): Promise<PicksItemsReply> => ({ card: picksCard, items: pickRows }))
    renderPicks(loadPicks, picksCard, { openPick })

    expect(screen.getByText('AI选品 · 围巾 · 4 款')).toBeTruthy()
    expect(screen.getByText('榜单 11/15~11/21（近 7 天）')).toBeTruthy()
    expect(screen.queryByText(/grok/i)).toBeNull()
    expect(screen.queryByText('更新版')).toBeNull()
    expect(screen.queryByRole('button', { name: '更多' })).toBeNull()
    expect(screen.queryByText('点一款，在右侧看完整核查')).toBeNull()
    expect(await screen.findByText('刺绣围巾礼盒')).toBeTruthy()
    expect(loadPicks).toHaveBeenCalledWith('1', expect.any(AbortSignal))
    expect(openPick).toHaveBeenCalledWith('1', 1)
    expect(screen.getAllByRole('group').map(group => group.getAttribute('aria-label'))).toEqual([
      '导入核查 推荐 2',
    ])
    expect(screen.queryByText(/连上/)).toBeNull()
    expect(screen.queryByText(/#28/)).toBeNull()
    expect(screen.queryByText('稳步连涨')).toBeNull()
    expect(screen.queryByText('窄版羊绒围巾 浅灰')).toBeNull()
    expect(screen.queryByText('加厚保暖围脖')).toBeNull()
    expect(screen.queryByRole('button', { name: '加入测款' })).toBeNull()
    expect(screen.queryByRole('button', { name: '追问此品' })).toBeNull()
    expect(screen.getByText('AI选品 · 围巾 · 4 款')).toBeTruthy()
    expect(screen.queryByText('条纹围巾')).toBeNull()
    expect(screen.getByRole('button', { name: /不建议跟 · 2 款/ }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByText('导入时的结论，不是你跳过的')).toBeTruthy()

    expect(cells('刺绣围巾礼盒')).toEqual(['¥129', '¥52', '2.5×'])
    expect(cells('澳洲羊毛小围巾')).toEqual(['¥129', '≈¥18', '—'])
    expect(within(rowOf('刺绣围巾礼盒')).getByRole('button', { name: '放大查看 刺绣围巾礼盒 主图' }).querySelector('img')?.getAttribute('src')).toBe('https://img.example/1.jpg')
    expect(rowOf('澳洲羊毛小围巾').querySelector('[data-pick-thumb]')).toBeTruthy()
    const product = within(rowOf('刺绣围巾礼盒')).getByRole('link', { name: '刺绣围巾礼盒' })
    expect(product.getAttribute('href')).toBe('https://haohuo.example/detail?id=3851330819125805497')
    expect(product.getAttribute('target')).toBe('_blank')
    expect(product.getAttribute('rel')).toContain('noreferrer')
    expect(screen.queryByText('送礼四件套')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /不建议跟 · 2 款/ }))
    expect(screen.getByText('条纹围巾')).toBeTruthy()
    expect(screen.getByText('未确认')).toBeTruthy()
    expect(screen.getByText('未找到')).toBeTruthy()
    expect(rowOf('纯色短围脖').querySelector('[data-pick-thumb]')).toBeNull()
    expect(within(rowOf('纯色短围脖')).getByRole('button', { name: '放大查看 纯色短围脖 主图' })).toBeTruthy()
  })

  it('opens a product in the sidebar and marks the one shown there', async () => {
    const openPick = vi.fn()
    renderPicks(async () => ({ card: picksCard, items: pickRows }), picksCard, { openPick, useSelectedPick: () => 4 })
    fireEvent.click(await screen.findByRole('button', { name: /不建议跟/ }))
    fireEvent.click(screen.getByRole('button', { name: '查看 纯色短围脖 详情' }))
    expect(openPick).toHaveBeenCalledTimes(1)
    expect(openPick).toHaveBeenCalledWith('1', 3)
    expect(screen.getByRole('button', { name: '查看 条纹围巾 详情' }).getAttribute('aria-current')).toBe('true')
    expect(screen.getByRole('button', { name: '查看 刺绣围巾礼盒 详情' }).getAttribute('aria-current')).toBeNull()
  })

  it('keeps a placeholder thumbnail when no product has an image, and folds every non-推荐 row', async () => {
    const many = Array.from({ length: 7 }, (_, index) => pickItem({ seq: index + 1, verdict: '需要人看', title: `款${String(index + 1)}`, image: '' }))
    const card = { ...picksCard, counts: { 需要人看: 7 }, total: 7, revision: 2 }
    renderPicks(async () => ({ card, items: many }), card)
    expect(screen.getByText('更新版')).toBeTruthy()
    expect(screen.queryByText('窄版羊绒围巾 浅灰')).toBeNull()
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.queryByText('款1')).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: /不建议跟 · 7 款/ }))
    expect(document.querySelectorAll('[data-pick-thumb]').length).toBeGreaterThan(0)
    expect(screen.getByText('款1')).toBeTruthy()
    expect(screen.getByText('款7')).toBeTruthy()
  })

  it('shows unavailable inputs within the algorithm group', async () => {
    renderPicks(async () => ({
      card: picksCard,
      items: pickRows,
      sources: { algorithm: 'empty', buyer: 'empty' },
    }))
    expect(await screen.findByText('刺绣围巾礼盒')).toBeTruthy()
    expect(screen.getByText('暂无已发布批次')).toBeTruthy()
    expect(screen.getByText('暂无买手交件')).toBeTruthy()
    expect(screen.queryByText('窄版羊绒围巾 浅灰')).toBeNull()
    expect(screen.queryByText('示例商品，仅供看布局')).toBeNull()
    expect(screen.getAllByRole('group').map(group => group.getAttribute('aria-label'))).toEqual([
      '导入核查 推荐 2', '算法推荐',
    ])
  })

  it('groups buyer selections and scored rows under algorithm recommendations', async () => {
    renderPicks(async () => ({
      card: picksCard,
      items: [
        ...pickRows,
        pickItem({ seq: 10001, title: '轨迹围脖', origin: 'algorithm', climb: { signal: 'surge', rounds: 1, ranks: [45, 11] } }),
        pickItem({ seq: 20001, title: '买手押注围脖', origin: 'buyer', reason: '冲 · 把握70% · 用途清楚' }),
      ],
      sources: { algorithm: 'ready', buyer: 'ready' },
    }))
    expect(await screen.findByText('买手押注围脖')).toBeTruthy()
    expect(screen.getAllByRole('group').map(group => group.getAttribute('aria-label'))).toEqual([
      '导入核查 推荐 2', '算法推荐 推荐 2',
    ])
    expect(screen.queryByText(/连上/)).toBeNull()
    expect(screen.queryByText('#45')).toBeNull()
  })

  it('groups independent deliveries by leg and shows when a leg submitted no picks', async () => {
    const monitoring = { id: 'competitor-monitoring', label: '竞品监测' }
    renderPicks(async () => ({
      card: picksCard,
      items: [
        pickItem({ seq: 30001, title: '竞品羊绒围巾', origin: 'buyer', leg: monitoring }),
        pickItem({ seq: 30002, title: '竞品条纹围巾', origin: 'buyer', leg: monitoring }),
        pickItem({ seq: 30003, title: '算法条纹围巾', origin: 'buyer', leg: { id: 'algorithm', label: '旧名称' } }),
      ],
      deliveryLegs: [
        { ...monitoring, empty: false },
        { id: 'style-review', label: '款式复核', empty: true },
      ],
    }))

    const group = await screen.findByRole('group', { name: '竞品监测 推荐 2' })
    expect(within(group).getByText('竞品羊绒围巾')).toBeTruthy()
    expect(within(group).getByText('竞品条纹围巾')).toBeTruthy()
    expect(within(screen.getByRole('group', { name: '算法推荐 推荐 1' })).getByText('算法条纹围巾')).toBeTruthy()
    expect(within(screen.getByRole('group', { name: '款式复核' })).getByText('已交件，空选')).toBeTruthy()
    expect(screen.queryByText('旧名称')).toBeNull()
    expect(screen.queryByText('competitor-monitoring')).toBeNull()
  })

  it('keeps the header when rows cannot be read and retries on request', async () => {
    const loadPicks = vi.fn()
      .mockRejectedValueOnce(new Error('403'))
      .mockResolvedValueOnce({ card: picksCard, items: pickRows })
    renderPicks(loadPicks, { ...picksCard, dataWindow: '' })
    expect(screen.getByText('AI选品 · 围巾 · 4 款')).toBeTruthy()
    expect(screen.queryByText(/榜单/)).toBeNull()
    expect(screen.getByText('正在读取AI选品…')).toBeTruthy()
    expect(await screen.findByText('无法读取AI选品。')).toBeTruthy()
    expect(screen.queryByText('窄版羊绒围巾 浅灰')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: zh.retry }))
    expect(await screen.findByText('刺绣围巾礼盒')).toBeTruthy()
    expect(loadPicks).toHaveBeenCalledTimes(2)
  })

  it('reads prices and multiples out of long agent-written cells', () => {
    expect(sellingPriceOf('¥129（详情最低¥59.9）')).toEqual({ text: '¥129', stated: true })
    expect(sellingPriceOf('¥59–¥129')).toEqual({ text: '¥59-129', stated: true })
    expect(sellingPriceOf('59.9-99 元')).toEqual({ text: '¥59.9-99', stated: true })
    expect(sellingPriceOf('对应SKU售价未获取（可参考但未绑定：页面价格带¥59-¥99，最低到手价¥59.9）')).toEqual({ text: '¥59-99', stated: false })
    expect(sellingPriceOf('未获取')).toBeUndefined()
    expect(sellingPriceOf('')).toBeUndefined()
    const multiple = (value: string): string | undefined => multipleOf(pickItem({ multiple: value }))
    expect(multiple('2.5')).toBe('2.5×')
    expect(multiple('约3倍')).toBe('3×')
    expect(multiple('2.4583…～2.8286…倍（价格带推算，非实际SKU对齐）。59÷24＝2.4583…')).toBe('2.4~2.8×')
    // Rounded down: 1.96 must not read as the 2× line.
    expect(multiple('1.96')).toBe('1.9×')
    expect(multiple('—（对应SKU售价未获取）')).toBeUndefined()
  })

  it('keeps climb off imported rows and hides 连上 N 轮 below two rounds', () => {
    const rows = assembleRows(pickRows, 'grok')
    expect(rows).toHaveLength(pickRows.length)
    expect(rows.every(row => row.origin === 'import' && row.climb === undefined && !row.sample)).toBe(true)
    const climbed = assembleRows([pickItem({
      seq: 10001, origin: 'algorithm', climb: { signal: 'steady', rounds: 4, ranks: [28, 21, 15, 9] },
    })], 'grok')
    expect(climbed[0]?.origin).toBe('algorithm')
    expect(climbed[0]?.climb?.ranks).toEqual([28, 21, 15, 9])
    expect(assembleRows([], 'grok')).toEqual([])
    expect(showClimbRounds(1)).toBe(false)
    expect(showClimbRounds(2)).toBe(true)
    expect(climbTrajectory([28, 21, 15, 9])).toBe('#28 → #21 → #15 → #9')
    expect(climbTrajectory([45, 11])).toBe('#45 → #11')
    expect(climbTrajectory([6])).toBe('#6')
  })

  /** The confirm sentence is split around the 管理偏好 button. */
  function confirmLine(text: string): HTMLElement {
    return screen.getByText((_content, element) => element?.tagName === 'P' && element.textContent === text)
  }

  function renderPicksWithPanel() {
    const sessionId = 'luopan-picks-2026-11-24'
    const review = testPickReview()
    const selection = createPickSelection()
    const address = picksAddress(sessionId, '1')
    const load = async (): Promise<PicksItemsReply> => ({ card: picksCard, items: pickRows })
    const card = renderPicks(load, picksCard, {
      review,
      openPick: (pickId, seq) => { selection.select(picksAddress(sessionId, pickId), seq) },
      useSelectedPick: pickId => selection.useSelected(picksAddress(sessionId, pickId)),
    })
    const panel = render(<PicksPanel {...standardSeat} useTabInfo={() => tabInfo(address)} loadPicks={load} selection={selection}
      review={review} prefill={() => 'filled'} t={t} />)
    return { card: within(card.container), panel: within(panel.container) }
  }

  it('records a shop block preference only after selecting its reason and lets the reader remove it', async () => {
    renderPicksWithPanel()

    fireEvent.click(await screen.findByRole('button', { name: /不建议跟/ }))
    fireEvent.click(screen.getByRole('button', { name: '查看 纯色短围脖 详情' }))
    fireEvent.click(await screen.findByRole('button', { name: '跳过' }))
    const dialog = within(screen.getByRole('dialog', { name: '跳过这款？' }))
    const current = within(dialog.getByRole('group', { name: '仅跳过当前款' }))
    const future = within(dialog.getByRole('group', { name: '同时调整后续推荐' }))
    expect(current.getByRole('radio', { name: '直接跳过', checked: true })).toBeTruthy()
    expect(future.getByText('偏好仅记录在当前页面，暂未应用到推荐排序')).toBeTruthy()
    expect(future.getByRole('radio', { name: '品类/风格不做', description: '降低同类款的推荐权重' })).toBeTruthy()
    fireEvent.click(future.getByRole('radio', { name: '品牌/专供跟不了', description: '屏蔽店铺「熹萦礼品」' }))
    expect(future.getByRole('radio', { name: '品牌/专供跟不了', checked: true })).toBeTruthy()
    expect(current.getByRole('radio', { name: '直接跳过', checked: false })).toBeTruthy()
    await clickLibraryAction(dialog.getByRole('button', { name: '确认跳过' }))
    expect(confirmLine('已跳过「纯色短围脖」，并记录屏蔽店铺「熹萦礼品」的偏好。可在管理偏好里改。')).toBeTruthy()
    expect(within(rowOf('纯色短围脖')).getByText('已跳过')).toBeTruthy()
    expect(screen.getByRole('button', { name: '查看本批筛选记录' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '管理偏好' }))
    expect(screen.getByText(/熹萦礼品/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '取消屏蔽' }))
    expect(screen.getByText('还没有屏蔽的店铺。')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '返回选品' }))

    fireEvent.click(screen.getByRole('button', { name: '查看本批筛选记录' }))
    expect(screen.getByText('已跳过 · 1 款')).toBeTruthy()
    expect(screen.getByText('已记录屏蔽店铺「熹萦礼品」的偏好')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: '返回选品' })[0]!)

    fireEvent.click(screen.getByRole('button', { name: /不建议跟/ }))
    fireEvent.click(screen.getByRole('button', { name: '查看 条纹围巾 详情' }))
    fireEvent.click(screen.getByRole('button', { name: '跳过' }))
    const reopened = within(screen.getByRole('dialog', { name: '跳过这款？' }))
    expect(reopened.getByRole('radio', { name: '直接跳过', checked: true })).toBeTruthy()
    await clickLibraryAction(reopened.getByRole('button', { name: '确认跳过' }))
    expect(confirmLine('已跳过「条纹围巾」。可在管理偏好里改。')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '管理偏好' }))
    expect(screen.getByText('还没有屏蔽的店铺。')).toBeTruthy()
    expect(screen.getByText('还没有降权的类目。')).toBeTruthy()
  })

  it('opens the just-added product and lets the reader change or withdraw its test result', async () => {
    const { card, panel } = renderPicksWithPanel()
    const first = '刺绣围巾礼盒'
    const second = '澳洲羊毛小围巾'
    const pending = (title: string) => card.getByRole('button', { name: `回填结果 · ${title}` })
    const filled = (title: string) => card.getByRole('button', { name: `查看结果 · ${title}` })
    const choose = (name: string) => { fireEvent.click(panel.getByRole('radio', { name })) }
    const save = () => clickLibraryAction(panel.getByRole('button', { name: '保存结果' }))

    await clickLibraryAction(await panel.findByRole('button', { name: '加入测款' }))
    expect(within(rowOf(first)).getByText('已加入测款')).toBeTruthy()
    expect(panel.getByRole('heading', { name: second })).toBeTruthy()
    await clickLibraryAction(panel.getByRole('button', { name: '加入测款' }))
    expect(panel.getByRole('heading', { name: '条纹围巾' })).toBeTruthy()
    expect(panel.getByText(`已将「${second}」加入测款库`)).toBeTruthy()
    fireEvent.click(panel.getByRole('button', { name: '查看测款库' }))
    expect(panel.getByRole('heading', { name: second })).toBeTruthy()
    expect(card.getByText('待回填 · 2 款')).toBeTruthy()
    expect(card.getAllByText('回填结果')).toHaveLength(2)
    expect(pending(second).getAttribute('aria-current')).toBe('true')
    expect(card.getByRole('button', { name: `放大查看 ${first} 主图` }).querySelector('img')).toBeTruthy()
    expect(card.getByRole('link', { name: first }).getAttribute('target')).toBe('_blank')

    fireEvent.click(pending(first))
    expect(panel.getByRole('heading', { name: first })).toBeTruthy()
    expect(panel.getByRole<HTMLButtonElement>('button', { name: '保存结果' }).disabled).toBe(true)
    choose('起量出单')
    await save()
    expect(panel.getByText('这款已出单。复盘只留在这里。')).toBeTruthy()

    fireEvent.click(pending(second))
    const addedOn = panel.getByText(/待回填 · \d+月\d+日加入/).textContent
    choose('没流量/测不动')
    expect(panel.getByRole('radio', { name: '没流量/测不动', checked: true })).toBeTruthy()
    expect(pending(second)).toBeTruthy()
    fireEvent.click(panel.getByRole('button', { name: '取消' }))
    expect(panel.queryByRole('radio', { checked: true })).toBeNull()
    expect(panel.getByRole<HTMLButtonElement>('button', { name: '保存结果' }).disabled).toBe(true)
    choose('有点击没转化')
    await save()
    expect(card.getByText('已回填 · 2 款')).toBeTruthy()
    expect(card.getAllByText('查看结果')).toHaveLength(2)
    expect(panel.getByText('有点击，还没有转化。')).toBeTruthy()

    fireEvent.click(panel.getByRole('button', { name: '修改结果' }))
    expect(panel.getByRole('radio', { name: '有点击没转化', checked: true })).toBeTruthy()
    choose('没流量/测不动')
    fireEvent.click(panel.getByRole('button', { name: '取消' }))
    expect(panel.getByText('有点击，还没有转化。')).toBeTruthy()
    fireEvent.click(panel.getByRole('button', { name: '修改结果' }))
    choose('没流量/测不动')
    await save()
    expect(panel.getByText('流量不足，先停这款。')).toBeTruthy()

    fireEvent.click(card.getByRole('button', { name: '返回选品' }))
    fireEvent.click(card.getByRole('button', { name: '测款库 · 2' }))
    expect(panel.getByRole('heading', { name: first })).toBeTruthy()
    fireEvent.click(filled(second))
    await clickLibraryAction(panel.getByRole('button', { name: '撤回结果' }))
    expect(panel.getByRole('heading', { name: second })).toBeTruthy()
    expect(panel.getByText(/待回填 · \d+月\d+日加入/).textContent).toBe(addedOn)
    expect(pending(second).getAttribute('aria-current')).toBe('true')
    expect(card.getByText('待回填 · 1 款')).toBeTruthy()
    expect(card.getByText('已回填 · 1 款')).toBeTruthy()

    fireEvent.click(filled(first))
    expect(panel.getByText('这款已出单。复盘只留在这里。')).toBeTruthy()
    fireEvent.click(pending(second))
    choose('起量出单')
    await save()
    expect(filled(second)).toBeTruthy()
    expect(panel.getByText('这款已出单。复盘只留在这里。')).toBeTruthy()
  })

  it('keeps a saved result with its product when refreshed recommendations reorder', () => {
    const first = pickRows[0]!
    const second = pickRows[1]!
    const [saved] = assembleRows([first], 'grok')
    const refreshed = assembleRows([{ ...second, seq: first.seq }, { ...first, seq: second.seq }], 'grok')
    const library = [{ productKey: saved!.productKey, month: 11, day: 29, result: 'clicks' as const }]
    expect(groupLibrary(library, refreshed).filled).toMatchObject([{
      entry: { result: 'clicks' },
      row: { item: { title: first.title, seq: second.seq } },
    }])
  })

  it('removes a tested product and restores the saved result when it is added again', async () => {
    const { card, panel } = renderPicksWithPanel()
    const title = '刺绣围巾礼盒'
    await clickLibraryAction(await panel.findByRole('button', { name: '加入测款' }))
    fireEvent.click(panel.getByRole('button', { name: '查看测款库' }))
    fireEvent.click(panel.getByRole('radio', { name: '有点击没转化' }))
    await clickLibraryAction(panel.getByRole('button', { name: '保存结果' }))
    await clickLibraryAction(panel.getByRole('button', { name: '从测款库移除' }))
    expect(card.queryByRole('button', { name: /查看结果/ })).toBeNull()
    expect(card.queryByRole('button', { name: /回填结果/ })).toBeNull()

    fireEvent.click(card.getByRole('button', { name: '返回选品' }))
    expect(within(rowOf(title)).queryByText('已加入测款')).toBeNull()
    fireEvent.click(card.getByRole('button', { name: '查看 ' + title + ' 详情' }))
    await clickLibraryAction(panel.getByRole('button', { name: '加入测款' }))
    fireEvent.click(panel.getByRole('button', { name: '查看测款库' }))
    expect(card.getByRole('button', { name: '查看结果 · ' + title })).toBeTruthy()
    expect(panel.getByText('有点击，还没有转化。')).toBeTruthy()
  })

  it('enlarges a list image, opens a product URL from the title, and keeps the row detail control', async () => {
    const openPick = vi.fn()
    const productUrl = 'https://haohuo.example/detail?id=3851330819125805497'
    renderPicks(async () => ({
      card: picksCard,
      items: [
        pickItem({ seq: 1, title: '刺绣围巾礼盒' }),
        pickItem({ seq: 2, title: '无图有链', image: '', productUrl: 'http://haohuo.example/plain' }),
        pickItem({ seq: 3, title: '无链有图', productUrl: '', image: 'https://img.example/empty-url.jpg' }),
        pickItem({ seq: 4, title: '坏链无图', productUrl: 'javascript:alert(1)', image: '' }),
        pickItem({ seq: 5, title: '空白链接', productUrl: '   ', image: '' }),
        pickItem({ seq: 10001, title: '算法围脖', origin: 'algorithm' }),
        pickItem({ seq: 20001, title: '买手围脖', origin: 'buyer' }),
      ],
      sources: { algorithm: 'ready', buyer: 'ready' },
    }), picksCard, { openPick, useSelectedPick: () => 0 })

    expect(await screen.findByText('买手围脖')).toBeTruthy()
    expect(openPick).not.toHaveBeenCalled()

    for (const title of ['刺绣围巾礼盒', '算法围脖', '买手围脖']) {
      const link = within(rowOf(title)).getByRole('link', { name: title })
      expect(link.getAttribute('href')).toBe(productUrl)
      expect(link.getAttribute('target')).toBe('_blank')
      expect(link.getAttribute('rel')).toContain('noopener')
      expect(link.getAttribute('rel')).toContain('noreferrer')
      fireEvent.click(link)
    }
    const httpLink = within(rowOf('无图有链')).getByRole('link', { name: '无图有链' })
    expect(httpLink.getAttribute('href')).toBe('http://haohuo.example/plain')
    expect(httpLink.getAttribute('target')).toBe('_blank')
    fireEvent.click(httpLink)
    expect(openPick).not.toHaveBeenCalled()

    for (const title of ['无链有图', '坏链无图', '空白链接']) {
      expect(within(rowOf(title)).queryByRole('link', { name: title })).toBeNull()
      expect(() => { fireEvent.click(screen.getByText(title)) }).not.toThrow()
    }
    expect(openPick).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(rowOf('无图有链').querySelector('[data-pick-thumb]')).toBeTruthy()
    expect(within(rowOf('无图有链')).queryByRole('button', { name: /放大查看/ })).toBeNull()
    expect(rowOf('坏链无图').querySelector('[data-pick-thumb]')).toBeTruthy()

    fireEvent.click(within(rowOf('无链有图')).getByRole('button', { name: '放大查看 无链有图 主图' }))
    expect(openPick).not.toHaveBeenCalled()
    const dialog = await screen.findByRole('dialog', { name: '商品主图预览' })
    expect(dialog.querySelector('img')?.getAttribute('src')).toBe('https://img.example/empty-url.jpg')
    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: '商品主图预览' })).toBeNull() })

    fireEvent.click(within(rowOf('刺绣围巾礼盒')).getByRole('button', { name: '放大查看 刺绣围巾礼盒 主图' }))
    const again = await screen.findByRole('dialog', { name: '商品主图预览' })
    const mask = again.querySelector('[aria-hidden="true"]')
    if (mask === null) throw new Error('missing lightbox backdrop')
    fireEvent.mouseDown(mask)
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: '商品主图预览' })).toBeNull() })
    expect(openPick).not.toHaveBeenCalled()

    fireEvent.click(within(rowOf('刺绣围巾礼盒')).getByText('¥129'))
    expect(openPick).toHaveBeenCalledTimes(1)
    expect(openPick).toHaveBeenCalledWith('1', 1)
    fireEvent.click(detailOf('无链有图'))
    expect(openPick).toHaveBeenCalledTimes(2)
    expect(openPick).toHaveBeenLastCalledWith('1', 3)
    fireEvent.click(detailOf('算法围脖'))
    fireEvent.click(detailOf('买手围脖'))
    expect(openPick).toHaveBeenNthCalledWith(3, '1', 10001)
    expect(openPick).toHaveBeenNthCalledWith(4, '1', 20001)
  })

  it('picks the cheapest priced 1688 lead, else the first one', () => {
    expect(cheapestLead(pickRows[1]!)?.label).toBe('之序')
    expect(cheapestLead(pickItem({ sourceLinks: [{ url: 'https://detail.1688.com/offer/9.html', label: 'A' }] }))?.label).toBe('A')
    expect(cheapestLead(pickItem({}))).toBeUndefined()
  })
})

describe('Luopan picks sidebar detail', () => {
  const sessionId = 'luopan-picks-2026-11-24'
  const address = picksAddress(sessionId, '1')

  it('shows the configured leg in the product detail', async () => {
    render(<PicksPanel {...standardSeat} useTabInfo={() => tabInfo(address)} t={t} selection={createPickSelection()}
      review={testPickReview()} prefill={() => 'filled'} loadPicks={async () => ({ card: picksCard, items: [
        pickItem({ seq: 30001, title: '竞品羊绒围巾', origin: 'buyer', leg: { id: 'competitor-monitoring', label: '竞品监测' } }),
      ] })} />)

    expect(await screen.findByRole('heading', { name: '竞品羊绒围巾' })).toBeTruthy()
    expect(screen.getByText('来源：竞品监测')).toBeTruthy()
    expect(screen.queryByText('competitor-monitoring')).toBeNull()
  })

  it('shows one product at a time with short links, and steps in card order', async () => {
    const selection = createPickSelection()
    const loadPicks = vi.fn(async () => ({
      card: picksCard,
      items: [...pickRows.slice(0, 3), pickItem({
        seq: 4, productId: '3851330819125805500', verdict: '候补', title: '条纹围巾', sourceGrade: '疑似同款', sourcePrice: '',
        sourceText: '未确认。图搜页：https://air.1688.com/kapp/1688-search/pc-image-search/?tab=imageSearch&imageId=1，晴初 https://detail.1688.com/offer/22.html，¥56',
      })],
    }))
    selection.select(address, 4)
    render(<PicksPanel {...standardSeat} useTabInfo={() => tabInfo(address)} loadPicks={loadPicks} selection={selection}
      review={testPickReview()} prefill={() => 'filled'} t={t} />)

    expect(await screen.findByRole('heading', { name: '条纹围巾' })).toBeTruthy()
    expect(loadPicks).toHaveBeenCalledWith({ sessionId, pickId: '1' }, expect.any(AbortSignal))
    expect(screen.getByText('3 / 4')).toBeTruthy()
    expect(screen.getByRole('link', { name: '1688 图搜' }).getAttribute('href')).toContain('air.1688.com')
    expect(screen.queryByText(/imageSearch/)).toBeNull()
    expect(screen.getByRole('link', { name: '1688 商品' }).getAttribute('href')).toBe('https://detail.1688.com/offer/22.html')

    fireEvent.click(screen.getByRole('button', { name: '下一款' }))
    expect(await screen.findByRole('heading', { name: '纯色短围脖' })).toBeTruthy()
    expect(screen.getByText('4 / 4')).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '下一款' }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: '上一款' }))
    fireEvent.click(screen.getByRole('button', { name: '上一款' }))
    expect(await screen.findByRole('heading', { name: '澳洲羊毛小围巾' })).toBeTruthy()
    expect(screen.getByRole('link', { name: '1688 最低线索 ¥18' }).getAttribute('href')).toBe('https://detail.1688.com/offer/2.html')
    expect(screen.getByText('≈¥18')).toBeTruthy()
    expect(screen.getByText('同款判断：疑似同款')).toBeTruthy()
  })

  it('starts on the first 推荐 product and refuses foreign addresses', async () => {
    render(<PicksPanel {...standardSeat} useTabInfo={() => tabInfo(address)} t={t} selection={createPickSelection()}
      review={testPickReview()} prefill={() => 'filled'}
      loadPicks={async () => ({ card: picksCard, items: pickRows })} />)
    expect(await screen.findByRole('heading', { name: '刺绣围巾礼盒' })).toBeTruthy()
    expect(screen.getByRole('link', { name: '在罗盘查看' })).toBeTruthy()
    expect(screen.getByText('来源：导入核查')).toBeTruthy()
    expect(screen.queryByText('示例商品，仅供看布局')).toBeNull()
    expect(screen.queryByText('稳步连涨')).toBeNull()
    cleanup()
    render(<PicksPanel {...standardSeat} useTabInfo={() => tabInfo('dsh-resource://luopan-picks/luopan-main-2026-11-24/1')} t={t}
      selection={createPickSelection()} review={testPickReview()} prefill={() => 'filled'} loadPicks={unused} />)
    expect(screen.getByRole('alert').textContent).toBe(zh.unavailable)
    expect(parsePicksAddress(address)).toEqual({ sessionId, pickId: '1' })
  })

  it('shows algorithm climb as gray text and asks only after 追问此品', async () => {
    const prefill = vi.fn((_sessionId: string, _text: string): 'filled' => 'filled')
    const selection = createPickSelection()
    selection.select(address, 10001)
    const blankSheet = {
      payBand: '', ordersBand: '', rankChange: '', filmable: '', sourceGrade: '', sourceText: '',
      peers: '', review: '', season: '', reason: '', dataDate: '', evidence: '', compassUrl: '',
    }
    const algorithm = [
      pickItem({
        ...blankSheet, seq: 10001, title: '窄版羊绒围巾 浅灰', priceText: '¥99', sourcePrice: '¥24', multiple: '4.1',
        origin: 'algorithm', climb: { signal: 'steady', rounds: 4, ranks: [28, 21, 15, 9] },
      }),
      pickItem({
        ...blankSheet, seq: 10002, title: '经典格纹羊绒', priceText: '¥139', sourcePrice: '¥35', multiple: '4.0',
        origin: 'algorithm', climb: { signal: 'steady', rounds: 3, ranks: [18, 12, 7] },
      }),
      pickItem({
        ...blankSheet, seq: 10003, title: '中长款羊绒围巾', priceText: '¥108', sourcePrice: '¥26', multiple: '4.2',
        origin: 'algorithm', climb: { signal: 'new', rounds: 1, ranks: [6] },
      }),
      pickItem({
        ...blankSheet, seq: 10004, title: '加厚保暖围脖', priceText: '¥69', sourcePrice: '¥20', multiple: '3.5',
        origin: 'algorithm', climb: { signal: 'surge', rounds: 1, ranks: [45, 11] },
      }),
    ]
    render(<PicksPanel {...standardSeat} useTabInfo={() => tabInfo(address)} t={t} selection={selection}
      review={testPickReview()} prefill={prefill}
      loadPicks={async () => ({ card: picksCard, items: [...pickRows, ...algorithm], sources: { algorithm: 'ready', buyer: 'empty' } })} />)
    expect(await screen.findByRole('heading', { name: '窄版羊绒围巾 浅灰' })).toBeTruthy()
    expect(prefill).not.toHaveBeenCalled()
    expect(screen.getByText('稳步连涨')).toBeTruthy()
    expect(screen.getByText('现第 9 名')).toBeTruthy()
    expect(screen.getAllByText('连上 4 轮 · #28 → #21 → #15 → #9')).toHaveLength(1)
    expect(screen.queryByText(/连续 4 轮在榜攀升/)).toBeNull()
    expect(screen.queryByText('示例商品，仅供看布局')).toBeNull()
    expect(screen.getByText('来源：算法推荐')).toBeTruthy()
    expect(screen.getByText('4.1×')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '稳步连涨' })).toBeNull()
    expect(screen.queryByRole('heading', { name: '1688 货源' })).toBeNull()
    expect(screen.queryByRole('heading', { name: '市场数据' })).toBeNull()
    expect(screen.queryByRole('heading', { name: '核查原文' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '下一款' }))
    expect(await screen.findByRole('heading', { name: '经典格纹羊绒' })).toBeTruthy()
    expect(screen.getByText('现第 7 名')).toBeTruthy()
    expect(screen.getAllByText('连上 3 轮 · #18 → #12 → #7')).toHaveLength(1)
    expect(prefill).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '下一款' }))
    expect(await screen.findByRole('heading', { name: '中长款羊绒围巾' })).toBeTruthy()
    expect(screen.getByText('高开新进')).toBeTruthy()
    expect(screen.getByText('现第 6 名')).toBeTruthy()
    expect(screen.queryByText('#6')).toBeNull()
    expect(screen.queryByText(/连上/)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '下一款' }))
    expect(await screen.findByRole('heading', { name: '加厚保暖围脖' })).toBeTruthy()
    expect(screen.getByText('黑马急升')).toBeTruthy()
    expect(screen.getByText('现第 11 名')).toBeTruthy()
    expect(screen.getAllByText('#45 → #11')).toHaveLength(1)
    expect(screen.queryByText(/连上/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '追问此品' }))
    expect(prefill).toHaveBeenCalledTimes(1)
    expect(prefill.mock.calls[0]?.[1]).toContain('加厚保暖围脖')
  })

  it('enlarges the detail image and opens the product page from the title', async () => {
    const selection = createPickSelection()
    selection.select(address, 2)
    const productUrl = 'https://haohuo.example/detail?id=3851330819125805497'
    render(<PicksPanel {...standardSeat} useTabInfo={() => tabInfo(address)} t={t} selection={selection}
      review={testPickReview()} prefill={() => 'filled'}
      loadPicks={async () => ({
        card: picksCard,
        items: [
          pickItem({ seq: 1, title: '刺绣围巾礼盒' }),
          pickItem({ seq: 2, title: '无链有图', productUrl: '', image: 'https://img.example/empty-url.jpg' }),
          pickItem({ seq: 3, title: '坏链无图', productUrl: 'javascript:alert(1)', image: '' }),
        ],
      })} />)

    expect(await screen.findByRole('heading', { name: '无链有图' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: '无链有图' })).toBeNull()
    expect(() => { fireEvent.click(screen.getByRole('heading', { name: '无链有图' })) }).not.toThrow()
    expect(screen.queryByRole('alert')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '放大查看 无链有图 主图' }))
    const dialog = await screen.findByRole('dialog', { name: '商品主图预览' })
    expect(dialog.querySelector('img')?.getAttribute('src')).toBe('https://img.example/empty-url.jpg')
    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: '商品主图预览' })).toBeNull() })

    fireEvent.click(screen.getByRole('button', { name: '放大查看 无链有图 主图' }))
    const again = await screen.findByRole('dialog', { name: '商品主图预览' })
    const mask = again.querySelector('[aria-hidden="true"]')
    if (mask === null) throw new Error('missing lightbox backdrop')
    fireEvent.mouseDown(mask)
    await waitFor(() => { expect(screen.queryByRole('dialog', { name: '商品主图预览' })).toBeNull() })

    fireEvent.click(screen.getByRole('button', { name: '下一款' }))
    expect(await screen.findByRole('heading', { name: '坏链无图' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: '坏链无图' })).toBeNull()
    expect(screen.queryByRole('button', { name: '放大查看 坏链无图 主图' })).toBeNull()
    expect(document.querySelector('[data-pick-thumb]')).toBeTruthy()
    expect(() => { fireEvent.click(screen.getByRole('heading', { name: '坏链无图' })) }).not.toThrow()

    fireEvent.click(screen.getByRole('button', { name: '上一款' }))
    fireEvent.click(screen.getByRole('button', { name: '上一款' }))
    const link = await screen.findByRole('link', { name: '刺绣围巾礼盒' })
    expect(link.getAttribute('href')).toBe(productUrl)
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toContain('noreferrer')
    expect(screen.getByRole('heading', { name: '刺绣围巾礼盒' }).contains(link)).toBe(true)
    fireEvent.click(link)
    expect(screen.getByRole('button', { name: '加入测款' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '追问此品' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '跳过' })).toBeTruthy()
  })

  it('splits free text so URLs become named segments', () => {
    expect(textSegments('见 https://detail.1688.com/offer/1.html，再看')).toEqual([
      { text: '见 ' }, { url: 'https://detail.1688.com/offer/1.html', kind: 'offer' }, { text: '，再看' },
    ])
    expect(textSegments('https://compass.example/detail?product_id=1')).toEqual([{ url: 'https://compass.example/detail?product_id=1', kind: 'compass' }])
  })
})
