import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import { bootProductJobs } from '../../product-pipeline/tests/fixtures/storage-composition.ts'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { JobId } from '@deepseek-ai/dsh-jobs'
import * as ToolPlugin from '../src/index.ts'
import { renderProductSetJobOutput } from '../src/index.ts'

const testToolSignal = new AbortController().signal
let callCounter = 0

let ctx: Context
let owner: Agent
let runtimeRoot: string | undefined
let fiber: Awaited<ReturnType<Context['plugin']>>
let sourceRoot: string | undefined
let detailRoot: string | undefined

beforeEach(async () => {
  sourceRoot = mkdtempSync(join(tmpdir(), 'dsh-tool-product-source-'))
  detailRoot = mkdtempSync(join(tmpdir(), 'dsh-tool-product-detail-'))
  mkdirSync(join(sourceRoot, 'sku-1', '原图'), { recursive: true })
  runtimeRoot = mkdtempSync(join(tmpdir(), 'dsh-tool-product-runtime-'))
  ctx = await bootProductJobs(runtimeRoot, { sourceRoot, detailRoot, testMode: true }, false)
  owner = (await ctx.agents.create({ sessionId: SessionId('tool-owner'), agentOptions: { provider: 'product-test', model: 'idle' } })).agent
  fiber = await ctx.plugin(ToolPlugin)
})

afterEach(async () => {
  await ctx.fiber.dispose()
  if (runtimeRoot !== undefined) rmSync(runtimeRoot, { recursive: true, force: true })
  runtimeRoot = undefined
  if (sourceRoot !== undefined) rmSync(sourceRoot, { recursive: true, force: true })
  if (detailRoot !== undefined) rmSync(detailRoot, { recursive: true, force: true })
  sourceRoot = undefined
  detailRoot = undefined
})

function callProductSet(arguments_: unknown) {
  return ctx.agents.withInitiator(owner, () => executeToolFixture(ctx, {
    agent: owner,
    signal: testToolSignal,
    callId: ToolCallId(`call-${String(++callCounter)}`),
    name: 'product_set',
    arguments: arguments_,
  }))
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
    expect(schema?.description).toContain('reply only with the verbatim path fenced block')
    expect(schema?.description).toContain('no 成品目录 heading, completion sentence, or counts')
    expect(schema?.description).toContain('sends no completion notice')
    expect(schema?.description).toContain('For partial, failed, or cancelled results, report required failures and warnings before the delivery block')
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
    await ctx.jobs.wait(JobId(value.jobId), 10_000, owner.id)
    expect((await ctx.jobs.read(JobId(value.jobId), owner.id)).result)
      .toBe(`\`\`\`text\n${publishedFolder('sku-1')}\n\`\`\``)
  })
  it('starts a background job and publishes a test-mode result', async () => {
    const call = await callProductSet({ relativePath: 'sku-1' })
    expect(call.isError).toBe(false)
    const value = call.value as { kind: string; jobId: string }
    expect(value).toEqual({ kind: 'background', jobId: expect.stringMatching(/^product-set-[0-9a-f-]{36}$/) as string })
    const text = call.content.filter(block => block.type === 'text').map(block => block.text).join('')
    expect(text).toContain('started background product-set job')
    expect(text).toContain('completion notice')
    expect(text).toContain('job_output once')
    expect(text).toContain('开始做了，完成后结果卡会显示成品路径')

    const settled = await ctx.jobs.wait(JobId(value.jobId), 10_000, owner.id)
    expect(settled.status).toBe('completed')
    const read = await ctx.jobs.read(JobId(value.jobId), owner.id)
    expect(read.result).toBe(`\`\`\`text\n${publishedFolder('sku-1')}\n\`\`\``)
    expect(read.result).toContain('```text')
  })

  it('keeps the default hat workflow identity for a cloud main-only request', async () => {
    const call = await callProductSet({ relativePath: 'sku-1', range: 'main' })
    expect(call.isError).toBe(false)
    expect(owner.session.snapshotEvents().find(event => event.type === 'productPipeline/job-start')?.data)
      .toMatchObject({ range: 'main', workflowId: 'hat-62604171-v2' })
    const value = call.value as { jobId: string }
    expect((await ctx.jobs.wait(JobId(value.jobId), 10_000, owner.id)).status).toBe('completed')
  })

  it('rejects a blank relativePath before starting a job', async () => {
    const call = await callProductSet({ relativePath: '   ' })
    expect(call.isError).toBe(true)
    const text = call.content.filter(block => block.type === 'text').map(block => block.text).join('')
    expect(text).toContain('relativePath')
  })
})

