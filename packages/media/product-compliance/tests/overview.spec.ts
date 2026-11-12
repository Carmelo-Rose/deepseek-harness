/** Overview counts follow the saved report and do not change a judgment. */
import { describe, expect, it } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComplianceFinding, ComplianceProductId, ComplianceReport, ComplianceReportId } from '../src/types.ts'
import { complianceOverview, isOverviewConfirmation, OVERVIEW_PRIORITY_LIMIT } from '../src/overview.ts'

function finding(id: string, ruleId: string, status: ComplianceFinding['status'], quote = ''): ComplianceFinding {
  return { id, ruleId, status, summary: id, suggestion: '处理', evidence: { quote, location: '主图' } }
}

function report(findings: readonly ComplianceFinding[], name = '帽子&<帽>'): ComplianceReport {
  return {
    version: 1, id: '11111111-1111-4111-8111-111111111111' as ComplianceReportId, owner: 'owner' as SessionId,
    createdAt: 1, updatedAt: 2, rulesVersion: 'rules', model: 'test', state: 'completed',
    products: [{
      id: 'product' as ComplianceProductId, name, state: 'completed', assets: [],
      coverage: [{ part: 'sku', status: 'missing' }, { part: 'title', status: 'complete' }],
      findings: [...findings],
    }],
  }
}

describe('compliance overview', () => {
  it('counts changes, confirmations, and the unchecked minimum', () => {
    const emptyQuote = finding('record', 'price-floor', 'needs-evidence', '')
    const quoted = finding('quoted', 'price-floor', 'needs-evidence', '12')
    expect(isOverviewConfirmation(emptyQuote)).toBe(false)
    expect(isOverviewConfirmation(quoted)).toBe(true)
    expect(isOverviewConfirmation(finding('ok', 'other-brand', 'issue', 'NIKE'))).toBe(false)
    const view = complianceOverview(report([
      finding('fix', 'other-brand', 'issue', 'NIKE'),
      finding('confirm', 'infringement', 'suspected', '标'),
      emptyQuote,
      finding('unchecked', 'source-coverage', 'unchecked'),
    ]))
    expect(view.fix).toBe(1)
    expect(view.confirm).toBe(1)
    expect(view.unchecked).toBe(1)
    expect(view.products[0]?.name).toBe('帽子&<帽>')
    expect(view.priority.map(item => item.kind)).toEqual(['fix', 'confirm', 'unchecked'])
  })

  it('caps the priority list', () => {
    const findings = Array.from({ length: OVERVIEW_PRIORITY_LIMIT + 1 }, (_, index) => finding(`f${index}`, 'other-brand', 'issue', 'x'))
    expect(complianceOverview(report(findings)).priority).toHaveLength(OVERVIEW_PRIORITY_LIMIT)
  })
})
