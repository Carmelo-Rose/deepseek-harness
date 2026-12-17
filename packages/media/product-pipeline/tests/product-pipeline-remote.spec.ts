import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Session } from '@deepseek-ai/dsh-session'
import { remoteMethods } from '@deepseek-ai/dsh-typert-protocol'
import ProductPipeline, { type Config } from '../src/index.ts'
import { ProductFolderGate } from '../src/scheduler.ts'
import { PRODUCT_ORIGINAL_PREVIEW_PATH } from '../src/original-preview.ts'
import { bootProductJobs } from './fixtures/storage-composition.ts'
import { JobId } from '@deepseek-ai/dsh-jobs'
import sharp from 'sharp'
import { productJobRecordSchema } from '../src/product-jobs.ts'

// The private Session root has one writer; flock behavior is covered by its own lease tests.
vi.mock('@deepseek-ai/node-addon-system/flock', () => ({ tryLockExclusive: async () => {} }))

const runtimeRoots: string[] = []
const runtimeContexts: Context[] = []
afterEach(async () => {
  await Promise.all(runtimeContexts.splice(0).map(ctx => ctx.fiber.dispose()))
  for (const root of runtimeRoots.splice(0)) rmSync(root, { recursive: true, force: true })
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

async function mount(config: Config): Promise<{
  ctx: Context
  fiber: Awaited<ReturnType<Context['plugin']>>
  runtimeRoot: string
}> {
  const runtimeRoot = mkdtempSync(join(tmpdir(), 'dsh-product-remote-runtime-'))
  runtimeRoots.push(runtimeRoot)
  const ctx = await bootProductJobs(runtimeRoot, Object.assign({ sourceRoot: '' }, config))
  runtimeContexts.push(ctx)
  return { ctx, fiber: ctx.fiber, runtimeRoot }
}

async function session(ctx: Context, id = 'session-1') {
  const handle = await ctx.agents.create({ sessionId: SessionId(id), agentOptions: { provider: 'product-test', model: 'idle' } })
  return { value: handle.agent.session, append: vi.spyOn(handle.agent.session, 'append') }
}

function settledEvents(session: Session) {
  return session.snapshotEvents().filter(event => event.type === 'productPipeline/job-settled')
}

async function blockedCloud(sourceRoot: string, relativePath = 'sku-1') {
  const originals = join(sourceRoot, relativePath, '原图')
  mkdirSync(originals, { recursive: true })
  await sharp({ create: { width: 120, height: 80, channels: 3, background: '#253350' } }).png().toFile(join(originals, 'rear.png'))
  const native = await sharp({ create: { width: 1254, height: 1254, channels: 3, background: '#ffffff' } }).png().toBuffer()
  const release = Promise.withResolvers<undefined>()
  const polling = Promise.withResolvers<undefined>()
  let signal: AbortSignal | null | undefined
  vi.stubEnv('DEEPSEEK_API_KEY', 'test-vision-key')
  vi.stubEnv('DSH_TEST_CLOUD_IMAGE_API_KEY', 'test-image-key')
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url.endsWith('/chat/completions')) return Response.json({ choices: [{ message: {
      content: '{"kind":"full","confidence":0.95,"reason":"完整背面"}',
    } }] })
    if (url.endsWith('/v1/api/generate')) return Response.json({ id: 'cloud-task' })
    if (url.includes('/v1/api/result')) {
      signal = init?.signal
      polling.resolve(undefined)
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          const reason: unknown = signal?.reason
          reject(reason instanceof Error ? reason : new Error('aborted'))
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        if (signal?.aborted) onAbort()
        void release.promise.then(() => { signal?.removeEventListener('abort', onAbort); resolve() })
      })
      return Response.json({ status: 'succeeded', url: 'https://image.example/native.png' })
    }
    if (url.endsWith('/native.png')) return new Response(native, { headers: { 'content-type': 'image/png' } })
    throw new Error('unexpected external request: ' + url)
  })
  vi.stubGlobal('fetch', fetch)
  return { release, polling, fetch, signal: () => signal }
}

