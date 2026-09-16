/**
 * Behavior tests for the screening loop against stub external CLIs: node runs
 * a fake `catalog.mjs` and a fake `bridge.py` (JavaScript under a .py name),
 * and the Ark judgement is answered by a stubbed `fetch`. They cover the three
 * per-offer conclusions, the derived report files, resume-on-rerun, and both
 * risk-control stops.
 */

import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import {
  listCatalogCategories,
  markdownLocalImagePath,
  projectQualifiedGallery,
  QUALIFIED_GALLERY_LIMIT,
  renderReportCsv,
  renderSourcingJobOutput,
  resolveReportDir,
  resolveSourcingConfig,
  runSourcing,
  sourcingRunSlug,
} from '@deepseek-ai/dsh-experimental-tool-dewu-sourcing'
import type { ResolvedSourcingConfig, SourcingRow } from '@deepseek-ai/dsh-experimental-tool-dewu-sourcing'

const fakeCatalog = fileURLToPath(new URL('./fixtures/fake-catalog.mjs', import.meta.url))
const fakeBridge = fileURLToPath(new URL('./fixtures/fake-bridge.py', import.meta.url))
const SOURCE_URL = 'https://sale.1688.com/factory/card.html?memberId=b2b-test'
const CATEGORY = '帽子'

let ctx: Context
let aliRoot: string
let bridgeRoot: string
let reportRoot: string
let config: ResolvedSourcingConfig
let judgeReplies: string[]
let judgeCalls: number

/** Answer every Ark judgement request with the next queued assistant text. */
function stubJudge(): void {
  vi.stubGlobal('fetch', (): Promise<Response> => {
    judgeCalls += 1
    const text = judgeReplies.shift() ?? '{"match_rank":null,"confidence":0.9}'
    return Promise.resolve(new Response(
      JSON.stringify({ choices: [{ message: { content: text } }] }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ))
  })
}

function setCatalogScenario(scenario: Record<string, unknown>): void {
  writeFileSync(join(aliRoot, 'fake-catalog-scenario.json'), JSON.stringify(scenario))
}

function setBridgeScenario(scenario: Record<string, unknown>): void {
  writeFileSync(join(bridgeRoot, 'fake-bridge-scenario.json'), JSON.stringify(scenario))
}

function reportDir(): string {
  return resolveReportDir(reportRoot, SOURCE_URL, CATEGORY)
}

function readReport(): string {
  return readFileSync(join(reportDir(), 'report.csv'), 'utf8')
}

function screen(limit = 3): ReturnType<typeof runSourcing> {
  return runSourcing(ctx, config, { url: SOURCE_URL, category: CATEGORY, limit }, new AbortController().signal)
}

beforeEach(async () => {
  aliRoot = mkdtempSync(join(tmpdir(), 'dsh-ali-bridge-'))
  bridgeRoot = mkdtempSync(join(tmpdir(), 'dsh-dewu-bridge-'))
  reportRoot = mkdtempSync(join(tmpdir(), 'dsh-sourcing-report-'))
  copyFileSync(fakeCatalog, join(aliRoot, 'catalog.mjs'))
  copyFileSync(fakeBridge, join(bridgeRoot, 'bridge.py'))
  setCatalogScenario({ mode: 'ok' })
  setBridgeScenario({ mode: 'success' })
  judgeReplies = []
  judgeCalls = 0
  stubJudge()
  vi.stubEnv('ARK_API_KEY', 'test-ark-key')
  ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalSubprocessRuntime)
  config = resolveSourcingConfig({
    aliBridgeRoot: aliRoot,
    node: process.execPath,
    searchGapMs: 0,
    reportRoot,
    dewu: { bridgeRoot, python: process.execPath, lockRetryMs: 20, lockWaitMs: 500 },
  }, reportRoot)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  for (const dir of [aliRoot, bridgeRoot, reportRoot]) rmSync(dir, { recursive: true, force: true })
})

