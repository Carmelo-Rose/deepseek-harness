/** Real Loader paths for source ownership, durable reports, and background cancellation. */
import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer, type Server } from 'node:http'
import { createHash, randomUUID } from 'node:crypto'
import sharp from 'sharp'
import ExcelJS from 'exceljs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Service, type Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createMessage, createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { JobId } from '@deepseek-ai/dsh-jobs'
import { AttachmentError } from '@deepseek-ai/dsh-attachment'
import type { FileUploadReceiptId, StagedAttachment } from '@deepseek-ai/dsh-client-file-upload/types'
import type { KvUnit } from '@deepseek-ai/dsh-storage'
import type { ComplianceReportId, ComplianceReport, ComplianceControlId, ComplianceAssetId, ComplianceAsset, ComplianceFinding } from '../src/types.ts'
import { Config } from '../src/config.ts'
import ProductCompliance, { complianceFailureReason, summarizeComplianceReport } from '../src/index.ts'
import { complianceDomain } from '../src/schema.ts'
import { RULES_VERSION } from '../src/rules.ts'
import { readMasterWorkbook } from '../src/master-workbook.ts'
import { PinduoduoCollector, PinduoduoCollectorError } from '../src/pinduoduo.ts'
import { TaobaoCollector, TaobaoCollectorError, TAOBAO_LOGIN_OWNER, type TaobaoCollection } from '../src/taobao.ts'
import { ComplianceSourceError } from '../src/sources.ts'
import * as sources from '../src/sources.ts'
import { bootCompliance } from './fixtures/composition.ts'

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

async function root(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'dsh-compliance-'))
  cleanup.push(async () => { await rm(path, { recursive: true, force: true }) })
  return path
}

async function context(
  path: string, baseUrl?: string, roots: Array<{ id: string; label: string; path: string }> = [], config: Partial<Config> = {},
): Promise<Context> {
  vi.stubEnv('DSH_COMPLIANCE_TEST_KEY', 'fixture-key')
  const ctx = await bootCompliance(path, { roots, ...(baseUrl === undefined ? {} : { visionBaseUrl: baseUrl }), ...config })
  cleanup.push(async () => { await ctx.fiber.dispose() })
  return ctx
}

async function owner(ctx: Context, name = 'owner') {
  return (await ctx.agents.create({ sessionId: SessionId(name), agentOptions: { provider: 'compliance-test', model: 'fixture' } })).agent
}

async function model(hold: boolean | number = false, failFirst = false) {
  const requests: string[] = []
  let activeRequests = 0
  let maxActiveRequests = 0
  let secondEntered: (() => void) | undefined
  const secondRequest = new Promise<void>((resolve) => { secondEntered = resolve })
  let enter: (() => void) | undefined
  const entered = new Promise<void>((resolve) => { enter = resolve })
  let release: (() => void) | undefined
  const released = new Promise<void>((resolve) => { release = resolve })
  const server: Server = createServer((request, response) => {
    void (async () => {
      const chunks: Uint8Array[] = []
      for await (const chunk of request) {
        const bytes: unknown = chunk
        if (!(bytes instanceof Uint8Array)) throw new Error('Fixture expected request bytes')
        chunks.push(bytes)
      }
      requests.push(Buffer.concat(chunks).toString('utf8'))
      if (requests.length === 2) secondEntered?.()
      activeRequests += 1
      maxActiveRequests = Math.max(maxActiveRequests, activeRequests)
      try {
        if (hold === true || (typeof hold === 'number' && requests.length >= hold)) {
          enter?.()
          await released
        }
        if (response.destroyed) return
        response.setHeader('content-type', 'application/json')
        let content: unknown
        if (failFirst && requests.length === 1) content = { invalid: true }
        else if (requests.at(-1)!.includes('商品素材识别器')) content = { text: 'MINISO', observations: [{ kind: 'text', scope: 'product', description: 'MINISO' }] }
        else content = { findings: [] }
        response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }] }))
      } finally {
        activeRequests -= 1
      }
    })().catch(() => { response.destroy() })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  cleanup.push(async () => {
    release?.()
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => { server.close((error) => { if (error) reject(error); else resolve() }) })
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Fixture server did not bind TCP')
  return { baseUrl: `http://127.0.0.1:${address.port}`, requests, entered, secondRequest,
    maxActiveRequests: () => maxActiveRequests, release: () => { release?.() } }
}

async function writeMaster(
  path: string, rows: readonly { code: string; composition: string; size: string; approval: string }[],
): Promise<void> {
  const book = new ExcelJS.Workbook()
  const sheet = book.addWorksheet('2026秋冬款')
  sheet.getCell('B1').value = '运营可以上架'
  sheet.getCell('C1').value = '名创货号'
  sheet.getCell('E1').value = '聚水潭名称'
  sheet.getCell('F1').value = '成分'
  sheet.getCell('J1').value = '尺寸（不含须）'
  for (const [index, row] of rows.entries()) {
    const position = index + 2
    sheet.getCell(`B${position}`).value = row.approval
    sheet.getCell(`C${position}`).value = row.code
    sheet.getCell(`E${position}`).value = `${row.code} 帽子`
    sheet.getCell(`F${position}`).value = row.composition
    sheet.getCell(`J${position}`).value = row.size
  }
  await book.xlsx.writeFile(path)
}

function referenceProduct(code: string): ComplianceReport['products'][number] {
  return { id: 'workbook-product' as ComplianceReport['products'][number]['id'], name: '棒球帽', state: 'completed', retryable: true,
    assets: [{ id: 'detail-reference' as ComplianceAssetId, relativePath: 'detail/parameters.txt', part: 'detail', kind: 'text',
      texts: [{ text: `商品编码：MINISO-${code}\n商品材质：100%棉\n商品尺寸：55cm-60cm`, location: 'L1-L3' }] }],
    coverage: [], findings: [{ id: 'prior-incomplete', ruleId: 'source-coverage', status: 'unchecked',
      summary: '待补查', suggestion: '补查', evidence: { quote: '', location: '商品资料' } }] }
}

