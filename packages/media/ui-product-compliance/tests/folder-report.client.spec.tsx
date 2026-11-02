// @vitest-environment jsdom
/** Submitted folder sections determine the report's inspection scope. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ComplianceProduct } from '@deepseek-ai/dsh-product-compliance/types'
import type { ResourceProtocol, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots'
import { ReportBody } from '../src/client/ReportPanel.tsx'
import { checklist, coverageNotes, hasUncheckedMaterial } from '../src/client/report-view.ts'
import { REPORT, SESSION, makeApi, report, t } from './fixtures.client.ts'

afterEach(cleanup)

function folderProduct(): ComplianceProduct {
  const { sourceUrl, ...base } = report.products[0]!
  void sourceUrl
  const assets = base.assets.map(asset => ({ ...asset, part: 'sku' as const,
    file: { attachmentId: 'folder-image' as NonNullable<typeof asset.file>['attachmentId'], name: 'sku1.jpg', bytes: 1 } }))
  return { ...base, name: 'MINISO-62609132', state: 'completed', findings: [], assets,
    coverage: [{ part: 'sku', status: 'complete' }],
    recognition: assets.filter(asset => asset.kind === 'image').map(asset => ({
      key: asset.id, assetId: asset.id, text: 'MINISO', observations: [], uncertain: false,
    })) }
}

it('checks the submitted SKU without inventing absent title, main or detail sections', () => {
  const product = folderProduct()
  expect(hasUncheckedMaterial(product)).toBe(false)
  expect(coverageNotes(product, t)).toEqual([])
  const rows = checklist(product)
  expect(rows.find(row => row.row.key === 'row.logoPosition')?.status).toBe('not-applicable')
  expect(rows.find(row => row.row.key === 'row.logoConsistency')?.status).toBe('ok')
  expect(rows.filter(row => row.status === 'unchecked')).toEqual([])
  expect(hasUncheckedMaterial({ ...product, sourceUrl: 'https://item.taobao.com/item.htm?id=12345' })).toBe(true)
  expect(hasUncheckedMaterial({ ...product, recognition: [] })).toBe(true)
  expect(hasUncheckedMaterial({ ...product, coverage: [...product.coverage, { part: 'title', status: 'missing' }] })).toBe(true)
})

it('keeps completed checks visible and puts raw details and inapplicable checks in secondary information', () => {
  const value = { ...report, products: [folderProduct()] }
  function useResource<P extends ResourceProtocol>(_address: string): ResourceSnapshot<ResourceProtocolMap[P]>
  function useResource(_address: string): ResourceSnapshot<ResourceProtocolMap[ResourceProtocol]> {
    return { status: 'live', value, failure: undefined }
  }
  render(<ReportBody coordinates={{ sessionId: SESSION, reportId: REPORT }} api={makeApi()}
    prefill={vi.fn(() => 'filled' as const)} useResource={useResource} t={t} />)
  const checked = screen.getByText('已检内容中，其余 13 项未发现问题')
  expect(checked.parentElement?.parentElement?.closest('details')).toBeNull()
  expect(screen.getByText('不适用：本次未提交主图').closest('details')?.open).toBe(false)
  expect(screen.queryByText('没检查到的内容')).toBeNull()
})
