import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context, Service } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { JobId } from '@deepseek-ai/dsh-jobs'
import { DomainError } from '@deepseek-ai/dsh-storage-domain'
import { afterEach, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import * as watermark from '../src/ai-watermark.ts'
import ProductPipeline, { type Config } from '../src/index.ts'
import { ProductFontError } from '../src/product-font.ts'
import { computeTemplateManifest, loadProductTemplate, type ProductTemplate } from '../src/template.ts'
import { bootProductJobs, bootProductStorage } from './fixtures/storage-composition.ts'
import { productJobRecordSchema } from '../src/product-jobs.ts'
import { ProductPipelineStateFailure } from '../src/job-state-error.ts'
import { productTemplateReviewDomain } from '../src/template-review.ts'
import { PRODUCT_TEMPLATE_PREVIEW_PATH } from '../src/template-preview.ts'

// Each private Session root has one writer; the native lease implementation has its own tests.
vi.mock('@deepseek-ai/node-addon-system/flock', () => ({ tryLockExclusive: async () => {} }))

const roots: string[] = []
const contexts: Context[] = []
const workflowId = 'fairwhale-hat-review-v1'
const templateReview = { workflowId, campaignId: 'fairwhale-hat', paidLimit: 18, priorPaidSubmissions: 4 }

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-template-review-host-'))
  roots.push(root)
  const config: Config = { sourceRoot: join(root, 'source'), detailRoot: join(root, 'detail'), templatesDir: join(root, 'templates'),
    templateReview, anglePrototypeEnabled: false, angleVisionEnabled: false }
  await mkdir(join(root, 'source', 'sku-1', '原图'), { recursive: true })
  // The published page has to hold the minimum 「AI 生成」 mark (14 px type, 8 px margin).
  const pageWidth = 200
  const pageHeight = 160
  const source = await sharp({ create: { width: pageWidth, height: pageHeight, channels: 4, background: '#808080' } }).png().toBuffer()
  const mask = await sharp(Buffer.from(`<svg width="${pageWidth}" height="${pageHeight}"><rect x="40" y="30" width="80" height="100" fill="white"/></svg>`)).png().toBuffer()
  const folder = join(root, 'templates', workflowId)
  await mkdir(folder, { recursive: true })
  for (const name of ['source-01.png', 'master-01.png']) await writeFile(join(folder, name), source)
  await writeFile(join(folder, 'mask-01.png'), mask)
  await writeFile(join(folder, 'overlay-01.png'), await sharp(source).composite([{ input: mask, blend: 'dest-out' }]).png().toBuffer())
  await writeFile(join(folder, 'preview.jpg'), await sharp(source).jpeg().toBuffer())
  const base = await loadProductTemplate(fileURLToPath(new URL('../templates/hat-closeup-ulzzang-v1', import.meta.url)))
  if (base.detail === undefined) throw new Error('fixture template needs a detail design')
  const { approvedModel: _model, approvedPromptHashes: _prompts, brandMark: _brand, ...unsigned } = base
  const { careAsset: _care, careHeight: _height, ...detail } = base.detail
  const template: ProductTemplate = { ...unsigned, version: workflowId, supportedRanges: ['images'], fixedSlots: {},
    modelSlots: { '01': { framing: '正面商品', master: { asset: 'master-01.png', role: 'pose' },
      photo: { left: 0, top: 0, width: pageWidth, height: pageHeight, background: '#808080', overlay: 'overlay-01.png' } } },
    detail: { ...detail, listed: false, release: 'beta', outputFormat: 'png', preview: 'preview.jpg',
      slots: [['01', pageWidth, pageHeight, 'model']], frame: { margin: 0, background: '#808080' } } }
  await writeFile(join(folder, 'template.json'), JSON.stringify(template) + '\n')
  await writeFile(join(folder, 'manifest.json'), JSON.stringify(await computeTemplateManifest(folder)) + '\n')
  return { root, config, folder }
}

