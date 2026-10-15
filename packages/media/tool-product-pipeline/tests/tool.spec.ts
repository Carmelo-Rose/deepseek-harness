import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import LocalJobRegistry from '@deepseek-ai/dsh-jobs-local'
import { JobId } from '@deepseek-ai/dsh-jobs'
import * as ToolJobs from '@deepseek-ai/dsh-tool-jobs'
import ProductPipeline from '@deepseek-ai/dsh-product-pipeline'
import * as ToolPlugin from '../src/index.ts'
import { renderProductSetJobOutput } from '../src/index.ts'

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

  get(): undefined {
    return undefined
  }
}

const testToolSignal = new AbortController().signal
let callCounter = 0

let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>
let sourceRoot: string | undefined
let detailRoot: string | undefined

beforeEach(async () => {
  sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-tool-product-source-'))
  detailRoot = mkdtempSync(join(tmpdir(), 'dsh-tool-product-detail-'))
  mkdirSync(join(sourceRoot, 'sku-1', '原图'), { recursive: true })
  ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(AttachmentStub)
  await ctx.plugin(ImageGenerationStub)
  await ctx.plugin(SessionRegistryStub)
  await ctx.plugin(LocalJobRegistry)
  await ctx.plugin(ToolJobs)
  await ctx.plugin(ProductPipeline, {
    sourceRoot,
    detailRoot,
    testMode: true,
  })
  fiber = await ctx.plugin(ToolPlugin)
})

afterEach(async () => {
  await fiber.dispose()
  if (sourceRoot !== undefined) rmSync(sourceRoot, { recursive: true, force: true })
  if (detailRoot !== undefined) rmSync(detailRoot, { recursive: true, force: true })
  sourceRoot = undefined
  detailRoot = undefined
})

function callProductSet(arguments_: unknown) {
  return ctx.tools.execute({
    signal: testToolSignal,
    callId: ToolCallId(`call-${String(++callCounter)}`),
    name: 'product_set',
    arguments: arguments_,
  })
}

/**
 * Append the copyable directory block the tool adds after a published run.
 * @param summary - the one-sentence Chinese completion text.
 * @param publishedRoot - published detail tree the block carries verbatim.
 * @returns the full `job_output` text.
 */
function withDirectory(summary: string, publishedRoot: string): string {
  return `${summary}\n成品目录：\n\`\`\`text\n${publishedRoot}\n\`\`\``
}

/**
 * Resolve the published folder for one product code under the test detail root.
 * @param relativePath - product code the run published.
 * @returns the absolute detail folder the tool echoes in its directory block.
 */
function publishedFolder(relativePath: string): string {
  if (detailRoot === undefined) throw new Error('detailRoot is not configured')
  return join(detailRoot, relativePath)
}

describe('product_set schema', () => {
  it('registers the product_set tool', () => {
    const schema = ctx.tools.schemas().find(s => s.name === 'product_set')
    expect(schema).toBeDefined()
    expect(schema?.description).toContain('请制作商品套图')
    expect(schema?.description).toContain('notified in-session')
    expect(schema?.description).toContain('Do not busy-poll')
    expect(schema?.description).toContain('one short sentence')
    expect(schema?.description).toContain('.dsh-images')
    // The copyable directory block only reaches the chat if the model is told
    // to reproduce it instead of paraphrasing the path.
    expect(schema?.description).toContain('成品目录')
    expect(schema?.description).toContain('verbatim')
  })
})

describe('product_set is HMR-safe', () => {
  it('unregisters the tool when the owning fiber is disposed', async () => {
    expect(ctx.tools.schemas().map(s => s.name)).toContain('product_set')
    await fiber.dispose()
    expect(ctx.tools.schemas().map(s => s.name)).not.toContain('product_set')
    fiber = await ctx.plugin(ToolPlugin)
  })
})

