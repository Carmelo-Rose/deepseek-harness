/**
 * Direct unit coverage for catalog.mjs Consumer edge cases: exit codes,
 * malformed payloads, absolute image paths, and spawn failures.
 */

import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import type { SubprocessHandle, SubprocessOutcome, SubprocessOutputReader } from '@deepseek-ai/dsh-subprocess'
import {
  listCatalogCategories,
  listCatalogOffers,
  listDirectOffers,
  resolveSourcingConfig,
} from '@deepseek-ai/dsh-experimental-tool-dewu-sourcing'
import type { ResolvedSourcingConfig } from '@deepseek-ai/dsh-experimental-tool-dewu-sourcing'

const cdpMocks = vi.hoisted(() => ({
  describeCdpOwner: vi.fn(),
  ensureCdpBrowser: vi.fn(),
  probeCdpEndpoint: vi.fn(),
}))

vi.mock('../src/cdp.ts', async importOriginal => ({
  ...await importOriginal<typeof import('../src/cdp.ts')>(),
  ...cdpMocks,
}))

const fakeCatalog = fileURLToPath(new URL('./fixtures/fake-catalog.mjs', import.meta.url))
const SOURCE_URL = 'https://sale.1688.com/factory/card.html?memberId=b2b-catalog'

/**
 * A settled {@link SubprocessHandle} for one stubbed `spawn`.
 * @param outcome - exit facts the child reports through `done`.
 * @param collected - per-stream collect text; an omitted stream contributes no reader.
 * @returns a complete handle whose piped channels are absent and whose termination is a no-op.
 */
function settledHandle(
  outcome: SubprocessOutcome,
  collected?: { stdout?: string; stderr?: string },
): SubprocessHandle {
  const reader = (text: string): SubprocessOutputReader => ({
    readFrom: () => ({ text, nextOffset: text.length, lossy: false }),
  })
  return {
    stdin: undefined,
    stdout: undefined,
    stderr: undefined,
    control: undefined,
    done: Promise.resolve(outcome),
    collected: {
      ...(collected?.stdout === undefined ? {} : { stdout: reader(collected.stdout) }),
      ...(collected?.stderr === undefined ? {} : { stderr: reader(collected.stderr) }),
    },
    terminate: () => {},
    waitForExit: async () => true,
  }
}

let ctx: Context
let aliRoot: string
let reportRoot: string
let config: ResolvedSourcingConfig

function setCatalogScenario(scenario: Record<string, unknown>): void {
  writeFileSync(join(aliRoot, 'fake-catalog-scenario.json'), JSON.stringify(scenario))
}

beforeEach(async () => {
  cdpMocks.describeCdpOwner.mockResolvedValue(undefined)
  cdpMocks.ensureCdpBrowser.mockResolvedValue('ready')
  cdpMocks.probeCdpEndpoint.mockResolvedValue(false)
  aliRoot = mkdtempSync(join(tmpdir(), 'dsh-ali-catalog-'))
  reportRoot = mkdtempSync(join(tmpdir(), 'dsh-sourcing-catalog-'))
  copyFileSync(fakeCatalog, join(aliRoot, 'catalog.mjs'))
  setCatalogScenario({ mode: 'ok' })
  ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalSubprocessRuntime)
  config = resolveSourcingConfig({
    aliBridgeRoot: aliRoot,
    node: process.execPath,
    reportRoot,
    dewu: { bridgeRoot: aliRoot, python: process.execPath },
  }, reportRoot)
})

afterEach(() => {
  for (const dir of [aliRoot, reportRoot]) rmSync(dir, { recursive: true, force: true })
})

