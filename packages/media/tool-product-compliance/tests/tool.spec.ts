import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ProductCompliance } from '@deepseek-ai/dsh-product-compliance'
import type {
  ComplianceFinding, ComplianceProduct, ComplianceProductId, ComplianceReport, ComplianceReportId,
} from '@deepseek-ai/dsh-product-compliance/types'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import * as ToolPlugin from '../src/index.ts'

class SchemaInspection extends Service {
  readonly start = vi.fn<ProductCompliance['start']>(async () => ({ reportId: REPORT, jobId: 'compliance-job' }))
  readonly report = vi.fn<ProductCompliance['report']>(async () => savedReport([]))

  constructor(ctx: Context) { super(ctx, 'productCompliance') }
}

const MAX_REPORT_BYTES = 2048
const REPORT = 'saved-compliance-report' as ComplianceReportId
const owner = { id: 'inspection-owner', session: { id: 'inspection-session' } } as Agent
let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>
let inspection: SchemaInspection
let callNumber: number

function savedReport(products: readonly ComplianceProduct[]): ComplianceReport {
  return {
    version: 1, id: REPORT, owner: owner.session.id, createdAt: 1, updatedAt: 2,
    rulesVersion: 'rules-v1', model: 'vision-test', state: 'completed', products,
  }
}

function finding(id: string, quote: string): ComplianceFinding {
  return { id, ruleId: 'functional-claim', status: 'needs-evidence', summary: '请补充功能依据', suggestion: '核实证明资料',
    evidence: { quote, location: '详情图上方' } }
}

function product(index: number, findings: readonly ComplianceFinding[]): ComplianceProduct {
  return { id: `product-${index}` as ComplianceProductId, name: `商品${index}`, state: 'completed', assets: [],
    coverage: [{ part: 'detail', status: 'complete' }], findings }
}

function execute(name: string, args: Record<string, unknown>) {
  return ctx.tools.execute({
    calls: [{
      type: 'tool-call', id: ToolCallId(`compliance-call-${++callNumber}`), name, arguments: JSON.stringify(args),
    }],
    signal: new AbortController().signal,
    agent: owner,
  }).then((batch) => {
    const result = batch.results[0]?.result
    if (result === undefined) throw new Error('Expected one tool result')
    return result
  })
}

function projection(result: Awaited<ReturnType<typeof execute>>): { text: string; value: unknown } {
  expect(result.isError).toBe(false)
  if (result.isError || typeof result.value !== 'string') throw new Error('Expected a report projection')
  expect(result.content).toEqual([{ type: 'text', text: result.value }])
  const value = JSON.parse(result.value) as Record<string, unknown>
  return { text: result.value, value }
}

beforeEach(async () => {
  ctx = new Context()
  callNumber = 0
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolExecutor)
  await ctx.plugin(SchemaInspection)
  const service = ctx.get('productCompliance')
  if (!(service instanceof SchemaInspection)) throw new Error('Inspection fixture did not mount')
  inspection = service
  fiber = await ctx.plugin(ToolPlugin, { maxReportBytes: MAX_REPORT_BYTES })
})

afterEach(async () => {
  await fiber.dispose()
  await ctx.fiber.dispose()
})

describe('product_compliance_check schema', () => {
  it('registers the product_compliance_check tool', () => {
    const schema = ctx.tools.schemas().find(s => s.name === 'product_compliance_check')
    expect(schema).toBeDefined()
    expect(ctx.tools.schemas().map(schema => schema.name)).toContain('product_compliance_report')
  })

  it.each([
    ['product_compliance_check', '商品违禁检测'], ['product_compliance_report', '检测报告'],
  ])('presents %s as a compact card with its rendered result', (name, title) => {
    const tool = ctx.tools.get(name)
    const content = [{ type: 'text' as const, text: '报告内容' }]
    const args = name === 'product_compliance_report' ? { reportId: REPORT } : {}
    expect(tool?.presentCall?.(args)).toMatchObject({ card: 'generic', title })
    expect(tool?.presentResult?.(args, { content, isError: false })).toEqual({ card: 'generic', title, content })
  })
})