describe('product inspection service through the Loader', () => {
  it('starts a fresh inspection from an owned report without replacing its original materials or findings', async () => {
    const endpoint = await model()
    const ctx = await context(await root(), endpoint.baseUrl)
    const agent = await owner(ctx, 'repeat-report')
    const image = await sharp({ create: { width: 1, height: 1, channels: 3, background: 'white' } }).png().toBuffer()
    const file = await ctx.attachments.saveFile({ data: image, name: 'original.png' })
    const first = referenceProduct('62609132')
    const asset: ComplianceAsset = { id: 'original-sku' as ComplianceAssetId, relativePath: 'A/主图/SKU1.png',
      part: 'sku', kind: 'image', file, width: 1, height: 1, mediaType: 'image/png' }
    const second = { ...referenceProduct('62609133'), id: 'second-product' as typeof first.id, name: '另一个商品' }
    const original = storedReport(agent.session.id, { state: 'completed', products: [
      { ...first, retryable: false, assets: [...first.assets, asset],
        recognition: [{ key: 'old-recognition', assetId: asset.id, text: 'old text', observations: [], uncertain: false }] }, second,
    ] })
    await seedReports(ctx, [original])
    const source = { kind: 'report' as const, reportId: original.id }
    const prepared = await ctx.productCompliance.prepare(agent, { source }, signal())
    expect(prepared.products.map(product => ({ name: product.name, assets: product.assets, coverage: product.coverage })))
      .toEqual(original.products.map(product => ({ name: product.name, assets: product.assets, coverage: product.coverage })))
    expect(prepared.products.every(product => product.state === 'queued' && product.findings.length === 0 && product.recognition === undefined)).toBe(true)
    const started = await ctx.productCompliance.start(agent, { source }, signal())
    expect(started.reportId).not.toBe(original.id)
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    const repeated = await ctx.productCompliance.report(agent, { reportId: started.reportId })
    expect(repeated.state).toBe('completed')
    expect(repeated.products.map(product => ({ name: product.name, assets: product.assets })))
      .toEqual(original.products.map(product => ({ name: product.name, assets: product.assets })))
    expect(endpoint.requests.some(request => request.includes('商品素材识别器'))).toBe(true)
    expect((await ctx.productCompliance.report(agent, { reportId: original.id })).products).toEqual(original.products)
    const other = await owner(ctx, 'different-repeat-owner')
    await expect(ctx.productCompliance.prepare(other, { source }, signal())).rejects.toThrow('unavailable in this Session')
    expect(await ctx.productCompliance.list(other, {})).toEqual([])
  })

  it('requires the current inspection to stop before starting another from its report', async () => {
    const endpoint = await model(true)
    const ctx = await context(await root(), endpoint.baseUrl)
    const agent = await owner(ctx, 'repeat-running-report')
    const started = await ctx.productCompliance.start(agent, { source: textSource }, signal())
    await endpoint.entered
    await expect(ctx.productCompliance.prepare(agent, { source: { kind: 'report', reportId: started.reportId } }, signal()))
      .rejects.toThrow('Finish or cancel')
  })

  it('collects linked products again instead of reusing a previous page capture', async () => {
    const ctx = await context(await root())
    const agent = await owner(ctx, 'repeat-link-report')
    const original = storedReport(agent.session.id, { state: 'completed', products: [
      { ...referenceProduct('62609132'), sourceUrl: 'https://item.taobao.com/item.htm?id=12345' },
    ] })
    await seedReports(ctx, [original])
    const prepared = await ctx.productCompliance.prepare(agent, { source: { kind: 'report', reportId: original.id } }, signal())
    expect(prepared.products).toEqual([{ id: original.products[0]!.id, name: original.products[0]!.name,
      sourceUrl: original.products[0]!.sourceUrl, state: 'queued', assets: [], findings: [], coverage: [] }])
  })

  it.each([
    { limits: { maxProducts: 1 }, reason: 'Too many products' },
    { limits: { maxFiles: 1 }, reason: 'Too many saved material files' },
    { limits: { maxFileBytes: 1 }, reason: 'configured byte limits' },
    { limits: { maxTotalBytes: 1 }, reason: 'configured byte limits' },
  ])('applies current material limits when checking a saved report: $reason', async ({ limits, reason }) => {
    const ctx = await context(await root(), undefined, [], { limits: { ...Config().limits, ...limits } })
    const agent = await owner(ctx, 'limited-repeat-report')
    const product = referenceProduct('62609132')
    const original = storedReport(agent.session.id, { state: 'completed', products: [
      { ...product, assets: product.assets.map(asset => ({ ...asset,
        file: { attachmentId: 'saved-file' as NonNullable<ComplianceAsset['file']>['attachmentId'], name: 'parameters.txt', bytes: 2 } })) },
      { ...product, id: 'second-product' as typeof product.id },
    ] })
    await seedReports(ctx, [original])
    await expect(ctx.productCompliance.prepare(agent, { source: { kind: 'report', reportId: original.id } }, signal()))
      .rejects.toThrow(reason)
  })

  it.each(['copy', 'names'] as const)('bounds the combined saved-product %s when the text limit is lowered', async (field) => {
    const ctx = await context(await root(), undefined, [], { limits: { ...Config().limits, maxTextCharacters: 100 } })
    const agent = await owner(ctx, 'text-limited-repeat-report')
    const product = referenceProduct('62609132')
    const original = storedReport(agent.session.id, { state: 'completed', products: [1, 2].map(index => ({
      ...product, id: `product-${index}` as typeof product.id, name: field === 'names' ? '帽'.repeat(60) : '帽',
      assets: field === 'names' ? [] : product.assets.map(asset => ({ ...asset, texts: [{ text: '棉'.repeat(60), location: 'L1' }] })),
    })) })
    await seedReports(ctx, [original])
    await expect(ctx.productCompliance.prepare(agent, { source: { kind: 'report', reportId: original.id } }, signal()))
      .rejects.toThrow('configured text limit')
  })

  it.each([{ unit: 'cm' as const, size: '55-60' }, { unit: 'mm' as const, size: '550-600' },
    { unit: 'm' as const, size: '0.55-0.6' }])('retains and applies the $unit unit for bare workbook dimensions', async ({ unit, size }) => {
    const endpoint = await model()
    const path = await root()
    const reference = join(path, 'reference.xlsx')
    await writeMaster(reference, [{ code: '62609132', composition: '100%棉', size, approval: '☑' }])
    const ctx = await context(path, endpoint.baseUrl, [], { masterWorkbookPath: reference, masterSizeDefaultUnit: unit })
    const agent = await owner(ctx, 'bare-workbook-unit')
    const product = referenceProduct('62609132')
    const seeded = storedReport(agent.session.id, { state: 'completed', products: [product] })
    await seedReports(ctx, [seeded])
    const started = await ctx.productCompliance.resume(agent, { reportId: seeded.id, productId: product.id })
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    const saved = await ctx.productCompliance.report(agent, { reportId: seeded.id })
    expect(saved.products[0]?.masterRecord).toMatchObject({ size, sizeDefaultUnit: unit })
    expect(saved.products[0]?.findings.some(finding => finding.ruleId === 'master-size')).toBe(false)
    const choices = await ctx.productCompliance.masterChoices(agent, { reportId: seeded.id, productId: product.id })
    const changed = await context(await root(), endpoint.baseUrl, [], {
      masterWorkbookPath: reference, masterSizeDefaultUnit: unit === 'cm' ? 'mm' : 'cm',
    })
    const nextAgent = await owner(changed, 'bare-workbook-unit')
    await seedReports(changed, [saved])
    await expect(changed.productCompliance.selectMaster(nextAgent, {
      reportId: saved.id, productId: product.id, row: 2, version: choices.version,
    })).rejects.toThrow('商品表格已更新')
    expect((await changed.productCompliance.report(nextAgent, { reportId: saved.id })).products[0]?.masterRecord)
      .toEqual(saved.products[0]?.masterRecord)
  })

  it('reads a configured reference through the Loader and retains precise workbook findings', async () => {
    const endpoint = await model()
    const path = await root()
    const reference = join(path, 'reference.xlsx')
    await writeMaster(reference, [{ code: '62608275', composition: '100%聚酯纤维', size: '55cm-60cm', approval: '☐' }])
    const ctx = await context(path, endpoint.baseUrl, [], { masterWorkbookPath: reference })
    const agent = await owner(ctx, 'workbook-reference')
    const product = referenceProduct('62608275')
    const seeded = storedReport(agent.session.id, { state: 'completed', products: [product] })
    await seedReports(ctx, [seeded])
    const started = await ctx.productCompliance.resume(agent, { reportId: seeded.id, productId: product.id })
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    const report = await ctx.productCompliance.report(agent, { reportId: seeded.id })
    const findings = report.products[0]!.findings
    expect(report.products[0]!.masterVersion).toMatch(/^[a-f0-9]{64}$/u)
    expect(findings.find(item => item.ruleId === 'master-code')).toBeUndefined()
    const composition = findings.find(item => item.ruleId === 'master-composition')
    expect(composition).toMatchObject({ status: 'issue', evidence: { assetId: 'detail-reference', quote: '商品材质：100%棉' } })
    expect(composition?.evidence.location).toContain('F2')
    expect(report.products[0]!.masterRecord).toMatchObject({ size: '55cm-60cm', sizeDefaultUnit: 'cm' })
    expect(findings.find(item => item.ruleId === 'master-size')).toBeUndefined()
    expect(findings.find(item => item.ruleId === 'master-approval')).toMatchObject({ status: 'needs-evidence',
      evidence: { quote: '☐', location: '2026秋冬款 B2' } })
  })

  it('requires an owned report and an unchanged reference when choosing an unmatched product', async () => {
    const endpoint = await model()
    const path = await root()
    const reference = join(path, 'reference.xlsx')
    const rows = [{ code: '62608275', composition: '100%棉', size: '55cm-60cm', approval: '☑' }]
    await writeMaster(reference, rows)
    const ctx = await context(path, endpoint.baseUrl, [], { masterWorkbookPath: reference })
    const agent = await owner(ctx, 'workbook-owner')
    const foreign = await owner(ctx, 'workbook-foreign')
    const product = referenceProduct('99999999')
    const seeded = storedReport(agent.session.id, { state: 'completed', products: [product] })
    await seedReports(ctx, [seeded])
    const started = await ctx.productCompliance.resume(agent, { reportId: seeded.id, productId: product.id })
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    const before = await ctx.productCompliance.report(agent, { reportId: seeded.id })
    expect(before.products[0]!.findings.find(item => item.ruleId === 'master-code')).toMatchObject({ status: 'needs-evidence' })
    await expect(ctx.productCompliance.masterChoices(foreign, { reportId: seeded.id, productId: product.id })).rejects.toThrow()
    const choices = await ctx.productCompliance.masterChoices(agent, { reportId: seeded.id, productId: product.id })
    expect(choices.rows).toMatchObject([{ row: 2, code: '62608275' }])
    const selection = { reportId: seeded.id, productId: product.id, row: 2, version: choices.version }
    await expect(ctx.productCompliance.selectMaster(foreign, selection)).rejects.toThrow()
    await ctx.productCompliance.selectMaster(agent, selection)
    const selected = await ctx.productCompliance.report(agent, { reportId: seeded.id })
    expect(selected.products[0]!.masterSelectedRow).toBe(2)
    const code = selected.products[0]!.findings.find(item => item.ruleId === 'master-code')
    expect(code).toMatchObject({ status: 'issue', evidence: { assetId: 'detail-reference', quote: '商品编码：MINISO-99999999' } })
    expect(code?.evidence.location).toContain('C2')
    expect(selected.products[0]!.findings.some(item => item.ruleId === 'master-approval')).toBe(false)
    const published = agent.session.snapshotEvents().filter(event => event.type === 'productCompliance/report-published')
    expect(published.length).toBeGreaterThan(0)
    await writeMaster(reference, [{ ...rows[0]!, composition: '100%聚酯纤维' }])
    const select = ctx.productCompliance.selectMaster(agent, selection)
    await expect(select).rejects.toThrow('商品表格已更新')
    expect(await ctx.productCompliance.report(agent, { reportId: seeded.id })).toEqual(selected)
  })

  it('retries workbook reconciliation when the configured file becomes available', async () => {
    const endpoint = await model()
    const path = await root()
    const reference = join(path, 'missing-reference.xlsx')
    const ctx = await context(path, endpoint.baseUrl, [], { masterWorkbookPath: reference })
    const agent = await owner(ctx, 'reference-recovery')
    const product = referenceProduct('62608275')
    const seeded = storedReport(agent.session.id, { state: 'completed', products: [product] })
    await seedReports(ctx, [seeded])
    let started = await ctx.productCompliance.resume(agent, { reportId: seeded.id, productId: product.id })
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    let report = await ctx.productCompliance.report(agent, { reportId: seeded.id })
    expect(report.products[0]!.findings.find(item => item.ruleId === 'master-source')).toMatchObject({ status: 'unchecked' })
    expect(report.products[0]!.retryable).toBe(true)
    await writeMaster(reference, [{ code: '62608275', composition: '100%棉', size: '55cm-60cm', approval: '☑' }])
    started = await ctx.productCompliance.resume(agent, { reportId: seeded.id, productId: product.id })
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    report = await ctx.productCompliance.report(agent, { reportId: seeded.id })
    expect(report.products[0]!.findings.some(item => item.ruleId === 'master-source')).toBe(false)
    expect(report.products[0]!.findings.some(item => item.ruleId === 'master-code')).toBe(false)
    expect(report.products[0]!.masterVersion).toMatch(/^[a-f0-9]{64}$/u)
  })

  it('keeps a previously versioned workbook retryable when the file is temporarily unavailable', async () => {
    const endpoint = await model()
    const path = await root()
    const reference = join(path, 'reference.xlsx')
    const backup = join(path, 'reference-away.xlsx')
    await writeMaster(reference, [{ code: '62608275', composition: '100%棉', size: '55cm-60cm', approval: '☑' }])
    const snapshot = await readMasterWorkbook(reference, '2026秋冬款', {
      maxEntries: 10000, maxXmlBytes: 16777216, maxRows: 100000, maxCellCharacters: 16384, maxSharedStrings: 500000,
    }, signal())
    const version = createHash('sha256').update(JSON.stringify({ sheet: '2026秋冬款', rows: snapshot.rows, sizeDefaultUnit: 'cm' })).digest('hex')
    const ctx = await context(path, endpoint.baseUrl, [], { masterWorkbookPath: reference })
    const agent = await owner(ctx, 'versioned-reference-recovery')
    const product = { ...referenceProduct('62608275'), masterVersion: version }
    const seeded = storedReport(agent.session.id, { state: 'completed', products: [product] })
    await seedReports(ctx, [seeded])
    await rename(reference, backup)
    let started = await ctx.productCompliance.resume(agent, { reportId: seeded.id, productId: product.id })
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    let report = await ctx.productCompliance.report(agent, { reportId: seeded.id })
    expect(report.products[0]!.masterVersion).toBe(version)
    expect(report.products[0]!.retryable).toBe(true)
    expect(report.products[0]!.findings.find(item => item.ruleId === 'master-source')).toMatchObject({ status: 'unchecked' })
    await rename(backup, reference)
    started = await ctx.productCompliance.resume(agent, { reportId: seeded.id, productId: product.id })
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    report = await ctx.productCompliance.report(agent, { reportId: seeded.id })
    expect(report.products[0]!.findings.some(item => item.ruleId === 'master-source')).toBe(false)
    expect(report.products[0]!.masterVersion).toBe(version)
  })

  it('keeps duplicate workbook codes unresolved until a row is chosen', async () => {
    const endpoint = await model()
    const path = await root()
    const reference = join(path, 'reference.xlsx')
    await writeMaster(reference, [
      { code: '62608275', composition: '100%棉', size: '55cm-60cm', approval: '☑' },
      { code: '62608275', composition: '100%聚酯纤维', size: '55cm-60cm', approval: '☐' },
    ])
    const ctx = await context(path, endpoint.baseUrl, [], { masterWorkbookPath: reference })
    const agent = await owner(ctx, 'duplicate-workbook')
    const product = referenceProduct('62608275')
    const seeded = storedReport(agent.session.id, { state: 'completed', products: [product] })
    await seedReports(ctx, [seeded])
    const started = await ctx.productCompliance.resume(agent, { reportId: seeded.id, productId: product.id })
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    const report = await ctx.productCompliance.report(agent, { reportId: seeded.id })
    const code = report.products[0]!.findings.find(item => item.ruleId === 'master-code')
    expect(code).toMatchObject({ status: 'needs-evidence' })
    expect(code?.summary).toContain('多个')
    const choices = await ctx.productCompliance.masterChoices(agent, { reportId: seeded.id, productId: product.id })
    expect(choices.rows).toHaveLength(2)
    await ctx.productCompliance.selectMaster(agent, { reportId: seeded.id, productId: product.id, row: 3, version: choices.version })
    const selected = await ctx.productCompliance.report(agent, { reportId: seeded.id })
    expect(selected.products[0]!.findings.find(item => item.ruleId === 'master-composition')).toMatchObject({ status: 'issue' })
    expect(selected.products[0]!.findings.find(item => item.ruleId === 'master-approval')).toMatchObject({ status: 'needs-evidence' })
  })

  it('keeps unclassified uploads out of inferred missing-section counts', () => {
    const asset: ComplianceAsset = { id: 'unclassified' as ComplianceAssetId, relativePath: 'copy.txt', part: 'unclassified',
      kind: 'text', texts: [{ text: '商品资料', location: 'copy.txt' }] }
    const report = storedReport(SessionId('unclassified-summary'), { state: 'completed', products: [
      { id: 'copy' as ComplianceReport['products'][number]['id'], name: '商品资料', state: 'completed', assets: [asset], coverage: [], findings: [] },
    ] })
    expect(summarizeComplianceReport(report).items?.[0]?.unchecked).toBe(0)
  })

  it('publishes missing material as unchecked even when no sections or findings were retained', () => {
    const image: ComplianceAsset = { id: 'image' as ComplianceAssetId, relativePath: 'image.png', part: 'unclassified', kind: 'image',
      width: 1, height: 1, file: { attachmentId: 'image' as NonNullable<ComplianceAsset['file']>['attachmentId'], name: 'image.png', bytes: 1 } }
    const report = storedReport(SessionId('missing-material-summary'), { state: 'completed', products: [
      { id: 'empty' as ComplianceReport['products'][number]['id'], name: '空素材', state: 'completed', assets: [], coverage: [], findings: [] },
      { id: 'unrecognized' as ComplianceReport['products'][number]['id'], name: '缺识别记录', state: 'completed', assets: [image], coverage: [], findings: [] },
    ] })
    expect(summarizeComplianceReport(report).items?.map(item => item.unchecked)).toEqual([1, 1])
    expect(summarizeComplianceReport(report).unchecked).toBe(2)
  })

  it('bounds product work at two and persists every concurrent product update', async () => {
    const endpoint = await model(true)
    const path = await root()
    const source = join(path, 'materials')
    for (const folder of ['A', 'B', 'C', 'D']) {
      await mkdir(join(source, folder), { recursive: true })
      await writeFile(join(source, folder, '标题.txt'), 'MINISO 帽子')
    }
    const roots = [{ id: 'p', label: 'P盘', path: source }]
    const ctx = await context(path, endpoint.baseUrl, roots, { productConcurrency: 2 })
    const agent = await owner(ctx, 'bounded-products')
    const started = await ctx.productCompliance.start(agent, {
      source: { kind: 'drive', rootId: 'p', relativePath: '', grouping: 'subfolders' },
    }, signal())
    await endpoint.secondRequest
    expect(endpoint.requests).toHaveLength(2)
    expect(endpoint.maxActiveRequests()).toBe(2)
    expect((await ctx.productCompliance.report(agent, { reportId: started.reportId })).products.map(product => product.state))
      .toEqual(['running', 'running', 'queued', 'queued'])
    endpoint.release()
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    const completed = await ctx.productCompliance.report(agent, { reportId: started.reportId })
    expect(completed.products.map(product => product.state)).toEqual(['completed', 'completed', 'completed', 'completed'])

    await ctx.fiber.dispose()
    const restarted = await context(path, endpoint.baseUrl, roots, { productConcurrency: 2 })
    const restored = (await restarted.agents.resume({ resumeSessionId: agent.session.id,
      agentOptions: { provider: 'compliance-test', model: 'fixture' } })).agent
    const persisted = await restarted.productCompliance.report(restored, { reportId: started.reportId })
    expect(persisted.products).toEqual(completed.products)
  })

  it('allocates a distinct copy filename when a grouped upload already uses the synthetic name', async () => {
    const ctx = await context(await root())
    const agent = await owner(ctx)
    await ctx.plugin(StagedUploads)
    const uploads = ctx.get('fileUploads')
    if (!(uploads instanceof StagedUploads)) throw new Error('Upload fixture did not mount')
    uploads.resolve.mockReturnValue({ type: 'file',
      attachment: await ctx.attachments.saveFile({ name: '商品文案-1.txt', data: new TextEncoder().encode('上传的商品说明') }) })
    const preview = await ctx.productCompliance.prepare(agent, { source: { kind: 'materials', grouping: 'single',
      files: [{ receiptId: 'grouped-upload' as FileUploadReceiptId, relativePath: '商品文案-1.txt' }],
      groups: [{ name: '棉帽', paths: ['商品文案-1.txt'], text: '输入的商品说明' }],
    } }, signal())
    expect(preview.products[0]?.assets.map(asset => asset.relativePath)).toEqual(['商品文案-1.txt', '商品文案-1-1.txt'])
    expect(preview.products[0]?.assets.map(asset => asset.texts?.[0]?.text)).toEqual(['上传的商品说明', '输入的商品说明'])
  })

  it('previews text-only confirmed groups and retries only a selected legacy partial product', async () => {
    const endpoint = await model()
    const path = await root()
    const reference = join(path, 'reference.xlsx')
    await writeMaster(reference, [{ code: '62608275', composition: '100%棉', size: '55cm-60cm', approval: '☑' }])
    const ctx = await context(path, endpoint.baseUrl, [], { masterWorkbookPath: reference })
    const agent = await owner(ctx)
    const preview = await ctx.productCompliance.prepare(agent, { source: { kind: 'materials', grouping: 'single', files: [], groups: [
      { name: '帽子', paths: [], text: '帽子文案' }, { name: '杯子', paths: [], text: '杯子文案' },
    ] } }, signal())
    expect(preview.products.map(product => product.name)).toEqual(['帽子', '杯子'])
    const first = { ...preview.products[0]!, state: 'completed' as const, findings: [{
      id: 'pending', ruleId: 'source-coverage', status: 'unchecked' as const, summary: '检查未完成', suggestion: '补查', evidence: { quote: '', location: '商品资料' },
    }] }
    const untouched = { ...preview.products[1]!, state: 'completed' as const, retryable: false }
    const report = storedReport(agent.session.id, { state: 'completed', error: '旧检查失败', products: [first, untouched] })
    await seedReports(ctx, [report])
    expect((await ctx.productCompliance.report(agent, { reportId: report.id })).products[0]?.retryable).toBe(true)
    const started = await ctx.productCompliance.resume(agent, { reportId: report.id, productId: first.id })
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    const result = await ctx.productCompliance.report(agent, { reportId: report.id })
    expect(result.error).toBeUndefined()
    expect(result.products[0]?.retryable).toBe(false)
    expect(result.products[1]).toEqual(untouched)
    expect(endpoint.requests).toHaveLength(1)
    await expect(ctx.productCompliance.resume(agent, { reportId: report.id, productId: first.id })).rejects.toThrow('no recoverable')
  })

  it('publishes per-product counts and named problems without retired checks or empty internal-record placeholders', () => {
    const finding = (ruleId: string, status: ComplianceFinding['status'], quote: string): ComplianceFinding => ({
      id: `${ruleId}:${status}:${quote}`, ruleId, status, summary: ruleId, suggestion: '复核', evidence: { quote, location: '商品资料' },
    })
    const report = storedReport(SessionId('summary-owner'), { state: 'failed', products: [
      { id: 'one' as ComplianceReport['products'][number]['id'], name: '帽子', sourceUrl: 'https://item.taobao.com/item.htm?id=1', state: 'completed', assets: [], coverage: [], findings: [
        finding('other-brand', 'issue', 'NIKE'), finding('japanese', 'suspected', 'かな'),
        finding('price-floor', 'needs-evidence', ''), finding('approval-status', 'needs-evidence', ''),
        finding('parameter-accuracy', 'needs-evidence', ''), finding('price-floor', 'needs-evidence', '满59.9包邮'),
        finding('coverage', 'unchecked', ''),
      ] },
      { id: 'two' as ComplianceReport['products'][number]['id'], name: '杯子', sourceUrl: 'https://item.taobao.com/item.htm?id=2', state: 'completed', assets: [], coverage: [], findings: [] },
      { id: 'three' as ComplianceReport['products'][number]['id'], name: '商品 3', sourceUrl: 'https://item.taobao.com/item.htm?id=3', state: 'awaiting-user', assets: [], coverage: [], findings: [] },
      { id: 'four' as ComplianceReport['products'][number]['id'], name: '商品 4', sourceUrl: 'https://item.taobao.com/item.htm?id=4', state: 'failed', error: '页面加载超时', assets: [], coverage: [], findings: [] },
    ] })
    expect(summarizeComplianceReport(report)).toEqual({
      reportId: report.id, state: 'failed', products: 4, findings: 3, issues: 1, confirm: 1, unchecked: 16, failedProducts: 2, reason: '页面加载超时',
      items: [
        { productId: 'one', name: '帽子', state: 'completed', issues: 1, confirm: 1, unchecked: 4, retryable: false, highlights: [
          { findingId: 'other-brand:issue:NIKE', ruleId: 'other-brand', kind: 'fix', summary: 'other-brand' },
          { findingId: 'japanese:suspected:かな', ruleId: 'japanese', kind: 'confirm', summary: 'japanese' },
        ] },
        { productId: 'two', name: '杯子', state: 'completed', issues: 0, confirm: 0, unchecked: 4, retryable: false, highlights: [] },
        { productId: 'three', name: '商品 3', state: 'awaiting-user', issues: 0, confirm: 0, unchecked: 4, retryable: true, highlights: [] },
        { productId: 'four', name: '商品 4', state: 'failed', issues: 0, confirm: 0, unchecked: 4, retryable: true, reason: '页面加载超时', highlights: [] },
      ],
    })
  })

  it('does not launch another job for completed products with no recoverable material', async () => {
    const ctx = await context(await root())
    const agent = await owner(ctx)
    const finding = (ruleId: string, status: ComplianceFinding['status'], quote: string, id = ruleId): ComplianceFinding => ({
      id, ruleId, status, summary: id, suggestion: '复核', evidence: { quote, location: '商品资料' },
    })
    const report = storedReport(agent.session.id, { products: [
      { id: 'one' as ComplianceReport['products'][number]['id'], name: '刺绣帽', state: 'completed', assets: [], coverage: [], findings: [
        ...[1, 2, 3].map(value => finding('other-brand', 'issue', 'Blow', `brand-${value}`)),
        ...[1, 2].map(value => finding('japanese', 'suspected', 'かな', `japanese-${value}`)),
        finding('functional-claim', 'needs-evidence', '抗菌'), finding('typo', 'suspected', '帽孑'),
        finding('price-floor', 'needs-evidence', ''), finding('approval-status', 'needs-evidence', ''),
        finding('coverage', 'unchecked', ''),
      ] },
      { id: 'two' as ComplianceReport['products'][number]['id'], name: '棉袜', state: 'completed', assets: [], coverage: [], findings: [] },
    ] })
    await seedReports(ctx, [report])
    await expect(ctx.productCompliance.resume(agent, { reportId: report.id })).rejects.toThrow('no recoverable')
    expect(ctx.jobs.list(agent.id)).toEqual([])
  })

  it('reopens shutdown work as interrupted while retaining each committed product', async () => {
    const endpoint = await model(2)
    const path = await root()
    const reference = join(path, 'reference.xlsx')
    await writeMaster(reference, [{ code: '62608275', composition: '100%棉', size: '55cm-60cm', approval: '☑' }])
    const source = join(path, 'materials')
    for (const folder of ['A', 'B']) {
      await mkdir(join(source, folder), { recursive: true })
      await writeFile(join(source, folder, '标题.txt'), 'MINISO 帽子')
    }
    const roots = [{ id: 'p', label: 'P盘', path: source }]
    const ctx = await context(path, endpoint.baseUrl, roots, { productConcurrency: 1, masterWorkbookPath: reference })
    const agent = await owner(ctx)
    const started = await ctx.productCompliance.start(agent, {
      source: { kind: 'drive', rootId: 'p', relativePath: '', grouping: 'subfolders' },
    }, new AbortController().signal)
    await endpoint.entered
    expect((await ctx.productCompliance.report(agent, { reportId: started.reportId })).products[0]?.state).toBe('completed')
    expect(agent.session.snapshotEvents().filter(event => event.type === 'productCompliance/report-published').at(-1)?.data)
      .toMatchObject({ state: 'running', items: [{ state: 'completed' }, { state: 'running' }] })
    await ctx.fiber.dispose()
    endpoint.release()
    const restarted = await context(path, endpoint.baseUrl, roots, { productConcurrency: 1, masterWorkbookPath: reference })
    const restoredOwner = (await restarted.agents.resume({ resumeSessionId: agent.session.id,
      agentOptions: { provider: 'compliance-test', model: 'fixture' } })).agent
    const report = await restarted.productCompliance.report(restoredOwner, { reportId: started.reportId })
    expect(report.state).toBe('interrupted')
    expect(restoredOwner.session.snapshotEvents().filter(event => event.type === 'productCompliance/report-published').at(-1)?.data.state).toBe('interrupted')
    expect(endpoint.requests).toHaveLength(2)
    expect(report.products.map(product => product.state)).toEqual(['completed', 'running'])
    const resumed = await restarted.productCompliance.resume(restoredOwner, { reportId: started.reportId })
    await restarted.jobs.wait(JobId(resumed.jobId), 10_000, restoredOwner.id)
    expect((await restarted.productCompliance.report(restoredOwner, { reportId: report.id })).state).toBe('completed')
    expect(endpoint.requests).toHaveLength(3)
  })

  it('freezes Session material, logs real HTTP model I/O, exports Excel, and denies foreign report reads', async () => {
    const endpoint = await model()
    const path = await root()
    const ctx = await context(path, endpoint.baseUrl)
    const first = await owner(ctx)
    const second = await owner(ctx, 'second-owner')
    const file = await ctx.attachments.saveFile({ data: new TextEncoder().encode('MINISO 名创优品 棉质帽子'), name: '标题.txt' })
    first.session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'file', attachment: file }] }), { surfaceOp: 'append' })
    const started = await ctx.productCompliance.start(first, { source: { kind: 'session', attachmentIds: [file.attachmentId], grouping: 'single' } }, new AbortController().signal)
    expect((await ctx.jobs.wait(JobId(started.jobId), 10_000, first.id)).status).toBe('completed')
    const report = await ctx.productCompliance.report(first, { reportId: started.reportId })
    expect(report.state).toBe('completed')
    expect(report.products[0]?.findings.some(finding => finding.ruleId === 'master-source' && finding.status === 'unchecked')).toBe(true)
    expect(endpoint.requests[0]).toContain('棉质帽子')
    expect(first.session.snapshotEvents().filter(event => event.type === 'productCompliance/model-input')).toHaveLength(1)
    expect(first.session.snapshotEvents().filter(event => event.type === 'productCompliance/model-output')).toHaveLength(1)
    expect(first.session.snapshotEvents().filter(event => event.type === 'productCompliance/report-published').at(-1)?.data)
      .toMatchObject({ reportId: started.reportId, state: 'completed', items: [{ productId: report.products[0]?.id,
        name: report.products[0]?.name, state: 'completed', issues: 0, confirm: 0 }] })
    await expect(ctx.productCompliance.report(second, { reportId: started.reportId })).rejects.toThrow('unavailable in this Session')
    await expect(ctx.productCompliance.prepare(second, { source: { kind: 'session', attachmentIds: [file.attachmentId], grouping: 'single' } }, new AbortController().signal)).rejects.toThrow('not present in this Session')
    const workbook = await ctx.productCompliance.exportReport(first, { reportId: started.reportId })
    expect(workbook.name).toMatch(/\.xlsx$/u)
    expect([...workbook.data.slice(0, 2)]).toEqual([80, 75])
    const asset = report.products[0]?.assets[0]
    if (asset === undefined) throw new Error('No evidence asset')
    expect(new TextDecoder().decode((await ctx.productCompliance.asset(first, { reportId: report.id, assetId: asset.id }, new AbortController().signal)).data)).toContain('MINISO')
    await expect(ctx.productCompliance.asset(second, { reportId: report.id, assetId: asset.id }, new AbortController().signal)).rejects.toThrow('unavailable')
    expect(await ctx.productCompliance.list(second, {})).toEqual([])
  })

  it('rediscovers an offline source and never changes its original files', async () => {
    const path = await root()
    const source = join(path, 'drive')
    const ctx = await context(path, undefined, [{ id: 'p', label: 'P盘', path: source }])
    const agent = await owner(ctx)
    expect((await ctx.productCompliance.capabilities(agent, {})).roots[0]?.available).toBe(false)
    await mkdir(join(source, 'sku-1'), { recursive: true })
    await writeFile(join(source, 'sku-1', '说明.txt'), '原始文案')
    expect((await ctx.productCompliance.capabilities(agent, {})).roots[0]?.available).toBe(true)
    expect((await ctx.productCompliance.browse(agent, { rootId: 'p', relativePath: '' })).entries[0]?.name).toBe('sku-1')
    const preview = await ctx.productCompliance.prepare(agent, { source: { kind: 'drive', rootId: 'p', relativePath: 'sku-1', grouping: 'single' }, partOverrides: [{ relativePath: '说明.txt', part: 'detail' }] }, new AbortController().signal)
    expect(preview.products[0]?.assets[0]?.part).toBe('detail')
    expect(preview.products[0]?.coverage.find(item => item.part === 'detail')?.status).toBe('complete')
    expect(preview.products[0]?.coverage.find(item => item.part === 'main')).toBeUndefined()
    expect(await readFile(join(source, 'sku-1', '说明.txt'), 'utf8')).toBe('原始文案')
    await expect(ctx.productCompliance.browse(agent, { rootId: 'p', relativePath: '../' })).rejects.toThrow('Invalid relative')
    await expect(ctx.productCompliance.browse(agent, { rootId: 'z', relativePath: '' })).rejects.toThrow('Unknown material source')
  })

  it('cancels in-flight model work and retains interrupted evidence for an explicit continuation', async () => {
    const endpoint = await model(true)
    const ctx = await context(await root(), endpoint.baseUrl)
    const agent = await owner(ctx)
    const started = await ctx.productCompliance.start(agent, { source: { kind: 'session', attachmentIds: [], text: '测试文案', grouping: 'single' } }, new AbortController().signal)
    await endpoint.entered
    expect(await ctx.productCompliance.cancel(agent, { reportId: started.reportId })).toEqual({ cancelled: true })
    endpoint.release()
    expect((await ctx.productCompliance.report(agent, { reportId: started.reportId })).state).toBe('cancelled')
    const resumed = await ctx.productCompliance.resume(agent, { reportId: started.reportId })
    expect(resumed.reportId).toBe(started.reportId)
    expect(resumed.jobId).not.toBe(started.jobId)
    expect((await ctx.jobs.wait(JobId(resumed.jobId), 10_000, agent.id)).status).toBe('completed')
  })

  it('serves conversation tools without running detection again for a follow-up query', async () => {
    const endpoint = await model()
    const ctx = await context(await root(), endpoint.baseUrl)
    const agent = await owner(ctx)
    const runTool = async (id: string, name: string, args: Record<string, unknown>) => {
      const batch = await ctx.agents.withInitiator(agent, () => ctx.tools.execute({
        calls: [{ type: 'tool-call', id: ToolCallId(id), name, arguments: JSON.stringify(args) }],
        agent, signal: new AbortController().signal,
      }))
      const result = batch.results[0]?.result
      if (result === undefined) throw new Error('Expected one tool result')
      return result
    }
    const result = await runTool('inspection-check', 'product_compliance_check', { text: 'MINISO 帽子' })
    expect(result.isError).toBe(false)
    const acknowledgement = result.value as { reportId: ComplianceReportId; jobId: string }
    await ctx.jobs.wait(JobId(acknowledgement.jobId), 10_000, agent.id)
    const before = endpoint.requests.length
    const read = await runTool('inspection-report', 'product_compliance_report', { reportId: acknowledgement.reportId })
    expect(read.isError).toBe(false)
    expect(read.value).toContain('master-source')
    expect(read.value).toContain('unchecked')
    expect(endpoint.requests).toHaveLength(before)
  })

  it('keeps a product failure resumable instead of marking the whole batch complete', async () => {
    const endpoint = await model(false, true)
    const ctx = await context(await root(), endpoint.baseUrl)
    const agent = await owner(ctx)
    const started = await ctx.productCompliance.start(agent, { source: { kind: 'session', attachmentIds: [], text: 'MINISO 帽子', grouping: 'single' } }, new AbortController().signal)
    expect((await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)).status).toBe('failed')
    const failed = await ctx.jobs.read(JobId(started.jobId), agent.id)
    expect(failed.result).toContain(`商品违禁检测报告 ${started.reportId} 检测未完成，共 1 个商品。`)
    expect(failed.result).toContain('；未完成：')
    expect((await ctx.productCompliance.report(agent, { reportId: started.reportId })).state).toBe('failed')
    const resumed = await ctx.productCompliance.resume(agent, { reportId: started.reportId })
    await ctx.jobs.wait(JobId(resumed.jobId), 10_000, agent.id)
    const completed = await ctx.jobs.read(JobId(resumed.jobId), agent.id)
    expect(completed.result).toContain(`商品违禁检测报告 ${started.reportId} 已完成，共 1 个商品。`)
    expect((await ctx.productCompliance.report(agent, { reportId: started.reportId })).state).toBe('completed')
  })

  it('serializes a cancellation behind an unfinished resume admission', async () => {
    const endpoint = await model(true)
    const ctx = await context(await root(), endpoint.baseUrl)
    const agent = await owner(ctx)
    const started = await ctx.productCompliance.start(agent, { source: { kind: 'session', attachmentIds: [], text: 'MINISO 帽子', grouping: 'single' } }, new AbortController().signal)
    await endpoint.entered
    await ctx.productCompliance.cancel(agent, { reportId: started.reportId })
    let enter: (() => void) | undefined
    let release: (() => void) | undefined
    const entered = new Promise<void>((resolve) => { enter = resolve })
    const released = new Promise<void>((resolve) => { release = resolve })
    cleanup.push(async () => { release?.() })
    class WaitingCredentials extends Service {
      constructor(inner: Context) { super(inner, 'credentials') }
      async resolve() { enter?.(); await released; return { value: 'fixture-key' } }
    }
    await ctx.plugin(WaitingCredentials)
    const resuming = ctx.productCompliance.resume(agent, { reportId: started.reportId })
    await entered
    const cancelling = ctx.productCompliance.cancel(agent, { reportId: started.reportId })
    release?.()
    await resuming
    await cancelling
    expect((await ctx.productCompliance.report(agent, { reportId: started.reportId })).state).toBe('cancelled')
    expect(ctx.jobs.list(agent.id).some(job => job.status === 'running')).toBe(false)
    endpoint.release()
  })

  it('drains a pending admission before disposal and cannot start a job after its owner closes', async () => {
    const endpoint = await model()
    const ctx = await context(await root(), endpoint.baseUrl)
    const agent = await owner(ctx)
    const session = agent.session
    let enter: (() => void) | undefined
    let release: (() => void) | undefined
    const entered = new Promise<void>((resolve) => { enter = resolve })
    const released = new Promise<void>((resolve) => { release = resolve })
    cleanup.push(async () => { release?.() })
    const flush = ctx.sessions.flush.bind(ctx.sessions)
    const spy = vi.spyOn(ctx.sessions, 'flush').mockImplementation(async (value) => {
      if (value.snapshotEvents().some(event => event.type === 'productCompliance/report-published')) { enter?.(); await released }
      return await flush(value)
    })
    const starting = ctx.productCompliance.start(agent, { source: { kind: 'session', attachmentIds: [], text: 'MINISO 帽子', grouping: 'single' } }, new AbortController().signal)
      .then(value => ({ value }), (error: unknown) => ({ error }))
    await entered
    const disposing = ctx.fiber.dispose()
    release?.()
    const result = await starting
    await disposing
    spy.mockRestore()
    expect('error' in result).toBe(true)
    expect(session.snapshotEvents().some(event => event.type === 'job/registered')).toBe(false)
  })
})

