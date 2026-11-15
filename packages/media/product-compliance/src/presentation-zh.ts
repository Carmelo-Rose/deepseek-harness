/** Chinese finding copy used by Host exports and report queries. */
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { WORKBOOK_UNBOUND_SUMMARY, complianceCheckResults, describeComplianceFinding, isCurrentComplianceFinding, isLegacyComplianceReport } from './presentation.ts'
import type { ComplianceFinding, ComplianceProduct } from './types.ts'

/**
 * Separate useful checked-content results from work that still needs a judgment.
 * @param product - Saved material, recognition, judgments and execution state.
 * @param rulesVersion - Rule version used by the retained report.
 * @returns A Chinese conclusion without claiming that unfinished checks passed.
 */
export function complianceProductConclusion(product: ComplianceProduct, rulesVersion: string): string {
  const findings = product.findings.filter(isCurrentComplianceFinding)
  const issues = findings.filter(finding => finding.status === 'issue').length
  const confirmations = findings.filter(finding => finding.status === 'suspected' || finding.status === 'needs-evidence').length
  if (issues > 0 || confirmations > 0) return [issues > 0 ? `${issues} 处需修改` : '', confirmations > 0 ? `${confirmations} 处待确认` : '']
    .filter(Boolean).join('、')
  if (product.state !== 'completed') return '检测尚未完成'
  const legacy = isLegacyComplianceReport(rulesVersion)
  const checks = complianceCheckResults(product, legacy)
  const unchecked = findings.filter(finding => finding.status === 'unchecked')
  if (!checks.some(check => check.status === 'ok' || check.status === 'partial')) return '暂时没有检测结果'
  const incomplete = legacy || unchecked.length > 0 || checks.some(check => check.status === 'unchecked' || check.status === 'partial')
  return incomplete ? '已检查的内容未发现问题；另有内容暂无法判定' : '已检查的内容未发现问题'
}

/**
 * Render a finding for Chinese exports and model-readable report text.
 * @param finding - Retained judgment and original evidence.
 * @returns Readable text without changing the saved finding.
 */
export function complianceFindingCopy(finding: ComplianceFinding): { summary: string; suggestion: string } {
  const description = describeComplianceFinding(finding)
  switch (description.kind) {
    case 'original': return { summary: description.summary, suggestion: description.suggestion }
    case 'attribution': return { summary: '请确认这张图是否属于这个商品', suggestion: '确认后再决定是否补充图片或重新检查' }
    case 'typo': return finding.status === 'issue'
      ? { summary: `图片中的“${description.text}”拼错了，应改为“${description.correction}”`, suggestion: '请修改图片中的文字' }
      : { summary: `图片中的“${description.text}”可能应改为“${description.correction}”，请确认`, suggestion: '请对照原图确认文字' }
    case 'watermark-unconfirmed': return { summary: '还不能确定这张图有没有 AI 水印', suggestion: '请重试，或查看原图确认' }
    case 'retry-check': return { summary: description.summary, suggestion: '请重试' }
    case 'workbook-unbound': return { summary: WORKBOOK_UNBOUND_SUMMARY, suggestion: '' }
    default: return assertNever(description)
  }
}