describe('product_compliance_check is HMR-safe', () => {
  it('unregisters the tool when the owning fiber is disposed', async () => {
    expect(ctx.tools.schemas().map(s => s.name)).toContain('product_compliance_check')
    await fiber.dispose()
    expect(ctx.tools.schemas().map(s => s.name)).not.toContain('product_compliance_check')
    expect(ctx.tools.schemas().map(s => s.name)).not.toContain('product_compliance_report')
    // Re-plug for the shared afterEach dispose.
    fiber = await ctx.plugin(ToolPlugin)
  })
})

describe('product_compliance_report saved output', () => {
  it('retains report and product failure reasons without exposing recognition cache payloads', async () => {
    inspection.report.mockResolvedValue({ ...savedReport([{ ...product(1, []), state: 'failed', error: '图片识别服务暂不可用', retryable: true }]),
      state: 'failed', error: '检测尚未完成' })
    const output = projection(await execute('product_compliance_report', { reportId: REPORT }))
    expect(output.value).toMatchObject({ error: '检测尚未完成', products: [{ error: '图片识别服务暂不可用', retryable: true }] })
    expect(output.text).not.toContain('recognition')
  })

  it('omits an oversized product while retaining its total count', async () => {
    inspection.report.mockResolvedValue(savedReport([{ ...product(1, []), name: '商品'.repeat(2000) }]))
    const output = projection(await execute('product_compliance_report', { reportId: REPORT }))
    expect(output.value).toMatchObject({ totalProducts: 1, truncated: true, products: [] })
    expect(Buffer.byteLength(output.text, 'utf8')).toBeLessThanOrEqual(MAX_REPORT_BYTES)
  })
  it('counts UTF-8 bytes including truncation metadata for a single oversized finding', async () => {
    const quote = '功能证明🧣'.repeat(100)
    inspection.report.mockResolvedValue(savedReport([product(1, [finding('large-finding', quote)])]))
    const output = projection(await execute('product_compliance_report', { reportId: REPORT }))
    expect(output.text.length).toBeLessThanOrEqual(MAX_REPORT_BYTES)
    expect(Buffer.byteLength(output.text, 'utf8')).toBeLessThanOrEqual(MAX_REPORT_BYTES)
    expect(output.value).toMatchObject({
      reportId: REPORT, totalProducts: 1, totalFindings: 1, truncated: true,
      products: [{ id: 'product-1', findings: [] }],
    })
    expect(output.text).toContain('productId/ruleId')
    expect(output.text).not.toContain(quote)
    expect(inspection.start).not.toHaveBeenCalled()
  })

  it('preserves total counts when many products exceed the complete model output budget', async () => {
    const products = Array.from({ length: 12 }, (_, index) => product(index + 1, [
      finding(`finding-${index}-1`, '图中说明与功能证明🧣'.repeat(20)),
      finding(`finding-${index}-2`, '请补充授权文件'.repeat(20)),
    ]))
    inspection.report.mockResolvedValue(savedReport(products))
    const output = projection(await execute('product_compliance_report', { reportId: REPORT }))
    expect(Buffer.byteLength(output.text, 'utf8')).toBeLessThanOrEqual(MAX_REPORT_BYTES)
    expect(output.value).toMatchObject({ totalProducts: 12, totalFindings: 24, truncated: true })
    expect(output.text).toContain('full Web report')
    expect(output.text).toContain('图中说明与功能证明🧣')
    expect(output.text).not.toContain('product-12')
    expect(inspection.start).not.toHaveBeenCalled()
  })

  it('returns an untruncated report when its complete projection fits', async () => {
    inspection.report.mockResolvedValue(savedReport([product(1, [finding('one-finding', '抗菌')])]))
    const output = projection(await execute('product_compliance_report', { reportId: REPORT }))
    expect(output.value).toMatchObject({ totalProducts: 1, totalFindings: 1, truncated: false,
      products: [{ id: 'product-1', findings: [{ evidence: { quote: '抗菌' } }] }] })
    expect(Buffer.byteLength(output.text, 'utf8')).toBeLessThanOrEqual(MAX_REPORT_BYTES)
  })

  it('queries the same Session report and optional filters without submitting another check', async () => {
    const started = await execute('product_compliance_check', { urls: ['https://item.taobao.com/item.htm?id=123'] })
    expect(started).toMatchObject({ isError: false, value: { reportId: REPORT, jobId: 'compliance-job' } })
    expect(inspection.start).toHaveBeenCalledWith(owner, {
      source: { kind: 'links', urls: ['https://item.taobao.com/item.htm?id=123'] },
    }, expect.any(AbortSignal))
    const output = projection(await execute('product_compliance_report', {
      reportId: REPORT, productId: 'product-1', ruleId: 'functional-claim',
    }))
    expect(output.value).toMatchObject({ reportId: REPORT })
    expect(inspection.report).toHaveBeenCalledWith(owner, {
      reportId: REPORT, productId: 'product-1', ruleId: 'functional-claim',
    })
    expect(inspection.start).toHaveBeenCalledOnce()
  })
})