function storedReport(ownerId: ComplianceReport['owner'], changes: Partial<ComplianceReport> = {}): ComplianceReport {
  return { version: 1, id: randomUUID() as ComplianceReportId, owner: ownerId, createdAt: 1, updatedAt: 1,
    rulesVersion: RULES_VERSION, model: 'deepseek-flash', state: 'failed', products: [], ...changes }
}

async function seedReports(ctx: Context, reports: readonly ComplianceReport[]): Promise<void> {
  const domain = await ctx.storageDomain.open(complianceDomain)
  try { for (const report of reports) await domain.table('reports').put(report.id, report) }
  finally { await domain.close() }
}

const signal = (): AbortSignal => new AbortController().signal
const textSource = { kind: 'session' as const, attachmentIds: [], text: 'MINISO 棉帽', grouping: 'single' as const }
const productLink = 'https://item.taobao.com/item.htm?id=12345'
const collected: TaobaoCollection = { name: '棉帽', sourceUrl: productLink, assets: [], coverage: [], requiresLogin: true }

function observeReportUnit(ctx: Context, observe: (unit: KvUnit) => void): void {
  const facet = ctx.storage.backend.get('json').kv
  if (facet === undefined) throw new Error('Fixture storage has no KV facet')
  const open = facet.open.bind(facet)
  vi.spyOn(facet, 'open').mockImplementation(async (descriptor) => {
    const unit = await open(descriptor)
    if (descriptor.name === complianceDomain.name) observe(unit)
    return unit
  })
}

