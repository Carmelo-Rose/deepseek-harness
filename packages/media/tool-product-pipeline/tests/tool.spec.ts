import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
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

describe('product_set schema', () => {
  it('registers the product_set tool', () => {
    const schema = ctx.tools.schemas().find(s => s.name === 'product_set')
    expect(schema).toBeDefined()
    expect(schema?.description).toContain('请制作商品套图')
    expect(schema?.description).toContain('notified in-session')
    expect(schema?.description).toContain('Do not busy-poll')
    expect(schema?.description).toContain('one short sentence')
    expect(schema?.description).toContain('.dsh-images')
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
    expect(ctx.jobs.read(JobId(value.jobId)).text).toBe('sku-1 套图已完成。')
  })
  it('starts a background job and publishes a test-mode result', async () => {
    const call = await callProductSet({ relativePath: 'sku-1' })
    expect(call.isError).toBe(false)
    const value = call.value as { kind: string; jobId: string }
    expect(value).toEqual({ kind: 'background', jobId: expect.stringMatching(/^product-set-\d+$/) as string })
    const text = call.content.filter(block => block.type === 'text').map(block => block.text).join('')
    expect(text).toContain('started background product-set job')
    expect(text).toContain('completion notice')
    expect(text).toContain('job_output once')
    expect(text).toContain('开始做了，做好告诉你')

    const settled = await ctx.jobs.wait(JobId(value.jobId), 10_000)
    expect(settled.status).toBe('completed')
    const read = ctx.jobs.read(JobId(value.jobId))
    expect(read.text).toBe('sku-1 套图已完成。')
  })

  it('rejects a blank relativePath before starting a job', async () => {
    const call = await callProductSet({ relativePath: '   ' })
    expect(call.isError).toBe(true)
    const text = call.content.filter(block => block.type === 'text').map(block => block.text).join('')
    expect(text).toContain('relativePath')
  })
})

describe('renderProductSetJobOutput', () => {
  it('summarizes a clean run in one sentence', () => {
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
    })).toBe('sku-1 套图已完成。')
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
    })).toBe('sku-1 主图失败 1 张。详情图没生成成功：vendor timeout；paid。')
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
    expect(text).toBe('测试222 主图和 SKU 已完成。详情图没生成成功：timeout。')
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
    })).toBe('sku-1 详情图没生成成功：页面不齐。')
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
    })).toBe('sku-1 详情图没生成成功。')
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
    })).toBe('sku-1 详情图没生成成功：vendor timeout。')
  })
})
