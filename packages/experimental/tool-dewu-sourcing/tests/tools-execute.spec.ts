/**
 * In-process `ctx.tools.execute` coverage for `alibaba_catalog` and
 * `dewu_sourcing_run`. Loader smoke stays separate; these calls exercise
 * `src/index.ts` under the same Context + ToolRuntime + LocalSubprocessRuntime
 * harness as sourcing.spec.ts, with `@deepseek-ai/dsh-jobs-local` mounted when
 * the background job path is under test.
 */

import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { JobId } from '@deepseek-ai/dsh-jobs'
import LocalJobRegistry from '@deepseek-ai/dsh-jobs-local'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import * as ToolJobs from '@deepseek-ai/dsh-tool-jobs'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import type { ToolExecutionToken, ToolRunContext } from '@deepseek-ai/dsh-tools'
import * as ToolPlugin from '@deepseek-ai/dsh-experimental-tool-dewu-sourcing'

const fakeCatalog = fileURLToPath(new URL('./fixtures/fake-catalog.mjs', import.meta.url))
const fakeBridge = fileURLToPath(new URL('./fixtures/fake-bridge.py', import.meta.url))
const SOURCE_URL = 'https://sale.1688.com/factory/card.html?memberId=b2b-execute'
const CATEGORY = '帽子'
const SOURCES = [{ kind: 'catalog', url: SOURCE_URL, category: CATEGORY, limit: 1 }] as const

let ctx: Context
let fiber: Awaited<ReturnType<Context['plugin']>>
let aliRoot: string
let bridgeRoot: string
let reportRoot: string
let callNumber = 0
let judgeReplies: string[]

function setCatalogScenario(scenario: Record<string, unknown>): void {
  writeFileSync(join(aliRoot, 'fake-catalog-scenario.json'), JSON.stringify(scenario))
}

function setBridgeScenario(scenario: Record<string, unknown>): void {
  writeFileSync(join(bridgeRoot, 'fake-bridge-scenario.json'), JSON.stringify(scenario))
}

function stubJudge(): void {
  vi.stubGlobal('fetch', (): Promise<Response> => {
    const text = judgeReplies.shift() ?? '{"match_rank":null,"confidence":0.9}'
    return Promise.resolve(new Response(
      JSON.stringify({ choices: [{ message: { content: text } }] }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ))
  })
}

function resultText(result: Awaited<ReturnType<typeof executeToolFixture>>): string {
  return result.content
    .filter(block => block.type === 'text')
    .map(block => (block as { text: string }).text)
    .join('')
}

function execute(name: 'alibaba_catalog' | 'dewu_sourcing_run', args: Record<string, unknown>, signal = new AbortController().signal) {
  callNumber += 1
  return executeToolFixture(ctx, {
    signal,
    callId: ToolCallId(`sourcing-exec-${callNumber}`),
    name,
    arguments: args,
  })
}

async function mountSourcing(withJobs: boolean): Promise<void> {
  ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalSubprocessRuntime)
  if (withJobs) {
    await ctx.plugin(LocalJobRegistry)
    await ctx.plugin(ToolJobs)
  }
  fiber = await ctx.plugin(ToolPlugin, {
    aliBridgeRoot: aliRoot,
    node: process.execPath,
    searchGapMs: 0,
    reportRoot,
    defaultLimit: 3,
    dewu: { bridgeRoot, python: process.execPath, lockRetryMs: 20, lockWaitMs: 200 },
  })
}

beforeEach(() => {
  aliRoot = mkdtempSync(join(tmpdir(), 'dsh-ali-exec-'))
  bridgeRoot = mkdtempSync(join(tmpdir(), 'dsh-dewu-exec-'))
  reportRoot = mkdtempSync(join(tmpdir(), 'dsh-sourcing-exec-'))
  copyFileSync(fakeCatalog, join(aliRoot, 'catalog.mjs'))
  copyFileSync(fakeBridge, join(bridgeRoot, 'bridge.py'))
  setCatalogScenario({ mode: 'ok' })
  setBridgeScenario({ mode: 'success' })
  judgeReplies = []
  callNumber = 0
  stubJudge()
  vi.stubEnv('DEEPSEEK_API_KEY', 'test-ark-key')
})

afterEach(async () => {
  if (fiber !== undefined) await fiber.dispose()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  for (const dir of [aliRoot, bridgeRoot, reportRoot]) rmSync(dir, { recursive: true, force: true })
})