class StagedUploads extends Service {
  readonly resolve = vi.fn<(agent: unknown, receipt: FileUploadReceiptId) => StagedAttachment | undefined>()
  constructor(ctx: Context) { super(ctx, 'fileUploads') }
}

describe('inspection admission and retained evidence', () => {
  it.each(['automatic', 'multiple', 'manual', 'failed'] as const)('updates link titles after collection while preserving %s state', async (scenario) => {
    const endpoint = await model()
    const path = await root()
    const ctx = await context(path, endpoint.baseUrl, [], { browserProfileDir: join(path, 'browser') })
    const agent = await owner(ctx)
    const gate = Promise.withResolvers<TaobaoCollection>()
    const entered = Promise.withResolvers<undefined>()
    cleanup.push(async () => { gate.resolve(collected) })
    vi.spyOn(TaobaoCollector.prototype, 'collect').mockImplementation(() => { entered.resolve(undefined); return gate.promise })
    vi.spyOn(TaobaoCollector.prototype, 'close').mockResolvedValue()
    vi.spyOn(TaobaoCollector.prototype, 'release').mockResolvedValue()
    const started = await ctx.productCompliance.start(agent, {
      source: { kind: 'links', urls: scenario === 'multiple' ? [productLink, 'https://item.taobao.com/item.htm?id=45678'] : [productLink] },
      userText: `请检测以下商品是否违规：${productLink}`,
    }, signal())
    expect(ctx.sessionTitle.get(agent.session)?.title).toBe(scenario === 'multiple' ? '检测 · 商品 等 2 个商品' : '检测 · 商品')
    await entered.promise
    if (scenario === 'manual') ctx.sessionTitle.rename(agent.session, '我的标题')
    if (scenario === 'failed') gate.reject(new TaobaoCollectorError('browser-operation'))
    else gate.resolve({ ...collected, name: 'MINISO-62608142 棉帽', requiresLogin: false })
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    let expectedTitle: string
    if (scenario === 'manual') expectedTitle = '我的标题'
    else if (scenario === 'failed') expectedTitle = '检测 · 商品'
    else if (scenario === 'multiple') expectedTitle = '检测 · 62608142 等 2 个商品'
    else expectedTitle = '检测 · 62608142'
    expect(ctx.sessionTitle.get(agent.session)?.title).toBe(expectedTitle)
  })

  it('updates a link title after login and keeps another report from taking it over', async () => {
    const endpoint = await model()
    const path = await root()
    const ctx = await context(path, endpoint.baseUrl, [], { browserProfileDir: join(path, 'browser') })
    const agent = await owner(ctx)
    const collect = vi.spyOn(TaobaoCollector.prototype, 'collect').mockResolvedValueOnce(collected)
      .mockResolvedValue({ ...collected, name: '针织帽', requiresLogin: false })
    vi.spyOn(TaobaoCollector.prototype, 'close').mockResolvedValue()
    vi.spyOn(TaobaoCollector.prototype, 'release').mockResolvedValue()
    const first = await ctx.productCompliance.start(agent, {
      source: { kind: 'links', urls: [productLink] }, userText: `请检测以下商品是否违规：${productLink}`,
    }, signal())
    await ctx.jobs.wait(JobId(first.jobId), 10_000, agent.id)
    expect(ctx.sessionTitle.get(agent.session)?.title).toBe('检测 · 商品')
    const resumed = await ctx.productCompliance.resume(agent, { reportId: first.reportId })
    await ctx.jobs.wait(JobId(resumed.jobId), 10_000, agent.id)
    expect(ctx.sessionTitle.get(agent.session)?.title).toBe('检测 · 针织帽')
    collect.mockResolvedValue({ ...collected, name: '其他商品', requiresLogin: false })
    const second = await ctx.productCompliance.start(agent, { source: { kind: 'links', urls: [productLink] } }, signal())
    await ctx.jobs.wait(JobId(second.jobId), 10_000, agent.id)
    expect(ctx.sessionTitle.get(agent.session)?.title).toBe('检测 · 针织帽')
  })

  it.each([
    { names: ['MINISO-62608142还在送审'], expected: '检测 · 62608142' },
    { names: ['@MINISO-62609195未打勾', 'MINISO-62610024'], expected: '检测 · 62609195 等 2 个商品' },
    { names: ['MINISO-123测试'], expected: '检测 · MINISO-123测试' },
    { names: ['MINISO-626081429'], expected: '检测 · MINISO-626081429' },
  ])('uses confirmed product names for the first session title: $expected', async ({ names, expected }) => {
    const endpoint = await model()
    const ctx = await context(await root(), endpoint.baseUrl)
    const agent = await owner(ctx)
    const started = await ctx.productCompliance.start(agent, {
      source: { kind: 'materials', grouping: 'single', files: [], groups: names.map(name => ({ name, paths: [], text: '商品文案' })) },
      userText: '请检测以下商品是否违规：',
    }, signal())
    expect(ctx.sessionTitle.get(agent.session)).toMatchObject({ title: expected, source: { kind: 'provider', provider: 'product-compliance' } })
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
  })

  it('names an untitled session when inspection starts without user text', async () => {
    const endpoint = await model()
    const path = await root()
    const ctx = await context(path, endpoint.baseUrl, [], { browserProfileDir: join(path, 'browser') })
    const agent = await owner(ctx)
    const materials = await ctx.productCompliance.start(agent, {
      source: { kind: 'materials', grouping: 'single', files: [], groups: [{ name: 'MINISO-62608142', paths: [], text: '商品文案' }] },
    }, signal())
    expect(ctx.sessionTitle.get(agent.session)?.title).toBe('检测 · 62608142')
    await ctx.jobs.wait(JobId(materials.jobId), 10_000, agent.id)
    vi.spyOn(TaobaoCollector.prototype, 'collect').mockResolvedValue({ ...collected, name: 'MINISO-62608142 棉帽', requiresLogin: false })
    vi.spyOn(TaobaoCollector.prototype, 'close').mockResolvedValue()
    vi.spyOn(TaobaoCollector.prototype, 'release').mockResolvedValue()
    const linked = await ctx.productCompliance.start(agent, { source: { kind: 'links', urls: [productLink] } }, signal())
    await ctx.jobs.wait(JobId(linked.jobId), 10_000, agent.id)
    expect(ctx.sessionTitle.get(agent.session)?.title).toBe('检测 · 62608142')
    const fresh = await owner(ctx, 'untitled-link')
    const started = await ctx.productCompliance.start(fresh, { source: { kind: 'links', urls: [productLink] } }, signal())
    expect(ctx.sessionTitle.get(fresh.session)?.title).toBe('检测 · 商品')
    await ctx.jobs.wait(JobId(started.jobId), 10_000, fresh.id)
    expect(ctx.sessionTitle.get(fresh.session)?.title).toBe('检测 · 62608142')
  })

  it('keeps a manually renamed session title when starting inspection', async () => {
    const endpoint = await model()
    const ctx = await context(await root(), endpoint.baseUrl)
    const agent = await owner(ctx)
    ctx.sessionTitle.rename(agent.session, '手动名称')
    const started = await ctx.productCompliance.start(agent, {
      source: { kind: 'materials', grouping: 'single', files: [], groups: [{ name: 'MINISO-62608142', paths: [], text: '商品文案' }] },
      userText: '请检测以下商品是否违规：',
    }, signal())
    expect(ctx.sessionTitle.get(agent.session)?.title).toBe('手动名称')
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
  })

  it('retains the inspection title after the session is reopened', async () => {
    const endpoint = await model()
    const path = await root()
    const ctx = await context(path, endpoint.baseUrl)
    const agent = await owner(ctx, 'inspection-title-reopen')
    const started = await ctx.productCompliance.start(agent, {
      source: { kind: 'materials', grouping: 'single', files: [], groups: [{ name: 'MINISO-62608142', paths: [], text: '商品文案' }] },
      userText: '请检测以下商品是否违规：',
    }, signal())
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    await ctx.sessions.flush(agent.session)
    await ctx.fiber.dispose()
    const reopened = await context(path, endpoint.baseUrl)
    const restored = (await reopened.agents.resume({ resumeSessionId: agent.session.id,
      agentOptions: { provider: 'compliance-test', model: 'fixture' } })).agent
    expect(reopened.sessionTitle.get(restored.session)?.title).toBe('检测 · 62608142')
  })

  it.each([false, true])('records admitted input without waking chat, including preview-limit fallback (%s)', async (previewLimited) => {
    const endpoint = await model()
    const ctx = await context(await root(), endpoint.baseUrl)
    const agent = await owner(ctx)
    await ctx.plugin(StagedUploads)
    const staged = ctx.get('fileUploads')
    if (!(staged instanceof StagedUploads)) throw new Error('Upload fixture did not mount')
    const picture = await ctx.attachments.saveFile({
      name: 'image.png', data: await sharp({ create: { width: 8, height: 8, channels: 3, background: 'white' } }).png().toBuffer(),
    })
    const copy = await ctx.attachments.saveFile({ name: 'copy.txt', data: new TextEncoder().encode('MINISO 帽子') })
    const imageReceipt = 'image-receipt' as FileUploadReceiptId
    const copyReceipt = 'copy-receipt' as FileUploadReceiptId
    staged.resolve.mockImplementation((receiver, receipt) => {
      if (receiver !== agent) return undefined
      if (receipt === imageReceipt) return { type: 'file', attachment: picture }
      if (receipt === copyReceipt) return { type: 'file', attachment: copy }
      return undefined
    })
    if (previewLimited) vi.spyOn(ctx.attachments, 'saveImage').mockRejectedValueOnce(new AttachmentError('preview too large', 'IMAGE_TOO_LARGE'))
    const inject = vi.spyOn(agent, 'inject')
    const completed = new Promise<void>((resolve) => {
      ctx.jobs.events.subscribe({ owner: agent.id }, (event) => { if (event.type === 'settled') resolve() })
    })
    const userText = '请检测以下商品是否违规：\n保留这段原文'
    const started = await ctx.productCompliance.start(agent, {
      source: { kind: 'materials', grouping: 'single', text: '保留这段原文', files: [
        { receiptId: imageReceipt, relativePath: 'material-1/image.png' },
        { receiptId: copyReceipt, relativePath: '商品/copy.txt' },
      ] }, userText, folderOrigins: [{ name: 'material-1', paths: ['material-1/image.png'] }],
    }, signal())
    await completed
    const events = agent.session.snapshotEvents()
    const submitted = events.find(event => event.type === 'user/message')
    expect(submitted).toMatchObject({ type: 'user/message', surfaceOp: 'append', data: {
      source: { kind: 'user', toolFeature: 'product-compliance', folders: [{
        name: 'material-1', bytes: picture.bytes,
        materials: [{ contentIndex: 1, relativePath: 'material-1/image.png' }],
      }] }, content: [
        { type: 'text', text: userText },
        previewLimited ? { type: 'file', attachment: picture }
          : { type: 'image', attachment: { name: 'image.png', width: 8, height: 8 } },
        { type: 'file', attachment: copy },
      ],
    } })
    expect(submitted?.seq).toBeLessThan(events.find(event => event.type === 'productCompliance/report-published'
      && event.data.items?.some(item => item.state === 'running'))!.seq)
    expect(events.some(event => event.type === 'turn/start')).toBe(false)
    expect(inject).not.toHaveBeenCalled()
    expect(ctx.jobs.get(JobId(started.jobId), agent.id)).toMatchObject({ status: 'completed', notifyOnCompletion: false })
    expect(agent.session.deriveMessages().some(message => message.role === 'user' && message.content[0]?.type === 'text'
      && message.content[0].text === userText)).toBe(true)
  })

  it('restores folder membership for repeated image occurrences from the saved user message', async () => {
    const endpoint = await model()
    const path = await root()
    const ctx = await context(path, endpoint.baseUrl)
    const agent = await owner(ctx, 'folder-origins-reopen')
    await ctx.plugin(StagedUploads)
    const staged = ctx.get('fileUploads')
    if (!(staged instanceof StagedUploads)) throw new Error('Upload fixture did not mount')
    const data = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'white' } }).png().toBuffer()
    const picture = await ctx.attachments.saveFile({ name: 'image.png', data })
    const receipt = 'same-image' as FileUploadReceiptId
    staged.resolve.mockImplementation((receiver, id) => receiver === agent && id === receipt
      ? { type: 'file', attachment: picture } : undefined)
    const paths = ['A/主图/image.png', 'B/主图/image.png']
    const started = await ctx.productCompliance.start(agent, {
      source: { kind: 'materials', grouping: 'single', files: paths.map(relativePath => ({ receiptId: receipt, relativePath })),
        groups: paths.map((relativePath, index) => ({ name: ['A', 'B'][index]!, paths: [relativePath] })) },
      userText: '', folderOrigins: paths.map((relativePath, index) => ({ name: ['A', 'B'][index]!, paths: [relativePath] })),
    }, signal())
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    const message = agent.session.snapshotEvents().find(event => event.type === 'user/message')
    if (message?.type !== 'user/message') throw new Error('Inspection did not record its input')
    const images = message.data.content.filter(block => block.type === 'image')
    expect(images).toHaveLength(2)
    expect(images[0]!.attachment.attachmentId).toBe(images[1]!.attachment.attachmentId)
    expect(message.data.source).toMatchObject({ folders: paths.map((relativePath, index) => ({
      name: ['A', 'B'][index], bytes: data.length,
      materials: [{ contentIndex: index + 1, relativePath, attachmentId: images[index]!.attachment.attachmentId }],
    })) })
    const report = await ctx.productCompliance.report(agent, { reportId: started.reportId })
    for (const product of report.products) {
      const original = product.assets[0]?.file
      if (original === undefined) throw new Error('Inspection lost its original image')
      const chunks: Uint8Array[] = []
      for await (const chunk of ctx.attachments.readFileStream(original)) chunks.push(chunk)
      expect(Buffer.concat(chunks)).toEqual(data)
    }
    expect(agent.session.snapshotEvents().some(event => event.type === 'turn/start')).toBe(false)
    await ctx.sessions.flush(agent.session)
    await ctx.fiber.dispose()
    const reopened = await context(path, endpoint.baseUrl)
    const restored = (await reopened.agents.resume({ resumeSessionId: agent.session.id,
      agentOptions: { provider: 'compliance-test', model: 'fixture' } })).agent
    expect(restored.session.snapshotEvents().find(event => event.type === 'user/message')?.data).toEqual(message.data)
  })

  it('keeps rejected direct input out of conversation history', async () => {
    const ctx = await context(await root())
    const agent = await owner(ctx)
    await expect(ctx.productCompliance.start(agent, {
      source: { kind: 'links', urls: ['https://example.com/product'] },
      userText: '请检测以下商品是否违规：https://example.com/product',
    }, signal())).rejects.toMatchObject({ code: 'product-compliance/invalid-link' })
    expect(agent.session.snapshotEvents().some(event => event.type === 'user/message')).toBe(false)
    expect(agent.session.snapshotEvents().some(event => event.type === 'productCompliance/report-published')).toBe(false)
  })

  it.each(['credentials', 'storage', 'flush'] as const)('does not start a job after cancellation during %s admission', async (phase) => {
    const endpoint = await model()
    const path = await root()
    const ctx = await context(path, endpoint.baseUrl, [], { browserProfileDir: join(path, 'browser') })
    const agent = await owner(ctx)
    vi.spyOn(TaobaoCollector.prototype, 'collect').mockResolvedValue({ ...collected, requiresLogin: false,
      assets: [{ id: 'text' as ComplianceAssetId, kind: 'text', relativePath: '标题.txt', part: 'title', texts: [{ text: 'MINISO', location: 'L1' }] }] })
    vi.spyOn(TaobaoCollector.prototype, 'close').mockResolvedValue()
    vi.spyOn(TaobaoCollector.prototype, 'release').mockResolvedValue()
    vi.spyOn(TaobaoCollector.prototype, 'logout').mockResolvedValue()
    let enter: (() => void) | undefined
    let release: (() => void) | undefined
    const entered = new Promise<void>((resolve) => { enter = resolve })
    const released = new Promise<void>((resolve) => { release = resolve })
    cleanup.push(async () => { release?.() })
    if (phase === 'credentials') {
      class WaitingCredentials extends Service {
        constructor(inner: Context) { super(inner, 'credentials') }
        async resolve() { enter?.(); await released; return { value: 'fixture-key' } }
      }
      await ctx.plugin(WaitingCredentials)
    } else if (phase === 'storage') {
      observeReportUnit(ctx, (unit) => {
        const put = unit.putRecord.bind(unit)
        vi.spyOn(unit, 'putRecord').mockImplementationOnce(async (...args) => { enter?.(); await released; await put(...args) })
      })
    } else {
      const flush = ctx.sessions.flush.bind(ctx.sessions)
      vi.spyOn(ctx.sessions, 'flush').mockImplementationOnce(async (session) => { enter?.(); await released; return await flush(session) })
    }
    const controller = new AbortController()
    const starting = ctx.productCompliance.start(agent, { source: { kind: 'links', urls: [productLink] } }, controller.signal)
      .then(value => ({ value }), (error: unknown) => ({ error }))
    await entered
    if (phase === 'flush') expect((await ctx.productCompliance.list(agent, {}))[0]?.state).toBe('running')
    controller.abort(new Error('operator cancelled admission'))
    release?.()
    expect(await starting).toHaveProperty('error')
    expect(ctx.jobs.list(agent.id)).toEqual([])
    expect(endpoint.requests).toEqual([])
    expect((await ctx.productCompliance.list(agent, {})).every(report => report.state !== 'running')).toBe(true)
    expect(await ctx.productCompliance.logout(agent, {})).toEqual({ ok: true })
  })

  it('drains a producer scheduled immediately before its inspection provider is unloaded', async () => {
    const ctx = await context(await root())
    const agent = await owner(ctx)
    const fiber = [...ctx.registry.get(ProductCompliance)?.fibers ?? []][0]
    if (fiber === undefined) throw new Error('Fixture inspection provider did not mount')
    const start = ctx.jobs.start.bind(ctx.jobs)
    let disposing: Promise<void> | undefined
    vi.spyOn(ctx.jobs, 'start').mockImplementation((spec) => {
      const id = start(spec)
      disposing = fiber.dispose()
      return id
    })
    const started = await ctx.productCompliance.start(agent, { source: textSource }, signal())
    const job = await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    await disposing
    expect(job.status).toBe('killed')
    expect(job.detail).toContain('Host stopped')
    expect(agent.session.snapshotEvents().filter(event => event.type === 'productCompliance/report-published')).toHaveLength(1)
  })

  it('closes report storage when restoring a running row cannot be committed', async () => {
    const ctx = await context(await root())
    const agent = await owner(ctx)
    await seedReports(ctx, [storedReport(agent.session.id, { state: 'running' })])
    let closed = 0
    observeReportUnit(ctx, (unit) => {
      const close = unit.close.bind(unit)
      vi.spyOn(unit, 'close').mockImplementation(async () => { closed++; await close() })
      vi.spyOn(unit, 'putRecord').mockRejectedValueOnce(new Error('recovery write failed'))
    })
    await expect(ctx.productCompliance.list(agent, {})).rejects.toThrow('recovery write failed')
    expect(closed).toBe(1)
  })

  it('rejects evidence whose declared or streamed size exceeds the configured limit', async () => {
    const ctx = await context(await root(), undefined, [], { limits: { ...Config().limits, maxFileBytes: 1 } })
    const agent = await owner(ctx)
    const file = await ctx.attachments.saveFile({ name: 'large.bin', data: new Uint8Array([1, 2]) })
    const report = storedReport(agent.session.id, { products: [{ id: 'product' as ComplianceReport['products'][number]['id'],
      name: 'A', state: 'completed', coverage: [], findings: [], assets: [
        { id: 'declared' as ComplianceAssetId, relativePath: 'large.bin', kind: 'unsupported', part: 'unclassified', file },
        { id: 'streamed' as ComplianceAssetId, relativePath: 'small.bin', kind: 'unsupported', part: 'unclassified', file: { ...file, bytes: 1 } },
      ] }] })
    await seedReports(ctx, [report])
    await expect(ctx.productCompliance.asset(agent, { reportId: report.id, assetId: 'declared' as ComplianceAssetId }, signal())).rejects.toThrow('size limit')
    await expect(ctx.productCompliance.asset(agent, { reportId: report.id, assetId: 'streamed' as ComplianceAssetId }, signal())).rejects.toThrow('size limit')
  })

  it('retains a failed report when credentials disappear between admission and execution', async () => {
    const ctx = await context(await root())
    const agent = await owner(ctx)
    class ExpiringCredentials extends Service {
      readonly resolve = vi.fn().mockResolvedValueOnce({ value: 'fixture-key' }).mockResolvedValue(undefined)
      constructor(inner: Context) { super(inner, 'credentials') }
    }
    await ctx.plugin(ExpiringCredentials)
    const started = await ctx.productCompliance.start(agent, { source: textSource }, signal())
    expect((await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)).status).toBe('failed')
    expect(await ctx.productCompliance.report(agent, { reportId: started.reportId })).toMatchObject({ state: 'failed', error: '检测出错，请重试；多次失败请联系管理员' })
  })

  it.each(['rejects', 'no-producer'] as const)('retains a failed admission and releases its browser when the job registry %s', async (failure) => {
    const path = await root()
    const ctx = await context(path, undefined, [], { browserProfileDir: join(path, 'browser') })
    const agent = await owner(ctx)
    vi.spyOn(TaobaoCollector.prototype, 'close').mockResolvedValue()
    vi.spyOn(TaobaoCollector.prototype, 'logout').mockResolvedValue()
    const release = vi.spyOn(TaobaoCollector.prototype, 'release').mockResolvedValue()
    vi.spyOn(ctx.jobs, 'start').mockImplementation(() => {
      if (failure === 'rejects') throw new Error('job admission failed')
      return JobId('no-producer')
    })
    await expect(ctx.productCompliance.start(agent, {
      source: { kind: 'links', urls: [productLink] }, userText: `请检测以下商品是否违规：${productLink}`,
    }, signal())).rejects.toThrow(failure === 'rejects' ? 'admission failed' : 'did not start')
    expect(agent.session.snapshotEvents().some(event => event.type === 'user/message')).toBe(false)
    const reports = await ctx.productCompliance.list(agent, {})
    expect(reports).toHaveLength(1)
    expect((await ctx.productCompliance.report(agent, { reportId: reports[0]!.reportId }))).toMatchObject({ state: 'failed', error: 'Background task could not be admitted' })
    expect(release).toHaveBeenCalledWith(reports[0]?.reportId)
    expect(await ctx.productCompliance.logout(agent, {})).toEqual({ ok: true })
  })

  it.each(['resume', 'cancel'] as const)('allows %s in the same Host after report writes recover, retaining completed products', async (action) => {
    const endpoint = await model()
    const ctx = await context(await root(), endpoint.baseUrl)
    const agent = await owner(ctx)
    const report = storedReport(agent.session.id, { products: [
      { id: 'done' as ComplianceReport['products'][number]['id'], name: '已完成', state: 'completed', coverage: [], assets: [], findings: [] },
      { id: 'pending' as ComplianceReport['products'][number]['id'], name: '待继续', state: 'queued', coverage: [], findings: [], assets: [
        { id: 'text' as ComplianceAssetId, kind: 'text', part: 'title', relativePath: '标题.txt', texts: [{ text: 'MINISO', location: 'L1' }] },
      ] },
    ] })
    await seedReports(ctx, [report])
    let failing = true
    observeReportUnit(ctx, (unit) => {
      const put = unit.putRecord.bind(unit)
      let writes = 0
      vi.spyOn(unit, 'putRecord').mockImplementation(async (...args) => {
        if (++writes > 1 && failing) throw new Error('report medium unavailable')
        await put(...args)
      })
    })
    const started = await ctx.productCompliance.resume(agent, { reportId: report.id })
    const job = await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    expect(job.status).toBe('failed')
    expect(job.detail).toContain('persistence failed')
    expect((await ctx.productCompliance.report(agent, { reportId: started.reportId })).state).toBe('interrupted')
    expect((await ctx.productCompliance.list(agent, {}))[0]?.state).toBe('interrupted')
    expect(agent.session.snapshotEvents().filter(event => event.type === 'productCompliance/report-published')).toHaveLength(2)
    failing = false
    if (action === 'resume') {
      const resumed = await ctx.productCompliance.resume(agent, { reportId: started.reportId })
      expect((await ctx.jobs.wait(JobId(resumed.jobId), 10_000, agent.id)).status).toBe('completed')
      expect(endpoint.requests).toHaveLength(1)
    } else {
      expect(await ctx.productCompliance.cancel(agent, { reportId: started.reportId })).toEqual({ cancelled: true })
      expect(endpoint.requests).toHaveLength(0)
    }
    const restored = await ctx.productCompliance.report(agent, { reportId: started.reportId })
    expect(restored.state).toBe(action === 'resume' ? 'completed' : 'cancelled')
    expect(restored.products[0]).toEqual({ ...report.products[0], retryable: false })
  })

  it('releases the reserved browser when the retained report disappears before execution', async () => {
    const path = await root()
    const ctx = await context(path, undefined, [], { browserProfileDir: join(path, 'browser') })
    const agent = await owner(ctx)
    vi.spyOn(TaobaoCollector.prototype, 'close').mockResolvedValue()
    vi.spyOn(TaobaoCollector.prototype, 'logout').mockResolvedValue()
    const release = vi.spyOn(TaobaoCollector.prototype, 'release').mockResolvedValue()
    const open = ctx.storageDomain.open.bind(ctx.storageDomain)
    vi.spyOn(ctx.storageDomain, 'open').mockImplementation(async (spec) => {
      const domain = await open(spec)
      if (spec.name === complianceDomain.name) vi.spyOn(domain.table('reports'), 'get').mockReturnValueOnce(undefined)
      return domain
    })
    const started = await ctx.productCompliance.start(agent, { source: { kind: 'links', urls: [productLink] } }, signal())
    expect((await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)).status).toBe('failed')
    expect(release).toHaveBeenCalledWith(started.reportId)
    expect(await ctx.productCompliance.logout(agent, {})).toEqual({ ok: true })
  })

  it('rejects relative browser profiles at activation', async () => {
    await expect(bootCompliance(await root(), { browserProfileDir: 'relative-profile' })).rejects.toThrow()
  })

  it('requires a live receiver and valid model credentials before admitting a job', async () => {
    const ctx = await context(await root())
    const agent = await owner(ctx)
    vi.spyOn(ctx.agents, 'get').mockReturnValueOnce(undefined)
    await expect(ctx.productCompliance.capabilities(agent, {})).rejects.toThrow('no longer active')
    for (const value of [undefined, ' ']) {
      vi.stubEnv('DSH_COMPLIANCE_TEST_KEY', value)
      await expect(ctx.productCompliance.start(agent, { source: textSource }, signal())).rejects.toThrow('credential')
    }
    expect(ctx.jobs.list(agent.id)).toEqual([])
  })

  it('normalizes unique links, accepts share links and rejects missing browser configuration or link limits', async () => {
    const ctx = await context(await root(), undefined, [], { limits: { ...Config().limits, maxProducts: 2 } })
    const agent = await owner(ctx)
    const preview = await ctx.productCompliance.prepare(agent, { source: { kind: 'links', urls: [productLink, `${productLink}&spm=tracking`] } }, signal())
    expect(preview.products).toHaveLength(1)
    expect(preview.products[0]).toMatchObject({ sourceUrl: productLink, state: 'queued' })
    const shared = await ctx.productCompliance.prepare(agent, {
      source: { kind: 'links', urls: ['【淘宝】复制 https://e.tb.cn/h.abc123，打开淘宝'] },
    }, signal())
    expect(shared.products[0]).toMatchObject({ sourceUrl: 'https://e.tb.cn/h.abc123', state: 'queued' })
    await expect(ctx.productCompliance.prepare(agent, { source: { kind: 'links', urls: [productLink, productLink, productLink] } }, signal())).rejects.toThrow('Too many')
    await expect(ctx.productCompliance.start(agent, { source: { kind: 'links', urls: [productLink] } }, signal())).rejects.toThrow('shared Taobao browser')
  })

  it('rejects an invalid link before browser, report storage or job admission', async () => {
    const ctx = await context(await root())
    const agent = await owner(ctx)
    const storage = vi.spyOn(ctx.storageDomain, 'open')
    const start = vi.spyOn(ctx.jobs, 'start')
    await expect(ctx.productCompliance.start(agent, {
      source: { kind: 'links', urls: ['https://example.com/product/123'] },
    }, signal())).rejects.toMatchObject({ code: 'product-compliance/invalid-link', details: {} })
    expect(storage).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
    expect(ctx.jobs.list(agent.id)).toEqual([])
  })

  it('checks upload receipts, section choices and input limits before preview', async () => {
    const path = await root()
    const ctx = await context(path, undefined, [], {
      limits: { ...Config().limits, maxFiles: 2, maxProducts: 1, maxTextCharacters: 20 },
    })
    const agent = await owner(ctx)
    const receiptId = 'upload-receipt' as FileUploadReceiptId
    const upload = { receiptId, relativePath: 'A/标题.txt' }
    const source = { kind: 'materials' as const, grouping: 'subfolders' as const, files: [upload] }
    await expect(ctx.productCompliance.prepare(agent, { source }, signal())).rejects.toThrow('not configured')
    await ctx.plugin(StagedUploads)
    const staged = ctx.get('fileUploads')
    if (!(staged instanceof StagedUploads)) throw new Error('Upload fixture did not mount')
    await expect(ctx.productCompliance.prepare(agent, { source }, signal())).rejects.toThrow('another Session')
    const file = await ctx.attachments.saveFile({ name: '标题.txt', data: new TextEncoder().encode('MINISO') })
    staged.resolve.mockReturnValue({ type: 'file', attachment: file })
    const preview = await ctx.productCompliance.prepare(agent, {
      source: { ...source, grouping: 'single', name: '棉帽', text: '补充文案', files: [{ ...upload, part: 'title' }] },
    }, signal())
    expect(preview.products[0]).toMatchObject({ name: '棉帽', assets: [{ part: 'title' }, { part: 'unclassified' }] })
    expect(staged.resolve).toHaveBeenCalledWith(agent, receiptId)
    await expect(ctx.productCompliance.prepare(agent, { source: { ...source, files: [upload, upload, upload] } }, signal())).rejects.toThrow('Too many uploaded')
    await expect(ctx.productCompliance.prepare(agent, { source: { ...source, files: [upload, { ...upload, relativePath: 'B/标题.txt' }] } }, signal())).rejects.toThrow('商品数量超限')
    await expect(ctx.productCompliance.prepare(agent, { source, partOverrides: [{ relativePath: 'missing.txt', part: 'title' }] }, signal())).rejects.toThrow('does not match')
    await expect(ctx.productCompliance.prepare(agent, { source: { ...source, files: [], text: '文'.repeat(21) } }, signal())).rejects.toThrow('text exceeds')
    await expect(ctx.productCompliance.prepare(agent, { source: { ...source, files: [], text: ' ' } }, signal())).rejects.toThrow('Select material')
    await expect(ctx.productCompliance.prepare(agent, { source: { ...textSource, attachmentIds: [file.attachmentId, file.attachmentId, file.attachmentId] } }, signal())).rejects.toThrow('Too many Session')
    await expect(ctx.productCompliance.prepare(agent, { source: { kind: 'drive', rootId: 'missing', relativePath: '', grouping: 'single' } }, signal())).rejects.toThrow('Unknown material')
  })

  it('preserves image attachments with and without display names', async () => {
    const endpoint = await model()
    const ctx = await context(await root(), endpoint.baseUrl)
    const agent = await owner(ctx)
    const data = await sharp({ create: { width: 32, height: 32, channels: 3, background: 'white' } }).png().toBuffer()
    const named = await ctx.attachments.saveImage({ data, mediaType: 'image/png', name: '主图.png' })
    const unnamed = { ...named }
    delete unnamed.name
    agent.session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [
      { type: 'text', text: '素材' }, { type: 'image', attachment: unnamed },
    ] }), { surfaceOp: 'append' })
    let preview = await ctx.productCompliance.prepare(agent, { source: { ...textSource, text: '', attachmentIds: [unnamed.attachmentId] } }, signal())
    expect(preview.products[0]?.assets[0]?.relativePath).toBe('1-图片.png')
    agent.session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'image', attachment: named }] }), { surfaceOp: 'append' })
    agent.session.append('assistant/message', { stream: [], turn: 1, step: 1, message: createMessage({ role: 'assistant', source: { kind: 'model', provider: 'compliance-test', model: 'fixture' }, content: [{ type: 'text', text: '已收到' }] }) }, { surfaceOp: 'append' })
    preview = await ctx.productCompliance.prepare(agent, { source: { ...textSource, text: '', attachmentIds: [named.attachmentId] } }, signal())
    expect(preview.products[0]?.assets[0]).toMatchObject({ relativePath: '1-主图.png', kind: 'image' })
    const started = await ctx.productCompliance.start(agent, { source: { ...textSource, attachmentIds: [named.attachmentId] } }, signal())
    expect((await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)).status).toBe('completed')
    expect(endpoint.requests).toHaveLength(2)
  })

  it('lists newest owned reports and filters evidence without another model request', async () => {
    const ctx = await context(await root())
    const agent = await owner(ctx)
    const foreign = await owner(ctx, 'foreign')
    const file = await ctx.attachments.saveFile({ name: 'source.bin', data: new Uint8Array([1, 2, 3]) })
    const report = storedReport(agent.session.id, { state: 'completed', products: [
      { id: 'one' as ComplianceReport['products'][number]['id'], name: '商品', state: 'completed', coverage: [], assets: [
        { id: 'asset' as ComplianceAssetId, relativePath: file.name, part: 'unclassified', kind: 'unsupported', file },
      ], findings: [
        { id: 'a', ruleId: 'other-brand', status: 'issue', summary: 'NIKE', suggestion: '删除', evidence: { quote: 'NIKE', location: 'L1' } },
        { id: 'b', ruleId: 'functional-claim', status: 'needs-evidence', summary: '抗菌', suggestion: '补证明', evidence: { quote: '抗菌', location: 'L2' } },
      ] },
      { id: 'two' as ComplianceReport['products'][number]['id'], name: '另一商品', state: 'completed', coverage: [], assets: [], findings: [] },
    ] })
    const newer = storedReport(agent.session.id, { createdAt: 2, state: 'completed' })
    await seedReports(ctx, [report, newer, storedReport(foreign.session.id)])
    expect((await ctx.productCompliance.list(agent, {})).map(item => item.reportId)).toEqual([newer.id, report.id])
    expect((await ctx.productCompliance.report(agent, { reportId: report.id, productId: report.products[0]!.id, ruleId: 'other-brand' })).products).toMatchObject([{ findings: [{ id: 'a' }] }])
    const evidence = await ctx.productCompliance.asset(agent, { reportId: report.id, assetId: 'asset' as ComplianceAssetId }, signal())
    expect(evidence.mediaType).toBe('application/octet-stream')
    expect([...evidence.data]).toEqual([1, 2, 3])
    await expect(ctx.productCompliance.asset(agent, { reportId: report.id, assetId: 'missing' as ComplianceAssetId }, signal())).rejects.toThrow('unavailable')
    await expect(ctx.productCompliance.report(agent, { reportId: randomUUID() as ComplianceReportId })).rejects.toThrow('unavailable')
    expect(await ctx.productCompliance.cancel(agent, { reportId: report.id })).toEqual({ cancelled: false })
    await expect(ctx.productCompliance.resume(agent, { reportId: report.id })).rejects.toThrow('no recoverable')
    await expect(ctx.productCompliance.takeControl(agent, { reportId: report.id })).rejects.toThrow('not waiting')
    const exported = await ctx.productCompliance.exportReport(agent, { reportId: report.id })
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(Uint8Array.from(exported.data).buffer)
    expect(workbook.worksheets.map(sheet => sheet.name)).toEqual(['商品汇总', '问题明细', '暂无法判定'])
    expect(JSON.stringify(workbook.getWorksheet('问题明细')!.getSheetValues())).toContain('NIKE')
  })

  it.each(['model', 'rules'] as const)('refuses continuation when its saved %s configuration differs', async (field) => {
    const ctx = await context(await root())
    const agent = await owner(ctx)
    const report = storedReport(agent.session.id, field === 'model' ? { model: 'old-model' } : { rulesVersion: 'old-rules' })
    await seedReports(ctx, [report])
    await expect(ctx.productCompliance.resume(agent, { reportId: report.id })).rejects.toThrow('changed')
    expect(ctx.jobs.list(agent.id)).toEqual([])
  })

  it('returns one job for simultaneous identical submissions and active continuation', async () => {
    const endpoint = await model(true)
    const ctx = await context(await root(), endpoint.baseUrl)
    const agent = await owner(ctx)
    const results = await Promise.all([1, 2].map(() => ctx.productCompliance.start(agent, { source: textSource }, signal())))
    expect(results[0]).toEqual(results[1])
    await endpoint.entered
    expect(await ctx.productCompliance.resume(agent, { reportId: results[0]!.reportId })).toEqual(results[0])
    endpoint.release()
    await ctx.jobs.wait(JobId(results[0]!.jobId), 10_000, agent.id)
    expect(endpoint.requests).toHaveLength(1)
  })

  it('keeps source exceptions safe and allows the configured source root itself', async () => {
    const path = await root()
    const ctx = await context(path, undefined, [{ id: 'p', label: 'P盘', path }])
    const agent = await owner(ctx)
    vi.spyOn(sources, 'browseComplianceSource').mockRejectedValueOnce(new Error('/private/server/path'))
    await expect(ctx.productCompliance.browse(agent, { rootId: 'p', relativePath: '' })).rejects.toThrow('reconnect')
    vi.spyOn(sources, 'snapshotComplianceSource').mockRejectedValueOnce(new ComplianceSourceError('source offline'))
    await expect(ctx.productCompliance.prepare(agent, { source: { kind: 'drive', rootId: 'p', relativePath: '', grouping: 'single' } }, signal())).rejects.toThrow('source offline')
    const file = await ctx.attachments.saveFile({ data: new TextEncoder().encode('MINISO'), name: '标题.txt' })
    vi.mocked(sources.snapshotComplianceSource).mockResolvedValueOnce([{ relativePath: '标题.txt', file }])
    expect((await ctx.productCompliance.prepare(agent, { source: { kind: 'drive', rootId: 'p', relativePath: '', grouping: 'single' } }, signal())).products[0]?.name).toBe('P盘')
  })
})