async function boot(root: string, config: Config, jobs = false): Promise<Context> {
  const ctx = jobs ? await bootProductJobs(root, config) : await bootProductStorage(root, config)
  contexts.push(ctx)
  return ctx
}

it('requires explicit private absolute roots, an unmanaged candidate and a valid historical budget', async () => {
  const f = await fixture()
  const packaged = fileURLToPath(new URL('../templates', import.meta.url))
  const invalid: Config[] = [
    Object.assign({}, f.config, { sourceRoot: 'relative' }), Object.assign({}, f.config, { detailRoot: 'relative' }),
    Object.assign({}, f.config, { templatesDir: packaged }), Object.assign({}, f.config, { testMode: true }),
    Object.assign({}, f.config, { templateReview: { ...templateReview, workflowId: 'managed-1111' } }),
    Object.assign({}, f.config, { templateReview: { ...templateReview, priorPaidSubmissions: 19 } }),
  ]
  for (const config of invalid) {
    const ctx = new Context()
    contexts.push(ctx)
    expect(() => new ProductPipeline(ctx, config)).toThrow('templateReview')
  }
})

it('exposes only the explicitly selected unsigned beta candidate through the normal template catalog', async () => {
  const f = await fixture()
  const ctx = await boot(f.root, f.config)
  const catalog = await ctx.productPipeline.listTemplates({})
  expect(catalog.ok, JSON.stringify(catalog)).toBe(true)
  if (!catalog.ok) throw new Error('expected private review catalog')
  expect(catalog.value.templates).toHaveLength(1)
  expect(catalog.value.templates[0]).toMatchObject({ workflowId, release: 'beta', supportedRanges: ['images'], paidCount: 1 })
  expect(catalog.value.templates[0]?.preview).toMatch(/^api\/product-pipeline\/template-preview\?/u)
})

it('restores concurrent old preview URLs after a Host restart with one catalog validation', async () => {
  const f = await fixture()
  const first = await boot(f.root, f.config)
  const catalog = await first.productPipeline.listTemplates({})
  if (!catalog.ok) throw new Error('expected private review catalog')
  const url = catalog.value.templates[0]?.preview
  if (url === undefined) throw new Error('expected preview URL')
  const routes = new Map<string, (request: Request) => Promise<Response>>()
  class ConnectionStub extends Service {
    constructor(ctx: Context) { super(ctx, 'connection') }
    readonly fetch = {
      register: (route: { path: string; fetch: (request: Request) => Promise<Response> }): (() => Promise<void>) => {
        routes.set(route.path, route.fetch)
        return async () => { routes.delete(route.path) }
      },
    }
  }
  const restarted = await boot(f.root, f.config)
  await restarted.plugin(ConnectionStub)
  const list = vi.spyOn(restarted.productPipeline, 'listTemplates')
  const route = routes.get(PRODUCT_TEMPLATE_PREVIEW_PATH)
  if (route === undefined) throw new Error('expected registered preview route')
  const responses = await Promise.all(Array.from({ length: 3 }, () => route(new Request(new URL(url, 'http://localhost')))))
  expect(responses.map(response => response.status)).toEqual([200, 200, 200])
  expect(list).toHaveBeenCalledTimes(1)

  const broken = await boot(f.root, f.config)
  await broken.plugin(ConnectionStub)
  const retryList = vi.spyOn(broken.productPipeline, 'listTemplates')
  const brokenRoute = routes.get(PRODUCT_TEMPLATE_PREVIEW_PATH)
  if (brokenRoute === undefined) throw new Error('expected registered preview route')
  const previewFile = join(f.folder, 'preview.jpg')
  const original = await readFile(previewFile)
  await writeFile(previewFile, 'corrupt')
  expect((await brokenRoute(new Request(new URL(url, 'http://localhost')))).status).toBe(503)
  await writeFile(previewFile, original)
  expect((await brokenRoute(new Request(new URL(url, 'http://localhost')))).status).toBe(200)
  expect(retryList).toHaveBeenCalledTimes(2)
})