describe('productPipeline Remote', () => {
  let sourceRoot: string | undefined
  let detailRoot: string | undefined
  let fiber: Awaited<ReturnType<Context['plugin']>> | undefined

  afterEach(async () => {
    if (fiber !== undefined) await fiber.dispose()
    fiber = undefined
    if (sourceRoot !== undefined) rmSync(sourceRoot, { recursive: true, force: true })
    if (detailRoot !== undefined) rmSync(detailRoot, { recursive: true, force: true })
    sourceRoot = undefined
    detailRoot = undefined
  })

  it('exposes start and cancel through the productPipeline Typert binding', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    const mounted = await mount({ sourceRoot, detailRoot })
    fiber = mounted.fiber

    expect(mounted.ctx.productPipeline.typertRemote).toMatchObject({ serviceKey: 'productPipeline', namespace: 'productPipeline' })
    expect(remoteMethods(mounted.ctx.productPipeline).map(method => method.method)).toEqual(['capabilities',
      'commitUpload', 'discardUpload', 'templateUsage', 'colorOptions', 'parameterHistory', 'saveParameters', 'start', 'cancel',
      'listCandidates', 'listBrowseRoot', 'listTemplates'])
  })

  it('lists each original separately without sending photos to a service', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    const originals = join(sourceRoot, 'sku-1', '原图')
    mkdirSync(originals, { recursive: true })
    const bytes = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#253350' } }).png().toBuffer()
    for (const name of ['front10.png', 'front2.png', 'x_1.png']) writeFileSync(join(originals, name), bytes)
    const mounted = await mount({ sourceRoot, detailRoot })
    fiber = mounted.fiber
    const fetch = vi.fn(() => { throw new Error('unexpected remote request') })
    vi.stubGlobal('fetch', fetch)
    const options = await mounted.ctx.productPipeline.colorOptions({ relativePath: 'sku-1' })
    expect(options.colors.map(item => item.name)).toEqual(['front2', 'front10', 'x_1'])
    expect(new Set(options.colors.map(item => item.id)).size).toBe(3)
    expect(options.colors.every(item => item.thumbnail.startsWith('data:image/jpeg;base64,'))).toBe(true)
    expect(options.frames.map(item => item.stem)).toEqual(['front2', 'front10'])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('returns a tagged invalid request before it admits a background job', async () => {
    const mounted = await mount({})
    fiber = mounted.fiber
    const current = await session(mounted.ctx)

    const started = await mounted.ctx.productPipeline.start({
      sessionId: current.value.id,
      relativePath: 'sku-1',
      workflowId: 'hat-62604171-v1',
    })

    expect(started).toEqual({ ok: false, error: { code: 'invalid-request', message: expect.stringContaining('sourceRoot') as string } })
    expect(current.append).not.toHaveBeenCalled()
  })

  it('rejects an empty string onlyMain while preserving an empty array selection', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    const mounted = await mount({ sourceRoot, detailRoot, testMode: true })
    fiber = mounted.fiber
    const current = await session(mounted.ctx)

    const started = await mounted.ctx.productPipeline.start({
      sessionId: current.value.id, relativePath: 'sku-1', workflowId: 'product-main', range: 'main',
      onlyMain: '' as never,
    })

    expect(started).toEqual({ ok: false, error: { code: 'invalid-request',
      message: 'product-pipeline: onlyMain must be an array of non-empty strings when provided' } })
    expect(current.append).not.toHaveBeenCalledWith('productPipeline/job-start', expect.anything())
    expect([...(mounted.ctx.storageDomain.get('product_jobs')?.table('jobs').entries() ?? [])]).toHaveLength(0)

    const empty = await mounted.ctx.productPipeline.start({
      sessionId: current.value.id, relativePath: 'sku-1', workflowId: 'product-main', range: 'main', onlyMain: [],
    })
    expect(empty.ok).toBe(true)
    if (!empty.ok) throw new Error('expected empty array admission to succeed')
    const stored = mounted.ctx.storageDomain.get('product_jobs')?.table('jobs').get(JobId(empty.value.jobId))
    expect(productJobRecordSchema.parse(stored).request.onlyMain).toEqual([])
  })

  it('rejects disabled paid ranges and conflicting retries before admission', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    const mounted = await mount({ sourceRoot, detailRoot, paidSlotsEnabled: false })
    fiber = mounted.fiber
    const current = await session(mounted.ctx)
    for (const selection of [{ range: 'images' }, { range: 'all' }, { range: 'main-sku', onlySlots: ['01'] }] as const) {
      const result = await mounted.ctx.productPipeline.start({
        sessionId: current.value.id, relativePath: 'sku-1', workflowId: 'hat-62604171-v2', ...selection,
      })
      expect(result).toMatchObject({ ok: false, error: { code: 'invalid-request' } })
    }
    const catalog = await mounted.ctx.productPipeline.listTemplates({})
    const listed = catalog.ok ? catalog.value.templates.map(template => template.workflowId) : []
    expect(listed).toContain('hat-closeup-ulzzang-v2')
    expect(listed).not.toContain('hat-62604171-v1')
  })

  it('returns a durable job id before cloud output and records the independent terminal summary', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    const vendor = await blockedCloud(sourceRoot)
    const mounted = await mount({ sourceRoot, detailRoot })
    fiber = mounted.fiber
    const current = await session(mounted.ctx)
    const started = await mounted.ctx.productPipeline.start({ sessionId: current.value.id, relativePath: 'sku-1', workflowId: 'product-main', range: 'main' })
    expect(started.ok).toBe(true)
    if (!started.ok) throw new Error('expected start success')
    await vendor.polling.promise
    expect(started.value.jobId).toMatch(/^product-set-[0-9a-f-]{36}$/u)
    expect(mounted.ctx.jobs.get(JobId(started.value.jobId), current.value.id).status).toBe('running')
    expect(current.append).toHaveBeenCalledWith('productPipeline/job-start', expect.objectContaining({ jobId: started.value.jobId, relativePath: 'sku-1' }))
    vendor.release.resolve(undefined)
    await mounted.ctx.jobs.wait(JobId(started.value.jobId), 10_000, current.value.id)
    await vi.waitFor(() => { expect(settledEvents(current.value)).toHaveLength(1) })
    expect(settledEvents(current.value)[0]?.data).toMatchObject({ jobId: started.value.jobId, overall: 'succeeded', mainBackend: 'cloud', publishedFiles: ['主图/rear.png'] })
    expect(current.value.snapshotEvents().some(event => event.type === 'productPipeline/job-end')).toBe(false)
    expect(existsSync(join(detailRoot, 'sku-1', '主图', 'rear.png'))).toBe(true)
  })

  it('cancels a live durable job only for its owning Session', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    const vendor = await blockedCloud(sourceRoot)
    const mounted = await mount({ sourceRoot, detailRoot })
    fiber = mounted.fiber
    const current = await session(mounted.ctx)
    const started = await mounted.ctx.productPipeline.start({ sessionId: current.value.id, relativePath: 'sku-1', workflowId: 'product-main', range: 'main' })
    if (!started.ok) throw new Error('expected start success')
    await vendor.polling.promise
    const jobId = started.value.jobId
    await expect(mounted.ctx.productPipeline.cancel({ sessionId: SessionId('other-session'), jobId }))
      .resolves.toEqual({ ok: false, error: { code: 'session-not-found', sessionId: 'other-session' } })
    await expect(mounted.ctx.productPipeline.cancel({ sessionId: current.value.id, jobId }))
      .resolves.toEqual({ ok: true, value: { cancelled: true } })
    await mounted.ctx.jobs.wait(JobId(jobId), 10_000, current.value.id)
    expect(vendor.signal()?.aborted).toBe(true)
    await vi.waitFor(() => { expect(settledEvents(current.value)[0]?.data.overall).toBe('cancelled') })
  })

  it('suspends accepted work on unload and restores the same durable job without another generate', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    const vendor = await blockedCloud(sourceRoot)
    const config = { sourceRoot, detailRoot }
    const mounted = await mount(config)
    fiber = mounted.fiber
    const current = await session(mounted.ctx)
    const started = await mounted.ctx.productPipeline.start({ sessionId: current.value.id, relativePath: 'sku-1', workflowId: 'product-main', range: 'main' })
    if (!started.ok) throw new Error('expected start success')
    await vendor.polling.promise
    await fiber.dispose()
    fiber = undefined
    expect(vendor.signal()?.aborted).toBe(true)
    expect(settledEvents(current.value)).toEqual([])
    vendor.release.resolve(undefined)
    const restored = await bootProductJobs(mounted.runtimeRoot, config)
    runtimeContexts.push(restored)
    await vi.waitFor(() => { expect(restored.jobs.get(JobId(started.value.jobId), current.value.id).status).toBe('completed') })
    expect(vendor.fetch.mock.calls.filter(([input]) =>
      (input instanceof Request ? input.url : String(input)).endsWith('/v1/api/generate'))).toHaveLength(1)
    const owner = await restored.agents.resume({ resumeSessionId: current.value.id, agentOptions: { provider: 'product-test', model: 'idle' } })
    await vi.waitFor(() => { expect(settledEvents(owner.agent.session)).toHaveLength(1) })
    expect(settledEvents(owner.agent.session)[0]?.data).toMatchObject({ jobId: started.value.jobId, overall: 'succeeded' })
  })

  it('lists product candidates under sourceRoot', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    mkdirSync(join(sourceRoot, 'sku-1', '原图'), { recursive: true })
    mkdirSync(join(detailRoot, 'sku-1'), { recursive: true })
    const mounted = await mount({ sourceRoot, detailRoot })
    fiber = mounted.fiber

    await expect(mounted.ctx.productPipeline.listCandidates({})).resolves.toEqual({
      ok: true,
      value: {
        browseFolders: [],
        candidates: [{ relativePath: 'sku-1', hasPublishedOutput: true }],
      },
    })
  })

  it('lists configured folders and publishes a nested variant under one flat output name', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    mkdirSync(join(sourceRoot, '品牌A', '待制作', 'XM2606011', '普通版', '原图'), { recursive: true })
    mkdirSync(join(sourceRoot, '品牌B', '待制作', 'empty'), { recursive: true })
    const browseFolders = ['品牌A/待制作', '品牌B/待制作'] as const
    const mounted = await mount({ sourceRoot, detailRoot, browseFolders: [...browseFolders], outputFolderLayout: 'flat', flatOutputSuffix: '', testMode: true })
    fiber = mounted.fiber

    await expect(mounted.ctx.productPipeline.listCandidates({ browseFolder: browseFolders[0] })).resolves.toEqual({
      ok: true,
      value: {
        browseFolders,
        candidates: [{ relativePath: '品牌A/待制作/XM2606011/普通版', hasPublishedOutput: false }],
      },
    })
    await mounted.ctx.productPipeline.run({
      relativePath: '品牌A/待制作/XM2606011/普通版',
      workflowId: 'hat-62604171-v1',
    })
    expect(existsSync(join(detailRoot, 'XM2606011-普通版', 'TEST_RESULT.txt'))).toBe(true)
    expect(existsSync(join(detailRoot, '品牌A'))).toBe(false)
    await expect(mounted.ctx.productPipeline.listCandidates({ browseFolder: browseFolders[0] })).resolves.toMatchObject({
      ok: true,
      value: { candidates: [{ hasPublishedOutput: true }] },
    })

    mkdirSync(join(sourceRoot, '品牌B', '待制作', 'XM2606011', '普通版', '原图'), { recursive: true })
    await expect(mounted.ctx.productPipeline.run({
      relativePath: '品牌A/待制作/XM2606011/普通版',
      workflowId: 'hat-62604171-v1',
    })).rejects.toThrow('also belongs to 品牌B/待制作/XM2606011/普通版')
  })

  it('appends the default -AI suffix to the flat output name', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    mkdirSync(join(sourceRoot, '品牌A', '待制作', 'XM2606011', '普通版', '原图'), { recursive: true })
    const mounted = await mount({
      sourceRoot, detailRoot, browseFolders: ['品牌A/待制作'], outputFolderLayout: 'flat', testMode: true,
    })
    fiber = mounted.fiber

    await mounted.ctx.productPipeline.run({
      relativePath: '品牌A/待制作/XM2606011/普通版',
      workflowId: 'hat-62604171-v1',
    })
    expect(existsSync(join(detailRoot, 'XM2606011-普通版-AI', 'TEST_RESULT.txt'))).toBe(true)
    expect(existsSync(join(detailRoot, 'XM2606011-普通版'))).toBe(false)
  })

  it('lists candidates as unpublished while the flat output root does not exist yet', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    mkdirSync(join(sourceRoot, '品牌A', '待制作', 'sku-1', '原图'), { recursive: true })
    const mounted = await mount({
      sourceRoot, detailRoot, browseFolders: ['品牌A/待制作'], outputFolderLayout: 'flat',
    })
    fiber = mounted.fiber
    rmSync(detailRoot, { recursive: true })

    await expect(mounted.ctx.productPipeline.listCandidates({ browseFolder: '品牌A/待制作' })).resolves.toMatchObject({
      ok: true,
      value: { candidates: [{ hasPublishedOutput: false }] },
    })
  })

  it('serializes runs on the resolved output folder, not the spelling of the source path', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    mkdirSync(join(sourceRoot, '品牌A', '待制作', 'XM2606011', '普通版', '原图'), { recursive: true })
    const mounted = await mount({
      sourceRoot, detailRoot, browseFolders: ['品牌A/待制作'], outputFolderLayout: 'flat', flatOutputSuffix: '', testMode: true,
    })
    fiber = mounted.fiber
    const run = vi.spyOn(ProductFolderGate.prototype, 'run')
    try {
      await mounted.ctx.productPipeline.run({ relativePath: '品牌A/待制作/XM2606011/普通版', workflowId: 'hat-62604171-v1' })
      const published = resolve(detailRoot, 'XM2606011-普通版')
      expect(run.mock.calls.map(([key]) => key)).toEqual([
        process.platform === 'win32' ? published.toLowerCase() : published,
      ])
    } finally {
      run.mockRestore()
    }
  })

  it('returns navigation without accessing unavailable drives and scans only the selected business folder', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    const browseFolders = ['品牌A/待制作', '品牌B/待制作'] as const
    const mounted = await mount({ sourceRoot, detailRoot, browseFolders: [...browseFolders] })
    fiber = mounted.fiber
    rmSync(sourceRoot, { recursive: true })
    rmSync(detailRoot, { recursive: true })
    await expect(mounted.ctx.productPipeline.listCandidates({})).resolves.toEqual({
      ok: true, value: { browseFolders, candidates: [] },
    })
    await expect(mounted.ctx.productPipeline.listCandidates({ browseFolder: '../outside' })).resolves.toMatchObject({
      ok: false, error: { code: 'invalid-request' },
    })
    mkdirSync(join(sourceRoot, '品牌A', '待制作', 'sku-1', '原图'), { recursive: true })
    await expect(mounted.ctx.productPipeline.listCandidates({ browseFolder: browseFolders[0] })).resolves.toEqual({
      ok: true, value: { browseFolders, candidates: [{ relativePath: '品牌A/待制作/sku-1', hasPublishedOutput: false }] },
    })
    const unavailable = await mounted.ctx.productPipeline.listCandidates({ browseFolder: browseFolders[1] })
    expect(unavailable).toMatchObject({ ok: false, error: { code: 'root-unavailable', reason: 'missing' } })
    if (unavailable.ok) throw new Error('expected an absent business folder to be rejected')
    expect(unavailable.error.message).not.toContain(sourceRoot)
  })

  it('returns a browse-root label without reading that absolute folder', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    const browseFolders = ['IT-GZO-品牌/【IT-帽子】', '马克华菲-品牌/【原片-待制作】'] as const
    const browseRoot = 'P:\\团队空间\\包罗\\【商品套图-原图-运营】'
    const mounted = await mount({ sourceRoot, detailRoot, browseFolders: [...browseFolders], browseRoots: [browseRoot] })
    fiber = mounted.fiber

    await expect(mounted.ctx.productPipeline.listCandidates({})).resolves.toEqual({
      ok: true,
      value: {
        browseFolders,
        browseRootLabels: ['【商品套图-原图-运营】'],
        candidates: [],
      },
    })
    await expect(mounted.ctx.productPipeline.listCandidates({ browseFolder: browseRoot })).resolves.toMatchObject({
      ok: false, error: { code: 'invalid-request' },
    })
  })

  it('lists the immediate children of a browse root and of a child directory', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    const browseRoot = mkdtempSync(join(tmpdir(), 'dsh-browse-root-'))
    const browseFolders = ['IT-GZO-品牌/【IT-帽子】'] as const
    mkdirSync(join(browseRoot, 'PD62610294'))
    mkdirSync(join(browseRoot, 'PD00000000'))
    writeFileSync(join(browseRoot, 'zzz.txt'), 'note')
    writeFileSync(join(browseRoot, 'PD62610294', 'back.jpg'), 'b')
    writeFileSync(join(browseRoot, 'PD62610294', 'front.jpg'), 'a')
    const mounted = await mount({ sourceRoot, detailRoot, browseFolders: [...browseFolders], browseRoots: [browseRoot] })
    fiber = mounted.fiber
    const label = basename(browseRoot)
    try {
      await expect(mounted.ctx.productPipeline.listCandidates({})).resolves.toEqual({
        ok: true,
        value: { browseFolders, browseRootLabels: [label], candidates: [] },
      })
      await expect(mounted.ctx.productPipeline.listBrowseRoot({ label, relativePath: '' })).resolves.toEqual({
        ok: true,
        value: { entries: [
          { name: 'PD00000000', kind: 'directory' },
          { name: 'PD62610294', kind: 'directory' },
          { name: 'zzz.txt', kind: 'file' },
        ] },
      })
      await expect(mounted.ctx.productPipeline.listBrowseRoot({ label, relativePath: 'PD62610294' })).resolves.toEqual({
        ok: true,
        value: { entries: [
          { name: 'back.jpg', kind: 'file' },
          { name: 'front.jpg', kind: 'file' },
        ] },
      })
      await expect(mounted.ctx.productPipeline.listBrowseRoot({ label, relativePath: 'PD00000000' })).resolves.toEqual({
        ok: true,
        value: { entries: [] },
      })
      const escaped = await mounted.ctx.productPipeline.listBrowseRoot({ label, relativePath: 'PD62610294/../../outside' })
      expect(escaped).toMatchObject({ ok: false, error: { code: 'invalid-request' } })
      if (escaped.ok) throw new Error('expected an escaping browse path to be rejected')
      expect(escaped.error.message).not.toContain(browseRoot)
      await expect(mounted.ctx.productPipeline.listBrowseRoot({ label: 'missing-root', relativePath: '' })).resolves.toMatchObject({
        ok: false, error: { code: 'invalid-request' },
      })
    } finally {
      rmSync(browseRoot, { recursive: true, force: true })
    }
    const missing = await mounted.ctx.productPipeline.listBrowseRoot({ label, relativePath: '' })
    expect(missing).toMatchObject({ ok: false, error: { code: 'root-unavailable', reason: 'missing' } })
    if (missing.ok) throw new Error('expected a removed browse root to be rejected')
    expect(missing.error.message).not.toContain(browseRoot)
  })

  it('runs an operations product folder without an 原图 child and still requires one for a brand', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    const parent = mkdtempSync(join(tmpdir(), 'dsh-browse-parent-'))
    const operations = '【商品套图-原图-运营】'
    const browseRoot = join(parent, operations)
    const relativePath = `${operations}/PD62610294`
    mkdirSync(join(browseRoot, 'PD62610294'), { recursive: true })
    mkdirSync(join(sourceRoot, 'IT-GZO-品牌', '【IT-帽子】', 'N4K0019'), { recursive: true })
    const browseFolders = ['IT-GZO-品牌/【IT-帽子】'] as const
    const request = { relativePath, workflowId: 'hat-62604171-v1', range: 'main' as const }
    try {
      const mounted = await mount({
        sourceRoot, detailRoot, browseFolders: [...browseFolders], browseRoots: [browseRoot], testMode: true,
      })
      fiber = mounted.fiber
      await expect(mounted.ctx.productPipeline.run(request)).resolves.toMatchObject({
        publishedRoot: join(detailRoot, operations, 'PD62610294'),
      })
      expect(existsSync(join(detailRoot, operations, 'PD62610294', 'TEST_RESULT.txt'))).toBe(true)

      const flatRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-flat-'))
      runtimeRoots.push(flatRoot)
      const flat = await mount({
        sourceRoot, detailRoot: flatRoot, browseFolders: [...browseFolders], browseRoots: [browseRoot],
        outputFolderLayout: 'flat', testMode: true,
      })
      await expect(flat.ctx.productPipeline.run(request)).resolves.toMatchObject({
        publishedRoot: join(flatRoot, 'PD62610294-AI'),
      })

      const live = await mount({
        sourceRoot, detailRoot, browseFolders: [...browseFolders], browseRoots: [browseRoot],
      })
      let listed = ''
      try {
        await live.ctx.productPipeline.run(request)
      } catch (error: unknown) {
        listed = error instanceof Error ? error.message : String(error)
      }
      expect(listed).toContain('原图 has no usable JPG/JPEG/PNG files')
      expect(listed).not.toContain('原图 directory is missing')
      await expect(live.ctx.productPipeline.run({
        relativePath: 'IT-GZO-品牌/【IT-帽子】/N4K0019',
        workflowId: 'hat-62604171-v1',
        range: 'main',
      })).rejects.toThrow('原图 directory is missing')

      mkdirSync(join(detailRoot, operations, 'PD62610294'), { recursive: true })
      mkdirSync(join(browseRoot, 'EMPTY1'))
      writeFileSync(join(browseRoot, 'readme.txt'), 'note')
      writeFileSync(join(browseRoot, 'PD62610294', 'front.jpg'), 'a')
      await expect(mounted.ctx.productPipeline.listBrowseRoot({ label: operations, relativePath: '' })).resolves.toEqual({
        ok: true,
        value: { entries: [
          { name: 'EMPTY1', kind: 'directory', hasPublishedOutput: false },
          { name: 'PD62610294', kind: 'directory', hasPublishedOutput: true },
          { name: 'readme.txt', kind: 'file' },
        ] },
      })
      await expect(mounted.ctx.productPipeline.listBrowseRoot({ label: operations, relativePath: 'PD62610294' })).resolves.toEqual({
        ok: true,
        value: { entries: [{ name: 'front.jpg', kind: 'file' }] },
      })
      await expect(mounted.ctx.productPipeline.listCandidates({ browseFolder: browseFolders[0] })).resolves.toEqual({
        ok: true,
        value: {
          browseFolders,
          browseRootLabels: [operations],
          candidates: [],
        },
      })
      const flatListed = await flat.ctx.productPipeline.listBrowseRoot({ label: operations, relativePath: '' })
      expect(flatListed).toEqual({
        ok: true,
        value: { entries: [
          { name: 'EMPTY1', kind: 'directory', hasPublishedOutput: false },
          { name: 'PD62610294', kind: 'directory', hasPublishedOutput: true },
          { name: 'readme.txt', kind: 'file' },
        ] },
      })
    } finally {
      rmSync(parent, { recursive: true, force: true })
    }
  })

  it('rejects listCandidates when sourceRoot is unset', async () => {
    const mounted = await mount({})
    fiber = mounted.fiber
    await expect(mounted.ctx.productPipeline.listCandidates({})).resolves.toEqual({
      ok: false,
      error: { code: 'invalid-request', message: expect.stringContaining('sourceRoot') as string },
    })
  })
})