describe('listCatalogCategories edges', () => {
  it('rejects a categories payload that omits the array', async () => {
    setCatalogScenario({ mode: 'nocats' })
    await expect(listCatalogCategories(ctx, config, new AbortController().signal, SOURCE_URL))
      .rejects.toThrow(/缺少 categories 数组/)
  })

  it('maps exit 1 and ok:false / bad JSON exits', async () => {
    setCatalogScenario({ mode: 'exit1' })
    await expect(listCatalogCategories(ctx, config, new AbortController().signal, SOURCE_URL))
      .rejects.toThrow(/退出码 1/)
    setCatalogScenario({ mode: 'okfalse' })
    await expect(listCatalogCategories(ctx, config, new AbortController().signal, SOURCE_URL))
      .rejects.toThrow(/没有可解析的 JSON 结果行|catalog refused/)
  })

  it('fails loud when catalog.mjs cannot be started', async () => {
    const spawn = vi.spyOn(ctx.subprocess, 'spawn').mockImplementation(() => {
      throw new Error('spawn refused')
    })
    try {
      await expect(listCatalogCategories(ctx, config, new AbortController().signal, SOURCE_URL))
        .rejects.toThrow(/无法启动 catalog\.mjs/)
    } finally {
      spawn.mockRestore()
    }
  })

  it('maps a signal-killed child and empty diagnostics', async () => {
    const spawn = vi.spyOn(ctx.subprocess, 'spawn')
      .mockImplementation(() => settledHandle({ exitCode: null, signal: 'SIGTERM' }))
    try {
      await expect(listCatalogCategories(ctx, config, new AbortController().signal, SOURCE_URL))
        .rejects.toThrow(/被信号 SIGTERM 杀掉/)
    } finally {
      spawn.mockRestore()
    }

    const unknown = vi.spyOn(ctx.subprocess, 'spawn')
      .mockImplementation(() => settledHandle({ exitCode: null, signal: null }))
    try {
      await expect(listCatalogCategories(ctx, config, new AbortController().signal, SOURCE_URL))
        .rejects.toThrow(/被信号 \(未知\) 杀掉/)
    } finally {
      unknown.mockRestore()
    }

    const empty = vi.spyOn(ctx.subprocess, 'spawn').mockImplementation(() => settledHandle(
      { exitCode: 7, signal: null },
      { stdout: '', stderr: '' },
    ))
    try {
      await expect(listCatalogCategories(ctx, config, new AbortController().signal, SOURCE_URL))
        .rejects.toThrow(/退出码 7：catalog\.mjs 失败/)
    } finally {
      empty.mockRestore()
    }
  })

  it('maps exit 2 without a blocked screenshot path', async () => {
    setCatalogScenario({ mode: 'blocked-noshot' })
    await expect(listCatalogCategories(ctx, config, new AbortController().signal, SOURCE_URL))
      .rejects.toThrow(/被拦下/)
  })

  it('explains the CDP and 1688 login states for catalog exit 3', async () => {
    setCatalogScenario({ mode: 'nocdp' })
    cdpMocks.describeCdpOwner.mockResolvedValue({ pid: 42, sessionId: 0 })
    await expect(listCatalogCategories(
      ctx,
      { ...config, chromeStartTask: 'DSH Chrome 1688 CDP' },
      new AbortController().signal,
      SOURCE_URL,
    )).rejects.toThrow(/session 0.*PID 42.*schtasks \/Run \/TN "DSH Chrome 1688 CDP"/)

    cdpMocks.describeCdpOwner.mockResolvedValue(undefined)
    cdpMocks.ensureCdpBrowser.mockResolvedValue('no-desktop')
    await expect(listCatalogCategories(ctx, config, new AbortController().signal, SOURCE_URL))
      .rejects.toThrow(/没配 chromeStartTask.*没有自动拉起.*请配置 chromeStartTask/)

    cdpMocks.ensureCdpBrowser.mockResolvedValue('ready')
    cdpMocks.probeCdpEndpoint.mockResolvedValue(true)
    await expect(listCatalogCategories(ctx, config, new AbortController().signal, SOURCE_URL))
      .rejects.toThrow(/已连上 CDP .*但 1688 未登录/)

    cdpMocks.probeCdpEndpoint.mockResolvedValue(false)
    await expect(listCatalogCategories(ctx, config, new AbortController().signal, SOURCE_URL))
      .rejects.toThrow(/连不上 CDP .*start-chrome-1688\.cmd.*人工登录 1688/)
  })
})

describe('listCatalogOffers edges', () => {
  it('resolves direct offer URLs through batch stdin', async () => {
    const listing = await listDirectOffers(ctx, config, new AbortController().signal, [
      'https://detail.1688.com/offer/778899.html',
    ])
    expect(listing.items.map(item => item.offerId)).toEqual(['778899'])
    expect(listing.items[0]?.productUrl).toBe('https://detail.1688.com/offer/778899.html')
  })

  it('rejects a success line missing catalog fields', async () => {
    setCatalogScenario({ mode: 'listmissing' })
    await expect(listCatalogOffers(ctx, config, new AbortController().signal, {
      url: SOURCE_URL,
      category: '帽子',
      limit: 1,
    })).rejects.toThrow(/缺少 run_id\/out_dir\/catalog/)
  })

  it('rejects a non-object catalog.json and a missing items array', async () => {
    setCatalogScenario({ mode: 'badcatalog' })
    await expect(listCatalogOffers(ctx, config, new AbortController().signal, {
      url: SOURCE_URL,
      category: '帽子',
      limit: 1,
    })).rejects.toThrow(/不是一个 JSON 对象/)
    setCatalogScenario({ mode: 'noitems' })
    await expect(listCatalogOffers(ctx, config, new AbortController().signal, {
      url: SOURCE_URL,
      category: '帽子',
      limit: 1,
    })).rejects.toThrow(/缺少 items 数组/)
  })

  it('keeps absolute image paths and drops malformed rows', async () => {
    setCatalogScenario({ mode: 'absimages', items: 1 })
    const absolute = await listCatalogOffers(ctx, config, new AbortController().signal, {
      url: SOURCE_URL,
      category: '帽子',
      limit: 1,
    })
    expect(isAbsolute(absolute.items[0]!.imagePath)).toBe(true)
    expect(absolute.items[0]?.imagePath).toContain(join('img', '90001.jpg'))

    setCatalogScenario({ mode: 'malformeditems', items: 1 })
    const mixed = await listCatalogOffers(ctx, config, new AbortController().signal, {
      url: SOURCE_URL,
      category: '帽子',
      limit: 1,
    })
    expect(mixed.items).toHaveLength(1)
    expect(mixed.items[0]?.offerId).toBe('90001')
  })

  it('falls back to the success-line run id and empty category from the file', async () => {
    setCatalogScenario({ mode: 'ok', items: 1, omitRunId: true, emptyCategory: true })
    const listing = await listCatalogOffers(ctx, config, new AbortController().signal, {
      url: SOURCE_URL,
      category: '帽子',
      limit: 1,
    })
    expect(listing.runId).toBe('cat-run-1')
    expect(listing.category).toBe('')
  })

  it('coerces non-string catalog metadata fields to empty strings', async () => {
    setCatalogScenario({ mode: 'ok', items: 1, badMeta: true })
    const listing = await listCatalogOffers(ctx, config, new AbortController().signal, {
      url: SOURCE_URL,
      category: '帽子',
      limit: 1,
    })
    expect(listing.sourceUrl).toBe('')
    expect(listing.category).toBe('')
    expect(listing.items[0]?.title).toBe('')
    expect(listing.items[0]?.imageUrl).toBe('')
  })
})