describe('product_set execute', () => {
  it('carries the selected scope and template into job output', async () => {
    const call = await callProductSet({ relativePath: 'sku-1', range: 'images', workflowId: 'hat-lookbook-v1' })
    expect(call.isError).toBe(false)
    const value = call.value as { jobId: string }
    await ctx.jobs.wait(JobId(value.jobId), 10_000)
    expect(ctx.jobs.read(JobId(value.jobId)).result)
      .toBe(withDirectory('sku-1 套图已完成。', publishedFolder('sku-1')))
  })
  it('starts a background job and publishes a test-mode result', async () => {
    const call = await callProductSet({ relativePath: 'sku-1' })
    expect(call.isError).toBe(false)
    const value = call.value as { kind: string; jobId: string }
    expect(value).toEqual({ kind: 'background', jobId: expect.stringMatching(/^product-set-[0-9a-f]{16}$/) as string })
    const text = call.content.filter(block => block.type === 'text').map(block => block.text).join('')
    expect(text).toContain('started background product-set job')
    expect(text).toContain('completion notice')
    expect(text).toContain('job_output once')
    expect(text).toContain('开始做了，做好告诉你')

    const settled = await ctx.jobs.wait(JobId(value.jobId), 10_000)
    expect(settled.status).toBe('completed')
    const read = ctx.jobs.read(JobId(value.jobId))
    expect(read.result).toBe(withDirectory('sku-1 套图已完成。', publishedFolder('sku-1')))
    expect(read.result).toContain('```text')
  })

  it('rejects a blank relativePath before starting a job', async () => {
    const call = await callProductSet({ relativePath: '   ' })
    expect(call.isError).toBe(true)
    const text = call.content.filter(block => block.type === 'text').map(block => block.text).join('')
    expect(text).toContain('relativePath')
  })
})

