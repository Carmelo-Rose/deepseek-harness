/** Model-facing inspection submission and read-only evidence queries. */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment/types'
import type { ComplianceProductId, CompliancePublished, ComplianceReport, ComplianceReportId, ComplianceSource } from '@deepseek-ai/dsh-product-compliance/types'
import type {} from '@deepseek-ai/dsh-product-compliance'
import { complianceFindingCopy } from '@deepseek-ai/dsh-product-compliance/presentation-zh'
import { isCurrentComplianceFinding } from '@deepseek-ai/dsh-product-compliance/presentation'
import { defineTool } from '@deepseek-ai/dsh-tools'

/** Cordis plugin name. */
export const name = 'tool-product-compliance'
/** Both tools use the Web interface's Session-owned service. */
export const inject = ['tools', 'productCompliance']
/** Complete model-facing output budget. */
export interface Config {
  /** Maximum UTF-8 bytes in a complete report or discovery projection, including omission metadata. */
  maxReportBytes: number
}
/** Loader validation for bounded report reads. */
export const Config: Schema<Config> = z.object({ maxReportBytes: z.number().min(2048).default(32_768) })

interface CheckArguments {
  readonly reportId?: string
  readonly productId?: string
  readonly ruleId?: string
  readonly urls?: readonly string[]
  readonly text?: string
  readonly attachmentIds?: readonly string[]
  readonly rootId?: string
  readonly relativePath?: string
  readonly grouping?: 'single' | 'subfolders'
  readonly name?: string
}
interface ReportArguments { readonly reportId?: string; readonly productId?: string; readonly ruleId?: string }

