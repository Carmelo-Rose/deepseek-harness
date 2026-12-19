/**
 * `catalog.mjs` Consumer: the external 1688 catalog CLI that attaches to the
 * human-logged-in Chrome over CDP, walks a factory or category page, and drops
 * offer rows plus their main images into one run directory.
 *
 * The CLI follows the same `--json` convention as dewu-bridge: exactly one
 * machine-readable line on stdout, and an exit code that classifies the
 * failure — `2` risk control or an unparseable page (with a screenshot), `3`
 * CDP unreachable or 1688 not logged in, `1` anything unexpected. Risk control
 * is never bypassed here; it stops the run and reports the screenshot so a
 * human can clear it in the browser.
 * @module @deepseek-ai/dsh-experimental-tool-dewu-sourcing/catalog
 */

import { readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { BridgeCliError, parseBridgeJsonLine } from '@deepseek-ai/dsh-experimental-tool-dewu-bridge'
import type { SubprocessHandle, SubprocessOutcome } from '@deepseek-ai/dsh-subprocess'
import { describeCdpOwner, ensureCdpBrowser, probeCdpEndpoint, resolveChromeStartCmd } from './cdp.ts'
import type { CdpEnsureResult } from './cdp.ts'
import type { ResolvedSourcingConfig } from './config.ts'

/** Cap on each catalog.mjs stdio stream retained for diagnostics. */
const CATALOG_OUTPUT_MAX_BYTES = 64 * 1024
/** Terminate-escalation grace period for one catalog.mjs run. */
const CATALOG_GRACE_MS = 5_000

/** One 1688 offer the catalog CLI resolved, with its main image already on disk. */
export interface CatalogItem {
  /** 1688 offer id taken from the detail URL. */
  readonly offerId: string
  /** Offer title as the card shows it. */
  readonly title: string
  /** Canonical `https://detail.1688.com/offer/<id>.html` link. */
  readonly productUrl: string
  /** Full-size main image URL the CLI downloaded. */
  readonly imageUrl: string
  /** Absolute path of the downloaded main image on the bridge machine. */
  readonly imagePath: string
}

/** One offer listing produced by `catalog.mjs list`. */
export interface CatalogListing {
  /** Catalog run id owning the output directory. */
  readonly runId: string
  /** The factory or category URL the run started from. */
  readonly sourceUrl: string
  /** Category the CLI matched, as 1688 spells it. */
  readonly category: string
  /** Absolute output directory holding `catalog.json` and `img/`. */
  readonly outDir: string
  /** Offers in page order, capped by the requested limit. */
  readonly items: readonly CatalogItem[]
}

/** One category row produced by `catalog.mjs categories`. */
export interface CatalogCategory {
  /** Category name as 1688 spells it, for example `帽子/头巾`. */
  readonly name: string
  /** Offer count the page reports for the category, when it shows one. */
  readonly count?: number
}

/** One catalog.mjs stdio run settled with its collected output. */
interface CatalogRun {
  /** Child exit code, or null when killed by a signal. */
  exitCode: number | null
  /** Terminating signal when the child was killed. */
  signal: NodeJS.Signals | null
  /** Collected stdout text. */
  stdout: string
  /** Collected stderr text. */
  stderr: string
}

/**
 * Spawn one catalog.mjs subcommand and settle its stdio run.
 * @param ctx - Cordis context carrying the subprocess service.
 * @param config - resolved plugin configuration.
 * @param signal - caller cancellation propagated to the child.
 * @param args - catalog.mjs arguments after the script path.
 * @param stdin - optional JSON request written to stdin before the child runs.
 * @returns the settled run with collected output.
 */
async function spawnCatalog(
  ctx: Context,
  config: ResolvedSourcingConfig,
  signal: AbortSignal,
  args: readonly string[],
  stdin?: string,
): Promise<CatalogRun> {
  const node = await ctx.subprocess.resolveExecutable(config.node, undefined, signal)
  let handle: SubprocessHandle
  let outcome: SubprocessOutcome
  try {
    handle = ctx.subprocess.spawn({
      argv: [node, 'catalog.mjs', ...args, '--json', '--cdp', config.cdpEndpoint],
      cwd: config.aliBridgeRoot,
      stdio: {
        stdin: stdin === undefined ? 'ignore' : { data: stdin },
        stdout: { maxBytes: CATALOG_OUTPUT_MAX_BYTES },
        stderr: { maxBytes: CATALOG_OUTPUT_MAX_BYTES },
      },
      graceMs: CATALOG_GRACE_MS,
      signal,
    })
    outcome = await handle.done
  } catch (error: unknown) {
    throw /* plain-error: spawnCatalog throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`1688 目录抓取无法启动 catalog.mjs（目录 ${config.aliBridgeRoot}）：${String(error)}`)
  }
  return {
    exitCode: outcome.exitCode,
    signal: outcome.signal,
    stdout: handle.collected.stdout?.readFrom(0).text ?? '',
    stderr: handle.collected.stderr?.readFrom(0).text ?? '',
  }
}

/**
 * Turn a catalog exit `3` into a message that names which of the three
 * situations it is — Chrome stuck in the desktop-less session 0, CDP down, or
 * CDP up but 1688 logged out — and the one action that fixes it.
 * @param config - resolved plugin configuration.
 * @param ensured - what the pre-run auto-start attempt reported.
 * @param detail - catalog.mjs's own error text.
 * @param signal - caller cancellation for the CDP re-probe.
 * @returns the user-facing failure message.
 */
async function describeCdpFailure(
  config: ResolvedSourcingConfig,
  ensured: CdpEnsureResult,
  detail: string,
  signal: AbortSignal,
): Promise<string> {
  const endpoint = config.cdpEndpoint
  const startHint = config.chromeStartTask.length > 0
    ? `schtasks /Run /TN "${config.chromeStartTask}"`
    : resolveChromeStartCmd(config)
  const owner = await describeCdpOwner(endpoint)
  if (owner?.sessionId === 0) {
    return `CDP ${endpoint} 上的 Chrome（PID ${owner.pid}）跑在 Windows session 0，桌面上看不到，没法人工登录 1688（${detail}）。`
      + `请在服务机上结束 PID ${owner.pid} 的 Chrome，再用 ${startHint} 在桌面拉起 Chrome 并登录 1688 后重试`
  }
  if (ensured === 'no-desktop') {
    return `连不上 CDP ${endpoint}（${detail}）。Host 跑在 Windows session 0 且没配 chromeStartTask，`
      + `所以没有自动拉起一个桌面上看不见的 Chrome。请配置 chromeStartTask，或在服务机桌面上运行 ${resolveChromeStartCmd(config)} 并登录 1688 后重试`
  }
  if (await probeCdpEndpoint(endpoint, signal)) {
    return `已连上 CDP ${endpoint} 的 Chrome，但 1688 未登录（${detail}）。请在服务机桌面上那个 Chrome 窗口里人工登录 1688 后重试`
  }
  return `连不上 CDP ${endpoint} 的 Chrome（${detail}）。请在服务机上运行 ${startHint} 并人工登录 1688 后重试`
}

/**
 * Run one catalog.mjs subcommand and map its exit code onto the success
 * payload or a {@link BridgeCliError}.
 * @param ctx - Cordis context carrying the subprocess service.
 * @param config - resolved plugin configuration.
 * @param signal - caller cancellation propagated to the child.
 * @param args - catalog.mjs arguments after the script path.
 * @param stdin - optional JSON request written to stdin.
 * @returns the parsed success line from catalog.mjs stdout.
 */
async function runCatalogCommand(
  ctx: Context,
  config: ResolvedSourcingConfig,
  signal: AbortSignal,
  args: readonly string[],
  stdin?: string,
): Promise<Record<string, unknown>> {
  const ensured = await ensureCdpBrowser(config, signal)
  const run = await spawnCatalog(ctx, config, signal, args, stdin)
  if (run.signal !== null || run.exitCode === null) {
    throw new BridgeCliError(`catalog.mjs 被信号 ${run.signal ?? '(未知)'} 杀掉；检查 ali-bridge 日志后重试`, 1)
  }
  const payload = parseBridgeJsonLine(run.stdout)
  const detail = (typeof payload?.error === 'string' ? payload.error : '')
    || run.stderr.trim().slice(0, 400)
    || run.stdout.trim().slice(0, 400)
    || 'catalog.mjs 失败'
  if (run.exitCode === 3) {
    throw new BridgeCliError(await describeCdpFailure(config, ensured, detail, signal), 3)
  }
  if (run.exitCode === 2) {
    const blocked = typeof payload?.blocked_screenshot === 'string' ? payload.blocked_screenshot : undefined
    throw new BridgeCliError(
      `1688 抓取被拦下或页面解析不出：${detail}`
      + (blocked === undefined ? '' : `（拦截截图：${blocked}。需要人在浏览器里过掉验证后重试，脚本不会自动过验证）`),
      2,
      blocked,
    )
  }
  if (run.exitCode !== 0) {
    throw new BridgeCliError(`catalog.mjs 退出码 ${run.exitCode}：${detail}`, run.exitCode)
  }
  if (payload === undefined || payload.ok !== true) {
    throw new BridgeCliError(`catalog.mjs 成功退出但没有可解析的 JSON 结果行：${run.stdout.trim().slice(0, 400)}`, 1)
  }
  return payload
}

/**
 * List the categories a factory or catalog page offers, without touching any
 * offer card.
 * @param ctx - Cordis context carrying the subprocess service.
 * @param config - resolved plugin configuration.
 * @param signal - caller cancellation propagated to the child.
 * @param url - factory or catalog URL to inspect.
 * @returns the category rows in page order.
 */
export async function listCatalogCategories(
  ctx: Context,
  config: ResolvedSourcingConfig,
  signal: AbortSignal,
  url: string,
): Promise<readonly CatalogCategory[]> {
  const payload = await runCatalogCommand(ctx, config, signal, ['categories', url])
  const raw = Array.isArray(payload.categories) ? payload.categories : undefined
  if (raw === undefined) {
    throw new BridgeCliError('catalog.mjs categories 结果缺少 categories 数组', 1)
  }
  const categories: CatalogCategory[] = []
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    if (typeof record.name !== 'string' || record.name.length === 0) continue
    categories.push(typeof record.count === 'number' ? { name: record.name, count: record.count } : { name: record.name })
  }
  return categories
}

/**
 * Coerce one `catalog.json` entry into an offer, dropping malformed rows.
 * @param entry - one raw catalog entry.
 * @param outDir - absolute run directory that relative image paths resolve against.
 * @returns the mapped offer, or undefined when the entry is not a usable offer.
 */
function readCatalogItem(entry: unknown, outDir: string): CatalogItem | undefined {
  if (typeof entry !== 'object' || entry === null) return undefined
  const record = entry as Record<string, unknown>
  const offerId = record.offer_id
  const productUrl = record.product_url
  const imagePath = record.image_path
  if (typeof offerId !== 'string' || offerId.length === 0) return undefined
  if (typeof productUrl !== 'string' || productUrl.length === 0) return undefined
  if (typeof imagePath !== 'string' || imagePath.length === 0) return undefined
  return {
    offerId,
    title: typeof record.title === 'string' ? record.title : '',
    productUrl,
    imageUrl: typeof record.image_url === 'string' ? record.image_url : '',
    imagePath: isAbsolute(imagePath) ? imagePath : join(outDir, imagePath),
  }
}

/**
 * Read and validate the `catalog.json` a `list` run wrote.
 * @param catalogPath - absolute catalog.json path from the success line.
 * @param outDir - absolute run directory that relative image paths resolve against.
 * @param fallbackRunId - run id from the success line, used when the file omits one.
 * @returns the projected listing.
 */
async function readCatalogFile(catalogPath: string, outDir: string, fallbackRunId: string): Promise<CatalogListing> {
  const parsed: unknown = JSON.parse(await readFile(catalogPath, 'utf8'))
  if (typeof parsed !== 'object' || parsed === null) {
    throw new BridgeCliError('catalog.json 不是一个 JSON 对象', 1)
  }
  const record = parsed as Record<string, unknown>
  const raw = Array.isArray(record.items) ? record.items : undefined
  if (raw === undefined) {
    throw new BridgeCliError('catalog.json 缺少 items 数组', 1)
  }
  return {
    runId: typeof record.run_id === 'string' ? record.run_id : fallbackRunId,
    sourceUrl: typeof record.source_url === 'string' ? record.source_url : '',
    category: typeof record.category === 'string' ? record.category : '',
    outDir,
    items: raw.map(entry => readCatalogItem(entry, outDir)).filter(item => item !== undefined),
  }
}

/**
 * Collect up to `limit` offers of one category, with each main image already
 * downloaded into the catalog run directory.
 * @param ctx - Cordis context carrying the subprocess service.
 * @param config - resolved plugin configuration.
 * @param signal - caller cancellation propagated to the child.
 * @param request - source URL, category filter, and offer cap.
 * @returns the projected listing read back from `catalog.json`.
 */
export async function listCatalogOffers(
  ctx: Context,
  config: ResolvedSourcingConfig,
  signal: AbortSignal,
  request: { readonly url: string; readonly category: string; readonly limit: number },
): Promise<CatalogListing> {
  const payload = await runCatalogCommand(ctx, config, signal, [
    'list',
    request.url,
    '--category',
    request.category,
    '--limit',
    String(request.limit),
  ])
  if (typeof payload.catalog !== 'string' || typeof payload.out_dir !== 'string' || typeof payload.run_id !== 'string') {
    throw new BridgeCliError('catalog.mjs list 结果缺少 run_id/out_dir/catalog 字段', 1)
  }
  return readCatalogFile(payload.catalog, payload.out_dir, payload.run_id)
}

/**
 * Resolve direct 1688 detail URLs into offers and downloaded main images.
 * @param ctx - Cordis context carrying the subprocess service.
 * @param config - resolved plugin configuration.
 * @param signal - caller cancellation propagated to the child.
 * @param urls - direct 1688 offer URLs in screening order.
 * @returns the projected listing read back from `catalog.json`.
 */
export async function listDirectOffers(
  ctx: Context,
  config: ResolvedSourcingConfig,
  signal: AbortSignal,
  urls: readonly string[],
): Promise<CatalogListing> {
  const payload = await runCatalogCommand(ctx, config, signal, ['offers'], `${JSON.stringify({ urls })}\n`)
  if (typeof payload.catalog !== 'string' || typeof payload.out_dir !== 'string' || typeof payload.run_id !== 'string') {
    throw new BridgeCliError('catalog.mjs offers 结果缺少 run_id/out_dir/catalog 字段', 1)
  }
  return readCatalogFile(payload.catalog, payload.out_dir, payload.run_id)
}
