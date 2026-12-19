/**
 * The screening loop: pull one 1688 category's offers, push each main image
 * through the Dewu bridge, ask the Ark judge whether any Top5 result is the
 * same product, and append the conclusion to the durable report.
 *
 * Offers are searched one at a time per phone. A configured `devices` list
 * runs one worker per adb serial; an empty list is one worker on bridge.py's
 * default first device. Each worker waits a jittered gap between its own
 * searches. The Top5 judgement needs no phone, so it runs in the background
 * and the phone moves straight on to its next search; the run settles once
 * every judgement has been recorded. Dewu returns different results per
 * phone and per search, so a no-match is re-queued for `qualifiedRechecks`
 * other phones before it is recorded as qualified; any match wins.
 *
 * A Dewu risk-control block (exit 2) or a missing serial (exit 3
 * `device_unavailable`) stops only that worker and returns its in-flight
 * offer to the shared queue. Remaining workers drain returned offers; a
 * recheck whose remaining phones all stopped is recorded as failed. Stopped
 * devices are not retried and captchas are not handled. A 1688 catalog block still fails the whole run. Everything
 * concluded so far is already on disk, and re-running the same command
 * resumes from `state.json`: offers with a verdict are skipped, `failed`
 * offers the listing returns again are re-screened and their row replaced.
 *
 * Images are copied through `node:fs/promises` rather than `ctx.fs`, because
 * the sources are the two external bridge trees outside the tenant sandbox
 * root; the bypass is limited to those trees and the configured report root.
 * @module @deepseek-ai/dsh-experimental-tool-dewu-sourcing/run
 */

import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { BridgeCliError, readManifest, runBridgeSearch, warmUpAdbServer } from '@deepseek-ai/dsh-experimental-tool-dewu-bridge'
import type { DewuProductCard } from '@deepseek-ai/dsh-experimental-tool-dewu-bridge'
import type { CatalogItem } from './catalog.ts'
import { listCatalogOffers, listDirectOffers } from './catalog.ts'
import type { ResolvedSourcingConfig } from './config.ts'
import { judgeSameProduct, resolveJudgeApiKey } from './judge.ts'
import { managedBaseUrl, readManagedKey, readManagedModelRoute } from '@deepseek-ai/dsh-util-values/managed-model-routing'
import type { JudgeCandidate } from './judge.ts'
import { readSourcingRows, resolveReportDir, tallySourcing, writeSourcingReport } from './report.ts'
import type { SourcingRow, SourcingTally } from './report.ts'
import { appendDewuResultMeta, buildDewuResultMeta } from './result-meta.ts'

/** Fraction of `searchGapMs` the inter-search delay is jittered by, either way. */
const SEARCH_GAP_JITTER = 0.4
/** Media types accepted for a judge image, keyed by file extension. */
const MEDIA_TYPE_BY_EXTENSION: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}

/** One catalog source in a mixed screening run. */
export interface CatalogSourcingSource {
  readonly kind: 'catalog'
  /** 1688 factory or catalog URL. */
  readonly url: string
  /** Category to screen, matched by inclusion inside catalog.mjs. */
  readonly category: string
  /** Maximum offers to screen from this catalog. */
  readonly limit: number
}

/** One direct 1688 product source in a mixed screening run. */
export interface ProductSourcingSource {
  readonly kind: 'product'
  /** Canonical 1688 detail URL. */
  readonly url: string
  /** Numeric offer id extracted at the tool boundary. */
  readonly offerId: string
}

/** One source in a mixed screening run. */
export type SourcingSource = CatalogSourcingSource | ProductSourcingSource

/** What one screening run should cover. */
export type SourcingRequest =
  | { readonly url: string; readonly category: string; readonly limit: number }
  | { readonly sources: readonly SourcingSource[] }

/** How many qualified offers `renderSourcingJobOutput` embeds with main-image markdown. */
export const QUALIFIED_GALLERY_LIMIT = 10

/** One qualified offer projected into the job-output gallery. */
export interface QualifiedGalleryItem {
  /** Offer title from the 1688 card. */
  readonly title: string
  /** Canonical 1688 detail link. */
  readonly productUrl: string
  /** Absolute path of the copied 1688 main image, when the run saved one. */
  readonly imagePath?: string
}

