/** Opt-in acceptance of the MINISO folder through real storage, jobs, and Qianwen vision. */
import { createHash, randomUUID } from 'node:crypto'
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { JobId } from '@deepseek-ai/dsh-jobs'
import { SessionId } from '@deepseek-ai/dsh-session'
import { describe, expect, it } from 'vitest'
import { Config } from '../src/config.ts'
import { uncheckedMaterialCount, uncheckedSectionCount } from '../src/coverage.ts'
import { readMasterWorkbook } from '../src/master-workbook.ts'
import { bootCompliance } from './fixtures/composition.ts'

const folder = process.env['PRODUCT_COMPLIANCE_ACCEPTANCE_FOLDER']
const workbook = process.env['PRODUCT_COMPLIANCE_ACCEPTANCE_WORKBOOK']
const artifacts = process.env['PRODUCT_COMPLIANCE_ACCEPTANCE_ARTIFACTS']
const keyEnvironment = 'PRODUCT_COMPLIANCE_ACCEPTANCE_KEY'
const enabled = Boolean(folder && workbook && artifacts && process.env[keyEnvironment])
const baseUrl = process.env['PRODUCT_COMPLIANCE_ACCEPTANCE_BASE_URL'] ?? 'https://maas.qianwenaiapi.com/compatible-mode/v1'
const model = process.env['PRODUCT_COMPLIANCE_ACCEPTANCE_MODEL'] ?? 'qwen3.8-max'
const productName = 'MINISO-62609132'
const composition = '83.4%聚酯纤维5.5%锦纶4.7%腈纶4.1%绵羊毛2.3%氨纶'
const logo = fileURLToPath(new URL('./fixtures/logo/reference.png', import.meta.url))
const jobTimeout = 18 * 60_000

async function imagePaths(root: string, prefix = ''): Promise<string[]> {
  const output: string[] = []
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = posix.join(prefix, entry.name)
    if (entry.isSymbolicLink()) throw new Error(`Acceptance material must be an original file: ${path}`)
    if (entry.isDirectory()) output.push(...await imagePaths(root, path))
    else if (entry.isFile() && /\.(?:jpe?g|png|webp)$/iu.test(entry.name)) output.push(path)
  }
  return output.sort()
}

async function json(path: string, value: unknown): Promise<void> {
  await writeFile(path, JSON.stringify(value, null, 2) + '\n')
}

