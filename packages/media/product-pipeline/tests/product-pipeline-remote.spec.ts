import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { remoteMethods } from '@deepseek-ai/dsh-typert-protocol'
import ProductPipeline, { type Config } from '../src/index.ts'
import { ProductFolderGate } from '../src/scheduler.ts'

/** The Session members this suite drives: its identity and the job events it appends. */
interface SessionStandIn {
  readonly id: SessionId
  append(type: string, data: object): void
}

class AttachmentStub extends Service {
  constructor(ctx: Context) {
    super(ctx, 'attachments')
  }
}

class ImageGenerationStub extends Service {
  constructor(ctx: Context) {
    super(ctx, 'imageGeneration')
  }
}

class SessionRegistryStub extends Service {
  private readonly sessions = new Map<string, SessionStandIn>()

  constructor(ctx: Context) {
    super(ctx, 'sessions')
  }

  get(id: string): SessionStandIn | undefined {
    return this.sessions.get(id)
  }

  add(session: SessionStandIn): void {
    this.sessions.set(session.id, session)
  }
}

interface CommandDefinition {
  readonly name: string
  readonly handler: (input: { agent: { session: SessionStandIn }; rawInput: string }) => { kind: 'success' | 'error'; text: string }
}

class CommandsStub extends Service {
  definition: CommandDefinition | undefined

  constructor(ctx: Context) {
    super(ctx, 'commands')
  }

  register(definition: CommandDefinition): () => void {
    this.definition = definition
    return () => {
      this.definition = undefined
    }
  }
}

/**
 * Load one `Service` stub as a plugin and return the instance it provided, so a
 * test reads its own recording members instead of looking the name up again.
 */
async function mountService<S>(ctx: Context, Ctor: new (ctx: Context) => S): Promise<S> {
  let service: S | undefined
  await ctx.plugin((inner: Context) => {
    service = new Ctor(inner)
  })
  if (service === undefined) throw new Error(`expected the ${Ctor.name} stub to mount`)
  return service
}

async function mount(config: Config, options: { commands?: boolean } = {}): Promise<{
  ctx: Context
  fiber: Awaited<ReturnType<Context['plugin']>>
  sessions: SessionRegistryStub
  commands?: CommandsStub
}> {
  const ctx = new Context()
  await ctx.plugin(AttachmentStub)
  await ctx.plugin(ImageGenerationStub)
  const sessions = await mountService(ctx, SessionRegistryStub)
  let commands: CommandsStub | undefined
  if (options.commands) {
    commands = await mountService(ctx, CommandsStub)
  }
  const fiber = await ctx.plugin(ProductPipeline, config)
  return commands === undefined ? { ctx, fiber, sessions } : { ctx, fiber, sessions, commands }
}

function session(id = 'session-1'): { value: SessionStandIn; append: ReturnType<typeof vi.fn> } {
  const append = vi.fn()
  return { value: { id: SessionId(id), append }, append }
}