describe('alibaba_catalog execute', () => {
  it('lists categories and renders the ask-the-user summary', async () => {
    await mountSourcing(false)
    const result = await execute('alibaba_catalog', { url: SOURCE_URL })
    expect(result.isError).toBe(false)
    const value = result.value as { mode: string; categories: Array<{ name: string; count?: number }> }
    expect(value.mode).toBe('categories')
    expect(value.categories).toEqual([{ name: '帽子/头巾', count: 1043 }, { name: '围巾' }])
    expect((result as { readonly meta?: unknown }).meta).toEqual({
      dewuSourcing: {
        kind: 'categories',
        url: SOURCE_URL,
        categories: [{ name: '帽子/头巾', count: 1043 }, { name: '围巾' }],
      },
    })
    expect(resultText(result)).toContain('该店铺共 2 个品类')
    expect(resultText(result)).toContain('帽子/头巾（1043 个商品）')
    expect(resultText(result)).toContain('围巾')
    expect(resultText(result)).toContain('问他要筛哪个品类')
    expect(ctx.tools.get('alibaba_catalog')?.presentCall?.({ url: SOURCE_URL }))
      .toMatchObject({ title: '1688 目录', rawInput: SOURCE_URL })
    expect(ctx.tools.get('alibaba_catalog')?.presentResult?.(
      { url: SOURCE_URL },
      { content: result.content, isError: false },
    )).toMatchObject({ title: '1688 目录' })
  })

  it('says the page has no categories when the list is empty', async () => {
    await mountSourcing(false)
    setCatalogScenario({ mode: 'emptycats' })
    const result = await execute('alibaba_catalog', { url: SOURCE_URL, category: '   ' })
    expect(result.isError).toBe(false)
    expect(resultText(result)).toContain('没有解析出任何品类')
  })

  it('lists offers for a named category', async () => {
    await mountSourcing(false)
    const result = await execute('alibaba_catalog', { url: SOURCE_URL, category: CATEGORY, limit: 2 })
    expect(result.isError).toBe(false)
    const value = result.value as {
      mode: string
      category: string
      runId: string
      items: Array<{ offerId: string; title: string }>
    }
    expect(value.mode).toBe('offers')
    expect(value.category).toBe(CATEGORY)
    expect(value.runId).toBe('cat-run-1')
    expect(value.items.map(item => item.offerId)).toEqual(['90001', '90002'])
    expect(resultText(result)).toContain('品类「帽子」取到 2 个商品')
    expect(resultText(result)).toContain('https://detail.1688.com/offer/90001.html')
    expect(ctx.tools.get('alibaba_catalog')?.presentCall?.({ url: SOURCE_URL, category: CATEGORY }))
      .toMatchObject({ rawInput: `${SOURCE_URL} · ${CATEGORY}` })
  })

  it('rejects a blank url and a bad limit', async () => {
    await mountSourcing(false)
    const blank = await execute('alibaba_catalog', { url: '  ' })
    expect(blank.isError).toBe(true)
    expect(resultText(blank)).toContain('url must be a non-empty string')
    const badLimit = await execute('alibaba_catalog', { url: SOURCE_URL, category: CATEGORY, limit: 0 })
    expect(badLimit.isError).toBe(true)
    expect(resultText(badLimit)).toContain('limit must be an integer between 1 and 200')
  })
})