describe('real product-folder acceptance', { concurrent: false }, () => {
  it.skipIf(!enabled).each([
    { name: '18-fresh-1', count: 18 },
    { name: '18-fresh-2', count: 18 },
    { name: '25-main-750', count: 25 },
    { name: '32-full', count: 32 },
  ])('$name inspects selected originals with a fresh recognition cache',
    // Each product can require image recognition, detail classification, and separate Logo reviews.
    { timeout: 20 * 60_000, retry: 0 }, async (sample) => {
      if (!folder || !workbook || !artifacts) throw new Error('Acceptance paths are required')
      for (const path of [folder, workbook, artifacts]) {
        if (!isAbsolute(path)) throw new Error('Acceptance paths must be absolute')
      }
      await mkdir(artifacts, { recursive: true })
      const evidence = await mkdtemp(join(artifacts, `${sample.name}-`))
      const runtime = await mkdtemp(join(tmpdir(), 'dsh-compliance-real-'))
      const controller = new AbortController()
      let ctx: Context | undefined
      const startedAt = Date.now()
      try {
        const all = await imagePaths(folder)
        expect(all).toHaveLength(32)
        const selected = sample.count === 32 ? all : all.filter(path =>
          !path.startsWith('主图/800/') && (sample.count === 25 || !path.startsWith('主图/750/')))
        expect(selected).toHaveLength(sample.count)
        const sourceRoot = join(runtime, 'selected')
        const input = join(sourceRoot, productName)
        const manifest: Array<{ path: string; bytes: number; sha256: string }> = []
        for (const path of selected) {
          const target = join(input, path)
          await mkdir(dirname(target), { recursive: true })
          const original = join(folder, path)
          await copyFile(original, target)
          const bytes = await readFile(target)
          manifest.push({ path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })
        }
        const reference = await readMasterWorkbook(workbook, '2026秋冬款', Config().masterWorkbookLimits, controller.signal)
        const row = reference.rows.find(item => item.code === '62609132')
        expect(row).toMatchObject({ name: '斑点小狗针织帽', composition, size: '55-60', approval: 'checked' })
        await json(join(evidence, 'input.json'), {
          sample: sample.name, model, baseUrl, sourceFolder: folder, workbook, startedAt,
          files: manifest, workbookRow: row, workbookRows: reference.rows.length,
          workbookSha256: createHash('sha256').update(await readFile(workbook)).digest('hex'),
          logoSha256: createHash('sha256').update(await readFile(logo)).digest('hex'),
        })
        ctx = await bootCompliance(runtime, {
          roots: [{ id: 'acceptance', label: 'Acceptance materials', path: sourceRoot }],
          masterWorkbookPath: workbook, masterSheetName: '2026秋冬款', masterSizeDefaultUnit: 'cm',
          logoReferences: [{ id: 'approved-shopping-bag', path: logo }],
          visionBaseUrl: baseUrl, visionModel: model, visionApiKeyEnv: keyEnvironment,
          visionDisableThinking: true, imageConcurrency: 4, productConcurrency: 1,
        })
        const agent = (await ctx.agents.create({
          sessionId: SessionId(`acceptance-${sample.name}-${randomUUID()}`),
          meta: { cwd: folder },
          agentOptions: { provider: 'compliance-test', model: 'fixture' },
        })).agent
        const started = await ctx.productCompliance.start(agent, {
          source: { kind: 'drive', rootId: 'acceptance', relativePath: productName, grouping: 'single' },
          userText: `Inspect the selected ${sample.count} original images for ${productName}.`,
        }, controller.signal)
        const deadline = Date.now() + jobTimeout
        let job = ctx.jobs.get(JobId(started.jobId), agent.id)
        while ((job.status === 'running' || job.status === 'stopping') && Date.now() < deadline) {
          job = await ctx.jobs.wait(JobId(started.jobId), Math.max(1, Math.min(60_000, deadline - Date.now())), agent.id, controller.signal)
          await json(join(evidence, 'progress.json'), { elapsedMs: Date.now() - startedAt, job })
          await json(join(evidence, 'report.json'), await ctx.productCompliance.report(agent, { reportId: started.reportId }))
          await ctx.sessions.flush(agent.session)
        }
        const timedOut = job.status === 'running' || job.status === 'stopping'
        if (timedOut) {
          await ctx.productCompliance.cancel(agent, { reportId: started.reportId })
          job = await ctx.jobs.wait(JobId(started.jobId), 60_000, agent.id)
        }
        const report = await ctx.productCompliance.report(agent, { reportId: started.reportId })
        await ctx.sessions.flush(agent.session)
        await json(join(evidence, 'report.json'), report)
        await json(join(evidence, 'outcome.json'), { timedOut, job, elapsedMs: Date.now() - startedAt })
        const exported = await ctx.productCompliance.exportReport(agent, { reportId: report.id })
        await writeFile(join(evidence, 'report.xlsx'), exported.data)
        expect(timedOut).toBe(false)
        expect(job.status).toBe('completed')
        expect(report.state).toBe('completed')
        expect(report.products).toHaveLength(1)
        const product = report.products[0]!
        expect(product.state).toBe('completed')
        expect(product.assets).toHaveLength(sample.count)
        expect(product.assets.filter(asset => asset.part === 'sku')).toHaveLength(6)
        expect(product.assets.filter(asset => asset.part === 'main')).toHaveLength(sample.count - 18)
        expect(product.assets.filter(asset => asset.part === 'detail')).toHaveLength(12)
        expect(product.coverage).toEqual([
          ...(sample.count > 18 ? [{ part: 'main', status: 'complete' }] : []),
          { part: 'sku', status: 'complete' }, { part: 'detail', status: 'complete' },
        ])
        expect(uncheckedSectionCount(product)).toBe(0)
        expect(uncheckedMaterialCount(product)).toBe(0)
        expect(product.masterRecord).toMatchObject({ code: '62609132', composition, size: '55-60', sizeDefaultUnit: 'cm' })
        expect(product.findings.filter(finding => ['master-composition', 'master-size'].includes(finding.ruleId))).toEqual([])
        expect(product.findings.filter(finding => finding.ruleId === 'source-coverage' && /未完整取得/u.test(finding.summary))).toEqual([])
        if (sample.count === 25) {
          const reviewed = new Set(product.assets.filter(asset => [
            '主图/750/1440 1 拷贝 5.jpg', '主图/750/1440 1 拷贝.jpg',
          ].includes(asset.relativePath)).map(asset => asset.id))
          expect(reviewed.size).toBe(2)
          expect(product.findings.filter(finding => finding.status === 'unchecked' && finding.evidence.assetId !== undefined
            && reviewed.has(finding.evidence.assetId))).toEqual([])
        }
        const skuIds = new Set(product.assets.filter(asset => asset.part === 'sku').map(asset => asset.id))
        expect(product.findings.filter(finding => finding.ruleId === 'logo-presence-position'
          && finding.evidence.assetId !== undefined && skuIds.has(finding.evidence.assetId))).toEqual([])
        const observations = (product.recognition ?? []).flatMap(result => result.observations)
          .filter(item => item.scope === 'product').map(item => item.description).join('\n').replace(/\s/gu, '')
        for (const token of ['83.4%', '聚酯纤维', '5.5%', '锦纶', '4.7%', '腈纶', '4.1%', '绵羊毛', '2.3%', '氨纶']) {
          expect(observations).toContain(token)
        }
        const events = agent.session.snapshotEvents()
        expect(events.filter(event => event.type === 'productCompliance/model-input').length).toBeGreaterThan(0)
        expect(events.filter(event => event.type === 'productCompliance/model-output').length).toBeGreaterThan(0)
      } finally {
        controller.abort()
        try { await ctx?.fiber.dispose() }
        finally {
          try { await cp(runtime, join(evidence, 'runtime'), { recursive: true }) }
          finally { await rm(runtime, { recursive: true, force: true }) }
        }
      }
    })
})
