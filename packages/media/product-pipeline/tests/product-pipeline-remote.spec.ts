import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { Context, Service } from '@deepseek-ai/cordis'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import { remoteMethods } from '@deepseek-ai/dsh-typert-protocol'
import ProductPipeline, { type Config } from '../src/index.ts'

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
  private readonly sessions = new Map<string, Session>()

  constructor(ctx: Context) {
    super(ctx, 'sessions')
  }

  get(id: string): Session | undefined {
    return this.sessions.get(id)
  }

  add(session: Session): void {
    this.sessions.set(session.id, session)
  }
}

interface CommandDefinition {
  readonly name: string
  readonly handler: (input: { agent: { session: Session }; rawInput: string }) => { kind: 'success' | 'error'; text: string }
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

async function mount(config: Config, options: { commands?: boolean } = {}): Promise<{
  ctx: Context
  fiber: Awaited<ReturnType<Context['plugin']>>
  sessions: SessionRegistryStub
  commands?: CommandsStub
}> {
  const ctx = new Context()
  await ctx.plugin(AttachmentStub)
  await ctx.plugin(ImageGenerationStub)
  await ctx.plugin(SessionRegistryStub)
  // The kernel opens its category-verdict domain at init, so a mount needs a
  // real storage stack rather than a stub.
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root: mkdtempSync(join(tmpdir(), 'dsh-product-storage-')) })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  const sessions = ctx.get('sessions') as unknown as SessionRegistryStub
  let commands: CommandsStub | undefined
  if (options.commands) {
    await ctx.plugin(CommandsStub)
    commands = ctx.get('commands') as unknown as CommandsStub
  }
  const fiber = await ctx.plugin(ProductPipeline, config)
  return commands === undefined ? { ctx, fiber, sessions } : { ctx, fiber, sessions, commands }
}