/** Settled outcome of one screening run. */
export interface SourcingRunResult {
  /** Absolute report directory holding `report.csv`, `qualified.txt`, and `state.json`. */
  readonly reportDir: string
  /** Absolute `report.csv` path. */
  readonly reportPath: string
  /** Offers the catalog listed for this run. */
  readonly listed: number
  /** Offers already concluded by an earlier run of the same command. */
  readonly skipped: number
  /** Per-status counts across every concluded offer, including earlier runs. */
  readonly tally: SourcingTally
  /**
   * Qualified offers in screening order, for the job-output gallery the model
   * pastes into the assistant reply (main image + 1688 link).
   */
  readonly qualified: readonly QualifiedGalleryItem[]
  /** Every concluded offer in screening order (feeds the structured result panel). */
  readonly rows: readonly SourcingRow[]
  /** Wall-clock screening duration in milliseconds. */
  readonly elapsedMs: number
  /** Why the batch stopped before screening every listed offer. */
  readonly stoppedReason?: string
}

/**
 * Abort-aware jittered delay between two Dewu searches.
 * @param baseMs - configured base gap.
 * @param signal - caller cancellation; resolves early instead of rejecting.
 */
function throttle(baseMs: number, signal: AbortSignal): Promise<void> {
  const jitter = 1 + (Math.random() * 2 - 1) * SEARCH_GAP_JITTER
  const ms = Math.max(0, Math.round(baseMs * jitter))
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      resolve()
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** Read the live abort state outside TypeScript's stale readonly-property narrowing. */
function abortRequested(signal: AbortSignal): boolean {
  return signal.aborted
}

/**
 * Copy one bridge artifact into the report tree, tolerating a file the
 * manifest names but the run directory no longer holds.
 * @param from - absolute source path in a bridge tree.
 * @param to - absolute destination path in the report tree.
 * @returns whether the file was copied.
 */
async function copyArtifact(from: string, to: string): Promise<boolean> {
  try {
    await copyFile(from, to)
    return true
  } catch (error: unknown) {
    // The artifact is optional evidence for the human reviewer; its absence
    // must not drop the offer's own conclusion.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

/**
 * Load the Dewu Top5 crops the judge compares against, skipping cards the
 * bridge did not crop.
 * @param runDir - absolute bridge run directory.
 * @param top5 - Top5 cards from the run manifest.
 * @returns the candidates in rank order.
 */
async function loadJudgeCandidates(runDir: string, top5: readonly DewuProductCard[]): Promise<JudgeCandidate[]> {
  const candidates: JudgeCandidate[] = []
  for (const card of top5) {
    if (card.imagePath === undefined || card.imagePath.length === 0) continue
    const mediaType = MEDIA_TYPE_BY_EXTENSION[extname(card.imagePath).toLowerCase()]
    if (mediaType === undefined) continue
    let data: Uint8Array
    try {
      data = await readFile(join(runDir, card.imagePath))
    } catch (error: unknown) {
      // A crop the manifest names but the run dir lost: judge on the rest.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    candidates.push({ rank: card.rank, data, mediaType })
  }
  return candidates
}

/**
 * One offer after its Dewu search: either already concluded (empty result,
 * nothing to compare), or waiting on the vision judge. The judge needs no
 * phone, so the caller runs it off the device's critical path.
 */
type SearchedOffer =
  | { readonly kind: 'settled'; readonly row: SourcingRow }
  | { readonly kind: 'judge'; readonly judge: () => Promise<SourcingRow> }

/** One offer waiting for a phone, with the phones that already searched it and found no match. */
interface ScreenTask {
  /** The offer to search. */
  readonly item: CatalogItem
  /** Serials (undefined = default device) whose search of this offer concluded "no match". */
  readonly searchedOn: ReadonlyArray<string | undefined>
}

/**
 * Say in the row which phones took part once an offer was searched on more
 * than one, so a reviewer sees a "no match" was confirmed and by whom.
 * @param row - the final search's conclusion.
 * @param searchedOn - every phone that searched the offer, in order, the final one last.
 * @returns the row, noted when more than one phone searched it.
 */
function annotateRecheck(row: SourcingRow, searchedOn: ReadonlyArray<string | undefined>): SourcingRow {
  if (searchedOn.length < 2) return row
  const phones = searchedOn.map(deviceLabel).join('、')
  switch (row.status) {
    case 'qualified':
      return { ...row, note: `${row.note ?? '无同款'}；${String(searchedOn.length)} 台手机复核均无同款（${phones}）` }
    case 'matched':
      return { ...row, note: `前 ${String(searchedOn.length - 1)} 台手机无同款，${deviceLabel(searchedOn.at(-1))} 复核命中（${phones}）` }
    case 'failed':
      return { ...row, note: `复核时失败（${phones}）：${row.note ?? ''}` }
    /* v8 ignore next -- closed SourcingStatus union */
    default:
      return assertNever(row.status, 'SourcingRow status')
  }
}

/**
 * The durable `failed` row for an offer whose search or judge threw.
 * @param item - the offer being screened.
 * @param error - what went wrong.
 * @returns a row the next run re-screens.
 */
function failedRow(item: CatalogItem, error: unknown): SourcingRow {
  return {
    offerId: item.offerId,
    title: item.title,
    productUrl: item.productUrl,
    status: 'failed',
    note: error instanceof Error ? error.message : String(error),
  }
}

/**
 * Search Dewu with one offer's main image on one phone, and hand back the
 * Top5 judgement as a separate step that no longer needs the phone.
 * @param ctx - Cordis context carrying the subprocess service.
 * @param config - resolved plugin configuration.
 * @param apiKey - Ark bearer token for the judge.
 * @param reportDir - absolute report directory receiving the copied artifacts.
 * @param item - the offer being screened, with its main image already on disk.
 * @param signal - cooperative cancellation.
 * @param serial - adb serial this offer should run on; omitted for the default device.
 * @returns the settled row, or the pending judgement that yields it.
 */
async function searchOffer(
  ctx: Context,
  config: ResolvedSourcingConfig,
  apiKey: string,
  reportDir: string,
  item: CatalogItem,
  signal: AbortSignal,
  serial?: string,
): Promise<SearchedOffer> {
  const base = { offerId: item.offerId, title: item.title, productUrl: item.productUrl }
  const extension = extname(item.imagePath).toLowerCase() === '.png' ? '.png' : '.jpg'
  const imageFile = join('images', `${item.offerId}${extension}`)
  const copiedImage = await copyArtifact(item.imagePath, join(reportDir, imageFile))

  // --post-count 0: the paged results are not screened, and skipping that
  // scroll is one less risk-control exposure per offer.
  const search = await runBridgeSearch(ctx, config.dewu, signal, item.imagePath, 0, serial)
  const manifest = await readManifest(search.manifestPath)
  const screenshotFile = join('dewu', `${item.offerId}-result.png`)
  const copiedScreenshot = await copyArtifact(join(search.runDir, 'result_page.png'), join(reportDir, screenshotFile))
  const evidence = {
    ...copiedImage ? { imageFile } : {},
    ...copiedScreenshot ? { dewuScreenshot: screenshotFile } : {},
  }

  if (manifest.empty || manifest.top5.length === 0) {
    return {
      kind: 'settled',
      row: { ...base, ...evidence, status: 'qualified', note: manifest.empty ? '得物未找到相似商品' : '结果页未解析到商品卡' },
    }
  }

  // The crops live in the bridge run dir, which the next search on this phone
  // does not touch, so reading them later from the judge is safe.
  const judge = async (): Promise<SourcingRow> => {
    const candidates = await loadJudgeCandidates(search.runDir, manifest.top5)
    if (candidates.length === 0) {
      return { ...base, ...evidence, status: 'failed', note: '得物 Top5 没有可比对的裁图，无法判定同款' }
    }
    const query = await readFile(item.imagePath)
    const outcome = await judgeSameProduct(
      {
        baseUrl: config.judgeBaseUrl,
        model: config.judgeModel,
        timeoutMs: config.judgeTimeoutMs,
        reasoningEffort: config.judgeReasoningEffort,
        attempts: config.judgeAttempts,
      },
      apiKey,
      {
        data: query,
        /* v8 ignore next -- extension is remapped to `.png` / `.jpg` above, both present in MEDIA_TYPE_BY_EXTENSION */
        mediaType: MEDIA_TYPE_BY_EXTENSION[extension] ?? 'image/jpeg',
      },
      candidates,
      signal,
    )
    switch (outcome.kind) {
      case 'none':
        return { ...base, ...evidence, status: 'qualified', note: `Top${String(manifest.top5.length)} 内无同款` }
      case 'match':
        return {
          ...base,
          ...evidence,
          status: 'matched',
          matchRank: outcome.rank,
          matchTitle: manifest.top5.find(card => card.rank === outcome.rank)?.title ?? '',
        }
      case 'failed':
        return { ...base, ...evidence, status: 'failed', note: outcome.reason }
      /* v8 ignore next -- closed JudgeOutcome union; assertNever is the exhaustiveness backstop */
      default:
        return assertNever(outcome, 'judgeSameProduct outcome')
    }
  }
  return { kind: 'judge', judge }
}

/**
 * Serialize async report mutations so parallel device workers cannot interleave
 * queue shifts or `state.json` rewrites.
 * @returns a function that runs one exclusive async job at a time.
 */
function createExclusive(): <T>(work: () => Promise<T> | T) => Promise<T> {
  let tail: Promise<void> = Promise.resolve()
  return <T>(work: () => Promise<T> | T): Promise<T> => {
    const run = tail.then(work, work)
    tail = run.then(() => undefined, () => undefined)
    return run
  }
}

/**
 * Label one worker for stop-reason text.
 * @param serial - bound adb serial, or undefined for the default device.
 * @returns a short Chinese device label.
 */
function deviceLabel(serial: string | undefined): string {
  return serial === undefined ? '默认设备' : `设备 ${serial}`
}

/**
 * Screen one 1688 category against Dewu and leave a complete report on disk.
 *
 * Offers already concluded by an earlier run of the same URL and category are
 * skipped. A Dewu risk-control block or a missing serial stops only that
 * phone's worker; remaining phones drain the shared queue after current
 * searches settle. A 1688 catalog failure still rejects the whole run.
 * @param ctx - Cordis context carrying the subprocess service.
 * @param config - resolved plugin configuration.
 * @param request - the URL, category, and offer cap to screen.
 * @param signal - cooperative cancellation.
 * @returns the report location, per-status tally, qualified gallery, and any stop reason.
 * @throws when the Ark key is unset, or when the catalog CLI fails.
 */
export async function runSourcing(
  ctx: Context,
  config: ResolvedSourcingConfig,
  request: SourcingRequest,
  signal: AbortSignal,
): Promise<SourcingRunResult> {
  const startedAt = Date.now()
  const route = readManagedModelRoute('dewuJudge')
  if (route) config = { ...config, judgeBaseUrl: managedBaseUrl(route), judgeModel: route.model }
  const apiKey = route ? readManagedKey(route) : resolveJudgeApiKey(config.judgeApiKeyEnv)
  if (apiKey === undefined) {
    throw /* plain-error: runSourcing throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`筛款无法开始：同款判定需要环境变量 ${config.judgeApiKeyEnv}，当前未设置`)
  }
  const sources: readonly SourcingSource[] = 'sources' in request
    ? request.sources
    : [{ kind: 'catalog', url: request.url, category: request.category, limit: request.limit }]
  const singleCatalog = sources.length === 1 && sources[0]?.kind === 'catalog' ? sources[0] : undefined
  const sourceIdentity = singleCatalog?.url ?? JSON.stringify(sources)
  const categoryIdentity = singleCatalog?.category ?? (sources.every(source => source.kind === 'product') ? 'products' : 'mixed')
  const reportDir = resolveReportDir(config.reportRoot, sourceIdentity, categoryIdentity)
  const rows = [...await readSourcingRows(reportDir)]
  // A `failed` row reached no verdict, so a re-run screens that offer again
  // and its new row replaces the failed one; only real verdicts are kept.
  const concluded = new Set(rows.filter(row => row.status !== 'failed').map(row => row.offerId))
  await mkdir(join(reportDir, 'images'), { recursive: true })
  await mkdir(join(reportDir, 'dewu'), { recursive: true })

  const directSources = sources.filter((source): source is ProductSourcingSource => source.kind === 'product')
  const directListing = directSources.length === 0
    ? undefined
    : await listDirectOffers(ctx, config, signal, directSources.map(source => source.url))
  const directById = new Map(directListing?.items.map(item => [item.offerId, item]))
  const items: CatalogItem[] = []
  const seen = new Set<string>()
  for (const source of sources) {
    if (source.kind === 'product') {
      const item = directById.get(source.offerId)
      if (item === undefined) throw /* plain-error: runSourcing throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`catalog.mjs offers 没有返回商品 ${source.offerId}`)
      if (!seen.has(item.offerId)) { items.push(item); seen.add(item.offerId) }
      continue
    }
    const listing = await listCatalogOffers(ctx, config, signal, source)
    for (const item of listing.items) {
      if (!seen.has(item.offerId)) { items.push(item); seen.add(item.offerId) }
    }
  }
  const slots: ReadonlyArray<string | undefined> = config.devices.length === 0
    ? [undefined]
    : config.devices
  // A "no match" only counts once this many *other* phones also found none.
  const rechecks = Math.max(0, Math.min(Math.floor(config.qualifiedRechecks), slots.length - 1))
  const queue: ScreenTask[] = items
    .filter(item => !concluded.has(item.offerId))
    .map(item => ({ item, searchedOn: [] }))
  const pendingAtStart = queue.length
  const state = { sourceUrl: sourceIdentity, category: categoryIdentity }
  const stopReasons: string[] = []
  const live = new Set(slots)
  const searchedSerials = new Set<string | undefined>()
  const exclusive = createExclusive()

  // Tasks taken off the queue whose outcome (row or re-queued recheck) is not
  // in yet. A worker with nothing it may take waits while this is non-zero,
  // because a settling judgement can still hand it a recheck.
  let inFlight = 0
  let wake: () => void = () => undefined
  let changed = new Promise<void>((resolve) => { wake = resolve })
  const notify = (): void => {
    const resolve = wake
    changed = new Promise<void>((next) => { wake = next })
    resolve()
  }
  signal.addEventListener('abort', notify, { once: true })

  /**
   * Take the first queued task this phone has not already searched.
   * @param serial - the asking worker's serial.
   * @returns the task, or undefined when none is eligible right now.
   */
  const take = (serial: string | undefined): ScreenTask | undefined => {
    const index = queue.findIndex(task => !task.searchedOn.includes(serial))
    if (index < 0) return undefined
    const [task] = queue.splice(index, 1)
    inFlight += 1
    return task
  }
  const requeue = (task: ScreenTask, front: boolean): void => {
    if (front) queue.unshift(task)
    else queue.push(task)
    inFlight -= 1
    notify()
  }

  const recordRow = (row: SourcingRow): Promise<void> => exclusive(async () => {
    const previous = rows.findIndex(existing => existing.offerId === row.offerId)
    if (previous >= 0) rows.splice(previous, 1)
    rows.push(row)
    await writeSourcingReport(reportDir, { ...state, rows })
  })

  // Judgements run in the background so a phone starts its next search while
  // the vision model is still looking at the previous Top5. Each promise
  // carries its own handler at once; a report-write failure is kept and
  // rethrown after every judgement has settled.
  const judgements: Promise<void>[] = []
  const judgementErrors: unknown[] = []
  // A row whose report write rejects is kept as a `failed` row instead, so one
  // bad write costs that offer a re-screen rather than the whole run.
  const recordOrFail = async (item: CatalogItem, row: SourcingRow): Promise<void> => {
    try {
      await recordRow(row)
    } catch (error: unknown) {
      await recordRow(failedRow(item, error))
    }
  }
  /**
   * Settle one search's row. A "no match" that still owes rechecks goes back
   * to the queue for a phone that has not searched it; anything else, or the
   * last confirming search, is recorded.
   * @param task - the task that was searched.
   * @param serial - the phone that searched it.
   * @param row - that search's conclusion.
   */
  const conclude = async (task: ScreenTask, serial: string | undefined, row: SourcingRow): Promise<void> => {
    const searchedOn = [...task.searchedOn, serial]
    if (row.status === 'qualified' && searchedOn.length <= rechecks) {
      // Front of the queue, so a half-confirmed offer finishes before new ones start.
      requeue({ item: task.item, searchedOn }, true)
      return
    }
    try {
      await recordOrFail(task.item, annotateRecheck(row, searchedOn))
    } finally {
      inFlight -= 1
      notify()
    }
  }

  /**
   * Record as failed every queued recheck no live phone may take any more
   * (the phones it still needs were stopped). A re-run screens them again.
   */
  const resolveStranded = async (): Promise<void> => {
    for (;;) {
      const stranded = queue.filter(task => task.searchedOn.length > 0 && [...live].every(serial => task.searchedOn.includes(serial)))
      if (stranded.length === 0) return
      for (const task of stranded) queue.splice(queue.indexOf(task), 1)
      for (const task of stranded) {
        await recordOrFail(task.item, failedRow(
          task.item,
          `${deviceLabel(task.searchedOn[0])} 无同款，但没有其他在线手机复核；下次重跑会重新筛`,
        ))
      }
      notify()
    }
  }

  const settleInBackground = (task: ScreenTask, serial: string | undefined, judge: () => Promise<SourcingRow>): void => {
    judgements.push(
      judge()
        .catch((error: unknown) => failedRow(task.item, error))
        .then(row => conclude(task, serial, row))
        .catch((error: unknown) => { judgementErrors.push(error) }),
    )
  }

  /**
   * Drain the shared queue on one phone until nothing is left anywhere, the
   * run is cancelled, or that phone hits a risk-control / missing-device stop.
   * The phone is released as soon as its Dewu search settles; the judgement
   * finishes in the background and may hand a recheck to another phone.
   * @param serial - adb serial for this worker, or undefined for the default device.
   */
  const runWorker = async (serial: string | undefined): Promise<void> => {
    for (;;) {
      if (signal.aborted) return
      const task = take(serial)
      if (task === undefined) {
        // A recheck re-queued after its other phones stopped would otherwise
        // leave this worker waiting on a task nobody can take.
        await resolveStranded()
        if (queue.length === 0 && inFlight === 0) return
        if (queue.some(queued => !queued.searchedOn.includes(serial))) continue
        // Capture the wake-up before yielding so a notify cannot slip past.
        const next = changed
        await next
        continue
      }
      if (searchedSerials.has(serial)) await throttle(config.searchGapMs, signal)
      if (abortRequested(signal)) {
        requeue(task, true)
        return
      }
      searchedSerials.add(serial)
      let searched: SearchedOffer
      try {
        searched = await searchOffer(ctx, config, apiKey, reportDir, task.item, signal, serial)
      } catch (error: unknown) {
        if (error instanceof BridgeCliError && (error.exitCode === 2 || error.deviceUnavailable)) {
          stopReasons.push(`${deviceLabel(serial)}：${error.message}`)
          live.delete(serial)
          requeue(task, true)
          await resolveStranded()
          return
        }
        await conclude(task, serial, failedRow(task.item, error))
        continue
      }
      if (searched.kind === 'settled') await conclude(task, serial, searched.row)
      else settleInBackground(task, serial, searched.judge)
    }
  }

  if (queue.length === 0) {
    await writeSourcingReport(reportDir, { ...state, rows })
  } else {
    // Warm the shared adb daemon up front, on every run. Multiple devices race
    // to cold-start it, and a single device cold-starts it from inside its own
    // bridge.py child, whose managed Job then owns a daemon meant to outlive
    // every search.
    await warmUpAdbServer(ctx, signal)
    await Promise.all(slots.map(serial => runWorker(serial)))
    await Promise.all(judgements)
    if (judgementErrors.length > 0) throw judgementErrors[0]
    await writeSourcingReport(reportDir, { ...state, rows })
  }

  let stoppedReason: string | undefined
  if (signal.aborted) stoppedReason = '筛款被取消'
  else if (stopReasons.length > 0) stoppedReason = stopReasons.join('；')

  return {
    reportDir,
    reportPath: join(reportDir, 'report.csv'),
    listed: items.length,
    skipped: items.length - pendingAtStart,
    tally: tallySourcing(rows),
    qualified: projectQualifiedGallery(reportDir, rows),
    rows,
    elapsedMs: Date.now() - startedAt,
    ...stoppedReason === undefined ? {} : { stoppedReason },
  }
}

/**
 * Project concluded qualified rows into the job-output gallery list.
 * @param reportDir - absolute run directory holding copied main images.
 * @param rows - every concluded offer in screening order.
 * @returns qualified gallery items in the same order.
 */
export function projectQualifiedGallery(
  reportDir: string,
  rows: readonly SourcingRow[],
): readonly QualifiedGalleryItem[] {
  return rows
    .filter(row => row.status === 'qualified')
    .map(row => ({
      title: row.title,
      productUrl: row.productUrl,
      ...row.imageFile === undefined ? {} : { imagePath: markdownLocalImagePath(join(reportDir, row.imageFile)) },
    }))
}

/**
 * Normalize a Host filesystem path for markdown image destinations: keep the
 * drive or UNC root, but use `/` separators so CommonMark does not eat
 * Windows backslash escapes inside `![](...)`.
 * @param path - absolute path of a copied main image.
 * @returns the path spelled for an assistant-markdown image destination.
 */
export function markdownLocalImagePath(path: string): string {
  if (/^[A-Za-z]:/.test(path)) return `${path[0]}:${path.slice(2).replaceAll('\\', '/')}`
  if (path.startsWith('\\\\')) return `//${path.slice(2).replaceAll('\\', '/')}`
  return path
}

/**
 * Escape characters that would break a markdown link label or image alt.
 * @param text - raw offer title.
 * @returns a single-line label safe inside `[...]` / `![...]`.
 */
function markdownLabel(text: string): string {
  const compact = text.replaceAll(/[\r\n]+/g, ' ').trim()
  const clipped = compact.length > 48 ? `${compact.slice(0, 48)}…` : compact
  return (clipped.length > 0 ? clipped : '商品').replaceAll('[', '\\[').replaceAll(']', '\\]')
}

/**
 * Render one settled run for `job_output`: statistics, then a qualified
 * gallery the model must paste into the assistant reply (main-image markdown
 * plus a 1688 link per offer).
 * @param result - the settled screening run.
 * @returns UTF-8 text consumed by the jobs controller.
 */
export function renderSourcingJobOutput(result: SourcingRunResult): string {
  const { tally } = result
  const lines = [
    `筛款完成：✅ 无同款 ${String(tally.qualified)} / ⚠️ 有同款 ${String(tally.matched)} / ❌ 筛选异常 ${String(tally.failed)}`
    + `（本次列出 ${String(result.listed)} 个，跳过已完成 ${String(result.skipped)} 个，报告累计 ${String(tally.total)} 行）。`
    + `报告：${result.reportPath}`,
  ]
  if (result.stoppedReason !== undefined) {
    lines.push(`整批已提前停止：${result.stoppedReason}。已完成的结论都已落盘，处理完后重跑同一条命令会跳过它们。`)
  }
  if (result.qualified.length === 0) {
    lines.push('无同款清单：无。')
  } else {
    lines.push('无同款清单（✅ 可做。把下面带主图与链接的条目原样写入回复；不要改成只有标题的表格）：')
    const shown = result.qualified.slice(0, QUALIFIED_GALLERY_LIMIT)
    shown.forEach((item, index) => {
      const label = markdownLabel(item.title)
      const rank = String(index + 1)
      if (item.imagePath !== undefined) {
        lines.push(`${rank}. ![${label}](${item.imagePath})`)
        lines.push(`[${label}](${item.productUrl})`)
      } else {
        lines.push(`${rank}. [${label}](${item.productUrl})`)
      }
    })
    const omitted = result.qualified.length - shown.length
    if (omitted > 0) {
      lines.push(`另有 ${String(omitted)} 款无同款未嵌入主图，见报告 ${result.reportPath}。`)
    }
  }
  return appendDewuResultMeta(lines.join('\n'), buildDewuResultMeta({
    elapsedMs: result.elapsedMs,
    reportDir: result.reportDir,
    reportPath: result.reportPath,
    rows: result.rows,
  }))
}