describe('renderProductSetJobOutput', () => {
  it('reports the partial count and spent attempts without allowing an unknown task to be resubmitted', () => {
    const text = renderProductSetJobOutput({
      relativePath: 'sku-1', workflowId: 'hat-main', stagingRoot: '/tmp/stage', publishedRoot: '/tmp/detail/sku-1',
      warnings: [], mains: [], skus: [{ rank: 0, fileName: 'SKU1.png' }], slots: [], failedSlots: [], failedBranches: [],
      failedMain: [
        { stem: 'yellow', name: 'yellow.jpg', reason: 'generate failed', reasonCode: 'generation-failed', attempts: 3, retryable: true },
        { stem: 'unknown', name: 'unknown.jpg', reason: 'vendor acceptance unknown', reasonCode: 'submission-outcome-unknown', attempts: 1, retryable: false },
      ],
    })
    expect(text).toContain('部分成功，仍有图片未完成')
    expect(text).toContain('主图成功 0/2 张')
    expect(text).toContain('yellow.jpg（已尝试 3 次）：generate failed')
    expect(text).toContain('unknown.jpg（已尝试 1 次）')
    expect(text).toContain('仅重新生成失败图片」重试 yellow.jpg，已成功图片保留')
    expect(text).toContain('请先核查原任务，勿重复提交')
    expect(text).not.toContain('套图已完成')
  })

  it.each(['main', 'sku', 'main-sku', 'images', 'all'] as const)('returns only the path fence for a clean published %s run', (range) => {
    expect(renderProductSetJobOutput({
      range,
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
    })).toBe('```text\n/tmp/detail/sku-1\n```')
  })

  it('keeps a UNC published root verbatim in the directory block', () => {
    const publishedRoot = '\\\\192.168.1.99\\picture\\型麦-得物-品牌\\【详情页】-待审\\测试333'
    const text = renderProductSetJobOutput({
      relativePath: '测试333',
      workflowId: 'hat-closeup-ulzzang-v2',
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
    expect(text).toBe(`\`\`\`text\n${publishedRoot}\n\`\`\``)
    // The fence is what gives the chat its copy button; a plain sentence is not enough.
    expect(text.split('\n').at(-1)).toBe('```')
    expect(text).toContain('```text')
  })

  it.each([undefined, '', '  '])('does not invent a path for an unpublished clean result (%j)', (publishedRoot) => {
    expect(renderProductSetJobOutput({
      relativePath: 'sku-1', workflowId: 'hat-lookbook-v1', stagingRoot: '/tmp/stage',
      ...(publishedRoot === undefined ? {} : { publishedRoot }),
      warnings: [], mains: [], failedMain: [], skus: [], slots: [],
      failedSlots: [], failedBranches: [],
    })).toBe('sku-1 套图已完成。')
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
      .toBe('sku-1 生成失败。主图成功 0/1 张。主图失败 1 张。未完成原图：a.jpg（尝试次数未记录）：whitefield。详情图没生成成功：vendor timeout。')
    // An empty root is treated as absent rather than emitting an empty fence.
    expect(renderProductSetJobOutput({ ...failed, publishedRoot: '  ' }))
      .toBe('sku-1 生成失败。主图成功 0/1 张。主图失败 1 张。未完成原图：a.jpg（尝试次数未记录）：whitefield。详情图没生成成功：vendor timeout。')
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
    })).toBe('sku-1 生成失败。主图成功 0/1 张。主图失败 1 张。未完成原图：a.jpg（尝试次数未记录）：whitefield。详情图没生成成功：vendor timeout；paid。')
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
    expect(text).toBe(withDirectory('测试222 部分成功，仍有图片未完成。主图已完成。详情图没生成成功：timeout。', '/tmp/detail/测试222'))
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
    })).toBe('sku-1 生成失败。详情图没生成成功：页面不齐。')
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
    })).toBe('sku-1 生成失败。详情图没生成成功。')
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
    })).toBe('sku-1 生成失败。详情图没生成成功：vendor timeout。')
  })
})