it('refuses a direct private review run before source preparation or paid admission', async () => {
  const f = await fixture()
  const external = vi.fn(() => { throw new Error('no external request should be made') })
  vi.stubGlobal('fetch', external)
  const ctx = await boot(f.root, f.config)
  await expect(ctx.productPipeline.run({ relativePath: 'sku-1', workflowId, range: 'images' })).rejects.toThrow('durable start')
  expect(external).not.toHaveBeenCalled()
  expect(ctx.storageDomain.get('product_template_review')).toBeUndefined()
})

it('rejects non-images private review starts before creating durable jobs', async () => {
  const f = await fixture()
  const ctx = await boot(f.root, f.config, true)
  const owner = (await ctx.agents.create({ sessionId: SessionId('private-review-owner'), agentOptions: { provider: 'product-test', model: 'idle' } })).agent
  for (const range of ['main', 'sku', 'main-sku', 'all', undefined] as const) {
    const result = await ctx.productPipeline.start({ sessionId: owner.id, relativePath: 'sku-1', workflowId,
      ...(range === undefined ? {} : { range }) })
    expect(result).toMatchObject({ ok: false, error: { code: 'invalid-request', message: 'product-pipeline: private template review requires range images' } })
  }
  expect(ctx.jobs.list(owner.id)).toEqual([])
  expect(ctx.storageDomain.get('product_template_review')).toBeUndefined()
})

async function mockPipeline(f: Awaited<ReturnType<typeof fixture>>) {
  const originalPath = join(f.root, 'source', 'sku-1', '原图', 'hat.png')
  const original = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#ffffff' } })
    .composite([{ input: await sharp({ create: { width: 40, height: 40, channels: 3, background: '#203050' } }).png().toBuffer(), left: 20, top: 20 }])
    .png().toBuffer()
  await writeFile(originalPath, original)
  const matte = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#000000' } })
    .composite([{ input: await sharp({ create: { width: 40, height: 40, channels: 3, background: '#ffffff' } }).png().toBuffer(), left: 20, top: 20 }])
    .png().toBuffer()
  const generated = await sharp({ create: { width: 32, height: 48, channels: 3, background: '#203050' } }).png().toBuffer()
  const submissions: unknown[] = []
  vi.stubEnv('DSH_TEST_REVIEW_GATEWAY_TOKEN', 'fixture-token')
  vi.stubEnv('DSH_TEST_CLOUD_IMAGE_API_KEY', 'fixture-key')
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url.startsWith('https://gateway.example/files/raw')) return Response.json({ file_id: 'input-1' })
    if (url === 'https://gateway.example/jobs' && init?.method === 'POST') return Response.json({ id: 'cutout-1' })
    if (url === 'https://gateway.example/jobs/cutout-1') return Response.json({ status: 'succeeded', artifacts: [{ path: 'mask.png' }] })
    if (url === 'https://gateway.example/jobs/cutout-1/artifacts/mask.png') return new Response(matte, { headers: { 'content-type': 'image/png' } })
    if (url === 'https://image.example/v1/api/generate') {
      const body: unknown = JSON.parse(typeof init?.body === 'string' ? init.body : '{}')
      submissions.push(body)
      return Response.json({ id: 'review-task-1' })
    }
    if (url.startsWith('https://image.example/v1/api/result')) return Response.json({ status: 'succeeded', url: 'https://image.example/output.png' })
    if (url === 'https://image.example/output.png') return new Response(generated, { headers: { 'content-type': 'image/png' } })
    throw new Error('unexpected external request: ' + url)
  }))
  return { originalPath, original, submissions, config: Object.assign({}, f.config, { comfyUrl: 'https://comfy.example',
    gatewayUrl: 'https://gateway.example', gatewayTokenEnv: 'DSH_TEST_REVIEW_GATEWAY_TOKEN' }) }
}