describe('runSourcing conclusions', () => {
  it('records qualified, matched, and failed offers and writes the derived report files', async () => {
    judgeReplies = ['{"match_rank":null,"confidence":0.92}', '{"match_rank":2,"confidence":0.81}', 'the model rambled']
    const result = await screen()
    expect(result.listed).toBe(3)
    expect(result.skipped).toBe(0)
    expect(result.stoppedReason).toBeUndefined()
    expect(result.tally).toEqual({ qualified: 1, matched: 1, failed: 1, total: 3 })
    expect(result.qualified).toEqual([{
      title: '测试帽子 1',
      productUrl: 'https://detail.1688.com/offer/90001.html',
      imagePath: markdownLocalImagePath(join(reportDir(), 'images', '90001.jpg')),
    }])
    const output = renderSourcingJobOutput(result)
    expect(output).toContain('合格 1 / 命中 1 / 失败 1')
    expect(output).toContain(`![测试帽子 1](${result.qualified[0]!.imagePath})`)
    expect(output).toContain('[测试帽子 1](https://detail.1688.com/offer/90001.html)')
    expect(output).toContain('不要改成只有标题的表格')

    const csv = readReport()
    expect(csv.startsWith('﻿')).toBe(true)
    expect(csv).toContain('"1","合格","90001"')
    expect(csv).toContain('"2","命中","90002"')
    expect(csv).toContain('得物商品 2')
    expect(csv).toContain('"3","失败","90003"')
    expect(csv).toContain('无法解析的 JSON')

    expect(readFileSync(join(reportDir(), 'qualified.txt'), 'utf8'))
      .toBe('https://detail.1688.com/offer/90001.html\n')
    const state = JSON.parse(readFileSync(join(reportDir(), 'state.json'), 'utf8')) as { rows: SourcingRow[] }
    expect(state.rows.map(row => row.status)).toEqual(['qualified', 'matched', 'failed'])
    expect(state.rows[0]?.imageFile).toBe(join('images', '90001.jpg'))
    expect(state.rows[0]?.dewuScreenshot).toBe(join('dewu', '90001-result.png'))
  })

  it('counts an empty Dewu result as qualified without spending a judgement', async () => {
    setBridgeScenario({ mode: 'empty' })
    const result = await screen(1)
    expect(result.tally).toEqual({ qualified: 1, matched: 0, failed: 0, total: 1 })
    expect(judgeCalls).toBe(0)
    expect(readReport()).toContain('得物未找到相似商品')
  })

  it('fails an offer whose Top5 carries no comparable crop', async () => {
    setBridgeScenario({ mode: 'nocrops' })
    const result = await screen(1)
    expect(result.tally.failed).toBe(1)
    expect(judgeCalls).toBe(0)
    expect(readReport()).toContain('没有可比对的裁图')
  })

  it('fails an offer when the judge rejects the request', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('quota exceeded', { status: 429 })))
    const result = await screen(1)
    expect(result.tally.failed).toBe(1)
    expect(readReport()).toContain('同款判定 API 429')
  })
})

describe('runSourcing resume', () => {
  it('skips offers an earlier run of the same command already concluded', async () => {
    await screen()
    const first = judgeCalls
    expect(first).toBeGreaterThan(0)
    const again = await screen()
    expect(again.listed).toBe(3)
    expect(again.skipped).toBe(3)
    expect(again.tally.total).toBe(3)
    expect(judgeCalls).toBe(first)
  })

  it('reuses one directory per URL and category pair', () => {
    expect(sourcingRunSlug(SOURCE_URL, CATEGORY)).toBe(sourcingRunSlug(SOURCE_URL, CATEGORY))
    expect(sourcingRunSlug(SOURCE_URL, CATEGORY)).not.toBe(sourcingRunSlug(SOURCE_URL, '围巾'))
  })
})

describe('runSourcing risk control', () => {
  it('stops the whole batch when the Dewu bridge reports risk control, keeping finished rows', async () => {
    setBridgeScenario({ failOnQuery: '90002' })
    const result = await screen()
    expect(result.stoppedReason).toContain('滑块')
    expect(result.stoppedReason).toContain('需要人到手机上处理')
    expect(result.tally.total).toBe(1)
    expect(readReport()).toContain('90001')
    expect(readReport()).not.toContain('90003')
  })

  it('reports the 1688 block screenshot and stops before any search', async () => {
    setCatalogScenario({ mode: 'blocked' })
    await expect(screen()).rejects.toThrow(/滑动验证/)
    await expect(screen()).rejects.toThrow(/blocked\.png/)
  })

  it('points at start-chrome-1688.cmd when the browser is unreachable', async () => {
    setCatalogScenario({ mode: 'nocdp' })
    await expect(screen()).rejects.toThrow(/start-chrome-1688\.cmd/)
  })

  it('rejects a catalog run that exits successfully without a JSON line', async () => {
    setCatalogScenario({ mode: 'badjson' })
    await expect(screen()).rejects.toThrow(/没有可解析的 JSON 结果行/)
  })

  it('fails loud when the Ark key is unset', async () => {
    vi.stubEnv('ARK_API_KEY', '')
    await expect(screen()).rejects.toThrow(/ARK_API_KEY/)
  })
})