it('passes exactly the user-confirmed parameter snapshot to the background run', async () => {
  const parameters = { code: '123', brand: '', name: '帽子', material: '主面料100%棉\n里料100%聚酯纤维', size: '' }
  const call = await callProductSet({ relativePath: 'sku-1', range: 'images', workflowId: 'hat-closeup-ulzzang-v2', parameters })
  expect(call.isError).toBe(false)
  expect(owner.session.snapshotEvents().find(event => event.type === 'productPipeline/job-start')?.data).toMatchObject({ parameters })
  const value = call.value as { jobId: string }
  await ctx.jobs.wait(JobId(value.jobId), 10_000, owner.id)
})

describe('product_set on upload Hosts', () => {
  it('tells the model to relay a ZIP link instead of a Host directory', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-tool-product-upload-'))
    const uploadCtx = await bootProductJobs(root, {
      sourceRoot: join(root, 'source'), detailRoot: join(root, 'detail'), browseFolders: ['上传/商品'],
      uploadFolder: '上传/商品', outputFolderLayout: 'flat', testMode: true,
    }, false)
    try {
      mkdirSync(join(root, 'source', '上传', '商品', 'p1', '原图'), { recursive: true })
      await uploadCtx.plugin(ToolPlugin)
      const uploadOwner = (await uploadCtx.agents.create({ sessionId: SessionId('upload-owner'), agentOptions: { provider: 'product-test', model: 'idle' } })).agent

      const schema = uploadCtx.tools.schemas().find(s => s.name === 'product_set')
      expect(schema?.description).toContain('成品下载')
      expect(schema?.description).not.toContain('成品目录')

      const call = await uploadCtx.agents.withInitiator(uploadOwner, () => executeToolFixture(uploadCtx, {
        agent: uploadOwner,
        signal: testToolSignal,
        callId: ToolCallId(`call-${String(++callCounter)}`),
        name: 'product_set',
        arguments: { relativePath: '上传/商品/p1' },
      }))
      const value = call.value as { jobId: string }
      await uploadCtx.jobs.wait(JobId(value.jobId), 10_000, uploadOwner.id)
      const href = `api/product-pipeline/download?${new URLSearchParams({ relativePath: '上传/商品/p1' }).toString()}`
      expect((await uploadCtx.jobs.read(JobId(value.jobId), uploadOwner.id)).result)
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

it('freezes the operator selection in a product job and refuses duplicate targets', async () => {
  const colors = { version: '1'.repeat(32), primary: '2'.repeat(32), overrides: [{ target: 'images:04', color: '3'.repeat(32) }] }
  const args = { relativePath: 'sku-1', range: 'images', colors }
  const call = await callProductSet(args)
  expect(call.isError).toBe(false)
  await ctx.jobs.wait(JobId((call.value as { jobId: string }).jobId), 10_000, owner.id)
  expect(owner.session.snapshotEvents().find(event => event.type === 'productPipeline/job-start')?.data).toMatchObject({ colors })
  const duplicate = await callProductSet({ ...args, colors: { ...colors, overrides: colors.overrides.concat(colors.overrides) } })
  expect(duplicate.isError).toBe(true)
})
