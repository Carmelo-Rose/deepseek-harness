// @vitest-environment jsdom
/** Sidebar ordering, compact findings, and product navigation. */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ResourceProtocol, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots'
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

  it('keeps unobserved internal-record placeholders and coverage notes out of sorting priority', () => {
    const placeholder = finding('price', 'needs-evidence', 'price-floor')
    const records = product('records', 'completed', [{ ...placeholder, evidence: { quote: '', location: '商品资料' } }])
    const unchecked = product('unchecked', 'completed', [finding('missing', 'unchecked')])
    const observedPrice = product('observed-price', 'completed', [placeholder])
    expect(sortProducts([records, unchecked, observedPrice])).toEqual([observedPrice, records, unchecked])
  })

  it('shows the first two changes for one rule and folds the remaining five', () => {
    const value = { ...report, products: [product('seven-changes', 'completed', Array.from({ length: 7 }, (_, index) => finding(`问题${index + 1}`, 'issue')))] }
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()} prefill={() => 'filled'} useResource={reader(value)} t={t} />)
    const more = screen.getByText('还有 5 条').closest('details')!
    expect(more.open).toBe(false)
    expect(screen.getByText('问题1').closest('details')).not.toBe(more)
    expect(screen.getByText('问题2').closest('details')).not.toBe(more)
    expect(within(more).getAllByRole('article', { hidden: true })).toHaveLength(5)
    fireEvent.click(screen.getByText('还有 5 条'))
    expect(more.open).toBe(true)
  })

  it('folds a row with more than two confirmations', () => {
    const value = { ...report, products: [product('seven-confirmations', 'completed', Array.from({ length: 7 }, (_, index) => finding(`待确认${index + 1}`, 'suspected', 'infringement')))] }
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()} prefill={() => 'filled'} useResource={reader(value)} t={t} />)
    const more = screen.getByText('还有 5 条').closest('details')!
    expect(more.open).toBe(false)
    expect(screen.getByText(/待确认1/).closest('details')).not.toBe(more)
    expect(within(more).getByText(/待确认3/)).toBeTruthy()
    fireEvent.click(screen.getByText('还有 5 条'))
    expect(more.open).toBe(true)
  })

  it('shares the first-two limit between changes and confirmations in one row', () => {
    const mixed = [finding('要改1', 'issue'), finding('确认1', 'suspected'), finding('要改2', 'issue'), finding('确认2', 'needs-evidence')]
    const value = { ...report, products: [product('mixed', 'completed', mixed)] }
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()} prefill={() => 'filled'} useResource={reader(value)} t={t} />)
    const more = screen.getByText('还有 2 条').closest('details')!
    expect(more.open).toBe(false)
    expect(screen.getByText('要改1').closest('details')).not.toBe(more)
    expect(screen.getByText(/确认1/).closest('details')).not.toBe(more)
    expect(within(more).getByText('要改2')).toBeTruthy()
    expect(within(more).getByText(/确认2/)).toBeTruthy()
    fireEvent.click(screen.getByText('还有 2 条'))
    expect(more.open).toBe(true)
  })

  it('groups clean rows while keeping the internal-record checks visible', () => {
    const value = { ...report, products: [product('clean', 'completed')] }
    render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()} prefill={() => 'filled'} useResource={reader(value)} t={t} />)
    const cleanRows = screen.getByText('其余 15 项没问题').closest('details')!
    expect(cleanRows.open).toBe(false)
    expect(screen.getByText('日文').closest('details')).toBe(cleanRows)
    expect(screen.getByText('价格（破价）').closest('details')).not.toBe(cleanRows)
    expect(screen.getByText('审核状态（未获准上架）').closest('details')).not.toBe(cleanRows)
    fireEvent.click(screen.getByText('其余 15 项没问题'))
    expect(cleanRows.open).toBe(true)
  })

  it('opens and scrolls to the selected product again on each navigation', () => {
    const scroll = vi.fn()
    const previous = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scroll })
    try {
      const first = product('first', 'completed')
      const selected = { ...product(PRODUCT, 'completed'), name: 'selected' }
      const value = { ...report, products: [first, selected] }
      const useResource = reader(value)
      const view = render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()} prefill={() => 'filled'}
        selectedProductId={PRODUCT} navigationRevision={1} useResource={useResource} t={t} />)
      const selectedSheet = screen.getByText('selected').closest('details')!
      expect(selectedSheet.open).toBe(true)
      expect(screen.getByText('first').closest('details')?.open).toBe(false)
      expect(scroll).toHaveBeenCalledOnce()
      expect(scroll.mock.instances[0]).toBe(selectedSheet)
      selectedSheet.open = false
      view.rerender(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()} prefill={() => 'filled'}
        selectedProductId={PRODUCT} navigationRevision={2} useResource={useResource} t={t} />)
      expect(selectedSheet.open).toBe(true)
      expect(scroll).toHaveBeenCalledTimes(2)
    } finally {
      if (previous === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
      else Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', previous)
    }
  })
})