describe('product compliance request ownership and sources', () => {
  it.each([
    { args: { rootId: 'p', relativePath: '商品' }, source: { kind: 'drive', rootId: 'p', relativePath: '商品', grouping: 'single' } },
    { args: { rootId: 'z', relativePath: '', grouping: 'subfolders' }, source: { kind: 'drive', rootId: 'z', relativePath: '', grouping: 'subfolders' } },
    { args: { text: 'MINISO' }, source: { kind: 'session', attachmentIds: [], grouping: 'single', text: 'MINISO' } },
    { args: { attachmentIds: ['owned-image'], name: '棉帽', grouping: 'subfolders' }, source: { kind: 'session', attachmentIds: ['owned-image'], grouping: 'subfolders', name: '棉帽' } },
  ])('forwards the selected source and explicit grouping ($args)', async ({ args, source }) => {
    expect(await execute('product_compliance_check', args)).toMatchObject({ isError: false })
    expect(inspection.start).toHaveBeenCalledWith(owner, { source }, expect.any(AbortSignal))
  })

  it.each([
    {},
    { urls: ['https://item.taobao.com/item.htm?id=123'], text: '素材' },
    { urls: ['https://item.taobao.com/item.htm?id=123'], rootId: 'p', relativePath: '商品' },
    { attachmentIds: ['attachment-one'], rootId: 'z', relativePath: '商品' },
    { urls: [], attachmentIds: [] },
  ])('rejects mixed sources before any inspection is submitted (%o)', async (args) => {
    const result = await execute('product_compliance_check', args)
    expect(result).toMatchObject({ isError: true })
    expect(inspection.start).not.toHaveBeenCalled()
    expect(inspection.report).not.toHaveBeenCalled()
  })

  it.each([{ rootId: 'p' }, { relativePath: '商品' }])('requires both shared-drive coordinates (%o)', async (args) => {
    const result = await execute('product_compliance_check', args)
    expect(result).toMatchObject({ isError: true })
    expect(inspection.start).not.toHaveBeenCalled()
  })

  it.each([
    { name: 'product_compliance_check', args: { text: 'MINISO' } },
    { name: 'product_compliance_report', args: { reportId: REPORT } },
  ])('refuses an ownerless $name call', async ({ name, args }) => {
    const batch = await ctx.tools.execute({
      calls: [{
        type: 'tool-call', id: ToolCallId(`ownerless-${name}`), name, arguments: JSON.stringify(args),
      }],
      signal: new AbortController().signal,
    })
    expect(batch.results[0]?.result).toMatchObject({ isError: true })
    expect(inspection.start).not.toHaveBeenCalled()
    expect(inspection.report).not.toHaveBeenCalled()
  })
})