describe('renderProductSetJobOutput', () => {
  it('summarizes a clean run and appends the copyable directory block', () => {
    expect(renderProductSetJobOutput({
      relativePath: 'sku-1',
      workflowId: 'hat-lookbook-v1',
      stagingRoot: '/tmp/stage',
      publishedRoot: '/tmp/detail/sku-1',
      warnings: ['product-pipeline test mode'],
      mains: [],
      failedMain: [],
      skus: [],
      slots: [],
      failedSlots: [],
      failedBranches: [],
    })).toBe(withDirectory('sku-1 套图已完成。', '/tmp/detail/sku-1'))
  })

  it('keeps a UNC published root verbatim in the directory block', () => {
    const publishedRoot = '\\\\192.168.1.99\\picture\\型麦-得物-品牌\\【详情页】-待审\\测试333'
    const text = renderProductSetJobOutput({
      relativePath: '测试333',
      workflowId: 'hat-s-mark-v1',
      stagingRoot: 'C:\\stage',
      publishedRoot,
      warnings: [],
      mains: [],
      failedMain: [],
      skus: [],
      slots: [],
      failedSlots: [],
      failedBranches: [],
    })
    expect(text).toBe(withDirectory('测试333 套图已完成。', publishedRoot))
    // The fence is what gives the chat its copy button; a plain sentence is not enough.
    expect(text.split('\n').at(-1)).toBe('```')
    expect(text).toContain('```text')
  })

  it('omits the directory block when nothing was published', () => {
    const failed = {
      relativePath: 'sku-1',
      workflowId: 'hat-62604171-v1',
      stagingRoot: '/tmp/stage',
      warnings: [],
      mains: [],
      failedMain: [{ stem: 'a', name: 'a.jpg', reason: 'whitefield' }],
      skus: [],
      slots: [],
      failedSlots: [{ slot: '01', reason: 'vendor timeout' }],
      failedBranches: [],
    }
    expect(renderProductSetJobOutput(failed))
      .toBe('sku-1 主图失败 1 张。详情图没生成成功：vendor timeout。')
    // An empty root is treated as absent rather than emitting an empty fence.
    expect(renderProductSetJobOutput({ ...failed, publishedRoot: '  ' }))
      .toBe('sku-1 主图失败 1 张。详情图没生成成功：vendor timeout。')
  })

  it('summarizes mixed main and images failures', () => {
    expect(renderProductSetJobOutput({
      relativePath: 'sku-1',
      workflowId: 'hat-62604171-v1',
      stagingRoot: '/tmp/stage',
      publishedRoot: '/tmp/detail/sku-1',
      warnings: ['near-empty'],
      mains: [],
      failedMain: [{ stem: 'a', name: 'a.jpg', reason: 'whitefield' }],
      skus: [],
      slots: [],
      failedSlots: [{ slot: '01', reason: 'vendor timeout' }],
      failedBranches: [{ branch: 'images', reason: 'paid' }],
    })).toBe(withDirectory('sku-1 主图失败 1 张。详情图没生成成功：vendor timeout；paid。', '/tmp/detail/sku-1'))
  })

  it('hides recovery paths and per-main dumps on a partial images failure', () => {
    const text = renderProductSetJobOutput({
      relativePath: '测试222',
      workflowId: 'hat-62604171-v1',
      stagingRoot: '/tmp/stage',
      publishedRoot: '/tmp/detail/测试222',
      recoveryRoot: '/tmp/detail/测试222/.dsh-images/hat-lookbook-v1',
      warnings: [],
      mains: [{
        stem: '329A4391_slot3',
        fileName: '329A4391_slot3.png',
        attempts: 1,
        qa: 'ok',
        sha256: 'abc',
        actualVersion: 'calibrated-shadow-v2',
        presetId: 'hat-angle-slot-3',
        angleSlot: 3,
        angleSource: 'filename',
        detectedAngleLabel: '正面',
      }],
      failedMain: [],
      skus: [],
      slots: [],
      failedSlots: [{ slot: '01', reason: 'product-pipeline: model slot 01 failed: timeout' }],
      failedBranches: [],
    })
    expect(text).toBe(withDirectory('测试222 主图和 SKU 已完成。详情图没生成成功：timeout。', '/tmp/detail/测试222'))
    expect(text).not.toContain('.dsh-images')
    expect(text).not.toContain('actualVersion')
    expect(text).not.toContain('329A4391_slot3.png')
  })

  it('maps an incomplete page reason to 页面不齐', () => {
    expect(renderProductSetJobOutput({
      relativePath: 'sku-1',
      workflowId: 'hat-62604171-v1',
      stagingRoot: '/tmp/stage',
      publishedRoot: '/tmp/detail/sku-1',
      warnings: [],
      mains: [],
      failedMain: [],
      skus: [],
      slots: [],
      failedSlots: [{ slot: '02', reason: 'page remains incomplete; include it in the next retry' }],
      failedBranches: [],
    })).toBe(withDirectory('sku-1 详情图没生成成功：页面不齐。', '/tmp/detail/sku-1'))
  })

  it('falls back when every brief reason is empty', () => {
    expect(renderProductSetJobOutput({
      relativePath: 'sku-1',
      workflowId: 'hat-62604171-v1',
      stagingRoot: '/tmp/stage',
      publishedRoot: '/tmp/detail/sku-1',
      recoveryRoot: '/tmp/detail/sku-1/.dsh-images/hat-62604171-v1',
      warnings: [],
      mains: [],
      failedMain: [],
      skus: [],
      slots: [],
      failedSlots: [{ slot: '01', reason: 'product-pipeline: model slot 01 failed:' }],
      failedBranches: [],
    })).toBe(withDirectory('sku-1 详情图没生成成功。', '/tmp/detail/sku-1'))
  })

  it('strips .dsh-images paths and deduplicates identical reasons', () => {
    expect(renderProductSetJobOutput({
      relativePath: 'sku-1',
      workflowId: 'hat-62604171-v1',
      stagingRoot: '/tmp/stage',
      publishedRoot: '/tmp/detail/sku-1',
      warnings: [],
      mains: [],
      failedMain: [],
      skus: [],
      slots: [],
      failedSlots: [
        { slot: '01', reason: 'product-pipeline: /srv/产品/.dsh-images/hat-62604171-v1 model slot 01 failed: vendor timeout' },
        { slot: '03', reason: 'vendor timeout' },
      ],
      failedBranches: [{ branch: 'images', reason: 'vendor timeout' }],
    })).toBe(withDirectory('sku-1 详情图没生成成功：vendor timeout。', '/tmp/detail/sku-1'))
  })
})