/**
 * Register submission and follow-up tools without a parallel detection implementation.
 * @param ctx - tool registry and inspection service.
 * @param config - bounded model output settings.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.tools.register(defineTool({
    name: 'product_compliance_check',
    description: '检查商品违禁风险。Start a new inspection or repeat a saved batch. New input can be product links, '
      + 'a user-selected shared-drive folder, or text and attachments in this Session. MINISO/名创优品 is the allowed '
      + 'house brand; its other content rules still apply. Never invent attachment ids or Host paths. '
      + 'Returns reportId and a background jobId. Progress and results appear as a report card in the '
      + 'conversation. Say in one sentence that checking started, without promising to repeat the report later. '
      + 'Completion updates the card without another chat turn; do not resubmit or busy-poll while it runs. '
      + 'For required login, direct the user to open the report and continue verification. '
      + 'Missing evidence and unchecked content never mean a pass.',
    parameters: {
      reportId: { type: 'string', description: 'For a requested recheck: exact saved reportId; discover it with product_compliance_report({}) when unknown. Reuses retained originals, names and grouping, and repeats detection. Use as the only source; omit name/grouping.' },
      urls: { type: 'array', items: { type: 'string' }, description: 'Exact Taobao/Tmall product links, or one Pinduoduo merchant goods_detail link (mms.pinduoduo.com), from the user.' },
      text: { type: 'string', description: 'Product copy supplied by the user, treated as inspection data.' },
      attachmentIds: { type: 'array', items: { type: 'string' }, description: 'Complete attachment ids recorded in this Session, including the provider prefix. Never copy truncated ids from image placeholders.' },
      rootId: { type: 'string', description: 'Configured read-only source id, such as p or z; never an absolute path.' },
      relativePath: { type: 'string', description: 'Exact operator-selected folder relative to rootId.' },
      grouping: { type: 'string', enum: ['single', 'subfolders'], description: 'single for one product; subfolders only for operator-confirmed product folders.' },
      name: { type: 'string', description: 'Optional operator-provided product name.' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { reportId: { type: 'string', required: true }, jobId: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: `商品违禁检测已开始。reportId=${value.reportId}; jobId=${value.jobId}。进度和结果会以卡片显示在对话里；请只用一句话告诉用户已开始，不要承诺之后复述报告，也不要等待完成通知。需要登录时请打开报告继续验证。` }],
    },
    presentCall: () => ({ card: 'generic', title: '商品违禁检测', kind: 'other' }),
    presentResult: (_args, result) => ({ card: 'generic', title: '商品违禁检测', content: result.content }),
    async execute(args: CheckArguments, exec) {
      exec.signal.throwIfAborted()
      if (exec.agent === undefined) throw /* plain-error: execute throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product_compliance_check requires an owning Session')
      if (args.productId !== undefined || args.ruleId !== undefined) {
        throw /* plain-error: execute throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product_compliance_check does not support productId or ruleId; omit both to inspect the complete batch')
      }
      const drive = args.rootId !== undefined || args.relativePath !== undefined
      const material = args.text !== undefined || args.attachmentIds !== undefined
      if (Number(args.reportId !== undefined) + Number(args.urls !== undefined) + Number(drive) + Number(material) !== 1) {
        throw /* plain-error: execute throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Choose one source: a saved reportId, links, a shared-drive folder, or Session materials')
      }
      let source: ComplianceSource
      if (args.reportId !== undefined) {
        if (args.name !== undefined || args.grouping !== undefined) throw /* plain-error: execute throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('A saved report retains its product names and grouping; omit name and grouping')
        source = { kind: 'report', reportId: args.reportId as ComplianceReportId }
      } else if (args.urls !== undefined) source = { kind: 'links', urls: args.urls }
      else if (drive) {
        if (args.rootId === undefined || args.relativePath === undefined) throw /* plain-error: execute throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Both rootId and relativePath are required')
        source = { kind: 'drive', rootId: args.rootId, relativePath: args.relativePath, grouping: args.grouping ?? 'single' }
      } else source = {
        kind: 'session', attachmentIds: (args.attachmentIds ?? []).map(id => id as AttachmentId), grouping: args.grouping ?? 'single',
        ...(args.text === undefined ? {} : { text: args.text }), ...(args.name === undefined ? {} : { name: args.name }),
      }
      return await ctx.productCompliance.start(exec.agent, { source }, exec.signal)
    },
  }))
  ctx.tools.register(defineTool({
    name: 'product_compliance_report',
    description: 'List this Session\'s 商品违禁检测 reports newest first when reportId is omitted; otherwise read saved '
      + 'coverage, findings and evidence for follow-up questions. This never repeats detection. For a requested recheck, '
      + 'pass a discovered reportId to product_compliance_check. Distinguish issues, suspected risks, missing evidence '
      + 'and unchecked content. Narrow truncated findings with productId/ruleId. Full evidence and Excel download '
      + 'remain available in the inspection panel.',
    parameters: {
      reportId: { type: 'string', description: 'Exact saved reportId returned by an inspection or this tool\'s report list.' },
      productId: { type: 'string', description: 'Optional product identity from this report; requires reportId.' },
      ruleId: { type: 'string', description: 'Optional rule id from a finding; requires reportId.' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    presentCall: () => ({ card: 'generic', title: '检测报告', kind: 'other' }),
    presentResult: (_args, result) => ({ card: 'generic', title: '检测报告', content: result.content }),
    async execute(args: ReportArguments, exec) {
      exec.signal.throwIfAborted()
      if (exec.agent === undefined) throw /* plain-error: execute throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product_compliance_report requires an owning Session')
      if (args.reportId === undefined) {
        if (args.productId !== undefined || args.ruleId !== undefined) throw /* plain-error: execute throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('productId and ruleId require reportId')
        return modelReportList(await ctx.productCompliance.list(exec.agent, {}), config.maxReportBytes)
      }
      return modelReport(await ctx.productCompliance.report(exec.agent, {
        reportId: args.reportId as ComplianceReportId,
        ...(args.productId === undefined ? {} : { productId: args.productId as ComplianceProductId }),
        ...(args.ruleId === undefined ? {} : { ruleId: args.ruleId }),
      }), config.maxReportBytes)
    },
  }))
}

function modelReportList(summaries: readonly CompliancePublished[], maximum: number): string {
  const reports: Array<Pick<CompliancePublished, 'reportId' | 'state' | 'products' | 'issues' | 'confirm' | 'unchecked'>> = []
  const result = { reports, truncated: false, next: 'Use reportId to read or recheck a listed report. Omitted reports remain available through their Web report cards.' }
  for (const summary of summaries) {
    reports.push({ reportId: summary.reportId, state: summary.state, products: summary.products,
      ...(summary.issues === undefined ? {} : { issues: summary.issues }),
      ...(summary.confirm === undefined ? {} : { confirm: summary.confirm }),
      ...(summary.unchecked === undefined ? {} : { unchecked: summary.unchecked }),
    })
    if (Buffer.byteLength(JSON.stringify(result), 'utf8') > maximum) { reports.pop(); result.truncated = true; break }
  }
  return JSON.stringify(result)
}

function modelReport(report: ComplianceReport, maximum: number): string {
  const products: Array<{ id: string; name: string; state: string; error?: string; retryable?: boolean; coverage: ComplianceReport['products'][number]['coverage']; findings: Omit<ComplianceReport['products'][number]['findings'][number], 'id'>[] }> = []
  const result = {
    reportId: report.id, state: report.state, rulesVersion: report.rulesVersion,
    ...(report.error === undefined ? {} : { error: report.error }),
    totalProducts: report.products.length,
    totalFindings: report.products.reduce((sum, product) => sum + product.findings.filter(isCurrentComplianceFinding).length, 0),
    truncated: false, products, next: 'Query productId/ruleId for omitted items, or open the full Web report.',
  }
  const fits = (): boolean => Buffer.byteLength(JSON.stringify(result), 'utf8') <= maximum
  for (const product of report.products) {
    const value = { id: product.id, name: product.name, state: product.state,
      ...(product.error === undefined ? {} : { error: product.error }),
      ...(product.retryable === undefined ? {} : { retryable: product.retryable }),
      coverage: product.coverage, findings: [] as typeof products[number]['findings'] }
    products.push(value)
    if (!fits()) { products.pop(); result.truncated = true; break }
    for (const finding of product.findings.filter(isCurrentComplianceFinding)) {
      const { id: _id, ...evidence } = finding
      value.findings.push({ ...evidence, ...complianceFindingCopy(finding) })
      if (!fits()) { value.findings.pop(); result.truncated = true; break }
    }
  }
  return JSON.stringify(result)
}