describe('shared browser guards and account states at the service', () => {
  it('serializes collection, finishes active detection, and pauses remaining products at login', async () => {
    const endpoint = await model(true)
    const path = await root()
    const ctx = await context(path, endpoint.baseUrl, [], { browserProfileDir: join(path, 'browser'), productConcurrency: 2 })
    const agent = await owner(ctx, 'serial-login-products')
    const asset: ComplianceAsset = { id: 'taobao-title' as ComplianceAssetId, relativePath: '标题.txt', part: 'title', kind: 'text',
      texts: [{ text: 'MINISO 棉帽', location: '标题.txt' }] }
    const firstEntered = Promise.withResolvers<undefined>()
    const secondEntered = Promise.withResolvers<undefined>()
    const firstGate = Promise.withResolvers<undefined>()
    let calls = 0
    let active = 0
    let maxActive = 0
    vi.spyOn(TaobaoCollector.prototype, 'collect').mockImplementation(async (_id, sourceUrl) => {
      calls += 1
      active += 1
      maxActive = Math.max(maxActive, active)
      try {
        if (calls === 1) {
          firstEntered.resolve(undefined)
          await firstGate.promise
          return { name: '已采集商品', sourceUrl, assets: [asset], coverage: [{ part: 'title', status: 'complete' }], requiresLogin: false }
        }
        if (calls === 2) {
          secondEntered.resolve(undefined)
          return { ...collected, name: '验证商品', sourceUrl }
        }
        throw new Error('Collection continued after login was requested')
      } finally {
        active -= 1
      }
    })
    vi.spyOn(TaobaoCollector.prototype, 'close').mockResolvedValue()
    vi.spyOn(TaobaoCollector.prototype, 'release').mockResolvedValue()
    const urls = ['12345', '45678', '78901'].map(id => `https://item.taobao.com/item.htm?id=${id}`)
    const started = await ctx.productCompliance.start(agent, { source: { kind: 'links', urls } }, signal())
    await firstEntered.promise
    expect(calls).toBe(1)
    firstGate.resolve(undefined)
    await endpoint.entered
    await secondEntered.promise
    expect(maxActive).toBe(1)
    endpoint.release()
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    const report = await ctx.productCompliance.report(agent, { reportId: started.reportId })
    expect(report.state).toBe('awaiting-user')
    expect(report.products.map(product => product.state)).toEqual(['completed', 'awaiting-user', 'queued'])
    expect(report.products.some(product => product.state === 'running')).toBe(false)
    expect(calls).toBe(2)
  })

  it('refuses a second batch, a continuation, sign-in and sign-out while another batch holds the Taobao browser', async () => {
    const path = await root()
    const ctx = await context(path, undefined, [], { browserProfileDir: join(path, 'browser') })
    const agent = await owner(ctx)
    const other = await owner(ctx, 'other-browser-batch')
    const waiting = storedReport(agent.session.id, { state: 'awaiting-user',
      products: (await ctx.productCompliance.prepare(agent, { source: { kind: 'links', urls: [productLink] } }, signal())).products })
    await seedReports(ctx, [waiting])
    const gate = Promise.withResolvers<TaobaoCollection>()
    vi.spyOn(TaobaoCollector.prototype, 'collect').mockReturnValue(gate.promise)
    vi.spyOn(TaobaoCollector.prototype, 'close').mockResolvedValue()
    vi.spyOn(TaobaoCollector.prototype, 'release').mockResolvedValue()
    const holder = await ctx.productCompliance.start(agent, { source: { kind: 'links', urls: [productLink] } }, signal())
    await expect(ctx.productCompliance.start(other, { source: { kind: 'links', urls: ['https://item.taobao.com/item.htm?id=45678'] } }, signal())).rejects.toThrow('Another batch')
    await expect(ctx.productCompliance.resume(agent, { reportId: waiting.id })).rejects.toThrow('Another batch')
    await expect(ctx.productCompliance.loginOpen(other, {})).rejects.toThrow('running')
    await expect(ctx.productCompliance.logout(other, {})).rejects.toThrow('Finish or cancel')
    gate.resolve(collected)
    await ctx.jobs.wait(JobId(holder.jobId), 10_000, agent.id)
  })

  it('reports each shared-browser account state and reads it only through the configured DevTools endpoint', async () => {
    const bare = await context(await root())
    const bareAgent = await owner(bare)
    expect(await bare.productCompliance.account(bareAgent, {})).toEqual({ state: 'unavailable', reason: 'not-configured' })
    const ctx = await context(await root(), undefined, [], { browserCdpUrl: 'http://127.0.0.1:9333', browserTunnelUrl: 'http://127.0.0.1:9334' })
    const agent = await owner(ctx)
    const account = vi.spyOn(TaobaoCollector.prototype, 'account')
      .mockResolvedValueOnce({ loggedIn: true, nick: '公司账号' })
      .mockResolvedValueOnce({ loggedIn: true })
      .mockResolvedValueOnce({ loggedIn: false })
      .mockRejectedValueOnce(new TaobaoCollectorError('browser-busy'))
      .mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:9333'))
    expect(await ctx.productCompliance.account(agent, {})).toEqual({ state: 'logged-in', nick: '公司账号' })
    expect(await ctx.productCompliance.account(agent, {})).toEqual({ state: 'logged-in' })
    expect(await ctx.productCompliance.account(agent, {})).toEqual({ state: 'logged-out' })
    expect(await ctx.productCompliance.account(agent, {})).toEqual({ state: 'busy' })
    expect(await ctx.productCompliance.account(agent, {})).toEqual({ state: 'unavailable', reason: 'not-running' })
    expect(account).toHaveBeenCalledTimes(5)
  })

  it('sends thinking disabled on every model call only when the deployment asks for it', async () => {
    const endpoint = await model()
    const ctx = await context(await root(), endpoint.baseUrl, [], { visionDisableThinking: true })
    const agent = await owner(ctx)
    const started = await ctx.productCompliance.start(agent, { source: textSource }, signal())
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    expect(endpoint.requests.length).toBeGreaterThan(0)
    for (const request of endpoint.requests) expect(JSON.parse(request)).toMatchObject({ thinking: { type: 'disabled' } })
  })

  it('maps login-window failures to operator messages and keeps the sign-out error when the window will not close', async () => {
    const unconfigured = await context(await root())
    await expect(unconfigured.productCompliance.loginOpen(await owner(unconfigured), {})).rejects.toThrow('Configure the shared Taobao browser')
    const path = await root()
    const ctx = await context(path, undefined, [], { browserProfileDir: join(path, 'browser'), browserExecutablePath: '/unused/test-chrome' })
    const agent = await owner(ctx)
    await expect(ctx.productCompliance.loginOpen(agent, {})).rejects.toThrow()
    vi.spyOn(TaobaoCollector.prototype, 'beginLogin').mockRejectedValueOnce(new TaobaoCollectorError('browser-unavailable'))
    await expect(ctx.productCompliance.loginOpen(agent, {})).rejects.toThrow()
    vi.spyOn(TaobaoCollector.prototype, 'beginLogin').mockRejectedValueOnce(new Error('/private/login/path'))
    await expect(ctx.productCompliance.loginOpen(agent, {})).rejects.toThrow('The login window failed')
    vi.spyOn(TaobaoCollector.prototype, 'frame').mockRejectedValueOnce(new TaobaoCollectorError('control-expired'))
    await expect(ctx.productCompliance.loginFrame(agent, { controlId: 'stale-control' as ComplianceControlId })).rejects.toThrow()
    await expect(ctx.productCompliance.loginFrame(agent, { controlId: 'stale-control' as ComplianceControlId })).rejects.toThrow()
    await expect(ctx.productCompliance.loginInput(agent, { controlId: 'stale-control' as ComplianceControlId, action: { kind: 'key', key: 'Enter' } })).rejects.toThrow()
    vi.spyOn(TaobaoCollector.prototype, 'endLogin').mockRejectedValueOnce('plain login failure')
    vi.spyOn(TaobaoCollector.prototype, 'account').mockResolvedValueOnce({ loggedIn: false })
    expect(await ctx.productCompliance.loginClose(agent, { controlId: 'stale-control' as ComplianceControlId })).toEqual({ state: 'logged-out' })
  })

  it('passes a configured start task to the shared collector before link collection', async () => {
    const ctx = await context(await root(), undefined, [], {
      browserCdpUrl: 'http://127.0.0.1:9333', browserTunnelUrl: 'http://127.0.0.1:9334',
      browserStartTask: 'dsh-test-task', browserStartTimeoutMs: 1500,
    })
    const agent = await owner(ctx, 'start-task')
    vi.spyOn(TaobaoCollector.prototype, 'collect').mockResolvedValueOnce(collected)
    vi.spyOn(TaobaoCollector.prototype, 'close').mockResolvedValue()
    vi.spyOn(TaobaoCollector.prototype, 'release').mockResolvedValue()
    const started = await ctx.productCompliance.start(agent, { source: { kind: 'links', urls: [productLink] } }, signal())
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    expect((await ctx.productCompliance.report(agent, { reportId: started.reportId })).state).toBe('awaiting-user')
  })
})

