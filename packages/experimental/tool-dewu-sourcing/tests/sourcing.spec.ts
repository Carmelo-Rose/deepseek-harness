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
import { warmUpAdbServer } from '@deepseek-ai/dsh-experimental-tool-dewu-bridge'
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
  resolveDeviceSerials,
  resolveSourcingConfig,
  runSourcing,
  sourcingRunSlug,
} from '@deepseek-ai/dsh-experimental-tool-dewu-sourcing'
import type { ResolvedSourcingConfig, SourcingRow } from '@deepseek-ai/dsh-experimental-tool-dewu-sourcing'

vi.mock('@deepseek-ai/dsh-experimental-tool-dewu-bridge', async () => {
  const bridge = await vi.importActual<typeof import('@deepseek-ai/dsh-experimental-tool-dewu-bridge')>(
    '@deepseek-ai/dsh-experimental-tool-dewu-bridge',
  )
  return { ...bridge, warmUpAdbServer: vi.fn(async () => {}) }
})

const fakeCatalog = fileURLToPath(new URL('./fixtures/fake-catalog.mjs', import.meta.url))
const fakeBridge = fileURLToPath(new URL('./fixtures/fake-bridge.py', import.meta.url))
const SOURCE_URL = 'https://sale.1688.com/factory/card.html?memberId=b2b-test'
const CATEGORY = '帽子'
// Windows reports directory copy/read failures as EPERM; POSIX uses EISDIR or ENOTSUP.
const directoryArtifactFailure = process.platform === 'win32'
  ? /\b(?:EPERM|EISDIR|ENOTSUP)\b|illegal operation|not supported/i
  : /\b(?:EISDIR|ENOTSUP)\b|illegal operation|not supported/i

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
  vi.mocked(warmUpAdbServer).mockClear()
  stubJudge()
  vi.stubEnv('DEEPSEEK_API_KEY', 'test-ark-key')
  ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(LocalSubprocessRuntime)
  config = resolveSourcingConfig({
    aliBridgeRoot: aliRoot,
    node: process.execPath,
    searchGapMs: 0,
    reportRoot,
    // The loop tests stub global fetch for the Ark judge; CDP auto-start probes
    // the same fetch, so keep it off here (cdp.spec.ts owns that behavior).
    autoStartChrome: false,
    dewu: { bridgeRoot, python: process.execPath, lockRetryMs: 20, lockWaitMs: 500 },
  }, reportRoot)
})