it('records the admitted parameter snapshot even when the caller changes its object later', async () => {
  const sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-parameter-admission-'))
  let ctx: Context | undefined
  try {
    const mounted = await mount({ sourceRoot, detailRoot: join(sourceRoot, 'detail'), testMode: true })
    ctx = mounted.ctx
    const current = await session(mounted.ctx)
    const parameters = { code: '123', brand: '', name: '', material: '棉', size: '' }
    const pending = mounted.ctx.productPipeline.start({ sessionId: current.value.id, relativePath: 'sku-1', workflowId: 'hat-closeup-ulzzang-v2', parameters })
    parameters.material = '羊毛'
    const started = await pending
    expect(started.ok).toBe(true)
    if (!started.ok) throw new Error('expected start success')
    expect(current.append).toHaveBeenCalledWith('productPipeline/job-start', expect.objectContaining({ parameters: { code: '123', brand: '', name: '', material: '棉', size: '' } }))
    await mounted.ctx.jobs.wait(JobId(started.value.jobId), 10_000, current.value.id)
    await vi.waitFor(() => { expect(settledEvents(current.value)).toHaveLength(1) })
    expect(current.value.snapshotEvents().find(event => event.type === 'productPipeline/job-start')?.data)
      .toMatchObject({ parameters: { material: '棉' } })
  } finally {
    await ctx?.fiber.dispose()
    rmSync(sourceRoot, { recursive: true, force: true })
  }
})

