import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import ProductPipeline, { Config } from '../src/index.ts'
import { computeTemplateManifest } from '../src/template.ts'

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
  constructor(ctx: Context) {
    super(ctx, 'sessions')
  }
}

async function mount(config: Config = {}): Promise<{
  ctx: Context
  fiber: Awaited<ReturnType<Context['plugin']>>
}> {
  const ctx = new Context()
  await ctx.plugin(AttachmentStub)
  await ctx.plugin(ImageGenerationStub)
  await ctx.plugin(SessionRegistryStub)
  const fiber = await ctx.plugin(ProductPipeline, config)
  return { ctx, fiber }
}

describe('productPipeline Config schema', () => {
  it('applies concurrency and timeout defaults without vendor URLs', () => {
    const resolved = Config({})
    expect(resolved.comfyUrl).toBeUndefined()
    expect(resolved.gatewayUrl).toBeUndefined()
    expect(resolved.sourceRoot).toBeUndefined()
    expect(resolved.candidateScanConcurrency).toBe(8)
    expect(resolved.originalPreviewConcurrency).toBe(4)
    expect(resolved.comfyTimeoutMs).toBe(600_000)
    expect(resolved.timeoutMs).toBe(3_600_000)
    expect(resolved.activeFolders).toBe(4)
    expect(resolved.perFolderCutouts).toBe(6)
    expect(resolved.globalCutouts).toBe(12)
    expect(resolved.paidSlotConcurrency).toBe(8)
    expect(resolved.paidSlotsEnabled).toBe(true)
    expect(resolved.testMode).toBe(false)
    expect(resolved.gatewayTokenEnv).toBe('TOOLBOX_TOKEN')
    expect(resolved.workflowsDir).toContain('workflows')
    expect(resolved.templatesDir).toContain('templates')
    expect(resolved.shadowsDir).toContain('hat-ps-shadow-v2.5')
  })

  it('rejects a concurrency value above the Workbench ceiling', () => {
    expect(() => Config({ activeFolders: 5 })).toThrow()
    expect(() => Config({ perFolderCutouts: 7 })).toThrow()
    expect(() => Config({ globalCutouts: 13 })).toThrow()
    expect(() => Config({ paidSlotConcurrency: 9 })).toThrow()
    expect(() => Config({ originalPreviewConcurrency: 0 })).toThrow()
    expect(() => Config({ originalPreviewConcurrency: 9 })).toThrow()
    expect(() => Config({ candidateScanConcurrency: 0 })).toThrow()
    expect(() => Config({ candidateScanConcurrency: 33 })).toThrow()
  })

  it('rejects a non-positive timeout', () => {
    expect(() => Config({ timeoutMs: 0 })).toThrow()
    expect(() => Config({ comfyTimeoutMs: 0 })).toThrow()
  })

  it('honours an explicit paidSlotsEnabled off switch', () => {
    expect(Config({ paidSlotsEnabled: false }).paidSlotsEnabled).toBe(false)
    expect(Config({ paidSlotsEnabled: true }).paidSlotsEnabled).toBe(true)
  })
})