afterEach(async () => {
  await ctx.fiber.dispose()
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
    expect(output).toContain('✅ 无同款 1 / ⚠️ 有同款 1 / ❌ 筛选异常 1')
    expect(output).toContain(`![测试帽子 1](${result.qualified[0]!.imagePath})`)
    expect(output).toContain('[测试帽子 1](https://detail.1688.com/offer/90001.html)')
    expect(output).toContain('不要改成只有标题的表格')

    const csv = readReport()
    expect(csv.startsWith('﻿')).toBe(true)
    expect(csv).toContain('"1","无同款","90001"')
    expect(csv).toContain('"2","有同款","90002"')
    expect(csv).toContain('得物商品 2')
    expect(csv).toContain('"3","筛选异常","90003"')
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

  it('re-screens a failed offer on the next run and replaces its row', async () => {
    judgeReplies = ['{"match_rank":null}', '{"match_rank":2}', 'the model rambled']
    const first = await screen()
    expect(first.tally).toEqual({ qualified: 1, matched: 1, failed: 1, total: 3 })
    const callsAfterFirst = judgeCalls

    judgeReplies = ['{"match_rank":null}']
    const again = await screen()
    expect(again.skipped).toBe(2)
    expect(judgeCalls).toBe(callsAfterFirst + 1)
    expect(again.tally).toEqual({ qualified: 2, matched: 1, failed: 0, total: 3 })
    const state = JSON.parse(readFileSync(join(reportDir(), 'state.json'), 'utf8')) as { rows: SourcingRow[] }
    expect(state.rows.filter(row => row.offerId === '90003').map(row => row.status)).toEqual(['qualified'])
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
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new Error('ECONNREFUSED'))
    vi.stubGlobal('fetch', fetchMock)
    await expect(screen()).rejects.toThrow(/start-chrome-1688\.cmd/)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${config.cdpEndpoint}/json/version`)
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal)
  })

  it('rejects a catalog run that exits successfully without a JSON line', async () => {
    setCatalogScenario({ mode: 'badjson' })
    await expect(screen()).rejects.toThrow(/没有可解析的 JSON 结果行/)
  })

  it('fails loud when the judge key is unset', async () => {
    vi.stubEnv('DEEPSEEK_API_KEY', '')
    await expect(screen()).rejects.toThrow(/DEEPSEEK_API_KEY/)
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
      rows,
      elapsedMs: 1_500,
    })
    expect(output).toContain(`![款 1](${gallery[0]!.imagePath})`)
    expect(output).toContain('[款 1](https://detail.1688.com/offer/1.html)')
    expect(output).not.toContain(`![款 ${String(QUALIFIED_GALLERY_LIMIT + 1)}]`)
    expect(output).toContain('另有 2 款无同款未嵌入主图')
    expect(output.split('<!--dsh-dewu-result:')[0]).not.toContain('已有同款')
    expect(output).toContain('<!--dsh-dewu-result:')
    expect(output).toContain('"kind":"dewu-sourcing-results"')
  })

  it('says the qualified list is empty when none qualify', () => {
    const output = renderSourcingJobOutput({
      reportDir: '/tmp/run',
      reportPath: '/tmp/run/report.csv',
      listed: 1,
      skipped: 0,
      tally: { qualified: 0, matched: 1, failed: 0, total: 1 },
      qualified: [],
      rows: [],
      elapsedMs: 0,
    })
    expect(output).toContain('无同款清单：无。')
    expect(output).not.toContain('不要改成只有标题的表格')
    expect(output).toContain('<!--dsh-dewu-result:')
  })
})

describe('runSourcing device pool', () => {
  function withDevices(serials: readonly string[], qualifiedRechecks?: number): ResolvedSourcingConfig {
    return resolveSourcingConfig({
      aliBridgeRoot: aliRoot,
      node: process.execPath,
      searchGapMs: 0,
      reportRoot,
      autoStartChrome: false,
      devices: [...serials],
      ...qualifiedRechecks === undefined ? {} : { qualifiedRechecks },
      dewu: { bridgeRoot, python: process.execPath, lockRetryMs: 20, lockWaitMs: 500 },
    }, reportRoot)
  }

  function screenOn(serials: readonly string[], limit: number, qualifiedRechecks?: number): ReturnType<typeof runSourcing> {
    return runSourcing(
      ctx,
      withDevices(serials, qualifiedRechecks),
      { url: SOURCE_URL, category: CATEGORY, limit },
      new AbortController().signal,
    )
  }

  function stateRow(offerId: string): SourcingRow | undefined {
    const state = JSON.parse(readFileSync(join(reportDir(), 'state.json'), 'utf8')) as { rows: SourcingRow[] }
    return state.rows.find(row => row.offerId === offerId)
  }

  it('records a no-match only after a second phone also finds none', async () => {
    judgeReplies = ['{"match_rank":null}', '{"match_rank":null}']
    const result = await screenOn(['PHONEA', 'PHONEB'], 1)
    expect(judgeCalls).toBe(2)
    expect(result.tally).toEqual({ qualified: 1, matched: 0, failed: 0, total: 1 })
    const row = stateRow('90001')
    expect(row?.note).toContain('2 台手机复核均无同款')
    expect(row?.note).toContain('PHONEA')
    expect(row?.note).toContain('PHONEB')
  })

  it('turns a first no-match into matched when the recheck finds the product', async () => {
    judgeReplies = ['{"match_rank":null}', '{"match_rank":1}']
    const result = await screenOn(['PHONEA', 'PHONEB'], 1)
    expect(judgeCalls).toBe(2)
    expect(result.tally).toEqual({ qualified: 0, matched: 1, failed: 0, total: 1 })
    expect(stateRow('90001')?.note).toContain('复核命中')
  })

  it('confirms on every other phone up to qualifiedRechecks, capped by the pool', async () => {
    await screenOn(['PHONEA', 'PHONEB', 'PHONEC'], 1, 5)
    expect(judgeCalls).toBe(3)
    expect(stateRow('90001')?.note).toContain('3 台手机复核均无同款')
  })

  it('skips rechecks when qualifiedRechecks is 0', async () => {
    const result = await screenOn(['PHONEA', 'PHONEB'], 2, 0)
    expect(judgeCalls).toBe(2)
    expect(result.tally.qualified).toBe(2)
    expect(stateRow('90001')?.note ?? '').not.toContain('复核')
  })

  it('fails a no-match whose only recheck phone was stopped, so a re-run screens it again', async () => {
    setBridgeScenario({ failOnSerial: 'PHONEB' })
    const result = await screenOn(['PHONEA', 'PHONEB'], 1)
    expect(result.stoppedReason).toContain('PHONEB')
    expect(result.tally).toEqual({ qualified: 0, matched: 0, failed: 1, total: 1 })
    expect(stateRow('90001')?.note).toContain('没有其他在线手机复核')
  })

  it('rejects blank or duplicate serials at resolve', () => {
    expect(() => resolveDeviceSerials(['PHONEA', ''])).toThrow(/non-empty/)
    expect(() => resolveDeviceSerials(['PHONEA', 'PHONEA'])).toThrow(/duplicate/)
    expect(resolveDeviceSerials([' PHONEA ', 'PHONEB'])).toEqual(['PHONEA', 'PHONEB'])
    expect(resolveDeviceSerials(undefined)).toEqual([])
  })

  it('runs two serials in overlapping workers', async () => {
    setBridgeScenario({ mode: 'success', holdMs: 200 })
    const result = await runSourcing(
      ctx,
      withDevices(['PHONEA', 'PHONEB']),
      { url: SOURCE_URL, category: CATEGORY, limit: 2 },
      new AbortController().signal,
    )
    expect(result.tally.total).toBe(2)
    expect(result.stoppedReason).toBeUndefined()
    expect(readFileSync(join(bridgeRoot, 'peak-inflight'), 'utf8').trim()).toBe('2')
    const argv = JSON.parse(readFileSync(join(bridgeRoot, 'last-argv.json'), 'utf8')) as string[]
    expect(argv).toContain('--serial')
    expect(warmUpAdbServer).toHaveBeenCalledOnce()
  })

  it('stops only the blocked serial and lets the other finish remaining offers', async () => {
    setBridgeScenario({ failOnSerial: 'PHONEB' })
    const result = await runSourcing(
      ctx,
      withDevices(['PHONEA', 'PHONEB']),
      { url: SOURCE_URL, category: CATEGORY, limit: 3 },
      new AbortController().signal,
    )
    expect(result.stoppedReason).toContain('PHONEB')
    expect(result.stoppedReason).toContain('滑块')
    expect(result.tally.total).toBe(3)
    expect(readReport()).toContain('90001')
    expect(readReport()).toContain('90003')
  })

  it('retires a missing serial without screening on it', async () => {
    // One offer lets PHONEA find the queue empty before GONE returns its claim.
    setBridgeScenario({ unavailableSerial: 'GONE' })
    const result = await runSourcing(
      ctx,
      withDevices(['GONE', 'PHONEA']),
      { url: SOURCE_URL, category: CATEGORY, limit: 1 },
      new AbortController().signal,
    )
    expect(result.stoppedReason).toContain('GONE')
    expect(result.stoppedReason).toContain('不在线')
    expect(result.tally.total).toBe(1)
    expect(judgeCalls).toBe(1)
  })

  it('labels the default device when an empty devices list hits risk control', async () => {
    setBridgeScenario({ mode: 'fail' })
    const result = await screen(1)
    expect(result.stoppedReason).toContain('默认设备')
    expect(result.stoppedReason).toContain('滑块')
    expect(result.tally.total).toBe(0)
  })

  it('records a busy-lock exit 3 as a failed row instead of stopping the batch', async () => {
    setBridgeScenario({ mode: 'busy', times: 99 })
    const busyConfig = resolveSourcingConfig({
      aliBridgeRoot: aliRoot,
      node: process.execPath,
      searchGapMs: 0,
      reportRoot,
      autoStartChrome: false,
      dewu: { bridgeRoot, python: process.execPath, lockRetryMs: 10, lockWaitMs: 40 },
    }, reportRoot)
    const result = await runSourcing(
      ctx,
      busyConfig,
      { url: SOURCE_URL, category: CATEGORY, limit: 1 },
      new AbortController().signal,
    )
    expect(result.stoppedReason).toBeUndefined()
    expect(result.tally.failed).toBe(1)
    expect(readReport()).toContain('占用')
  })

  it('returns the in-flight offer to the queue when cancelled mid-batch', async () => {
    const controller = new AbortController()
    const gapConfig = resolveSourcingConfig({
      aliBridgeRoot: aliRoot,
      node: process.execPath,
      searchGapMs: 5_000,
      reportRoot,
      autoStartChrome: false,
      dewu: { bridgeRoot, python: process.execPath, lockRetryMs: 20, lockWaitMs: 500 },
    }, reportRoot)
    setBridgeScenario({ mode: 'empty' })
    const pending = runSourcing(
      ctx,
      gapConfig,
      { url: SOURCE_URL, category: CATEGORY, limit: 2 },
      controller.signal,
    )
    const deadline = Date.now() + 10_000
    for (;;) {
      try {
        if (readReport().includes('90001')) break
      } catch {
        // report.csv appears after the first conclusion.
      }
      if (Date.now() > deadline) throw new Error('timed out waiting for the first offer')
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    controller.abort()
    const result = await pending
    expect(result.stoppedReason).toBe('筛款被取消')
    expect(result.tally.total).toBe(1)
  }, 15_000)
})

describe('runSourcing artifact and judge edges', () => {
  it('qualifies a result page with no cards and fails unsupported or missing crops', async () => {
    setBridgeScenario({ mode: 'nocards' })
    expect((await screen(1)).tally.qualified).toBe(1)
    expect(readReport()).toContain('结果页未解析到商品卡')

    setCatalogScenario({ mode: 'ok' })
    setBridgeScenario({ mode: 'badext' })
    const badExt = await runSourcing(
      ctx,
      config,
      { url: `${SOURCE_URL}&edge=badext`, category: CATEGORY, limit: 1 },
      new AbortController().signal,
    )
    expect(badExt.tally.failed).toBe(1)

    setBridgeScenario({ mode: 'missingcrops' })
    const missing = await runSourcing(
      ctx,
      config,
      { url: `${SOURCE_URL}&edge=missingcrops`, category: CATEGORY, limit: 1 },
      new AbortController().signal,
    )
    expect(missing.tally.failed).toBe(1)
  })

  it('tolerates a missing Dewu screenshot and a missing 1688 main image copy', async () => {
    setBridgeScenario({ mode: 'noscreenshot' })
    setCatalogScenario({ mode: 'missingimage', items: 1 })
    const result = await runSourcing(
      ctx,
      config,
      { url: `${SOURCE_URL}&edge=missing-artifacts`, category: CATEGORY, limit: 1 },
      new AbortController().signal,
    )
    expect(result.tally.total).toBe(1)
    expect(result.qualified[0]?.imagePath).toBeUndefined()
  })

  it('copies a png main image and uses the empty catalog category fallback', async () => {
    setCatalogScenario({ mode: 'png', items: 1, emptyCategory: true })
    setBridgeScenario({ mode: 'empty' })
    const result = await runSourcing(
      ctx,
      config,
      { url: `${SOURCE_URL}&edge=png`, category: CATEGORY, limit: 1 },
      new AbortController().signal,
    )
    expect(result.tally.qualified).toBe(1)
    expect(result.qualified[0]?.imagePath).toMatch(/\.png$/)
  })

  it('records a non-Error throw as a failed row note', async () => {
    const bridge = await import('@deepseek-ai/dsh-experimental-tool-dewu-bridge')
    const spy = vi.spyOn(bridge, 'runBridgeSearch').mockRejectedValueOnce('phone melted')
    try {
      const result = await screen(1)
      expect(result.tally.failed).toBe(1)
      expect(readReport()).toContain('phone melted')
    } finally {
      spy.mockRestore()
    }
  })

  it('rethrows non-ENOENT copy and crop read failures', async () => {
    setCatalogScenario({ mode: 'imagedir', items: 1 })
    const copyFail = await runSourcing(
      ctx,
      config,
      { url: `${SOURCE_URL}&edge=imagedir`, category: CATEGORY, limit: 1 },
      new AbortController().signal,
    )
    expect(copyFail.tally.failed).toBe(1)
    expect(readFileSync(join(resolveReportDir(reportRoot, `${SOURCE_URL}&edge=imagedir`, CATEGORY), 'report.csv'), 'utf8'))
      .toMatch(directoryArtifactFailure)

    setCatalogScenario({ mode: 'ok', runId: 'cat-run-cropdir' })
    setBridgeScenario({ mode: 'cropdir' })
    const cropFail = await runSourcing(
      ctx,
      config,
      { url: `${SOURCE_URL}&edge=cropdir`, category: CATEGORY, limit: 1 },
      new AbortController().signal,
    )
    expect(cropFail.tally.failed).toBe(1)
    expect(readFileSync(join(resolveReportDir(reportRoot, `${SOURCE_URL}&edge=cropdir`, CATEGORY), 'report.csv'), 'utf8'))
      .toMatch(directoryArtifactFailure)
  })

  it('fills an empty match title when the judge rank is absent from Top5', async () => {
    const judge = await import('@deepseek-ai/dsh-experimental-tool-dewu-sourcing/src/judge.ts')
    const spy = vi.spyOn(judge, 'judgeSameProduct').mockResolvedValueOnce({ kind: 'match', rank: 99 })
    try {
      const result = await screen(1)
      expect(result.tally.matched).toBe(1)
      expect(readReport()).toContain('"99"')
    } finally {
      spy.mockRestore()
    }
  })

  it('exits workers immediately when the signal is already aborted after catalog', async () => {
    const catalog = await import('@deepseek-ai/dsh-experimental-tool-dewu-sourcing/src/catalog.ts')
    const controller = new AbortController()
    const actual = catalog.listCatalogOffers
    const spy = vi.spyOn(catalog, 'listCatalogOffers').mockImplementation(async (...args) => {
      const listing = await actual(...args)
      controller.abort()
      return listing
    })
    try {
      const result = await runSourcing(
        ctx,
        config,
        { url: `${SOURCE_URL}&edge=preabort`, category: CATEGORY, limit: 2 },
        controller.signal,
      )
      expect(result.stoppedReason).toBe('筛款被取消')
      expect(result.tally.total).toBe(0)
    } finally {
      spy.mockRestore()
    }
  })

  it('projects qualified rows that never saved a main image', () => {
    expect(projectQualifiedGallery('/tmp/run', [{
      offerId: '1',
      title: '无图',
      productUrl: 'https://detail.1688.com/offer/1.html',
      status: 'qualified',
    }])).toEqual([{ title: '无图', productUrl: 'https://detail.1688.com/offer/1.html' }])
  })

  it('continues after an exclusive report write rejects once', async () => {
    const reportMod = await import('@deepseek-ai/dsh-experimental-tool-dewu-sourcing/src/report.ts')
    const actual = reportMod.writeSourcingReport
    let failures = 1
    const spy = vi.spyOn(reportMod, 'writeSourcingReport').mockImplementation(async (...args) => {
      if (failures > 0) {
        failures -= 1
        throw new Error('disk full')
      }
      return actual(...args)
    })
    setBridgeScenario({ mode: 'empty' })
    try {
      const result = await screen(1)
      expect(result.tally.total).toBeGreaterThanOrEqual(1)
    } finally {
      spy.mockRestore()
    }
  })
})

describe('renderSourcingJobOutput extras', () => {
  it('renders stop reasons, link-only gallery rows, and escaped labels', () => {
    expect(markdownLocalImagePath('\\\\server\\share\\a.jpg')).toBe('//server/share/a.jpg')
    const output = renderSourcingJobOutput({
      reportDir: '/tmp/run',
      reportPath: '/tmp/run/report.csv',
      listed: 2,
      skipped: 0,
      stoppedReason: '默认设备：滑块',
      tally: { qualified: 2, matched: 0, failed: 0, total: 2 },
      qualified: [
        { title: '', productUrl: 'https://detail.1688.com/offer/1.html' },
        {
          title: `${'很长的标题['.repeat(10)}]结尾`,
          productUrl: 'https://detail.1688.com/offer/2.html',
          imagePath: '/tmp/run/images/2.jpg',
        },
      ],
      rows: [],
      elapsedMs: 2_000,
    })
    expect(output).toContain('整批已提前停止：默认设备：滑块')
    expect(output).toContain('[商品](https://detail.1688.com/offer/1.html)')
    expect(output).toContain('\\[')
  })
})

describe('resolveSourcingConfig defaults', () => {
  it('fills omitted fields and treats a blank reportRoot as cwd', () => {
    const resolved = resolveSourcingConfig({}, '/tmp/cwd-report')
    expect(resolved.reportRoot).toBe('/tmp/cwd-report')
    expect(resolved.devices).toEqual([])
    expect(resolved.defaultLimit).toBe(3)
    expect(resolved.node).toBe('node')
    expect(resolved.autoStartChrome).toBe(true)
    expect(resolved.cdpReadyTimeoutMs).toBe(30_000)
    expect(resolveSourcingConfig({ reportRoot: '   ' }, '/tmp/cwd-report').reportRoot).toBe('/tmp/cwd-report')
  })
})
