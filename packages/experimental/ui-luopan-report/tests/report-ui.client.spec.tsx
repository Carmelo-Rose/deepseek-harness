// @vitest-environment jsdom

import { contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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
function reportMeta() {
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
    failedCount: report.failedCount,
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

/** Report API double: the given event rows, and a lane candidate store kept in memory. */
function reportApi(rows: readonly typeof eventRow[] = [eventRow]): ReportApi {
  return {
    meta: vi.fn(async () => reportMeta()),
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

    expect(await screen.findByText('大盘 · 2026-09-22')).toBeTruthy()
    expect(screen.getByText('批次冻结 · 2026-09-22 01:00 · 北京时间').parentElement?.textContent).toBe('批次冻结 · 2026-09-22 01:00 · 北京时间 · 含此前积压')
    expect(screen.getByText('基线 2 · 无异动 0')).toBeTruthy()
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
    fireEvent.click(await screen.findByRole('button', { name: '加入候选' }))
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