it('captures onlyMain before waiting behind another admission for the same owner', async () => {
  const sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-main-admission-'))
  let ctx: Context | undefined
  const release = Promise.withResolvers<undefined>()
  try {
    const mounted = await mount({ sourceRoot, detailRoot: join(sourceRoot, 'detail'), testMode: true })
    ctx = mounted.ctx
    const current = await session(ctx)
    const flush = ctx.sessions.flush.bind(ctx.sessions)
    const entered = Promise.withResolvers<undefined>()
    let holdFirst = true
    vi.spyOn(ctx.sessions, 'flush').mockImplementation(async (owner) => {
      if (holdFirst && owner.id === current.value.id) {
        holdFirst = false
        entered.resolve(undefined)
        await release.promise
      }
      return await flush(owner)
    })
    const first = ctx.productPipeline.start({ sessionId: current.value.id, relativePath: 'sku-1',
      workflowId: 'product-main', range: 'main' })
    await entered.promise
    const onlyMain = ['rear']
    const second = ctx.productPipeline.start({ sessionId: current.value.id, relativePath: 'sku-2',
      workflowId: 'product-main', range: 'main', onlyMain })
    onlyMain[0] = 'front'
    expect([...(ctx.storageDomain.get('product_jobs')?.table('jobs').entries() ?? [])]).toHaveLength(1)
    release.resolve(undefined)
    const [firstResult, secondResult] = await Promise.all([first, second])
    expect(firstResult.ok).toBe(true)
    expect(secondResult.ok).toBe(true)
    if (!secondResult.ok) throw new Error('expected second admission to succeed')
    const stored = ctx.storageDomain.get('product_jobs')?.table('jobs').get(JobId(secondResult.value.jobId))
    expect(productJobRecordSchema.parse(stored).request.onlyMain).toEqual(['rear'])
  } finally {
    release.resolve(undefined)
    await ctx?.fiber.dispose()
    rmSync(sourceRoot, { recursive: true, force: true })
    vi.restoreAllMocks()
  }
})