it('uses normal durable start, external adapters and real PNG composition without private draft APIs', async () => {
  const f = await fixture()
  const { originalPath, original, submissions, config } = await mockPipeline(f)
  const ctx = await boot(f.root, config, true)
  const owner = (await ctx.agents.create({ sessionId: SessionId('private-review-owner'), agentOptions: { provider: 'product-test', model: 'idle' } })).agent
  const started = await ctx.productPipeline.start({ sessionId: owner.id, relativePath: 'sku-1', workflowId, range: 'images' })
  expect(started.ok, JSON.stringify(started)).toBe(true)
  if (!started.ok) throw new Error('expected review job admission')
  const settled = await ctx.jobs.wait(JobId(started.value.jobId), 10_000, owner.id)
  expect(settled.status, JSON.stringify(settled)).toBe('completed')
  expect(submissions).toHaveLength(1)
  expect(submissions[0]).toMatchObject({ model: 'gpt-image-2', replyType: 'async' })
  const file = join(f.root, 'detail', 'sku-1', 'images', 'sku-1_01.png')
  expect(await sharp(file).metadata()).toMatchObject({ format: 'png', width: 200, height: 160 })
  expect(await readFile(originalPath)).toEqual(original)
  const ledger = ctx.storageDomain.get('product_template_review')
  if (ledger === undefined) throw new Error('expected durable private review ledger')
  expect(JSON.stringify([...ledger.table('campaigns').entries()])).toContain('generated')
  const repeated = await ctx.productPipeline.start({ sessionId: owner.id, relativePath: 'sku-1', workflowId, range: 'images' })
  if (!repeated.ok) throw new Error('expected repeated review admission: ' + JSON.stringify(repeated))
  expect((await ctx.jobs.wait(JobId(repeated.value.jobId), 10_000, owner.id)).status).toBe('completed')
  expect(submissions).toHaveLength(1)
})

it('does not publish a review page when its watermark fails, and a missing font fails the branch', async () => {
  const f = await fixture()
  const { config } = await mockPipeline(f)
  const ctx = await boot(f.root, config, true)
  const owner = (await ctx.agents.create({ sessionId: SessionId('private-review-owner'), agentOptions: { provider: 'product-test', model: 'idle' } })).agent
  const page = join(f.root, 'detail', 'sku-1', 'images', 'sku-1_01.png')
  const spy = vi.spyOn(watermark, 'applyAiWatermark')
  try {
    spy.mockRejectedValue(new Error('render exploded'))
    const rendered = await ctx.productPipeline.start({ sessionId: owner.id, relativePath: 'sku-1', workflowId, range: 'images' })
    expect(rendered.ok, JSON.stringify(rendered)).toBe(true)
    if (!rendered.ok) throw new Error('expected review admission')
    expect((await ctx.jobs.wait(JobId(rendered.value.jobId), 10_000, owner.id)).status).toBe('failed')
    await expect(readFile(page)).rejects.toMatchObject({ code: 'ENOENT' })
    spy.mockRejectedValue(new ProductFontError('face missing'))
    const font = await ctx.productPipeline.start({ sessionId: owner.id, relativePath: 'sku-1', workflowId, range: 'images' })
    expect(font.ok, JSON.stringify(font)).toBe(true)
    if (!font.ok) throw new Error('expected review admission')
    const settled = await ctx.jobs.wait(JobId(font.value.jobId), 10_000, owner.id)
    expect(settled.status).toBe('failed')
    await expect(readFile(page)).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    spy.mockRestore()
  }
})