function result() {
  return {
    relativePath: 'sku-1',
    workflowId: 'hat-62604171-v1',
    stagingRoot: '/tmp/staging',
    publishedRoot: '/tmp/detail/sku-1',
    warnings: [],
    mains: [],
    failedMain: [],
    skus: [],
    slots: [],
    failedSlots: [{ slot: 'detail-1', reason: 'vendor rejected' }],
    failedBranches: [],
  }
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
    expect(remoteMethods(mounted.ctx.productPipeline).map(method => method.method)).toEqual(['capabilities', 'commitUpload', 'discardUpload', 'templateUsage', 'parameterHistory', 'saveParameters', 'start', 'cancel', 'listCandidates', 'listTemplates'])
  })

  it('returns a tagged invalid request before it admits a background job', async () => {
    const mounted = await mount({})
    fiber = mounted.fiber
    const current = session()
    mounted.sessions.add(current.value)

    const started = mounted.ctx.productPipeline.start({
      sessionId: current.value.id,
      relativePath: 'sku-1',
      workflowId: 'hat-62604171-v1',
    })

    expect(started).toEqual({ ok: false, error: { code: 'invalid-request', message: expect.stringContaining('sourceRoot') as string } })
    expect(current.append).not.toHaveBeenCalled()
  })

  it('rejects disabled paid ranges and conflicting retries before admission', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    const mounted = await mount({ sourceRoot, detailRoot, paidSlotsEnabled: false })
    fiber = mounted.fiber
    const current = session()
    mounted.sessions.add(current.value)
    for (const selection of [{ range: 'images' }, { range: 'all' }, { range: 'main-sku', onlySlots: ['01'] }] as const) {
      const result = mounted.ctx.productPipeline.start({
        sessionId: current.value.id, relativePath: 'sku-1', workflowId: 'hat-heart-u-v1', ...selection,
      })
      expect(result).toMatchObject({ ok: false, error: { code: 'invalid-request' } })
    }
    const catalog = await mounted.ctx.productPipeline.listTemplates({})
    const listed = catalog.ok ? catalog.value.templates.map(template => template.workflowId) : []
    expect(listed).toContain('hat-heart-u-v2')
    expect(listed).not.toContain('hat-62604171-v1')
  })

  it('returns a job id before the background run settles and records terminal summary', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    const mounted = await mount({ sourceRoot, detailRoot })
    fiber = mounted.fiber
    const current = session()
    mounted.sessions.add(current.value)
    let resolveRun!: (value: ReturnType<typeof result>) => void
    vi.spyOn(mounted.ctx.productPipeline, 'run').mockImplementation(async () => await new Promise((resolve) => {
      resolveRun = resolve
    }))

    const started = mounted.ctx.productPipeline.start({
      sessionId: current.value.id,
      relativePath: 'sku-1',
      workflowId: 'hat-62604171-v1',
    })

    expect(started.ok).toBe(true)
    if (!started.ok) throw new Error('expected product-pipeline start success')
    expect(current.append).toHaveBeenLastCalledWith('productPipeline/job-start', expect.objectContaining({
      jobId: started.value.jobId,
      relativePath: 'sku-1',
      workflowId: 'hat-62604171-v1',
    }))

    resolveRun(result())
    await vi.waitFor(() => { expect(current.append).toHaveBeenCalledTimes(2) })
    expect(current.append).toHaveBeenLastCalledWith('productPipeline/job-end', expect.objectContaining({
      jobId: started.value.jobId,
      status: 'succeeded',
      publishedRoot: '/tmp/detail/sku-1',
      failedSlotCount: 1,
    }))
  })

  it('aborts a live job only for its owning Session', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    const mounted = await mount({ sourceRoot, detailRoot })
    fiber = mounted.fiber
    const current = session()
    mounted.sessions.add(current.value)
    let signal: AbortSignal | undefined
    let rejectRun!: (reason: Error) => void
    vi.spyOn(mounted.ctx.productPipeline, 'run').mockImplementation(async request => await new Promise((_, reject) => {
      signal = request.signal
      rejectRun = reject
    }))

    const started = mounted.ctx.productPipeline.start({
      sessionId: current.value.id,
      relativePath: 'sku-1',
      workflowId: 'hat-62604171-v1',
    })
    if (!started.ok) throw new Error('expected product-pipeline start success')
    const jobId = started.value.jobId

    expect(mounted.ctx.productPipeline.cancel({ sessionId: 'other-session' as SessionId, jobId }))
      .toEqual({ ok: false, error: { code: 'session-not-found', sessionId: 'other-session' as SessionId } })
    expect(mounted.ctx.productPipeline.cancel({ sessionId: current.value.id, jobId }))
      .toEqual({ ok: true, value: { cancelled: true } })
    expect(signal?.aborted).toBe(true)

    rejectRun(new Error('aborted'))
    await vi.waitFor(() => { expect(current.append).toHaveBeenCalledTimes(2) })
    expect(current.append).toHaveBeenLastCalledWith('productPipeline/job-end', expect.objectContaining({
      status: 'cancelled',
    }))
  })

  it('shares slash-command startup, defaults the omitted template, and rejects extra arguments', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    const mounted = await mount({ sourceRoot, detailRoot }, { commands: true })
    fiber = mounted.fiber
    const current = session()
    mounted.sessions.add(current.value)

    expect(mounted.commands?.definition?.handler({ agent: { session: current.value }, rawInput: 'sku-1' }))
      .toEqual({ kind: 'success', text: '商品套图已开始生成；完成后可在聊天记录中打开输出文件夹。' })
    expect(current.append).toHaveBeenCalledWith('productPipeline/job-start', expect.objectContaining({
      relativePath: 'sku-1', workflowId: 'hat-62604171-v2',
    }))
    expect(mounted.commands?.definition?.handler({ agent: { session: current.value }, rawInput: 'sku-1 hat-62604171-v1 extra' }))
      .toEqual({ kind: 'error', text: '用法：/product-set <relativePath> [workflowId]；省略模板时默认使用帽子模板' })
  })

  it('aborts and waits for live jobs when the service unloads', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    const mounted = await mount({ sourceRoot, detailRoot })
    fiber = mounted.fiber
    const current = session()
    mounted.sessions.add(current.value)
    let signal: AbortSignal | undefined
    vi.spyOn(mounted.ctx.productPipeline, 'run').mockImplementation(async request => await new Promise((_, reject) => {
      signal = request.signal
      request.signal?.addEventListener('abort', () => { reject(new Error('disposed')) }, { once: true })
    }))

    const started = mounted.ctx.productPipeline.start({
      sessionId: current.value.id,
      relativePath: 'sku-1',
      workflowId: 'hat-62604171-v1',
    })
    expect(started.ok).toBe(true)

    await fiber.dispose()
    fiber = undefined
    expect(signal?.aborted).toBe(true)
    expect(current.append).toHaveBeenLastCalledWith('productPipeline/job-end', expect.objectContaining({
      status: 'cancelled',
    }))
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
    const mounted = await mount({ sourceRoot, detailRoot, browseFolders: [...browseFolders], outputFolderLayout: 'flat', testMode: true })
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
      sourceRoot, detailRoot, browseFolders: ['品牌A/待制作'], outputFolderLayout: 'flat', testMode: true,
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
    await expect(mounted.ctx.productPipeline.listCandidates({ browseFolder: browseFolders[1] })).resolves.toMatchObject({
      ok: false, error: { code: 'invalid-request' },
    })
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
    const mounted = await mount({ sourceRoot, detailRoot: join(sourceRoot, 'detail') })
    ctx = mounted.ctx
    const current = session()
    mounted.sessions.add(current.value)
    const run = vi.spyOn(mounted.ctx.productPipeline, 'run').mockResolvedValue(result())
    const parameters = { code: '123', brand: '', name: '', material: '棉', size: '' }
    const started = mounted.ctx.productPipeline.start({ sessionId: current.value.id, relativePath: 'sku-1', workflowId: 'hat-heart-u-v2', parameters })
    expect(started.ok).toBe(true)
    parameters.material = '羊毛'
    expect(current.append).toHaveBeenCalledWith('productPipeline/job-start', expect.objectContaining({ parameters: { code: '123', brand: '', name: '', material: '棉', size: '' } }))
    await Promise.resolve()
    expect(current.append).toHaveBeenCalledWith('productPipeline/job-end', expect.objectContaining({ parameters: { code: '123', brand: '', name: '', material: '棉', size: '' } }))
    run.mockRestore()
  } finally {
    await ctx?.fiber.dispose()
    rmSync(sourceRoot, { recursive: true, force: true })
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
    expect(driveOnly.ctx.productPipeline.capabilities({})).toEqual({ upload: null, downloadRoute: 'api/product-pipeline/download' })
    expect(driveOnly.ctx.productPipeline.delivery).toBe('path')
    await driveOnly.fiber.dispose()

    const mounted = await uploadHost()
    expect(mounted.ctx.productPipeline.capabilities({})).toEqual({
      upload: { folder: UPLOAD_FOLDER, route: 'api/product-pipeline/upload', maxFileBytes: 52_428_800, maxFiles: 3 },
      downloadRoute: 'api/product-pipeline/download',
    })
    expect(mounted.ctx.productPipeline.delivery).toBe('download')
    expect(mounted.ctx.productPipeline.downloadHref(`${UPLOAD_FOLDER}/p1`))
      .toBe(`api/product-pipeline/download?${new URLSearchParams({ relativePath: `${UPLOAD_FOLDER}/p1` }).toString()}`)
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
    let release!: () => void
    Reflect.set(mounted.ctx.productPipeline, 'runFolders', async () => {
      await new Promise<void>((resolve) => { release = resolve })
    })
    const running = mounted.ctx.productPipeline.run({ relativePath: `${UPLOAD_FOLDER}/p1`, workflowId: 'hat-62604171-v2' })
    await expect(mounted.ctx.productPipeline.commitUpload({ code: 'p1', uploadId: UPLOAD_ID }))
      .resolves.toMatchObject({ ok: false, error: { message: expect.stringContaining('generating') as string } })
    release()
    await running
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