describe('dewu_sourcing_run execute', () => {
  it('fails loud when the jobs service is not mounted', async () => {
    await mountSourcing(false)
    const result = await execute('dewu_sourcing_run', { sources: SOURCES })
    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('background jobs unavailable')
  })

  it('rejects blank fields, a bad limit, and an already-aborted tool body', async () => {
    await mountSourcing(true)
    const blank = await execute('dewu_sourcing_run', { sources: [{ kind: 'catalog', url: SOURCE_URL, category: '  ' }] })
    expect(blank.isError).toBe(true)
    expect(resultText(blank)).toContain('category must be a non-empty string')
    const badLimit = await execute('dewu_sourcing_run', { sources: [{ kind: 'catalog', url: SOURCE_URL, category: CATEGORY, limit: 201 }] })
    expect(badLimit.isError).toBe(true)
    expect(resultText(badLimit)).toContain('limit must be an integer')

    const tool = ctx.tools.get('dewu_sourcing_run')
    expect(tool).toBeDefined()
    const controller = new AbortController()
    controller.abort()
    await expect(tool!.execute(
      { sources: SOURCES.map(source => ({ ...source })) },
      {
        signal: controller.signal,
        callId: ToolCallId('aborted-body'),
        rootCallId: ToolCallId('aborted-body'),
        name: 'dewu_sourcing_run',
        arguments: {},
        token: Symbol('aborted-body') as ToolExecutionToken,
        deferContext: () => {},
        concludeTurn: () => {},
      } satisfies ToolRunContext,
    )).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('falls back to offerId text when a catalog title is blank', async () => {
    await mountSourcing(false)
    setCatalogScenario({ mode: 'malformeditems', items: 1 })
    const result = await execute('alibaba_catalog', { url: SOURCE_URL, category: CATEGORY, limit: 1 })
    expect(result.isError).toBe(false)
    expect(resultText(result)).toContain('90001')
  })

  it('uses the request category when the catalog file leaves category blank', async () => {
    await mountSourcing(false)
    setCatalogScenario({ mode: 'ok', items: 1, emptyCategory: true })
    const result = await execute('alibaba_catalog', { url: SOURCE_URL, category: CATEGORY, limit: 1 })
    const value = result.value as { category: string }
    expect(value.category).toBe(CATEGORY)
  })

  it('starts a background job and settles a clean completed run', async () => {
    await mountSourcing(true)
    setBridgeScenario({ mode: 'empty' })
    const call = await execute('dewu_sourcing_run', { sources: SOURCES })
    expect(call.isError).toBe(false)
    const value = call.value as { kind: string; jobId: string }
    expect(value.kind).toBe('background')
    expect(value.jobId).toMatch(/^dewu-sourcing-[0-9a-f]{16}$/)
    expect(resultText(call)).toContain(`已启动后台筛款任务 ${value.jobId}`)
    expect(ctx.tools.get('dewu_sourcing_run')?.presentCall?.({ sources: SOURCES }))
      .toMatchObject({ title: '得物筛款', rawInput: '1 个来源' })
    expect(ctx.tools.get('dewu_sourcing_run')?.presentResult?.(
      { sources: SOURCES },
      { content: call.content, isError: false },
    )).toMatchObject({ title: '得物筛款' })

    const settled = await ctx.jobs.wait(JobId(value.jobId), 30_000)
    expect(settled.status).toBe('completed')
    expect(settled.detail).toBeUndefined()
    expect((await ctx.jobs.read(JobId(value.jobId))).result).toContain('无同款 1')
  })

  it('screens a catalog and direct product in one background job', async () => {
    await mountSourcing(true)
    setBridgeScenario({ mode: 'empty' })
    const call = await execute('dewu_sourcing_run', {
      sources: [
        { kind: 'catalog', url: SOURCE_URL, category: CATEGORY, limit: 1 },
        { kind: 'product', url: 'https://detail.1688.com/offer/778899.html' },
      ],
    })
    const value = call.value as { jobId: string }
    const settled = await ctx.jobs.wait(JobId(value.jobId), 30_000)
    expect(settled.status).toBe('completed')
    expect((await ctx.jobs.read(JobId(value.jobId))).result).toContain('本次列出 2 个')
  })

  it('stringifies a non-Error job failure', async () => {
    await mountSourcing(true)
    const runMod = await import('@deepseek-ai/dsh-experimental-tool-dewu-sourcing/src/run.ts')
    const spy = vi.spyOn(runMod, 'runSourcing').mockRejectedValueOnce('catalog exploded')
    try {
      const call = await execute('dewu_sourcing_run', { sources: SOURCES })
      const value = call.value as { jobId: string }
      const settled = await ctx.jobs.wait(JobId(value.jobId), 30_000)
      expect(settled.status).toBe('failed')
      expect(settled.detail).toBe('catalog exploded')
    } finally {
      spy.mockRestore()
    }
  })

  it('marks partial-success when the run records a failed offer', async () => {
    await mountSourcing(true)
    setBridgeScenario({ mode: 'nocrops' })
    const call = await execute('dewu_sourcing_run', { sources: SOURCES })
    const value = call.value as { jobId: string }
    const settled = await ctx.jobs.wait(JobId(value.jobId), 30_000)
    expect(settled.status).toBe('completed')
    expect(settled.detail).toBe('partial-success')
    expect((await ctx.jobs.read(JobId(value.jobId))).result).toContain('筛选异常 1')
  })

  it('marks the job failed when the catalog CLI rejects the whole batch', async () => {
    await mountSourcing(true)
    setCatalogScenario({ mode: 'blocked' })
    const call = await execute('dewu_sourcing_run', { sources: SOURCES })
    const value = call.value as { jobId: string }
    const settled = await ctx.jobs.wait(JobId(value.jobId), 30_000)
    expect(settled.status).toBe('failed')
    expect(settled.detail).toContain('滑动验证')
    expect((await ctx.jobs.read(JobId(value.jobId))).result).toContain('滑动验证')
  })

  it('marks the job cancelled when kill aborts a long catalog hold', async () => {
    await mountSourcing(true)
    setCatalogScenario({ mode: 'ok', holdMs: 5_000 })
    const call = await execute('dewu_sourcing_run', { sources: SOURCES })
    const value = call.value as { jobId: string }
    expect(ctx.jobs.kill(JobId(value.jobId))).toBe('requested')
    const settled = await ctx.jobs.wait(JobId(value.jobId), 30_000)
    expect(settled.status).toBe('killed')
    expect(settled.detail).toBe('cancelled')
    expect((await ctx.jobs.read(JobId(value.jobId))).result).toBe('筛款已取消')
  })
})