describe('operator-facing failure explanations', () => {
  it.each(['invalid-url', 'blocked-network', 'download-limit', 'browser-unavailable', 'browser-proxy', 'browser-busy', 'control-expired', 'invalid-input', 'browser-operation', 'collector-closed', 'timeout'] as const)('explains a %s collector failure in Chinese', (code) => {
    expect(complianceFailureReason(new TaobaoCollectorError(code))).toMatch(/[一-龥]/u)
  })

  it('explains source and unexpected failures without repeating raw text', () => {
    expect(complianceFailureReason(new ComplianceSourceError('/private/source'))).toContain('共享盘')
    expect(complianceFailureReason(new Error('/private/leak'))).not.toContain('/private')
  })

  it.each(['invalid-url', 'preview-login', 'preview-missing', 'browser-operation', 'download-limit', 'blocked-network', 'timeout'] as const)('explains a %s Pinduoduo preview failure in Chinese', (code) => {
    expect(complianceFailureReason(new PinduoduoCollectorError(code))).toMatch(/[一-龥]/u)
  })
})

describe('Pinduoduo goods_detail routing', () => {
  const canonical = 'https://mms.pinduoduo.com/goods/goods_detail?goods_id=1021551655728'

  it('canonicalizes a merchant link beside a Taobao link and rejects a buyer link', async () => {
    const ctx = await context(await root())
    const agent = await owner(ctx)
    const preview = await ctx.productCompliance.prepare(agent, { source: { kind: 'links', urls: [
      'https://item.taobao.com/item.htm?id=12345&spm=1',
      '详情 https://mms.pinduoduo.com/goods/goods_edit?id=1021551655728&page_num=12，',
    ] } }, signal())
    expect(preview.products.map(product => product.sourceUrl)).toEqual(['https://item.taobao.com/item.htm?id=12345', canonical])
    await expect(ctx.productCompliance.prepare(agent, { source: { kind: 'links', urls: [
      'https://mobile.yangkeduo.com/goods.html?goods_id=1021551655728',
    ] } }, signal())).rejects.toMatchObject({ code: 'product-compliance/invalid-link' })
  })

  it('reports a missing preview without claiming that its images were checked', async () => {
    const path = await root()
    const ctx = await context(path, undefined, [], { browserProfileDir: join(path, 'browser') })
    const agent = await owner(ctx, 'pdd-preview-missing')
    vi.spyOn(TaobaoCollector.prototype, 'close').mockResolvedValue()
    vi.spyOn(TaobaoCollector.prototype, 'release').mockResolvedValue()
    vi.spyOn(PinduoduoCollector.prototype, 'collect').mockRejectedValue(new PinduoduoCollectorError('preview-missing'))
    const started = await ctx.productCompliance.start(agent, { source: { kind: 'links', urls: [canonical] } }, signal())
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    const report = await ctx.productCompliance.report(agent, { reportId: started.reportId })
    expect(report.products[0]).toMatchObject({ state: 'failed', assets: [] })
    expect(report.products[0]?.error).toContain('没有找到商品详情右侧的手机预览')
  })

  it('collects a merchant goods_detail link from the preview path and does not collect it as Taobao', async () => {
    const path = await root()
    const ctx = await context(path, undefined, [], { browserProfileDir: join(path, 'browser') })
    const agent = await owner(ctx, 'pdd-preview-route')
    vi.spyOn(TaobaoCollector.prototype, 'close').mockResolvedValue()
    vi.spyOn(TaobaoCollector.prototype, 'release').mockResolvedValue()
    const taobao = vi.spyOn(TaobaoCollector.prototype, 'collect')
    const collect = vi.spyOn(PinduoduoCollector.prototype, 'collect').mockResolvedValue({
      name: '棉帽', sourceUrl: canonical, assets: [], coverage: [], requiresLogin: false,
    })
    const started = await ctx.productCompliance.start(agent, {
      source: { kind: 'links', urls: ['https://mms.pinduoduo.com/goods/goods_detail?id=1021551655728&page_num=12'] },
    }, signal())
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    expect(collect).toHaveBeenCalledTimes(1)
    expect(collect.mock.calls[0]?.[1]).toBe(canonical)
    expect(taobao).not.toHaveBeenCalled()
    const report = await ctx.productCompliance.report(agent, { reportId: started.reportId })
    expect(report.products[0]).toMatchObject({ name: '棉帽', sourceUrl: canonical })
    expect(JSON.stringify(report)).not.toContain('左侧')
  })
})

