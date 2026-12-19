// @vitest-environment jsdom

import { contextMenuHook, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SessionSeq, type SessionId } from '@deepseek-ai/dsh-session/types'
import type { ChatNodeDataMap } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { LuopanReportPublished } from '@deepseek-ai/dsh-experimental-luopan-report/types'
import type { PaneId, SidebarRightTabInfo, TabId } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { ReportApi } from '../src/client/api.ts'
import { ReportCard } from '../src/client/ReportCard.tsx'
import { PicksBoard } from '../src/client/PicksBoard.tsx'
import { PicksCard } from '../src/client/PicksCard.tsx'
import { PicksPanel } from '../src/client/PicksPanel.tsx'
import { picksDefinition } from '../src/client/picks-definition.ts'
import {
  cheapestLead, createPickSelection, groupItems, multipleOf, parsePicksAddress, picksAddress, sellingPriceOf, textSegments,
} from '../src/client/picks-view.ts'
import { assembleRows, climbTrajectory, createPickReview, showClimbRounds } from '../src/client/picks-review.ts'
import { usePickWriter, type LibraryApi } from '../src/client/picks-data.ts'
import type { LuopanPicksPublished } from '@deepseek-ai/dsh-experimental-luopan-report/types'
import type { PickItemView, PickProductView, PicksItemsReply } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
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
  ...responsiveHooks(), ...themeHooks(), useContextMenu: contextMenuHook(),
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
      inspectRequest: undefined,
      forkAt: unused,
      loadImage: () => Promise.reject(new Error('the report card loads no image')),
      useTurnData: () => undefined,
      useDisclosure: unused,
      useGroupAction: () => { throw new Error('unused group action') },
      usePresentation: () => { throw new Error('unused presentation') },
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
    expect(within(article!).queryByRole('button', { name: '详情' })).toBeNull()
    expect(within(article!).getByText('梵奇烈服配')).toBeTruthy()
    expect(within(article!).getByText('5k–7.5k')).toBeTruthy()
    expect(within(article!).getByText('支付金额')).toBeTruthy()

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

const testSession = 'luopan-picks-2026-11-24'

it('keeps algorithm recommendations out of the conversation renderer', () => {
  const match = (source: string) => picksDefinition.match({
    seq: SessionSeq(1), time: 0, type: 'luopan/picks-published', data: { ...picksCard, source },
  })
  expect(match('grok')).toEqual({ id: '1', role: 'start' })
  expect(match('algorithm')).toBeNull()
  expect(match('buyer')).toBeNull()
  expect(match('unregistered')).toBeNull()
})

function published(items: PickItemView[]): PickProductView[] {
  return items.filter(item => item.verdict === '推荐').map(item => ({
    key: `product-${item.seq}`, item, firstPublishedAt: picksCard.importedAt,
    sources: [{ sessionId: testSession, pickId: '1', category: picksCard.category, origin: item.origin ?? 'import', item }],
  }))
}

function replyWith(items: PickItemView[]): PicksItemsReply {
  return { card: picksCard, items, recommendations: published(items), saved: [] }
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
    seq: 2, title: '澳洲羊毛小围巾', image: '', sourceGrade: '疑似同款', sourcePrice: '', multiple: '未计算',
    sourceLinks: [
      { url: 'https://detail.1688.com/offer/1.html', label: '万佳', price: 21 },
      { url: 'https://detail.1688.com/offer/2.html', label: '之序', price: 18 },
    ],
  }),
  pickItem({ seq: 3, verdict: '需要人看', title: '纯色短围脖', compassUrl: '', sourceGrade: '未找到', sourcePrice: '' }),
  pickItem({ seq: 4, verdict: '候补', title: '条纹围巾', sourceGrade: '疑似同款', sourcePrice: '' }),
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

it('cancels a previous target during readback without clearing a newer write', async () => {
  const reply = replyWith(pickRows)
  const first = reply.recommendations![0]!
  const second = reply.recommendations![1]!
  let finishRead!: (value: PicksItemsReply) => void
  let finishPut!: (value: { product: PickProductView }) => void
  const load = vi.fn((_signal: AbortSignal) => new Promise<PicksItemsReply>((resolve) => { finishRead = resolve }))
  const put = vi.fn<LibraryApi['put']>()
    .mockRejectedValueOnce(new SyntaxError('truncated receipt'))
    .mockImplementationOnce(() => new Promise((resolve) => { finishPut = resolve }))
  const api = { put, result: unused, remove: unused }
  const review = createPickReview()
  const { result, rerender } = renderHook(({ pickId }) => usePickWriter(
    review, api, { sessionId: testSession, pickId }, load, { reply, readRevision: 0, refreshing: false, failed: false },
  ), { initialProps: { pickId: '1' } })
  let oldWrite!: Promise<boolean>
  await act(async () => { oldWrite = result.current.write(first, 'put') })
  await waitFor(() => { expect(load).toHaveBeenCalledTimes(1) })
  rerender({ pickId: '2' })
  expect(load.mock.calls[0]![0].aborted).toBe(true)
  let newWrite!: Promise<boolean>
  await act(async () => { newWrite = result.current.write(second, 'put') })
  expect(result.current.busy).toBe(second.key)
  await act(async () => {
    finishRead({ ...reply, saved: [first] })
    expect(await oldWrite).toBe(false)
  })
  expect(result.current.busy).toBe(second.key)
  expect(result.current.failure).toBeUndefined()
  await act(async () => {
    finishPut({ product: second })
    expect(await newWrite).toBe(true)
  })
  expect(result.current.busy).toBeUndefined()
  expect(result.current.failure).toBeUndefined()
})

