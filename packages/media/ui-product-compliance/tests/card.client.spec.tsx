// @vitest-environment jsdom
/** Cards show the same saved results as the report, with publication-only fallbacks. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ResourceProtocol, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ComplianceProductId, CompliancePublished, ComplianceReport } from '@deepseek-ai/dsh-product-compliance/types'
import { ReportCard, cardHeadline } from '../src/client/ReportCard.tsx'
import { createReportUpdates } from '../src/client/report-resource.ts'
import { reportAddress } from '../src/client/api.ts'
import { REPORT, PRODUCT, SESSION, ASSET, report, t } from './fixtures.client.ts'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

function cardNode(data: CompliancePublished): Parameters<typeof ReportCard>[0]['node'] {
  return { key: 'report-card', id: REPORT, kind: 'product-compliance', target: 'chat', anchorSeq: 9,
    location: { kind: 'session' }, visibility: 'visible', data }
}

function reportReader(value: ComplianceReport | undefined, status: ResourceSnapshot<ComplianceReport>['status'] = 'live') {
  const reads = vi.fn()
  function useResource<P extends ResourceProtocol>(address: string): ResourceSnapshot<ResourceProtocolMap[P]>
  function useResource(address: string): ResourceSnapshot<ResourceProtocolMap[ResourceProtocol]> {
    reads(address)
    return { status, value, failure: undefined }
  }
  return { useResource, reads }
}

const item = { productId: PRODUCT, name: '秋冬帽子', state: 'completed' as const, issues: 1, confirm: 2, unchecked: 0 }
const published: CompliancePublished = { reportId: REPORT, state: 'completed', products: 1, findings: 3,
  issues: 1, confirm: 2, unchecked: 0, items: [item] }
const fallback = reportReader(undefined)
const cardActions = { sessionId: SESSION, refreshReport: vi.fn(), useReportUpdates: () => undefined, useResource: fallback.useResource }

function assessedReport(): ComplianceReport {
  const base = report.products[0]!
  const assets = base.assets.map(asset => ({ ...asset, file: {
    attachmentId: 'saved-image' as NonNullable<typeof asset.file>['attachmentId'], name: 'a.png', bytes: 1,
  } }))
  return { ...report, products: [{ ...base, coverage: [{ part: 'main', status: 'complete' }], assets,
    recognition: [{ key: 'image-key', assetId: ASSET, text: '', observations: [], uncertain: false }],
    findings: [{ id: 'watermark', ruleId: 'person-ai-watermark', status: 'unchecked',
      summary: '人物照片右下角水印无法判定，请重试识别', suggestion: '补充清晰完整的素材或修复模型配置后补查',
      evidence: { assetId: ASSET, quote: '', location: '右下角' } }],
  }] }
}

describe('conversation report card', () => {
  it('shows usable results and one unavailable category without calling the product failed', () => {
    const saved = assessedReport()
    const reader = reportReader(saved)
    const openReport = vi.fn()
    render(<ReportCard {...cardActions} node={cardNode(published)} useResource={reader.useResource} openReport={openReport} t={t} />)
    expect(reader.reads).toHaveBeenCalledWith(reportAddress(SESSION, REPORT))
    expect(screen.getByText('检测完成 · 1 个商品')).toBeTruthy()
    expect(screen.getByText('已检查的内容未发现问题')).toBeTruthy()
    expect(screen.getByText('13 类检查未发现问题')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '1 类检查暂无法判定' }))
    expect(openReport).toHaveBeenLastCalledWith(REPORT, PRODUCT)
    expect(document.querySelector('[data-failed="true"]')).toBeNull()
    expect(screen.queryByText(/修复模型配置/)).toBeNull()
  })

  it('retains the last report when reading fails and retries only the read', () => {
    const refreshReport = vi.fn()
    render(<ReportCard {...cardActions} refreshReport={refreshReport} node={cardNode(published)}
      useResource={reportReader(assessedReport(), 'failed').useResource} openReport={vi.fn()} t={t} />)
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(screen.getByText('13 类检查未发现问题')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('retryRead') }))
    expect(refreshReport).toHaveBeenCalledExactlyOnceWith(REPORT)
  })

  it('refreshes later publications without another mount read or a new inspection', () => {
    const refresh = vi.fn()
    const useReportUpdates = createReportUpdates(refresh)
    const props = { ...cardActions, useReportUpdates, node: cardNode(published), openReport: vi.fn(), t }
    const view = render(<ReportCard {...props} />)
    expect(refresh).not.toHaveBeenCalled()
    view.rerender(<ReportCard {...props} node={cardNode({ ...published, state: 'running' })} />)
    expect(refresh).toHaveBeenCalledExactlyOnceWith(REPORT)
    view.rerender(<ReportCard {...props} node={cardNode({ ...published, state: 'completed', findings: 4 })} />)
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('does not claim a clean result when the report contains no usable judgments', () => {
    const saved = assessedReport()
    const product = saved.products[0]!
    const { recognition: _recognition, ...unrecorded } = product
    render(<ReportCard {...cardActions} node={cardNode(published)}
      useResource={reportReader({ ...saved, products: [{ ...unrecorded, findings: [] }] }).useResource} openReport={vi.fn()} t={t} />)
    expect(screen.getByText('暂时没有检测结果')).toBeTruthy()
    expect(screen.queryByText(/类检查未发现问题/)).toBeNull()
    expect(document.querySelector('[data-verdict="ok"]')).toBeNull()
  })

  it('uses short legacy wording in live-report highlights and opens that exact finding', () => {
    const saved = assessedReport()
    const product = saved.products[0]!
    const openReport = vi.fn()
    render(<ReportCard {...cardActions} node={cardNode(published)} openReport={openReport} t={t}
      useResource={reportReader({ ...saved, products: [{ ...product, findings: [{ id: 'typo', ruleId: 'typo', status: 'issue',
        summary: '图片文字疑似错别字', suggestion: '核对并改为“柔软”', evidence: { quote: '柔轮', location: '主图', assetId: ASSET } }] }] }).useResource} />)
    fireEvent.click(screen.getByRole('button', { name: /柔轮.*柔软/ }))
    expect(openReport).toHaveBeenLastCalledWith(REPORT, PRODUCT, 'typo')
    expect(screen.queryByText('图片文字疑似错别字')).toBeNull()
  })

  it('keeps older publications useful without inventing exact check-category counts', () => {
    const legacy = { productId: PRODUCT, name: '旧报告', state: 'completed' as const, issues: 0, confirm: 0 }
    render(<ReportCard {...cardActions} node={cardNode({ ...published, items: [legacy], unchecked: 2 })} openReport={vi.fn()} t={t} />)
    expect(screen.getByText('查看结果了解待处理内容')).toBeTruthy()
    expect(screen.getByText('部分内容暂无法判定')).toBeTruthy()
    expect(screen.queryByText(/2 类/)).toBeNull()
    expect(document.querySelector('[data-verdict="ok"]')).toBeNull()
  })

  it('preserves folding across updates while keeping report navigation reachable', () => {
    const openReport = vi.fn()
    const props = { ...cardActions, node: cardNode(published), openReport, t }
    const view = render(<ReportCard {...props} />)
    fireEvent.click(screen.getByRole('button', { name: /秋冬帽子/ }))
    expect(openReport).toHaveBeenLastCalledWith(REPORT, PRODUCT)
    const disclosure = screen.getByRole('button', { name: /商品检测报告/ })
    expect(disclosure.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(disclosure)
    expect(screen.queryByText('秋冬帽子')).toBeNull()
    view.rerender(<ReportCard {...props} node={cardNode({ ...published, findings: 4 })} />)
    expect(screen.queryByText('秋冬帽子')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '查看结果' }))
    expect(openReport).toHaveBeenLastCalledWith(REPORT)
    fireEvent.keyDown(disclosure, { key: 'Enter' })
    expect(screen.getByText('秋冬帽子')).toBeTruthy()
  })

  it('limits the initial product list and groups only fully checked clean products', () => {
    const items = Array.from({ length: 7 }, (_, index) => ({ ...item, productId: `p-${index}` as ComplianceProductId, name: `商品 ${index + 1}` }))
    items.push({ ...item, productId: 'clean' as ComplianceProductId, name: '无问题商品', issues: 0, confirm: 0 })
    render(<ReportCard {...cardActions} node={cardNode({ ...published, products: 8, items })} openReport={vi.fn()} t={t} />)
    expect(screen.queryByText('商品 6')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '还有 2 个' }))
    expect(screen.getByText('商品 7')).toBeTruthy()
    expect(screen.getByText('另有 1 个商品未发现问题')).toBeTruthy()
  })

  it('keeps pending states and login actions distinct from failed inspection', () => {
    const openReport = vi.fn()
    render(<ReportCard {...cardActions} node={cardNode({ ...published, state: 'awaiting-user', items: [{ ...item, state: 'awaiting-user' }] })} openReport={openReport} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: '去登录' }))
    expect(openReport).toHaveBeenLastCalledWith(REPORT)
    expect(screen.getByText('等待登录淘宝')).toBeTruthy()
    expect(document.querySelector('[data-failed="true"]')).toBeNull()
  })

  it('shows progress and failed product reasons without discarding other products', () => {
    const items: NonNullable<CompliancePublished['items']> = [item,
      { ...item, productId: 'failed' as ComplianceProductId, name: '失败商品', state: 'failed', reason: '页面超时' },
      { ...item, productId: 'queued' as ComplianceProductId, name: '排队商品', state: 'queued' }]
    render(<ReportCard {...cardActions} node={cardNode({ ...published, state: 'running', products: 3, items })} openReport={vi.fn()} t={t} />)
    expect(screen.getByText('检测中 2/3')).toBeTruthy()
    expect(screen.getByText(/没检测成功.*页面超时/)).toBeTruthy()
    expect(screen.getByText('等待检测')).toBeTruthy()
  })
})

describe('published execution headlines', () => {
  it('does not let unavailable results replace the completed execution state', () => {
    expect(cardHeadline({ ...published, unchecked: 1 }, t)).toEqual({ text: '检测完成 · 1 个商品', failed: false })
    expect(cardHeadline({ ...published, failedProducts: 1, reason: '页面超时' }, t)).toEqual({ text: t('cardFailed', { reason: '页面超时' }), failed: true })
    expect(cardHeadline({ ...published, state: 'failed' }, t)).toEqual({ text: '检测未完成', failed: false })
    expect(cardHeadline({ ...published, state: 'failed', failedProducts: 0,
      items: [{ ...item, state: 'queued' }] }, t).failed).toBe(true)
    expect(cardHeadline({ ...published, state: 'failed', failedProducts: 0,
      reason: 'Background task could not be admitted', items: [{ ...item, state: 'queued' }] }, t).text).toContain(t('admissionFailed'))
    expect(cardHeadline({ ...published, state: 'cancelled' }, t).text).toBe(t('state.cancelled'))
    expect(cardHeadline({ ...published, state: 'interrupted' }, t).text).toBe(t('cardInterrupted'))
    expect(cardHeadline({ reportId: REPORT, state: 'running', products: 2, findings: 0 }, t).text).toBe('检测中 0/2')
  })
})