function session(id = 'session-1'): { value: Session; append: ReturnType<typeof vi.fn> } {
  const append = vi.fn()
  return { value: { id, append } as unknown as Session, append }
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
    expect(remoteMethods(mounted.ctx.productPipeline).map(method => method.method)).toEqual(['start', 'cancel', 'listCandidates', 'listTemplates', 'resolveCategory'])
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
        sessionId: current.value.id, relativePath: 'sku-1', workflowId: 'hat-closeup-v1', ...selection,
      })
      expect(result).toMatchObject({ ok: false, error: { code: 'invalid-request' } })
    }
    const catalog = await mounted.ctx.productPipeline.listTemplates({})
    const listed = catalog.ok ? catalog.value.templates.map(template => template.workflowId) : []
    expect(listed).toContain('hat-closeup-v1')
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
      relativePath: 'sku-1', workflowId: 'hat-62604171-v1',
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
        candidates: [{ relativePath: 'sku-1', hasPublishedOutput: true }],
      },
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

  it('lists candidates without classifying any of them', async () => {
    // Opening the picker must not spend one vendor call per product folder;
    // the listing serves remembered verdicts only, and this folder has none.
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    mkdirSync(join(sourceRoot, 'sku-1', '原图'), { recursive: true })
    const fetchMock = vi.fn(async () => Response.json({ choices: [] }))
    vi.stubGlobal('fetch', fetchMock)
    const mounted = await mount({ sourceRoot, detailRoot })
    fiber = mounted.fiber

    const listed = await mounted.ctx.productPipeline.listCandidates({})
    expect(listed).toMatchObject({ ok: true })
    expect(listed.ok && listed.value.candidates[0]).not.toHaveProperty('category')
    expect(fetchMock).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('resolves a category and remembers it for the next ask', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    const originals = join(sourceRoot, 'sku-1', '原图')
    mkdirSync(originals, { recursive: true })
    writeFileSync(join(originals, 'front.jpg'), await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 10, g: 20, b: 30 } },
    }).jpeg().toBuffer())
    const fetchMock = vi.fn(async () => Response.json({
      choices: [{ message: { content: '{"category":"scarf","confidence":0.96}' } }],
    }))
    vi.stubGlobal('fetch', fetchMock)
    process.env.DSH_TEST_ARK_KEY = 'test-key'
    const mounted = await mount({
      sourceRoot,
      detailRoot,
      categoryVisionApiKeyEnv: 'DSH_TEST_ARK_KEY',
      categoryVisionBaseUrl: 'https://ark.example/v3',
    })
    fiber = mounted.fiber

    const first = await mounted.ctx.productPipeline.resolveCategory({ relativePath: 'sku-1' })
    expect(first).toMatchObject({
      ok: true,
      value: { relativePath: 'sku-1', category: 'scarf', source: 'vision' },
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // The second ask is served from the domain, and so is the listing.
    const second = await mounted.ctx.productPipeline.resolveCategory({ relativePath: 'sku-1' })
    expect(second).toMatchObject({ ok: true, value: { category: 'scarf', source: 'cache' } })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const listed = await mounted.ctx.productPipeline.listCandidates({})
    expect(listed).toMatchObject({
      ok: true,
      value: { candidates: [{ relativePath: 'sku-1', category: 'scarf' }] },
    })

    delete process.env.DSH_TEST_ARK_KEY
    vi.unstubAllGlobals()
  })

  it('buys one classification for callers racing the same folder', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    const originals = join(sourceRoot, 'sku-1', '原图')
    mkdirSync(originals, { recursive: true })
    writeFileSync(join(originals, 'front.jpg'), await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 10, g: 20, b: 30 } },
    }).jpeg().toBuffer())
    const fetchMock = vi.fn(async () => Response.json({
      choices: [{ message: { content: '{"category":"cap","confidence":0.9}' } }],
    }))
    vi.stubGlobal('fetch', fetchMock)
    process.env.DSH_TEST_ARK_KEY = 'test-key'
    const mounted = await mount({
      sourceRoot,
      detailRoot,
      categoryVisionApiKeyEnv: 'DSH_TEST_ARK_KEY',
      categoryVisionBaseUrl: 'https://ark.example/v3',
    })
    fiber = mounted.fiber

    const [left, right] = await Promise.all([
      mounted.ctx.productPipeline.resolveCategory({ relativePath: 'sku-1' }),
      mounted.ctx.productPipeline.resolveCategory({ relativePath: 'sku-1' }),
    ])
    expect(left).toMatchObject({ ok: true, value: { category: 'cap' } })
    expect(right).toMatchObject({ ok: true, value: { category: 'cap' } })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    delete process.env.DSH_TEST_ARK_KEY
    vi.unstubAllGlobals()
  })

  it('answers a folder it cannot classify without failing the request', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    mkdirSync(join(sourceRoot, 'sku-1', '原图'), { recursive: true })
    const mounted = await mount({ sourceRoot, detailRoot, categoryVisionEnabled: false })
    fiber = mounted.fiber

    const resolved = await mounted.ctx.productPipeline.resolveCategory({ relativePath: 'sku-1' })
    expect(resolved).toMatchObject({ ok: true, value: { source: 'unavailable', confidence: 0 } })
    expect(resolved.ok && resolved.value).not.toHaveProperty('category')
  })

  it('rejects a resolveCategory path that escapes sourceRoot, and an unset root', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-source-'))
    detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    const mounted = await mount({ sourceRoot, detailRoot })
    fiber = mounted.fiber

    await expect(mounted.ctx.productPipeline.resolveCategory({ relativePath: '../escape' })).resolves.toEqual({
      ok: false,
      error: { code: 'invalid-request', message: expect.stringContaining('escapes sourceRoot') as string },
    })
    await expect(mounted.ctx.productPipeline.resolveCategory({ relativePath: '  ' })).resolves.toEqual({
      ok: false,
      error: { code: 'invalid-request', message: expect.stringContaining('non-empty string') as string },
    })

    await fiber.dispose()
    const rootless = await mount({})
    fiber = rootless.fiber
    await expect(rootless.ctx.productPipeline.resolveCategory({ relativePath: 'sku-1' })).resolves.toEqual({
      ok: false,
      error: { code: 'invalid-request', message: expect.stringContaining('sourceRoot') as string },
    })
  })
})