describe('productPipeline HMR and run validation', () => {
  let sourceRoot: string | undefined
  let fiber: Awaited<ReturnType<Context['plugin']>> | undefined

  afterEach(async () => {
    if (fiber !== undefined) await fiber.dispose()
    fiber = undefined
    if (sourceRoot !== undefined) rmSync(sourceRoot, { recursive: true, force: true })
    sourceRoot = undefined
  })

  it('loads without vendor URLs and unregisters on dispose', async () => {
    const mounted = await mount()
    fiber = mounted.fiber
    expect(mounted.ctx.get('productPipeline')).toBeInstanceOf(ProductPipeline)
    await fiber.dispose()
    fiber = undefined
    expect(mounted.ctx.get('productPipeline')).toBeUndefined()
  })

  it('rejects unsafe browse folders and flat output without a picker tree at load', async () => {
    await expect(mount({ browseFolders: ['brand/../outside'] })).rejects.toThrow('browseFolder')
    await expect(mount({ outputFolderLayout: 'flat' })).rejects.toThrow('flat output requires browseFolders')
    await expect(mount({ candidateScanConcurrency: 0 })).rejects.toThrow('candidateScanConcurrency')
  })

  it('rejects a browse root that is relative, repeats a label, or reuses a brand name', async () => {
    await expect(mount({ browseRoots: ['品牌/业务'] })).rejects.toThrow('browseRoot must be an absolute path')
    await expect(mount({
      browseRoots: ['P:\\团队空间\\包罗\\【商品套图-原图-运营】', 'D:\\其他\\【商品套图-原图-运营】'],
    })).rejects.toThrow('duplicate browseRoot label')
    await expect(mount({
      browseFolders: ['IT-GZO-品牌/【IT-帽子】'],
      browseRoots: ['P:\\团队空间\\IT-GZO-品牌'],
    })).rejects.toThrow('browseRoot label matches a browseFolder brand')
  })

  it('fails loud when sourceRoot is unconfigured', async () => {
    const mounted = await mount()
    fiber = mounted.fiber
    await expect(mounted.ctx.productPipeline.run({
      mainBackend: 'comfyui',
      relativePath: 'sku-1',
      workflowId: 'hat-62604171-v1',
    })).rejects.toThrow('sourceRoot')
  })

  it('rejects a blank relativePath and an escaped path', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-pipeline-'))
    const mounted = await mount({ sourceRoot })
    fiber = mounted.fiber
    await expect(mounted.ctx.productPipeline.run({
      mainBackend: 'comfyui',
      relativePath: '   ',
      workflowId: 'hat-62604171-v1',
    })).rejects.toThrow('relativePath')
    await expect(mounted.ctx.productPipeline.run({
      mainBackend: 'comfyui',
      relativePath: '../escape',
      workflowId: 'hat-62604171-v1',
    })).rejects.toThrow('escapes sourceRoot')
    await expect(mounted.ctx.productPipeline.run({
      mainBackend: 'comfyui',
      relativePath: sourceRoot,
      workflowId: 'hat-62604171-v1',
    })).rejects.toThrow('relative')
  })

  it('rejects an unsafe workflowId', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-pipeline-'))
    const mounted = await mount({ sourceRoot })
    fiber = mounted.fiber
    await expect(mounted.ctx.productPipeline.run({
      mainBackend: 'comfyui',
      relativePath: 'sku-1',
      workflowId: '../hat',
    })).rejects.toThrow('workflowId')
  })

  it('rejects an onlyMain stem that is a path', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-pipeline-'))
    const mounted = await mount({ sourceRoot })
    fiber = mounted.fiber
    await expect(mounted.ctx.productPipeline.run({
      mainBackend: 'comfyui',
      relativePath: 'sku-1',
      workflowId: 'hat-62604171-v1',
      onlyMain: ['../escape'],
    })).rejects.toThrow('onlyMain')
  })

  it('rejects a malformed onlySlots id before vendor HTTP', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-pipeline-'))
    const mounted = await mount({ sourceRoot })
    fiber = mounted.fiber
    await expect(mounted.ctx.productPipeline.run({
      mainBackend: 'comfyui',
      relativePath: 'sku-1',
      workflowId: 'hat-62604171-v1',
      onlySlots: ['2'],
    })).rejects.toThrow('onlySlots')
  })

  it('rejects a page the selected legacy template does not own before vendor HTTP', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-pipeline-'))
    mkdirSync(join(sourceRoot, 'sku-1', '原图'), { recursive: true })
    const mounted = await mount({ sourceRoot, detailRoot: join(sourceRoot, 'detail') })
    fiber = mounted.fiber
    await expect(mounted.ctx.productPipeline.run({
      mainBackend: 'comfyui',
      relativePath: 'sku-1',
      workflowId: 'hat-62604171-v1',
      onlySlots: ['02'],
    })).rejects.toThrow('retry contains an unsupported template page')
  })

  it('rejects a range the selected template does not serve before vendor HTTP', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-pipeline-'))
    mkdirSync(join(sourceRoot, 'sku-1', '原图'), { recursive: true })
    const templatesDir = mkdtempSync(join(tmpdir(), 'dsh-product-templates-'))
    const bundle = join(templatesDir, 'scarf-v1')
    cpSync(new URL('../templates/hat-closeup-ulzzang-v1', import.meta.url), bundle, { recursive: true })
    const authored = JSON.parse(readFileSync(join(bundle, 'template.json'), 'utf8')) as Record<string, unknown>
    authored.version = 'scarf-v1'
    authored.supportedRanges = ['images']
    writeFileSync(join(bundle, 'template.json'), `${JSON.stringify(authored, null, 2)}\n`)
    writeFileSync(join(bundle, 'manifest.json'), `${JSON.stringify(await computeTemplateManifest(bundle), null, 2)}\n`)
    const mounted = await mount({ sourceRoot, detailRoot: join(sourceRoot, 'detail'), templatesDir })
    fiber = mounted.fiber

    await expect(mounted.ctx.productPipeline.run({
      mainBackend: 'comfyui',
      range: 'all',
      relativePath: 'sku-1',
      workflowId: 'scarf-v1',
    })).rejects.toThrow('does not serve range all')
    await expect(mounted.ctx.productPipeline.run({
      mainBackend: 'comfyui',
      relativePath: 'sku-1',
      workflowId: 'scarf-v1',
    })).rejects.toThrow('requires an explicit range')

    rmSync(templatesDir, { recursive: true, force: true })
  })

  it('writes a successful local marker in test mode without originals or vendor URLs', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-pipeline-test-'))
    const detailRoot = join(sourceRoot, 'detail')
    const mounted = await mount({ sourceRoot, detailRoot, testMode: true })
    fiber = mounted.fiber
    await expect(mounted.ctx.productPipeline.run({
      mainBackend: 'comfyui',
      relativePath: 'sku-test',
      workflowId: 'hat-62604171-v1',
    })).resolves.toMatchObject({
      publishedRoot: join(detailRoot, 'sku-test'),
      failedBranches: [],
    })
    expect(readFileSync(join(detailRoot, 'sku-test', 'TEST_RESULT.txt'), 'utf8'))
      .toContain('真实抠图、ComfyUI 与付费图片生成均未调用。')
  })

  it('fails loud when 原图 is missing', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-pipeline-'))
    mkdirSync(join(sourceRoot, 'sku-1'))
    const detailRoot = mkdtempSync(join(tmpdir(), 'dsh-product-detail-'))
    const mounted = await mount({ sourceRoot, detailRoot })
    fiber = mounted.fiber
    await expect(mounted.ctx.productPipeline.run({
      mainBackend: 'comfyui',
      relativePath: 'sku-1',
      workflowId: 'hat-62604171-v1',
    })).rejects.toThrow('原图')
    rmSync(detailRoot, { recursive: true, force: true })
  })

  it('fails loud when detailRoot is unconfigured', async () => {
    sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-product-pipeline-'))
    mkdirSync(join(sourceRoot, 'sku-1', '原图'), { recursive: true })
    const mounted = await mount({ sourceRoot })
    fiber = mounted.fiber
    await expect(mounted.ctx.productPipeline.run({
      mainBackend: 'comfyui',
      relativePath: 'sku-1',
      workflowId: 'hat-62604171-v1',
    })).rejects.toThrow('detailRoot')
  })
})
