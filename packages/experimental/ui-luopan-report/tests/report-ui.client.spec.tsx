// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatNodeDataMap } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { LuopanReportPublished } from '@deepseek-ai/dsh-experimental-luopan-report/types'
import type { ReportApi } from '../src/client/api.ts'
import { ReportCard } from '../src/client/ReportCard.tsx'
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

function translate(key: keyof typeof zh, params?: Record<string, string | number>): string {
  return Object.entries(params ?? {}).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    zh[key],
  )
}

afterEach(cleanup)

describe('Luopan report Chat card', () => {
  it('renders the logged summary and opens the full report by its stable id', () => {
    const openReport = vi.fn()
    const node = {
      key: 'luopan-report:1',
      kind: 'luopan-report',
      id: '1',
      target: 'chat',
      data: chatPayload,
      anchorSeq: 8,
      location: { kind: 'session' },
      visibility: 'visible',
    }
    const props = { node, openReport, t: translate } as unknown as Parameters<typeof ReportCard>[0]
    render(<ReportCard {...props} />)

    expect(screen.getByText('大盘 · 2026-09-22')).toBeTruthy()
    expect(screen.getByText('异动 3 条 · 采集 4 类 · 失败 1 类')).toBeTruthy()
    expect(screen.getByText('包含此前轮次积压')).toBeTruthy()
    expect(screen.getByText('配饰 2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '查看完整报告' }))
    expect(openReport).toHaveBeenCalledWith('1')
  })
})

describe('Luopan report sidebar', () => {
  it('loads report pages and submits a question with the report coordinates pinned', async () => {
    const meta = {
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
      scopePrefixes: report.scopePrefixes,
      scopes: ['video_order'],
      eventTypes: ['NEW_ENTRY'],
    }
    const api: ReportApi = {
      meta: vi.fn(async () => meta),
      events: vi.fn(async () => ({ rows: [], total: 0, nextCursor: null })),
      board: vi.fn(async () => ({ rows: [], total: 0, nextCursor: null, runId: RUN_ID })),
    }
    const ask = vi.fn(async () => undefined)
    const props = {
      useTabInfo: () => ({ tab: { navigation: { address: `dsh-resource://luopan-report/${SESSION_ID}/1` } } }),
      api,
      ask,
      t: translate,
    } as unknown as Parameters<typeof ReportPanel>[0]
    render(<ReportPanel {...props} />)

    expect(await screen.findByText('大盘 · 2026-09-22')).toBeTruthy()
    await waitFor(() => { expect(api.events).toHaveBeenCalled() })
    fireEvent.change(screen.getByRole('textbox', { name: '输入你的问题' }), {
      target: { value: '为什么排名上升？' },
    })
    fireEvent.click(screen.getByRole('button', { name: '发送追问' }))

    await waitFor(() => { expect(ask).toHaveBeenCalled() })
    expect(ask).toHaveBeenCalledWith(SESSION_ID, expect.stringContaining('reportId="1"'))
    expect(ask).toHaveBeenCalledWith(SESSION_ID, expect.stringContaining('为什么排名上升？'))
    expect(api.meta).toHaveBeenCalledWith({ sessionId: SESSION_ID, reportId: '1' }, expect.any(AbortSignal))
  })
})