it('retains the same first and restored review job across domain-open failures until storage is repaired', async () => {
  const f = await fixture()
  const { originalPath, original, submissions, config } = await mockPipeline(f)
  const ctx = await boot(f.root, config, true)
  const owner = (await ctx.agents.create({ sessionId: SessionId('review-storage-owner'), agentOptions: { provider: 'product-test', model: 'idle' } })).agent
  const storageError = new DomainError('invalid-record', 'review campaign storage unavailable')
  // Fail the review domain specifically, independent of the job store and migration marker open order.
  const openDomain = ctx.storageDomain.open.bind(ctx.storageDomain)
  const open = vi.spyOn(ctx.storageDomain, 'open').mockImplementation(async (spec) => {
    if (spec === productTemplateReviewDomain) throw storageError
    return openDomain(spec)
  })
  const started = await ctx.productPipeline.start({ sessionId: owner.id, relativePath: 'sku-1', workflowId, range: 'images' })
  if (!started.ok) throw new Error('expected durable review admission: ' + JSON.stringify(started))
  const id = JobId(started.value.jobId)
  const failure = await ctx.jobs.wait(id, 10_000, owner.id).catch((error: unknown) => error)
  expect(failure).toBeInstanceOf(ProductPipelineStateFailure)
  if (!(failure instanceof ProductPipelineStateFailure) || !(failure.cause instanceof ProductPipelineStateFailure)) {
    throw new Error('expected review initialization failure inside the retained job failure')
  }
  expect(failure.cause.cause).toBe(storageError)
  expect(open).toHaveBeenCalledWith(productTemplateReviewDomain)
  const retained = productJobRecordSchema.parse(ctx.storageDomain.get('product_jobs')?.table('jobs').get(id))
  expect(retained).toMatchObject({ status: 'running', ready: true, published: [] })
  expect((await stat(retained.stagingRoot)).isDirectory()).toBe(true)
  expect(owner.session.snapshotEvents().filter(event => event.type === 'productPipeline/job-settled')).toEqual([])
  expect(submissions).toEqual([])
  open.mockRestore()
  await ctx.fiber.dispose()

  const reviewFile = join(f.root, 'storage', 'product_template_review.json')
  await writeFile(reviewFile, JSON.stringify({ unit: { name: 'product_template_review', version: 1 }, global: null,
    tables: { campaigns: { corrupt: null } } }) + '\n')
  const broken = await boot(f.root, config, true)
  await vi.waitFor(() => { expect(broken.jobs.list(owner.id).map(job => job.id)).toContain(id) })
  await expect(broken.jobs.wait(id, 10_000, owner.id)).rejects.toBeInstanceOf(ProductPipelineStateFailure)
  const resumed = productJobRecordSchema.parse(broken.storageDomain.get('product_jobs')?.table('jobs').get(id))
  expect(resumed).toMatchObject({ id, status: 'running', ready: true, published: [], stagingRoot: retained.stagingRoot })
  expect((await stat(resumed.stagingRoot)).isDirectory()).toBe(true)
  expect(broken.jobs.get(id, owner.id).progress).toContain('恢复同一任务')
  expect(submissions).toEqual([])
  await broken.fiber.dispose()

  await rm(reviewFile)
  const repaired = await boot(f.root, config, true)
  await repaired.agents.resume({ resumeSessionId: owner.id, agentOptions: { provider: 'product-test', model: 'idle' } })
  await vi.waitFor(() => { expect(repaired.jobs.list(owner.id).map(job => job.id)).toContain(id) })
  expect((await repaired.jobs.wait(id, 10_000, owner.id)).status).toBe('completed')
  expect(repaired.jobs.list(owner.id).map(job => job.id)).toEqual([id])
  expect(submissions).toHaveLength(1)
  expect(await sharp(join(f.root, 'detail', 'sku-1', 'images', 'sku-1_01.png')).metadata()).toMatchObject({ format: 'png', width: 200, height: 160 })
  expect(await readFile(originalPath)).toEqual(original)
  await expect(stat(retained.stagingRoot)).rejects.toMatchObject({ code: 'ENOENT' })
})
