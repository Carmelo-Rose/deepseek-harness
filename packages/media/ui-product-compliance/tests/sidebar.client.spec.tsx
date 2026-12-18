// @vitest-environment jsdom
/** Sidebar ordering, compact findings, and product navigation. */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ResourceProtocol, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ComplianceFinding, ComplianceProduct, ComplianceProductId, ComplianceReport } from '@deepseek-ai/dsh-product-compliance/types'
import { ReportBody } from '../src/client/ReportPanel.tsx'
import { sortProducts } from '../src/client/report-view.ts'
import { PRODUCT, REPORT, SESSION, makeApi, report, t } from './fixtures.client.ts'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

function product(id: string, state: ComplianceProduct['state'], findings: readonly ComplianceFinding[] = []): ComplianceProduct {
  return { ...report.products[0]!, id: id as ComplianceProductId, name: id, state, findings }
}

function finding(id: string, status: ComplianceFinding['status'], ruleId = 'other-brand'): ComplianceFinding {
  return { id, status, ruleId, summary: id, suggestion: '', evidence: { quote: 'Blow', location: '商品资料' } }
}

function reader(value: ComplianceReport) {
  function useResource<P extends ResourceProtocol>(address: string): ResourceSnapshot<ResourceProtocolMap[P]>
  function useResource(address: string): ResourceSnapshot<ResourceProtocolMap[ResourceProtocol]> {
    return address.includes('product-compliance-asset')
      ? { status: 'failed', value: undefined, failure: undefined }
      : { status: 'live', value, failure: undefined }
  }
  return useResource
}

describe('sidebar report', () => {
  it('sorts blocked products before changes, confirmations, progress, and clean results, retaining ties', () => {
    const clean = product('clean', 'completed')
    const fixOne = product('fix-one', 'completed', [finding('one', 'issue')])
    const confirm = product('confirm', 'completed', [finding('confirm', 'suspected')])
    const failed = product('failed', 'failed')
    const fixTwo = product('fix-two', 'completed', [finding('two', 'issue', 'future-rule')])
    const login = product('login', 'awaiting-user')
    const pending = product('pending', 'running')
    const input = [clean, fixOne, confirm, failed, fixTwo, login, pending]
    expect(sortProducts(input)).toEqual([failed, login, fixOne, fixTwo, confirm, pending, clean])
    expect(input).toEqual([clean, fixOne, confirm, failed, fixTwo, login, pending])
  })

  it('keeps historical internal-record findings and coverage notes out of sorting priority', () => {
    const placeholder = finding('price', 'needs-evidence', 'price-floor')
    const records = product('records', 'completed', [{ ...placeholder, evidence: { quote: '', location: '商品资料' } }])
    const unchecked = product('unchecked', 'completed', [finding('missing', 'unchecked')])
    const observedPrice = product('observed-price', 'completed', [placeholder])
    const brand = product('brand', 'completed', [finding('brand', 'issue')])
    expect(sortProducts([records, unchecked, observedPrice, brand])).toEqual([brand, records, unchecked, observedPrice])
  })

  it('keeps every observation reachable from the problem list', () => {
    const value = { ...report, products: [product('seven-changes', 'completed', Array.from({ length: 7 }, (_, index) => finding(`问题${index + 1}`, 'issue')))] }
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()} prefill={() => 'filled'} useResource={reader(value)} t={t} />)
    const findings = screen.getByRole('region', { name: '问题列表' })
    for (let index = 1; index <= 7; index += 1) expect(within(findings).getByRole('button', { name: new RegExp(`问题${index}`) })).toBeTruthy()
    fireEvent.click(within(findings).getByRole('button', { name: /问题7/ }))
    expect(within(findings).getByRole('button', { name: /问题7/ }).getAttribute('aria-expanded')).toBe('true')
    expect(document.querySelector('[aria-label="问题详情"]')?.textContent).toContain('Blow')
  })

  it('reselects the product requested by card navigation', () => {
    const first = product('first', 'completed', [finding('first-problem', 'issue')])
    const selected = { ...product(PRODUCT, 'completed', [finding('selected-problem', 'issue')]), name: 'selected' }
    const value = { ...report, products: [first, selected] }
    const useResource = reader(value)
    const view = render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()} prefill={() => 'filled'}
      selectedProductId={PRODUCT} navigationRevision={1} useResource={useResource} t={t} />)
    const queue = screen.getByRole('listbox', { name: '商品列表' })
    expect(within(queue).getByRole('option', { name: /selected/ }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('button', { name: /selected-problem/ })).toBeTruthy()

    fireEvent.click(within(queue).getByRole('option', { name: /first/ }))
    expect(within(queue).getByRole('option', { name: /first/ }).getAttribute('aria-selected')).toBe('true')
    view.rerender(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()} prefill={() => 'filled'}
      selectedProductId={PRODUCT} navigationRevision={2} useResource={useResource} t={t} />)
    const requested = screen.getByRole('listbox', { name: '商品列表' })
    expect(within(requested).getByRole('option', { name: /selected/ }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('button', { name: /selected-problem/ })).toBeTruthy()
  })
})