describe('productPipeline uploads', () => {
  const UPLOAD_ID = '0f8fad5b-d9cb-469f-a165-70867728950e'
  const UPLOAD_FOLDER = '上传/商品'
  let root: string | undefined
  let fiber: Awaited<ReturnType<Context['plugin']>> | undefined

  afterEach(async () => {
    if (fiber !== undefined) await fiber.dispose()
    fiber = undefined
    if (root !== undefined) rmSync(root, { recursive: true, force: true })
    root = undefined
  })

  async function uploadHost(): Promise<Awaited<ReturnType<typeof mount>>> {
    root = mkdtempSync(join(tmpdir(), 'dsh-product-upload-'))
    const mounted = await mount({
      sourceRoot: join(root, 'source'),
      detailRoot: join(root, 'detail'),
      browseFolders: [UPLOAD_FOLDER],
      uploadFolder: UPLOAD_FOLDER,
      outputFolderLayout: 'flat',
      maxUploadFiles: 3,
    })
    fiber = mounted.fiber
    return mounted
  }

  function stage(name: string): void {
    if (root === undefined) throw new Error('expected an upload root')
    const staging = join(root, 'source', ...UPLOAD_FOLDER.split('/'), 'p1', `.upload-${UPLOAD_ID}`)
    mkdirSync(staging, { recursive: true })
    writeFileSync(join(staging, name), 'image')
  }

  it('offers upload controls only on upload Hosts', async () => {
    root = mkdtempSync(join(tmpdir(), 'dsh-product-upload-'))
    const driveOnly = await mount({ sourceRoot: root, detailRoot: root })
    expect(driveOnly.ctx.productPipeline.capabilities({})).toEqual({ upload: null, downloadRoute: 'api/product-pipeline/download',
      originalPreviewRoute: 'api/product-pipeline/original-preview', mainBackend: 'cloud', cloudMainModel: 'gpt-image-2-vip' })
    expect(driveOnly.ctx.productPipeline.delivery).toBe('path')
    await driveOnly.fiber.dispose()

    const mounted = await uploadHost()
    expect(mounted.ctx.productPipeline.capabilities({})).toEqual({
      mainBackend: 'cloud', cloudMainModel: 'gpt-image-2-vip',
      upload: { folder: UPLOAD_FOLDER, route: 'api/product-pipeline/upload', maxFileBytes: 52_428_800, maxFiles: 3 },
      downloadRoute: 'api/product-pipeline/download',
      originalPreviewRoute: 'api/product-pipeline/original-preview',
    })
    expect(mounted.ctx.productPipeline.delivery).toBe('download')
    expect(mounted.ctx.productPipeline.downloadHref(`${UPLOAD_FOLDER}/p1`))
      .toBe(`api/product-pipeline/download?${new URLSearchParams({ relativePath: `${UPLOAD_FOLDER}/p1` }).toString()}`)
  })

  it('registers the advertised source preview on the Host connection and withdraws it on disposal', async () => {
    root = mkdtempSync(join(tmpdir(), 'dsh-product-upload-'))
    mkdirSync(join(root, '货号', '原图'), { recursive: true })
    const mounted = await mount({ sourceRoot: root })
    fiber = mounted.fiber
    const routes = new Map<string, (request: Request) => Promise<Response>>()
    class ConnectionStub extends Service {
      constructor(ctx: Context) { super(ctx, 'connection') }
      readonly fetch = {
        register(route: { path: string; fetch: (request: Request) => Promise<Response> }): () => void {
          routes.set(route.path, route.fetch)
          return () => { routes.delete(route.path) }
        },
      }
    }
    await mounted.ctx.plugin(ConnectionStub)
    const advertised = mounted.ctx.productPipeline.capabilities({}).originalPreviewRoute
    expect(advertised).toBe(PRODUCT_ORIGINAL_PREVIEW_PATH.slice(1))
    const route = routes.get(PRODUCT_ORIGINAL_PREVIEW_PATH)
    if (route === undefined) throw new Error('expected original preview route')
    const response = await route(new Request(`http://localhost/${advertised}?${new URLSearchParams({ relativePath: '货号' })}`))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ files: [], versions: {} })
    await mounted.fiber.dispose()
    expect(routes.has(PRODUCT_ORIGINAL_PREVIEW_PATH)).toBe(false)

    const unconfigured = await mount({})
    expect(unconfigured.ctx.productPipeline.capabilities({})).not.toHaveProperty('originalPreviewRoute')
    await unconfigured.ctx.plugin(ConnectionStub)
    expect(routes.has(PRODUCT_ORIGINAL_PREVIEW_PATH)).toBe(false)
  })

  it('commits a staged batch into a product the picker lists', async () => {
    const mounted = await uploadHost()
    stage('a.jpg')
    await expect(mounted.ctx.productPipeline.commitUpload({ code: 'p1', uploadId: UPLOAD_ID }))
      .resolves.toEqual({ ok: true, value: { relativePath: `${UPLOAD_FOLDER}/p1`, files: 1 } })
    await expect(mounted.ctx.productPipeline.listCandidates({ browseFolder: UPLOAD_FOLDER })).resolves.toEqual({
      ok: true,
      value: { browseFolders: [UPLOAD_FOLDER], candidates: [{ relativePath: `${UPLOAD_FOLDER}/p1`, hasPublishedOutput: false }] },
    })
    await expect(mounted.ctx.productPipeline.commitUpload({ code: '../p1', uploadId: UPLOAD_ID }))
      .resolves.toMatchObject({ ok: false, error: { code: 'invalid-request', message: expect.stringContaining('product code') as string } })
  })

  it('refuses to swap originals under a running product set', async () => {
    const mounted = await uploadHost()
    stage('a.jpg')
    if (root === undefined) throw new Error('expected upload root')
    const relativePath = `${UPLOAD_FOLDER}/p1`
    const vendor = await blockedCloud(join(root, 'source'), relativePath)
    const current = await session(mounted.ctx)
    const started = await mounted.ctx.productPipeline.start({ sessionId: current.value.id, relativePath, workflowId: 'product-main', range: 'main' })
    if (!started.ok) throw new Error(started.error.code === 'invalid-request' ? started.error.message : 'start rejected')
    await vendor.polling.promise
    await expect(mounted.ctx.productPipeline.commitUpload({ code: 'p1', uploadId: UPLOAD_ID }))
      .resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining('generating') as string } })
    vendor.release.resolve(undefined)
    await mounted.ctx.jobs.wait(JobId(started.value.jobId), 10_000, current.value.id)
    await expect(mounted.ctx.productPipeline.commitUpload({ code: 'p1', uploadId: UPLOAD_ID }))
      .resolves.toMatchObject({ ok: true })
  })

  it('rejects an upload folder outside browseFolders', async () => {
    const uploadRoot = mkdtempSync(join(tmpdir(), 'dsh-product-upload-'))
    root = uploadRoot
    expect(() => new ProductPipeline(new Context(), { sourceRoot: uploadRoot, browseFolders: ['a/b'], uploadFolder: 'c/d' }))
      .toThrow(/uploadFolder must be one of browseFolders/)
  })
})