describe('inspection browser ownership at the service', () => {
  it('keeps login controls transient and resumes the same waiting report', async () => {
    const endpoint = await model()
    const path = await root()
    const ctx = await context(path, endpoint.baseUrl, [], { browserProfileDir: join(path, 'browser'), browserExecutablePath: '/unused/test-chrome' })
    const agent = await owner(ctx)
    const other = await owner(ctx, 'other-browser-owner')
    const collect = vi.spyOn(TaobaoCollector.prototype, 'collect').mockResolvedValue(collected)
    const release = vi.spyOn(TaobaoCollector.prototype, 'release').mockResolvedValue()
    vi.spyOn(TaobaoCollector.prototype, 'close').mockResolvedValue()
    const logout = vi.spyOn(TaobaoCollector.prototype, 'logout').mockResolvedValue()
    const controlId = 'test-control' as ComplianceControlId
    vi.spyOn(TaobaoCollector.prototype, 'takeControl').mockResolvedValue({ controlId })
    vi.spyOn(TaobaoCollector.prototype, 'frame').mockResolvedValue({ data: new Uint8Array([9, 8, 7]), width: 1280, height: 800, hostname: 'login.taobao.com' })
    const input = vi.spyOn(TaobaoCollector.prototype, 'input').mockResolvedValue()
    const released = vi.spyOn(TaobaoCollector.prototype, 'releaseControl').mockResolvedValue()
    const account = vi.spyOn(TaobaoCollector.prototype, 'account').mockResolvedValue({ loggedIn: true, nick: '公司账号' })
    const beginLogin = vi.spyOn(TaobaoCollector.prototype, 'beginLogin').mockResolvedValue({ controlId })
    const endLogin = vi.spyOn(TaobaoCollector.prototype, 'endLogin').mockResolvedValue()
    const waitingOther = storedReport(agent.session.id, { state: 'awaiting-user', products: (await ctx.productCompliance.prepare(agent, { source: { kind: 'links', urls: [productLink] } }, signal())).products })
    await seedReports(ctx, [waitingOther])
    const started = await ctx.productCompliance.start(agent, { source: { kind: 'links', urls: [productLink] } }, signal())
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    expect((await ctx.productCompliance.report(agent, { reportId: started.reportId })).state).toBe('awaiting-user')
    // A paused batch releases the browser so the login window belongs to no report.
    expect(release).toHaveBeenCalledWith(started.reportId)
    expect(await ctx.productCompliance.account(agent, {})).toEqual({ state: 'logged-in', nick: '公司账号' })
    const login = await ctx.productCompliance.loginOpen(agent, {})
    expect(login).toEqual({ controlId })
    expect((await ctx.productCompliance.loginFrame(agent, login)).hostname).toBe('login.taobao.com')
    const action = { kind: 'text' as const, text: 'fixture-login-secret' }
    expect(await ctx.productCompliance.loginInput(agent, { ...login, action })).toEqual({ ok: true })
    expect(input).toHaveBeenCalledWith(TAOBAO_LOGIN_OWNER, controlId, action)
    expect(await ctx.productCompliance.loginClose(agent, login)).toEqual({ state: 'logged-in', nick: '公司账号' })
    expect(beginLogin).toHaveBeenCalledOnce()
    expect(endLogin).toHaveBeenCalledWith(controlId)
    const events = JSON.stringify(agent.session.snapshotEvents())
    expect(events).not.toContain('fixture-login-secret')
    expect(events).not.toContain('login.taobao.com')
    expect(events).not.toContain('test-control')
    const lease = { reportId: started.reportId, controlId }
    await expect(ctx.productCompliance.takeControl(other, { reportId: started.reportId })).rejects.toThrow('unavailable')
    expect(await ctx.productCompliance.takeControl(agent, { reportId: started.reportId })).toEqual({ controlId })
    expect((await ctx.productCompliance.browserFrame(agent, lease)).hostname).toBe('login.taobao.com')
    expect(await ctx.productCompliance.browserInput(agent, { ...lease, action })).toEqual({ ok: true })
    expect(await ctx.productCompliance.releaseControl(agent, lease)).toEqual({ ok: true })
    expect(released).toHaveBeenCalledWith(started.reportId, controlId)
    collect.mockResolvedValue({ ...collected, requiresLogin: false })
    const resumed = await ctx.productCompliance.resume(agent, { reportId: started.reportId })
    expect(resumed.reportId).toBe(started.reportId)
    await ctx.jobs.wait(JobId(resumed.jobId), 10_000, agent.id)
    expect(release).toHaveBeenCalledWith(started.reportId)
    expect(await ctx.productCompliance.logout(agent, {})).toEqual({ ok: true })
    expect(logout).toHaveBeenCalledOnce()
    expect(account).toHaveBeenCalled()
    expect(await ctx.productCompliance.cancel(agent, { reportId: waitingOther.id })).toEqual({ cancelled: true })
    expect((await ctx.productCompliance.report(agent, { reportId: waitingOther.id })).state).toBe('cancelled')
  })

  it('replaces prior collection failure state on retry and clears it while awaiting login', async () => {
    const path = await root()
    const ctx = await context(path, undefined, [], { browserProfileDir: join(path, 'browser') })
    const agent = await owner(ctx)
    const collect = vi.spyOn(TaobaoCollector.prototype, 'collect').mockRejectedValue(new TaobaoCollectorError('browser-operation'))
    vi.spyOn(TaobaoCollector.prototype, 'close').mockResolvedValue()
    vi.spyOn(TaobaoCollector.prototype, 'release').mockResolvedValue()

    const started = await ctx.productCompliance.start(agent, { source: { kind: 'links', urls: [productLink] } }, signal())
    await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const current = await ctx.productCompliance.report(agent, { reportId: started.reportId })
      expect(current.products[0]?.state).toBe('failed')
      expect(current.products[0]?.error).toBe(complianceFailureReason(new TaobaoCollectorError('browser-operation')))
      const resumed = await ctx.productCompliance.resume(agent, { reportId: started.reportId })
      await ctx.jobs.wait(JobId(resumed.jobId), 10_000, agent.id)
    }

    const failed = await ctx.productCompliance.report(agent, { reportId: started.reportId })
    const failedProduct = failed.products[0]
    expect(failedProduct?.state).toBe('failed')
    expect(failedProduct?.error).toBe(complianceFailureReason(new TaobaoCollectorError('browser-operation')))
    expect(failedProduct?.findings).toEqual([])

    collect.mockResolvedValue({ ...collected, requiresLogin: true })
    const waiting = await ctx.productCompliance.resume(agent, { reportId: started.reportId })
    await ctx.jobs.wait(JobId(waiting.jobId), 10_000, agent.id)
    const awaitingUser = await ctx.productCompliance.report(agent, { reportId: started.reportId })
    expect(awaitingUser.state).toBe('awaiting-user')
    expect(awaitingUser.products[0]).not.toHaveProperty('error')
    expect(awaitingUser.products[0]?.findings.some(finding => finding.ruleId === 'coverage' && finding.status === 'unchecked')).toBe(false)
  })

  it('admits only one of two distinct simultaneous browser batches', async () => {
    const path = await root()
    const ctx = await context(path, undefined, [], { browserProfileDir: join(path, 'browser') })
    const agent = await owner(ctx)
    vi.spyOn(TaobaoCollector.prototype, 'collect').mockResolvedValue(collected)
    vi.spyOn(TaobaoCollector.prototype, 'close').mockResolvedValue()
    vi.spyOn(TaobaoCollector.prototype, 'release').mockResolvedValue()
    const results = await Promise.allSettled(['12345', '45678'].map(id => ctx.productCompliance.start(agent, { source: { kind: 'links', urls: [`https://item.taobao.com/item.htm?id=${id}`] } }, signal())))
    expect(results.filter(item => item.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter(item => item.status === 'rejected')).toHaveLength(1)
    const success = results.find(item => item.status === 'fulfilled')
    if (success?.status !== 'fulfilled') throw new Error('Missing admitted browser batch')
    await ctx.jobs.wait(JobId(success.value.jobId), 10_000, agent.id)
    await ctx.productCompliance.cancel(agent, { reportId: success.value.reportId })
  })

  it.each([
    { error: new ComplianceSourceError('Source incomplete'), expected: '素材读取失败，请检查共享盘连接后重试' },
    { error: new Error('https://login.taobao.com/private/path?cookie=fixture-secret'), expected: '检测出错，请重试；多次失败请联系管理员' },
    { error: new TaobaoCollectorError('browser-unavailable'), expected: '检测浏览器暂时无法连接，请联系管理员' },
    { error: new TaobaoCollectorError('browser-operation'), expected: '没能打开商品页面，请重试' },
  ])('retains safe localized unchecked evidence when collection fails ($expected)', async ({ error, expected }) => {
    const path = await root()
    const ctx = await context(path, undefined, [], { browserProfileDir: join(path, 'browser') })
    const agent = await owner(ctx)
    vi.spyOn(TaobaoCollector.prototype, 'collect').mockRejectedValue(error)
    vi.spyOn(TaobaoCollector.prototype, 'close').mockResolvedValue()
    vi.spyOn(TaobaoCollector.prototype, 'release').mockResolvedValue()
    const started = await ctx.productCompliance.start(agent, { source: { kind: 'links', urls: [productLink] } }, signal())
    expect((await ctx.jobs.wait(JobId(started.jobId), 10_000, agent.id)).status).toBe('failed')
    const report = await ctx.productCompliance.report(agent, { reportId: started.reportId })
    expect(report.products[0]?.state).toBe('failed')
    expect(report.products[0]?.findings).toEqual([])
    expect(JSON.stringify(report)).not.toContain('/private/login/path')
    expect(JSON.stringify(report)).not.toContain('fixture-secret')
    expect(report.products[0]?.error).toBe(expected)
  })
})