describe('listCatalogCategories', () => {
  it('projects the category rows and drops malformed ones', async () => {
    const categories = await listCatalogCategories(ctx, config, new AbortController().signal, SOURCE_URL)
    expect(categories).toEqual([{ name: '帽子/头巾', count: 1043 }, { name: '围巾' }])
  })
})

describe('renderReportCsv', () => {
  it('quotes cells so commas and quotes survive Excel', () => {
    const csv = renderReportCsv([{
      offerId: '1',
      title: 'a,b"c',
      productUrl: 'https://detail.1688.com/offer/1.html',
      status: 'matched',
      matchRank: 3,
    }])
    expect(csv).toContain('"a,b""c"')
    expect(csv).toContain('"3"')
  })

  it('emits the header alone for a run with no conclusions', () => {
    expect(renderReportCsv([])).toBe('﻿"序号","状态","offerId","标题","1688链接","主图文件","得物命中rank","得物命中标题","得物截图","备注"\r\n')
  })
})

describe('renderSourcingJobOutput gallery', () => {
  it('normalizes Windows backslashes for markdown image destinations', () => {
    expect(markdownLocalImagePath('D:\\hyk_sort\\images\\90001.jpg')).toBe('D:/hyk_sort/images/90001.jpg')
    expect(markdownLocalImagePath('/tmp/images/90001.jpg')).toBe('/tmp/images/90001.jpg')
  })

  it('projects only qualified rows and caps the embedded gallery', () => {
    const report = '/tmp/dewu-sourcing/run'
    const rows: SourcingRow[] = Array.from({ length: QUALIFIED_GALLERY_LIMIT + 2 }, (_, index) => ({
      offerId: String(index + 1),
      title: `款 ${String(index + 1)}`,
      productUrl: `https://detail.1688.com/offer/${String(index + 1)}.html`,
      status: 'qualified' as const,
      imageFile: join('images', `${String(index + 1)}.jpg`),
    }))
    rows.push({
      offerId: 'matched',
      title: '已有同款',
      productUrl: 'https://detail.1688.com/offer/matched.html',
      status: 'matched',
      matchRank: 1,
    })
    const gallery = projectQualifiedGallery(report, rows)
    expect(gallery).toHaveLength(QUALIFIED_GALLERY_LIMIT + 2)
    expect(gallery[0]).toEqual({
      title: '款 1',
      productUrl: 'https://detail.1688.com/offer/1.html',
      imagePath: markdownLocalImagePath(join(report, 'images', '1.jpg')),
    })
    const output = renderSourcingJobOutput({
      reportDir: report,
      reportPath: join(report, 'report.csv'),
      listed: rows.length,
      skipped: 0,
      tally: { qualified: gallery.length, matched: 1, failed: 0, total: rows.length },
      qualified: gallery,
    })
    expect(output).toContain(`![款 1](${gallery[0]!.imagePath})`)
    expect(output).toContain('[款 1](https://detail.1688.com/offer/1.html)')
    expect(output).not.toContain(`![款 ${String(QUALIFIED_GALLERY_LIMIT + 1)}]`)
    expect(output).toContain(`另有 2 款合格未嵌入主图`)
    expect(output).not.toContain('已有同款')
  })

  it('says the qualified list is empty when none qualify', () => {
    const output = renderSourcingJobOutput({
      reportDir: '/tmp/run',
      reportPath: '/tmp/run/report.csv',
      listed: 1,
      skipped: 0,
      tally: { qualified: 0, matched: 1, failed: 0, total: 1 },
      qualified: [],
    })
    expect(output).toContain('合格清单：无。')
    expect(output).not.toContain('不要改成只有标题的表格')
  })
})