describe('Daily picks board', () => {
  function mountBoard(reply: PicksItemsReply, libraryApi?: Parameters<typeof PicksBoard>[0]['libraryApi']) {
    const dismissBoard = vi.fn()
    render(<PicksBoard {...standardSeat} getTarget={() => ({ sessionId: testSession, pickId: '1' })}
      watch={() => () => {}} review={createPickReview()} loadPicks={async () => ({ ...reply })}
      {...libraryApi ? { libraryApi } : {}} dismissBoard={dismissBoard} t={t} />)
    return dismissBoard
  }

  it('keeps the board readable while a failed write is waiting for a fresh list', async () => {
    const reply = replyWith(pickRows)
    reply.saved = [reply.recommendations![0]!]
    let finishRead!: (value: PicksItemsReply) => void
    const loadPicks = vi.fn(async (): Promise<PicksItemsReply> => ({ ...reply }))
      .mockResolvedValueOnce({ ...reply })
      .mockRejectedValueOnce(new Error('readback unavailable'))
      .mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve }))
    const put = vi.fn(async () => { throw new Error('write unavailable') })
    render(<PicksBoard {...standardSeat} getTarget={() => ({ sessionId: testSession, pickId: '1' })}
      watch={() => () => {}} review={createPickReview()} loadPicks={loadPicks}
      libraryApi={{ put, result: unused, remove: unused }} dismissBoard={unused} t={t} />)
    fireEvent.click(await screen.findByRole('button', { name: '加入测品' }))
    await waitFor(() => { expect(loadPicks).toHaveBeenCalledTimes(3) })
    expect(screen.getByRole('button', { name: '加入测品' })).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByRole('button', { name: /测品清单/ }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByRole('heading', { name: '刺绣围巾礼盒' })).toBeTruthy()
    expect(dialog.getByRole('button', { name: '记录结果' }).getAttribute('aria-disabled')).toBe('true')
    expect(dialog.getByRole('button', { name: '移出' })).toHaveProperty('disabled', true)
    await act(async () => { finishRead({ ...reply }) })
    expect(dialog.getByRole('button', { name: '移出' })).toHaveProperty('disabled', false)
    expect(screen.getByRole('button', { name: '加入测品' })).toHaveProperty('disabled', false)
    expect(put).toHaveBeenCalledTimes(1)
  })

  it('clears an unconfirmed warning only after a fresh read confirms the saved product', async () => {
    const reply = replyWith([pickRows[0]!])
    const product = reply.recommendations![0]!
    let finishRead!: (value: PicksItemsReply) => void
    const loadPicks = vi.fn(async (): Promise<PicksItemsReply> => ({ ...reply }))
      .mockResolvedValueOnce({ ...reply, saved: [] })
      .mockRejectedValueOnce(new Error('readback unavailable'))
      .mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve }))
    const put = vi.fn(async () => {
      reply.saved = [product]
      throw new SyntaxError('truncated receipt')
    })
    render(<PicksBoard {...standardSeat} getTarget={() => ({ sessionId: testSession, pickId: '1' })}
      watch={() => () => {}} review={createPickReview()} loadPicks={loadPicks}
      libraryApi={{ put, result: unused, remove: unused }} dismissBoard={unused} t={t} />)
    fireEvent.click(await screen.findByRole('button', { name: '加入测品' }))
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '操作结果未确认，请先查看测品清单再操作')
    expect(screen.queryByRole('button', { name: '已加入' })).toBeNull()
    await act(async () => { finishRead({ ...reply }) })
    expect(await screen.findByRole('button', { name: '已加入' })).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(put).toHaveBeenCalledTimes(1)
  })

  it('opens the saved list without an error when the board loses a successful add receipt', async () => {
    const reply = replyWith([pickRows[0]!])
    const product = reply.recommendations![0]!
    const put = vi.fn(async () => {
      reply.saved = [product]
      throw new SyntaxError('truncated receipt')
    })
    mountBoard(reply, { put, result: unused, remove: unused })
    fireEvent.click(await screen.findByRole('button', { name: '加入测品' }))
    expect(await screen.findByRole('button', { name: '已加入' })).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /测品清单.*1/ }))
    expect(within(screen.getByRole('dialog')).getByRole('heading', { name: product.item.title })).toBeTruthy()
    expect(within(screen.getByRole('dialog')).queryByRole('alert')).toBeNull()
    expect(put).toHaveBeenCalledTimes(1)
  })

  it('confirms a lost result, withdrawal and removal receipt on the board', async () => {
    const reply = replyWith([pickRows[0]!])
    const product = reply.recommendations![0]!
    reply.saved = [product]
    const result = vi.fn(async (body: { result: NonNullable<PickProductView['result']> | null }) => {
      if (body.result === null) delete product.result
      else product.result = body.result
      throw new SyntaxError('truncated receipt')
    })
    const remove = vi.fn(async () => {
      reply.saved = []
      throw new SyntaxError('truncated receipt')
    })
    mountBoard(reply, { put: unused, result, remove })
    fireEvent.click(await screen.findByRole('button', { name: /测品清单/ }))
    const dialog = within(screen.getByRole('dialog'))
    fireEvent.click(dialog.getByRole('button', { name: '记录结果' }))
    fireEvent.click(dialog.getByRole('radio', { name: '起量出单' }))
    fireEvent.click(dialog.getByRole('button', { name: '保存结果' }))
    expect(await dialog.findByRole('button', { name: '修改结果' })).toBeTruthy()
    expect(dialog.queryByRole('alert')).toBeNull()
    fireEvent.click(dialog.getByRole('button', { name: '修改结果' }))
    fireEvent.click(dialog.getByRole('button', { name: '撤回结果' }))
    expect(await dialog.findByRole('button', { name: '记录结果' })).toBeTruthy()
    expect(dialog.queryByRole('alert')).toBeNull()
    fireEvent.click(dialog.getByRole('button', { name: '移出' }))
    expect(await dialog.findByText(zh['board.empty'])).toBeTruthy()
    expect(dialog.queryByRole('alert')).toBeNull()
    expect(result).toHaveBeenCalledTimes(2)
    expect(remove).toHaveBeenCalledTimes(1)
  })

  it('keeps publication order, filters by recommending sources, and writes only the published product key', async () => {
    const reply = replyWith([pickItem({ seq: 2, title: '针织帽', origin: 'algorithm' }), pickItem({ origin: 'algorithm' }), pickRows[2]!])
    const hat = reply.recommendations![0]!
    hat.sources[0]!.category = '帽子'
    hat.sources[0]!.pickId = '3'
    const put = vi.fn(async () => {
      reply.saved = [hat]
      return { product: hat }
    })
    mountBoard(reply, { put, result: unused, remove: unused })
    expect(await screen.findByRole('heading', { name: '算法推荐' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '查看报告与会话' })).toBeNull()
    expect(screen.getAllByRole('article').map(tile => within(tile).getByRole('heading').textContent))
      .toEqual(['针织帽', '刺绣围巾礼盒'])
    expect(screen.queryByText('纯色短围脖')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '帽子' }))
    expect(screen.getAllByRole('article')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '加入测品' }))
    expect(await screen.findByRole('button', { name: '已加入' })).toBeTruthy()
    expect(put).toHaveBeenCalledWith({ sessionId: testSession, pickId: '3', key: 'product-2' }, expect.any(AbortSignal))
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /测品清单.*1/ }))
    fireEvent.click(screen.getByRole('button', { name: '继续选品' }))
    expect(screen.getByRole('button', { name: '帽子', pressed: true })).toBeTruthy()
  })

  it('keeps the read-only feed usable without turning estimates into confirmed prices', async () => {
    const readOnly = replyWith([pickRows[1]!])
    delete readOnly.saved
    const dismissBoard = mountBoard(readOnly)
    expect(await screen.findByText('≈¥18')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /测品清单|加入测品/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '查看 澳洲羊毛小围巾 详情' }))
    const detail = within(screen.getByRole('dialog'))
    expect(detail.getByText('250–500')).toBeTruthy()
    expect(detail.getByText('¥2.5万–¥5万')).toBeTruthy()
    expect(detail.getByText('≈¥18')).toBeTruthy()
    expect(detail.queryByRole('button', { name: '查看详情与货源' })).toBeNull()
    expect(detail.getByRole('link', { name: '商品页 ↗' }).getAttribute('target')).toBe('_blank')
    fireEvent.click(detail.getByRole('button', { name: '关闭' }))
    expect(dismissBoard).not.toHaveBeenCalled()
  })

  it('shows the algorithm signal and one rank history with the direct Douyin link', async () => {
    const item = pickItem({ origin: 'algorithm', sourcePrice: '', sourceGrade: '', payBand: '', ordersBand: '',
      reason: '近轮榜单名次：98 → 18', rankChange: '98 → 18', climb: { signal: 'surge', ranks: [98, 18], rounds: 2 },
      productUrl: 'https://haohuo.jinritemai.com/ecommerce/trade/detail/index.html?id=123' })
    mountBoard(replyWith([item]))
    fireEvent.click(await screen.findByRole('button', { name: '查看 刺绣围巾礼盒 详情' }))
    const detail = within(screen.getByRole('dialog'))
    expect(detail.getByText('黑马急升')).toBeTruthy()
    expect(detail.getAllByText(/98 → 18/)).toHaveLength(1)
    expect(detail.queryByText('拿货价')).toBeNull()
    expect(detail.queryByText('成交件数')).toBeNull()
    expect(detail.getByRole('link', { name: '查看抖音商品 ↗' }).getAttribute('href')).toBe(item.productUrl)
    expect(detail.getByRole('button', { name: '加入测品' })).toBeTruthy()
  })

  it('requires a deliberate removal when the saved product has a result', async () => {
    const reply = replyWith(pickRows)
    reply.saved = [{ ...reply.recommendations![0]!, result: 'orders' }]
    const remove = vi.fn(async () => {
      reply.saved = []
      return { removed: true }
    })
    mountBoard(reply, { put: unused, result: unused, remove })
    fireEvent.click(await screen.findByRole('button', { name: '已加入' }))
    fireEvent.click(screen.getByRole('button', { name: '移出' }))
    expect(remove).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '确认移出' }))
    expect(await screen.findByText(zh['board.empty'])).toBeTruthy()
    expect(remove).toHaveBeenCalledWith({ sessionId: testSession, pickId: '1', key: 'product-1' }, expect.any(AbortSignal))
  })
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
      review: createPickReview(),
      t,
      openFile: unused,
      inspectCall: unused,
      inspectRequest: undefined,
      forkAt: unused,
      loadImage: () => Promise.reject(new Error('the picks card loads no image')),
      useTurnData: () => undefined,
      useDisclosure: unused,
      useGroupAction: () => { throw new Error('unused group action') },
      usePresentation: () => { throw new Error('unused presentation') },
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
  it('opens the board only from the current publication and keeps archives as report links', async () => {
    const openBoard = vi.fn()
    renderPicks(async () => ({ ...replyWith(pickRows), latestPickId: '2' }), picksCard, { openBoard })
    await screen.findByRole('button', { name: '原报告 · 围巾 · 1' })
    expect(openBoard).not.toHaveBeenCalled()
    cleanup()
    renderPicks(async () => replyWith(pickRows), picksCard, { openBoard })
    await waitFor(() => { expect(openBoard).toHaveBeenCalledWith('1', true) })
    fireEvent.click(screen.getByRole('button', { name: '进入选品' }))
    expect(openBoard).toHaveBeenLastCalledWith('1', false)
  })

  it('lists formal products once in publication order and preserves the complete source report', async () => {
    const openPick = vi.fn()
    const reply = replyWith(pickRows)
    const [first, second] = reply.recommendations!
    first!.sources.push({ sessionId: testSession, pickId: '2', category: '围巾', origin: 'algorithm', item: pickItem({ reason: '连续上榜' }) })
    reply.recommendations = [second!, first!]
    const load = vi.fn(async () => reply)
    renderPicks(load, picksCard, { openPick })
    expect(await screen.findByText('刺绣围巾礼盒')).toBeTruthy()
    expect(load).toHaveBeenCalledWith('1', expect.any(AbortSignal))
    expect(screen.getByRole('heading', { name: '推荐选品' })).toBeTruthy()
    expect(screen.getByText('2026-11-24')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /查看 .* 详情/ }).map(el => el.getAttribute('aria-label')))
      .toEqual(['查看 澳洲羊毛小围巾 详情', '查看 刺绣围巾礼盒 详情'])
    expect(within(rowOf('刺绣围巾礼盒')).getByText('送礼四件套')).toBeTruthy()
    expect(within(rowOf('刺绣围巾礼盒')).getByText('导入核查')).toBeTruthy()
    expect(within(rowOf('刺绣围巾礼盒')).getByText('算法推荐')).toBeTruthy()
    expect(screen.queryByText('条纹围巾')).toBeNull()
    expect(openPick).not.toHaveBeenCalled()
    fireEvent.change(screen.getByRole('combobox', { name: '推荐来源' }), { target: { value: 'algorithm' } })
    expect(screen.queryByText('澳洲羊毛小围巾')).toBeNull()
    fireEvent.click(detailOf('刺绣围巾礼盒'))
    expect(openPick).toHaveBeenCalledWith('1', 'product-1')
    fireEvent.click(screen.getByRole('button', { name: '原报告' }))
    expect(screen.getByRole('button', { name: '原报告', pressed: true })).toBeTruthy()
    expect(screen.getByText('围巾 · 报告 #1')).toBeTruthy()
    expect(screen.getByText('榜单 11/15~11/21（近 7 天）')).toBeTruthy()
    expect(within(rowOf('条纹围巾')).getByText(/候补/)).toBeTruthy()
    expect(within(rowOf('纯色短围脖')).getByText(/需要人看/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: '加入测款' })).toBeNull()
  })

  it('opens an original row by report sequence and marks the one shown in detail', async () => {
    const openPick = vi.fn()
    renderPicks(async () => replyWith(pickRows), picksCard, { openPick, useSelectedPick: () => 4 })
    await screen.findByText('刺绣围巾礼盒')
    fireEvent.click(screen.getByRole('button', { name: '原报告' }))
    fireEvent.click(detailOf('纯色短围脖'))
    expect(openPick).toHaveBeenCalledWith('1', 3)
    expect(detailOf('条纹围巾').getAttribute('aria-current')).toBe('true')
    expect(detailOf('刺绣围巾礼盒').getAttribute('aria-current')).toBeNull()
  })

  it('keeps a report with seven undecided products readable without recommending any', async () => {
    const many = Array.from({ length: 7 }, (_, index) => pickItem({ seq: index + 1, verdict: '需要人看', title: `款${index + 1}`, image: '' }))
    renderPicks(async () => replyWith(many))
    expect(await screen.findByText('当前没有符合条件的正式推荐。')).toBeTruthy()
    expect(screen.queryByText('款1')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '原报告' }))
    expect(screen.getByText('款1')).toBeTruthy()
    expect(screen.getByText('款7')).toBeTruthy()
    expect(document.querySelectorAll('[data-pick-thumb]')).toHaveLength(7)
  })

  it('shows the full day only on the newest published card and can reopen a previous original', async () => {
    renderPicks(async () => ({ ...replyWith(pickRows), latestPickId: '2' }))
    const archive = await screen.findByRole('button', { name: '原报告 · 围巾 · 1' })
    expect(screen.queryByText('刺绣围巾礼盒')).toBeNull()
    fireEvent.click(archive)
    expect(screen.getByText('刺绣围巾礼盒')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '加入测款' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '收起报告' }))
    expect(screen.queryByText('刺绣围巾礼盒')).toBeNull()
  })

  it('never promotes a raw sheet row or trial row into an empty daily feed', async () => {
    const raw = [...pickRows, pickItem({ seq: 20001, title: '试跑押注', origin: 'buyer' })]
    renderPicks(async () => ({ card: picksCard, items: raw, sources: { buyer: 'ready', algorithm: 'empty' } }))
    expect(await screen.findByText('当前没有符合条件的正式推荐。')).toBeTruthy()
    expect(screen.queryByText('试跑押注')).toBeNull()
    expect(screen.queryByText('刺绣围巾礼盒')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '原报告' }))
    expect(screen.getByText('刺绣围巾礼盒')).toBeTruthy()
    expect(screen.queryByText('试跑押注')).toBeNull()
  })

  it('lets a read-only host show recommendations and details without watchlist controls', async () => {
    const load = async () => ({ card: picksCard, items: pickRows, recommendations: published(pickRows) })
    renderPicks(load)
    render(<PicksPanel {...standardSeat} useTabInfo={() => tabInfo(picksAddress(testSession, '1'))} t={t}
      review={createPickReview()} selection={createPickSelection()} prefill={() => 'filled'} loadPicks={load} />)
    await screen.findByRole('heading', { name: '刺绣围巾礼盒' })
    expect(screen.getByRole('button', { name: '查看 刺绣围巾礼盒 详情' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '加入测款' })).toBeNull()
    expect(screen.queryByRole('button', { name: '我的待测' })).toBeNull()
    expect(screen.getByRole('button', { name: '原报告' })).toBeTruthy()
  })

  it('keeps the header when rows cannot be read and retries on request', async () => {
    const loadPicks = vi.fn().mockRejectedValueOnce(new Error('403')).mockResolvedValueOnce(replyWith(pickRows))
    renderPicks(loadPicks, { ...picksCard, dataWindow: '' })
    expect(screen.getByRole('heading', { name: '推荐选品' })).toBeTruthy()
    expect(screen.getByText('2026-11-24')).toBeTruthy()
    expect(screen.getByText('正在读取推荐选品…')).toBeTruthy()
    expect(await screen.findByText('无法读取推荐选品。')).toBeTruthy()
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
    expect(rows.every(row => row.origin === 'import' && row.item.climb === undefined)).toBe(true)
    const climbed = assembleRows([pickItem({
      seq: 10001, origin: 'algorithm', climb: { signal: 'steady', rounds: 4, ranks: [28, 21, 15, 9] },
    })], 'grok')
    expect(climbed[0]?.origin).toBe('algorithm')
    expect(climbed[0]?.item.climb?.ranks).toEqual([28, 21, 15, 9])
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

  function renderPicksWithPanel(rejectPut = false) {
    const review = createPickReview()
    const selection = createPickSelection()
    const address = picksAddress(testSession, '1')
    const saved = new Map<string, PickProductView>()
    const reply = replyWith(pickRows)
    const first = reply.recommendations![0]!
    first.sources[0]!.pickId = '2'
    first.sources.push({ sessionId: testSession, pickId: '3', category: '围巾', origin: 'algorithm', item: pickItem({ reason: '四轮在榜' }) })
    const load = vi.fn(async (): Promise<PicksItemsReply> => ({ ...reply, saved: [...saved.values()] }))
    const api: NonNullable<PicksProps['libraryApi']> = {
      put: vi.fn(async (body: { key: string }) => {
        if (rejectPut) throw new Error('403')
        const product = { ...reply.recommendations!.find(row => row.key === body.key)!, addedAt: '2026-11-24T03:00:01Z' }
        saved.set(body.key, product)
        return { product }
      }),
      remove: vi.fn(async (body: { key: string }) => ({ removed: saved.delete(body.key) })),
      result: vi.fn(async (body: { key: string; result: NonNullable<PickProductView['result']> | null }) => {
        const product = { ...saved.get(body.key)! }
        if (body.result === null) delete product.result
        else product.result = body.result
        saved.set(body.key, product)
        return { product }
      }),
    }
    const card = renderPicks(load, picksCard, {
      review, libraryApi: api,
      openPick: (pickId, seq) => { selection.select(picksAddress(testSession, pickId), seq) },
      useSelectedPick: pickId => selection.useSelected(picksAddress(testSession, pickId)),
    })
    const panel = render(<PicksPanel {...standardSeat} useTabInfo={() => tabInfo(address)} loadPicks={load} selection={selection}
      review={review} libraryApi={api} prefill={() => 'filled'} t={t} />)
    return { card: within(card.container), panel: within(panel.container), api, load }
  }

  it('locks card and detail mutations until a fresh list resolves after a failed write', async () => {
    const { card, panel, api, load } = renderPicksWithPanel()
    const read = load.getMockImplementation()!
    const put = vi.mocked(api.put).getMockImplementation()!
    const waiting: Array<(value: PicksItemsReply) => void> = []
    const row = (await card.findByRole('button', { name: '查看 刺绣围巾礼盒 详情' })).parentElement!
    const add = () => within(row).getByRole('button', { name: '加入测款' })
    await panel.findByRole('button', { name: '加入测款' })
    vi.mocked(api.put).mockRejectedValueOnce(new Error('write unavailable'))
    load.mockRejectedValueOnce(new Error('readback unavailable'))
      .mockImplementation(() => new Promise((resolve) => { waiting.push(resolve) }))
    fireEvent.click(add())
    await waitFor(() => { expect(waiting).toHaveLength(2) })
    expect(add()).toHaveProperty('disabled', true)
    expect(panel.getByRole('button', { name: '加入测款' })).toHaveProperty('disabled', true)
    fireEvent.click(panel.getByRole('button', { name: '加入测款' }))
    expect(api.put).toHaveBeenCalledTimes(1)
    const fresh = await read()
    load.mockImplementation(read)
    await act(async () => { waiting.forEach((resolve) => { resolve(fresh) }) })
    expect(add()).toHaveProperty('disabled', false)
    vi.mocked(api.put).mockImplementation(put)
    fireEvent.click(panel.getByRole('button', { name: '加入测款' }))
    expect(await panel.findByRole('button', { name: '查看我的待测' })).toBeTruthy()
    expect(api.put).toHaveBeenCalledTimes(2)
  })

  it('keeps result changes and removal disabled while the saved list is being reread', async () => {
    const { card, panel, api, load } = renderPicksWithPanel()
    await panel.findByRole('button', { name: '加入测款' })
    fireEvent.click(panel.getByRole('button', { name: '加入测款' }))
    fireEvent.click(await panel.findByRole('button', { name: '查看我的待测' }))
    fireEvent.click(panel.getByRole('radio', { name: '起量出单' }))
    fireEvent.click(panel.getByRole('button', { name: '保存结果' }))
    await panel.findByText('这款已出单。复盘只留在这里。')
    fireEvent.click(panel.getByRole('button', { name: '修改结果' }))
    fireEvent.click(panel.getByRole('radio', { name: '有点击没转化' }))
    const read = load.getMockImplementation()!
    const waiting: Array<(value: PicksItemsReply) => void> = []
    vi.mocked(api.result).mockRejectedValueOnce(new Error('write unavailable'))
    load.mockRejectedValueOnce(new Error('readback unavailable'))
      .mockImplementation(() => new Promise((resolve) => { waiting.push(resolve) }))
    fireEvent.click(panel.getByRole('button', { name: '保存结果' }))
    await waitFor(() => { expect(waiting).toHaveLength(2) })
    expect(panel.getByRole('button', { name: '保存结果' })).toHaveProperty('disabled', true)
    expect(panel.getByRole('button', { name: '移出我的待测' })).toHaveProperty('disabled', true)
    fireEvent.click(panel.getByRole('button', { name: '取消' }))
    expect(panel.getByRole('button', { name: '撤回结果' })).toHaveProperty('disabled', true)
    expect(card.getByText('刺绣围巾礼盒')).toBeTruthy()
    const fresh = await read()
    load.mockImplementation(read)
    await act(async () => { waiting.forEach((resolve) => { resolve(fresh) }) })
    expect(panel.getByRole('button', { name: '撤回结果' })).toHaveProperty('disabled', false)
  })

  it('confirms a saved product after its receipt is lost in the card and detail', async () => {
    const { card, panel, api } = renderPicksWithPanel()
    const put = vi.mocked(api.put).getMockImplementation()!
    vi.mocked(api.put).mockImplementation(async (...args) => {
      await put(...args)
      throw new SyntaxError('truncated receipt')
    })
    const row = (await card.findByRole('button', { name: '查看 刺绣围巾礼盒 详情' })).parentElement!
    await panel.findByRole('heading', { name: '刺绣围巾礼盒' })
    fireEvent.click(within(row).getByRole('button', { name: '加入测款' }))
    expect(await within(row).findByRole('button', { name: '已加入测款' })).toBeTruthy()
    expect(await panel.findByRole('button', { name: '查看我的待测' })).toBeTruthy()
    expect(card.queryByRole('alert')).toBeNull()
    expect(panel.queryByRole('alert')).toBeNull()
    expect(api.put).toHaveBeenCalledTimes(1)
  })

  it('confirms lost result, withdrawal and removal receipts in the detail', async () => {
    const { card, panel, api } = renderPicksWithPanel()
    const result = vi.mocked(api.result).getMockImplementation()!
    const remove = vi.mocked(api.remove).getMockImplementation()!
    vi.mocked(api.result).mockImplementation(async (...args) => {
      await result(...args)
      throw new SyntaxError('truncated receipt')
    })
    vi.mocked(api.remove).mockImplementation(async (...args) => {
      await remove(...args)
      throw new SyntaxError('truncated receipt')
    })
    await panel.findByRole('heading', { name: '刺绣围巾礼盒' })
    fireEvent.click(panel.getByRole('button', { name: '加入测款' }))
    fireEvent.click(await panel.findByRole('button', { name: '查看我的待测' }))
    fireEvent.click(panel.getByRole('radio', { name: '起量出单' }))
    fireEvent.click(panel.getByRole('button', { name: '保存结果' }))
    expect(await panel.findByText('这款已出单。复盘只留在这里。')).toBeTruthy()
    fireEvent.click(panel.getByRole('button', { name: '撤回结果' }))
    expect(await panel.findByRole('radio', { name: '起量出单', checked: false })).toBeTruthy()
    fireEvent.click(panel.getByRole('button', { name: '移出我的待测' }))
    expect(await card.findByText('还没有加入测款的商品。')).toBeTruthy()
    expect(panel.queryByRole('alert')).toBeNull()
    expect(card.queryByRole('alert')).toBeNull()
  })

  it('reports an unconfirmed outcome when the write and its readback both fail', async () => {
    const { card, api, load } = renderPicksWithPanel()
    const row = (await card.findByRole('button', { name: '查看 刺绣围巾礼盒 详情' })).parentElement!
    vi.mocked(api.put).mockRejectedValue(new Error('write unavailable'))
    load.mockRejectedValueOnce(new Error('read unavailable'))
    fireEvent.click(within(row).getByRole('button', { name: '加入测款' }))
    expect(await card.findByRole('alert')).toHaveProperty('textContent', '操作结果未确认，请先查看测品清单再操作')
    expect(within(row).queryByRole('button', { name: '已加入测款' })).toBeNull()
  })

  it('keeps the selected product and report row aligned across view changes', async () => {
    const { card, panel } = renderPicksWithPanel()
    fireEvent.click(await card.findByText('澳洲羊毛小围巾'))
    await panel.findByRole('heading', { name: '澳洲羊毛小围巾' })
    fireEvent.click(card.getByRole('button', { name: '原报告' }))
    expect(panel.getByText('2 / 4')).toBeTruthy()
    expect(detailOf('澳洲羊毛小围巾').getAttribute('aria-current')).toBe('true')
    fireEvent.click(detailOf('澳洲羊毛小围巾'))
    fireEvent.click(card.getByRole('button', { name: '推荐清单' }))
    expect(panel.getByText('2 / 2')).toBeTruthy()
    expect(detailOf('澳洲羊毛小围巾').getAttribute('aria-current')).toBe('true')
  })

  it('skips a recommendation and lets the reader remove the session preference', async () => {
    const { card, panel } = renderPicksWithPanel()
    fireEvent.click(await card.findByRole('button', { name: '查看 刺绣围巾礼盒 详情' }))
    fireEvent.click(panel.getByRole('button', { name: '跳过' }))
    expect(card.getByRole('button', { name: /品牌.*专供跟不了/ }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(card.getByRole('button', { name: '确认跳过' }))
    expect(confirmLine('已跳过「刺绣围巾礼盒」，并屏蔽店铺「熹萦礼品」。可在管理偏好里改。')).toBeTruthy()
    expect(rowOf('刺绣围巾礼盒').textContent).toContain('已跳过')
    fireEvent.click(card.getByRole('button', { name: '管理偏好' }))
    fireEvent.click(card.getByRole('button', { name: '取消屏蔽' }))
    expect(card.getByText('还没有屏蔽的店铺。')).toBeTruthy()
    fireEvent.click(card.getByRole('button', { name: '返回选品' }))
    fireEvent.click(card.getByRole('button', { name: '查看本批筛选记录' }))
    expect(card.getByText('已屏蔽店铺「熹萦礼品」')).toBeTruthy()
    fireEvent.click(card.getByRole('button', { name: '返回选品' }))
    fireEvent.click(detailOf('澳洲羊毛小围巾'))
    fireEvent.click(panel.getByRole('button', { name: '跳过' }))
    fireEvent.click(card.getByRole('button', { name: /直接跳过/ }))
    fireEvent.click(card.getByRole('button', { name: '确认跳过' }))
    expect(confirmLine('已跳过「澳洲羊毛小围巾」。可在管理偏好里改。')).toBeTruthy()
  })

  it('saves a published product with both sources and edits or withdraws its result', async () => {
    const { card, panel, api } = renderPicksWithPanel()
    await panel.findByRole('heading', { name: '刺绣围巾礼盒' })
    expect(panel.getByText('四轮在榜')).toBeTruthy()
    const original = panel.getByRole('link', { name: '原报告 · 围巾 · 3' }).getAttribute('href')
    expect(new URL(original!, 'https://gateway.example/dsh/').pathname).toBe('/dsh/')
    expect(original).toContain('picks=3&view=report&seq=1')
    fireEvent.click(panel.getByRole('button', { name: '加入测款' }))
    expect(api.put).toHaveBeenCalledWith({ sessionId: testSession, pickId: '2', key: 'product-1' }, expect.any(AbortSignal))
    expect(await within(rowOf('刺绣围巾礼盒')).findByRole('button', { name: '已加入测款' })).toBeTruthy()
    const savedLink = await panel.findByRole('button', { name: '查看我的待测' })
    expect(panel.getByRole('heading', { name: '刺绣围巾礼盒' })).toBeTruthy()
    expect(panel.getByText('1 / 2')).toBeTruthy()
    fireEvent.click(savedLink)
    expect(card.getByRole('button', { name: '我的待测 · 1', pressed: true })).toBeTruthy()
    expect(panel.getByRole('heading', { name: '刺绣围巾礼盒' })).toBeTruthy()
    expect(card.queryByText('澳洲羊毛小围巾')).toBeNull()
    expect(panel.getByRole<HTMLButtonElement>('button', { name: '保存结果' }).disabled).toBe(true)
    fireEvent.click(panel.getByRole('radio', { name: '起量出单' }))
    fireEvent.click(panel.getByRole('button', { name: '保存结果' }))
    expect(await panel.findByText('这款已出单。复盘只留在这里。')).toBeTruthy()
    expect(api.result).toHaveBeenCalledWith({ sessionId: testSession, pickId: '1', key: 'product-1', result: 'orders' }, expect.any(AbortSignal))
    fireEvent.click(panel.getByRole('button', { name: '修改结果' }))
    expect(panel.getByRole('radio', { name: '起量出单', checked: true })).toBeTruthy()
    fireEvent.click(panel.getByRole('radio', { name: '有点击没转化' }))
    fireEvent.click(panel.getByRole('button', { name: '取消' }))
    expect(panel.getByText('这款已出单。复盘只留在这里。')).toBeTruthy()
    fireEvent.click(panel.getByRole('button', { name: '修改结果' }))
    fireEvent.click(panel.getByRole('radio', { name: '有点击没转化' }))
    fireEvent.click(panel.getByRole('button', { name: '保存结果' }))
    expect(await panel.findByText('有点击，还没有转化。')).toBeTruthy()
    fireEvent.click(panel.getByRole('button', { name: '撤回结果' }))
    expect(await panel.findByRole('radio', { name: '起量出单', checked: false })).toBeTruthy()
    fireEvent.click(panel.getByRole('button', { name: '移出我的待测' }))
    expect(await card.findByText('还没有加入测款的商品。')).toBeTruthy()
    expect(api.remove).toHaveBeenCalledWith({ sessionId: testSession, pickId: '1', key: 'product-1' }, expect.any(AbortSignal))
  })

  it('does not mark a failed save as added', async () => {
    const { card } = renderPicksWithPanel(true)
    const row = (await card.findByRole('button', { name: '查看 刺绣围巾礼盒 详情' })).parentElement!
    fireEvent.click(within(row).getByRole('button', { name: '加入测款' }))
    expect(await card.findByRole('alert')).toHaveProperty('textContent', '未能确认操作结果，请重试。')
    expect(within(row).queryByRole('button', { name: '已加入测款' })).toBeNull()
    fireEvent.click(card.getByRole('button', { name: '我的待测' }))
    expect(card.getByText('还没有加入测款的商品。')).toBeTruthy()
  })

  it('enlarges a list image, opens detail from the title and separates external product links', async () => {
    const openPick = vi.fn()
    const productUrl = 'https://haohuo.example/detail?id=3851330819125805497'
    renderPicks(async () => replyWith([
      pickItem({ seq: 1, title: '刺绣围巾礼盒' }),
      pickItem({ seq: 2, title: '无图有链', image: '', productUrl: 'http://haohuo.example/plain' }),
      pickItem({ seq: 3, title: '无链有图', productUrl: '', image: 'https://img.example/empty-url.jpg' }),
      pickItem({ seq: 4, title: '坏链无图', productUrl: 'javascript:alert(1)', image: '' }),
      pickItem({ seq: 5, title: '空白链接', productUrl: '   ', image: '' }),
      pickItem({ seq: 10001, title: '算法围脖', origin: 'algorithm' }),
      pickItem({ seq: 20001, title: '买手围脖', origin: 'buyer' }),
    ]), picksCard, { openPick, useSelectedPick: () => 0 })

    expect(await screen.findByText('买手围脖')).toBeTruthy()
    expect(openPick).not.toHaveBeenCalled()

    for (const title of ['刺绣围巾礼盒', '算法围脖', '买手围脖']) {
      const link = within(rowOf(title)).getByRole('link', { name: '商品页 ↗' })
      expect(link.getAttribute('href')).toBe(productUrl)
      expect(link.getAttribute('target')).toBe('_blank')
      expect(link.getAttribute('rel')).toContain('noopener')
      expect(link.getAttribute('rel')).toContain('noreferrer')
      fireEvent.click(link)
    }
    const httpLink = within(rowOf('无图有链')).getByRole('link', { name: '商品页 ↗' })
    expect(httpLink.getAttribute('href')).toBe('http://haohuo.example/plain')
    expect(httpLink.getAttribute('target')).toBe('_blank')
    fireEvent.click(httpLink)
    expect(openPick).not.toHaveBeenCalled()

    for (const title of ['无链有图', '坏链无图', '空白链接']) {
      expect(within(rowOf(title)).queryByRole('link', { name: '商品页 ↗' })).toBeNull()
      expect(detailOf(title).contains(screen.getByText(title))).toBe(true)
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

    fireEvent.click(screen.getByText('刺绣围巾礼盒'))
    expect(openPick).toHaveBeenCalledTimes(1)
    expect(openPick).toHaveBeenCalledWith('1', 'product-1')
    fireEvent.click(detailOf('无链有图'))
    expect(openPick).toHaveBeenCalledTimes(2)
    expect(openPick).toHaveBeenLastCalledWith('1', 'product-3')
    fireEvent.click(detailOf('算法围脖'))
    fireEvent.click(detailOf('买手围脖'))
    expect(openPick).toHaveBeenNthCalledWith(3, '1', 'product-10001')
    expect(openPick).toHaveBeenNthCalledWith(4, '1', 'product-20001')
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

  it('shows one product at a time with short links, and steps in card order', async () => {
    const selection = createPickSelection()
    const loadPicks = vi.fn(async () => ({
      card: picksCard,
      items: [...pickRows.slice(0, 3), pickItem({
        seq: 4, verdict: '候补', title: '条纹围巾', sourceGrade: '疑似同款', sourcePrice: '',
        sourceText: '未确认。图搜页：https://air.1688.com/kapp/1688-search/pc-image-search/?tab=imageSearch&imageId=1，晴初 https://detail.1688.com/offer/22.html，¥56',
      })],
    }))
    selection.select(address, 4)
    const review = createPickReview()
    review.setView(testSession + '/1', 'report')
    render(<PicksPanel {...standardSeat} useTabInfo={() => tabInfo(address)} loadPicks={loadPicks} selection={selection}
      review={review} prefill={() => 'filled'} t={t} />)

    expect(await screen.findByRole('heading', { name: '条纹围巾' })).toBeTruthy()
    expect(loadPicks).toHaveBeenCalledWith({ sessionId, pickId: '1' }, expect.any(AbortSignal))
    expect(screen.getByText('4 / 4')).toBeTruthy()
    const basis = screen.getByText('核查原文')
    expect(basis.closest('details')?.open).toBe(false)
    fireEvent.click(basis)
    expect(screen.getByRole('link', { name: '1688 图搜' }).getAttribute('href')).toContain('air.1688.com')
    expect(screen.queryByText(/imageSearch/)).toBeNull()
    expect(screen.getByRole('link', { name: '1688 商品' }).getAttribute('href')).toBe('https://detail.1688.com/offer/22.html')

    fireEvent.click(screen.getByRole('button', { name: '上一款' }))
    expect(await screen.findByRole('heading', { name: '纯色短围脖' })).toBeTruthy()
    expect(screen.getByText('3 / 4')).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '下一款' }).disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '上一款' }))
    expect(await screen.findByRole('heading', { name: '澳洲羊毛小围巾' })).toBeTruthy()
    expect(screen.getByRole('link', { name: '1688 最低线索 ¥18' }).getAttribute('href')).toBe('https://detail.1688.com/offer/2.html')
    expect(screen.getByText('≈¥18')).toBeTruthy()
    expect(screen.getByText('同款判断：疑似同款')).toBeTruthy()
  })

  it('starts on the first 推荐 product and refuses foreign addresses', async () => {
    render(<PicksPanel {...standardSeat} useTabInfo={() => tabInfo(address)} t={t} selection={createPickSelection()}
      review={createPickReview()} prefill={() => 'filled'}
      loadPicks={async () => replyWith(pickRows)} />)
    expect(await screen.findByRole('heading', { name: '刺绣围巾礼盒' })).toBeTruthy()
    expect(screen.getByRole('link', { name: '在罗盘查看' })).toBeTruthy()
    expect(screen.getByText('导入核查')).toBeTruthy()
    expect(screen.queryByText('示例商品，仅供看布局')).toBeNull()
    expect(screen.queryByText('稳步连涨')).toBeNull()
    cleanup()
    render(<PicksPanel {...standardSeat} useTabInfo={() => tabInfo('dsh-resource://luopan-picks/luopan-main-2026-11-24/1')} t={t}
      selection={createPickSelection()} review={createPickReview()} prefill={() => 'filled'} loadPicks={unused} />)
    expect(screen.getByRole('alert').textContent).toBe(zh.unavailable)
    expect(parsePicksAddress(address)).toEqual({ sessionId, pickId: '1' })
  })

  it('shows algorithm climb as gray text and asks only after 追问此品', async () => {
    const prefill = vi.fn((_sessionId: string, _text: string): 'filled' => 'filled')
    const selection = createPickSelection()
    selection.select(address, 'product-10001')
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
      review={createPickReview()} prefill={prefill}
      loadPicks={async () => replyWith([...pickRows, ...algorithm])} />)
    expect(await screen.findByRole('heading', { name: '窄版羊绒围巾 浅灰' })).toBeTruthy()
    expect(prefill).not.toHaveBeenCalled()
    expect(screen.getByText('稳步连涨')).toBeTruthy()
    expect(screen.getByText('现第 9 名')).toBeTruthy()
    expect(screen.getAllByText('连上 4 轮 · #28 → #21 → #15 → #9')).toHaveLength(1)
    expect(screen.queryByText(/连续 4 轮在榜攀升/)).toBeNull()
    expect(screen.queryByText('示例商品，仅供看布局')).toBeNull()
    expect(screen.getByText('算法推荐')).toBeTruthy()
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

  it('enlarges the detail image and opens the product page from the external link', async () => {
    const selection = createPickSelection()
    selection.select(address, 'product-2')
    const productUrl = 'https://haohuo.example/detail?id=3851330819125805497'
    render(<PicksPanel {...standardSeat} useTabInfo={() => tabInfo(address)} t={t} selection={selection}
      review={createPickReview()} prefill={() => 'filled'}
      loadPicks={async () => replyWith([
        pickItem({ seq: 1, title: '刺绣围巾礼盒' }),
        pickItem({ seq: 2, title: '无链有图', productUrl: '', image: 'https://img.example/empty-url.jpg' }),
        pickItem({ seq: 3, title: '坏链无图', productUrl: 'javascript:alert(1)', image: '' }),
      ])} />)

    expect(await screen.findByRole('heading', { name: '无链有图' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: '商品页 ↗' })).toBeNull()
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
    expect(screen.queryByRole('link', { name: '商品页 ↗' })).toBeNull()
    expect(screen.queryByRole('button', { name: '放大查看 坏链无图 主图' })).toBeNull()
    expect(document.querySelector('[data-pick-thumb]')).toBeNull()
    expect(() => { fireEvent.click(screen.getByRole('heading', { name: '坏链无图' })) }).not.toThrow()

    fireEvent.click(screen.getByRole('button', { name: '上一款' }))
    fireEvent.click(screen.getByRole('button', { name: '上一款' }))
    const link = await screen.findByRole('link', { name: '商品页 ↗' })
    expect(link.getAttribute('href')).toBe(productUrl)
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toContain('noreferrer')
    expect(screen.getByRole('heading', { name: '刺绣围巾礼盒' }).contains(link)).toBe(false)
    fireEvent.click(link)
    expect(screen.getByRole('button', { name: '加入测款' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '追问此品' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '跳过' })).toBeTruthy()
    const image = screen.getByRole('button', { name: '放大查看 刺绣围巾礼盒 主图' }).querySelector('img')
    fireEvent.error(image!)
    expect(screen.queryByRole('button', { name: '放大查看 刺绣围巾礼盒 主图' })).toBeNull()
    expect(screen.getByRole('heading', { name: '刺绣围巾礼盒' })).toBeTruthy()
  })

  it('shows an algorithm trajectory once and leaves batch metadata in its original report', async () => {
    const trail = '28 → 21 → 15 → 9'
    const row = pickItem({ origin: 'algorithm', reason: '近轮榜单名次：' + trail, rankChange: trail, evidence: 'private-batch-coordinate',
      climb: { signal: 'steady', rounds: 4, ranks: [28, 21, 15, 9] } })
    const review = createPickReview()
    render(<PicksPanel {...standardSeat} useTabInfo={() => tabInfo(address)} t={t} selection={createPickSelection()}
      review={review} prefill={() => 'filled'} loadPicks={async () => replyWith([row])} />)
    await screen.findByRole('heading', { name: row.title })
    expect(screen.getAllByText(/28 → 21 → 15 → 9/)).toHaveLength(1)
    expect(screen.getByText('连上 4 轮')).toBeTruthy()
    expect(screen.queryByText('private-batch-coordinate')).toBeNull()
    cleanup()
    review.setView(testSession + '/1', 'report')
    render(<PicksPanel {...standardSeat} useTabInfo={() => tabInfo(address)} t={t} selection={createPickSelection()}
      review={review} prefill={() => 'filled'} loadPicks={async () => replyWith([row])} />)
    expect(await screen.findByText('private-batch-coordinate')).toBeTruthy()
  })

  it('splits free text so URLs become named segments', () => {
    expect(textSegments('见 https://detail.1688.com/offer/1.html，再看')).toEqual([
      { text: '见 ' }, { url: 'https://detail.1688.com/offer/1.html', kind: 'offer' }, { text: '，再看' },
    ])
    expect(textSegments('https://compass.example/detail?product_id=1')).toEqual([{ url: 'https://compass.example/detail?product_id=1', kind: 'compass' }])
  })
})