it('passes exactly the user-confirmed parameter snapshot to the background run', async () => {
  const parameters = { code: '123', brand: '', name: '帽子', material: '主面料100%棉\n里料100%聚酯纤维', size: '' }
  const run = vi.spyOn(ctx.productPipeline, 'run')
  const call = await callProductSet({ relativePath: 'sku-1', range: 'images', workflowId: 'hat-heart-u-v2', parameters })
  expect(call.isError).toBe(false)
  expect(run).toHaveBeenCalledWith(expect.objectContaining({ parameters }))
  const value = call.value as { jobId: string }
  await ctx.jobs.wait(JobId(value.jobId), 10_000)
  run.mockRestore()
})

describe('product_set on upload Hosts', () => {
  it('tells the model to relay a ZIP link instead of a Host directory', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-tool-product-upload-'))
    const uploadCtx = new Context()
    try {
      mkdirSync(join(root, 'source', '上传', '商品', 'p1', '原图'), { recursive: true })
      await uploadCtx.plugin(SystemPrompt)
      await uploadCtx.plugin(ToolRuntime)
      await uploadCtx.plugin(AttachmentStub)
      await uploadCtx.plugin(ImageGenerationStub)
      await uploadCtx.plugin(SessionRegistryStub)
      await uploadCtx.plugin(LocalJobRegistry)
      await uploadCtx.plugin(ToolJobs)
      await uploadCtx.plugin(ProductPipeline, {
        sourceRoot: join(root, 'source'),
        detailRoot: join(root, 'detail'),
        browseFolders: ['上传/商品'],
        uploadFolder: '上传/商品',
        outputFolderLayout: 'flat',
        testMode: true,
      })
      await uploadCtx.plugin(ToolPlugin)

      const schema = uploadCtx.tools.schemas().find(s => s.name === 'product_set')
      expect(schema?.description).toContain('成品下载')
      expect(schema?.description).not.toContain('成品目录')

      const call = await uploadCtx.tools.execute({
        signal: testToolSignal,
        callId: ToolCallId(`call-${String(++callCounter)}`),
        name: 'product_set',
        arguments: { relativePath: '上传/商品/p1' },
      })
      const value = call.value as { jobId: string }
      await uploadCtx.jobs.wait(JobId(value.jobId), 10_000)
      const href = `api/product-pipeline/download?${new URLSearchParams({ relativePath: '上传/商品/p1' }).toString()}`
      expect(uploadCtx.jobs.read(JobId(value.jobId)).result)
        .toBe(`上传/商品/p1 套图已完成。\n成品下载：[p1.zip](${href})（也可在商品套图面板对应货号上点「下载成品」）`)
    } finally {
      await uploadCtx.fiber.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('renders the download line only when something was published', () => {
    const download = { href: 'api/product-pipeline/download?relativePath=p1', name: 'p1' }
    const settled = {
      relativePath: 'p1', workflowId: 'hat-lookbook-v1', stagingRoot: '/tmp/stage',
      warnings: [], mains: [], failedMain: [], skus: [], slots: [], failedSlots: [], failedBranches: [],
    }
    expect(renderProductSetJobOutput({ ...settled, publishedRoot: '/srv/detail/p1' }, download))
      .toBe('p1 套图已完成。\n成品下载：[p1.zip](api/product-pipeline/download?relativePath=p1)（也可在商品套图面板对应货号上点「下载成品」）')
    expect(renderProductSetJobOutput(settled, download)).toBe('p1 套图已完成。')
  })
})
