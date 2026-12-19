/**
 * Model-facing `dewu_image_search` tool: pushes one product photo through the
 * external dewu-bridge CLI (a USB-tethered Android phone driven over `adb`),
 * runs the Dewu app's image search, and returns the Top5 plus post-Top product
 * cards together with the result screenshot and cropped product images.
 *
 * Each USB phone is a physical resource. bridge.py holds a lock per adb
 * serial and reports exit 3 while another search holds that serial, or when
 * `--serial` names a device that is not online (`device_unavailable`). This
 * tool retries a busy lock within `lockWaitMs` and fails a missing device
 * immediately. bridge.py must never run interactively here, hence the
 * mandatory `--auto --json` flags.
 *
 * Reads and writes under `bridgeRoot` / `inboxDir` deliberately use
 * `node:fs/promises` instead of `ctx.fs`: the filesystem service is confined
 * to the tenant sandbox root, and the bridge tree lives outside it by design.
 * This bypass is limited to the two configured directories.
 *
 * Stateless — nothing is appended to the session log beyond the tool-call
 * events the registry owns. Named exports preserve loader injection metadata.
 * @module @deepseek-ai/dsh-experimental-tool-dewu-bridge
 */

import { spawn as spawnDetached } from 'node:child_process'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import { AttachmentId, IMAGE_ATTACHMENT_REF_BASE_SCHEMA_PROPERTIES, isImageAdmissionError } from '@deepseek-ai/dsh-attachment'
import type { ImageAttachmentRef, ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { latestUserImageRefs } from '@deepseek-ai/dsh-llm/content'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { SubprocessHandle, SubprocessOutcome } from '@deepseek-ai/dsh-subprocess'

/** Cordis plugin name. */
export const name = 'tool-dewu-bridge'
/** Services this plugin requires before it can register the tool. */
export const inject = ['tools', 'subprocess']

/** Cap on each bridge.py stdio stream retained for diagnostics. */
const BRIDGE_OUTPUT_MAX_BYTES = 64 * 1024
/** Terminate-escalation grace period for one bridge.py run. */
const BRIDGE_GRACE_MS = 5_000
/**
 * Environment forced on bridge.py so its stdio is UTF-8. The collected streams
 * are decoded as UTF-8; CPython otherwise encodes a piped stdout/stderr with
 * the host ANSI code page, so on a Chinese Windows host every non-ASCII byte of
 * a bridge diagnostic reaches the model as U+FFFD and the original message is
 * unrecoverable. Not configurable: the decoder on this side is fixed.
 */
const BRIDGE_CHILD_ENV = { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } as const

/** Plugin config for the `dewu_image_search` tool. */
export interface Config {
  /** Root of the dewu-bridge checkout containing bridge.py; also the child cwd. */
  bridgeRoot?: string
  /** Python executable used to run bridge.py; a bare PATH name or an absolute path. */
  python?: string
  /** Directory where session-attachment query images are materialized. Defaults to `<bridgeRoot>/out/inbox`. */
  inboxDir?: string
  /** `--post-count` forwarded to bridge.py; the per-call argument overrides it. */
  postCount?: number
  /** `--timeout` (seconds) forwarded to bridge.py for waiting on search results. */
  waitTimeoutSec?: number
  /** Whole-call budget in milliseconds, attached as the tool's `timeoutMs`. */
  timeoutMs?: number
  /** Total time to keep retrying while another caller holds the phone lock. */
  lockWaitMs?: number
  /** Delay between phone-lock retries. */
  lockRetryMs?: number
  /**
   * Whether run images reach the model: `auto` gates on the calling route declaring image input, `always`
   * forces them, `never` skips attaching entirely.
   */
  attachImages?: string
}

/** Schemastery validator/default for {@link Config}. */
export const Config: Schema<Config> = z.object({
  bridgeRoot: z.string().default('D:\\hyk_sort\\workspace\\dewu-bridge').description('dewu-bridge checkout root; child cwd for bridge.py.'),
  python: z.string().default('python').description('Python executable that runs bridge.py (bare PATH name or absolute path).'),
  inboxDir: z.string().description('Directory where session-attachment query images are written. Defaults to <bridgeRoot>/out/inbox.'),
  postCount: z.number().default(3).description('--post-count forwarded to bridge.py (products collected after Top5; 0 disables).'),
  waitTimeoutSec: z.number().default(35).description('--timeout in seconds forwarded to bridge.py.'),
  timeoutMs: z.number().default(240_000).description('Whole-call budget in milliseconds, attached as the tool timeoutMs.'),
  lockWaitMs: z.number().default(180_000).description('Total milliseconds to keep retrying while the phone lock is held elsewhere.'),
  lockRetryMs: z.number().default(3_000).description('Delay in milliseconds between phone-lock retries.'),
  attachImages: z.string().default('auto').description('auto | always | never: whether run images reach the model (auto checks the calling route for image input).'),
})

/** Config after schemastery applies field defaults; `inboxDir` resolves against `bridgeRoot`. */
export type ResolvedConfig = Required<Omit<Config, 'inboxDir' | 'attachImages'>> & {
  inboxDir: string
  attachImages: 'auto' | 'always' | 'never'
}

/** `dewu_image_search` tool arguments. */
export interface DewuImageSearchArgs {
  /** Absolute path of the query image on the bridge machine. Omit to use the latest user-attached session image. */
  imagePath?: string
  /** Overrides the configured post-count for this call; 0 disables post-Top collection. */
  postCount?: number
  /** adb serial of the phone to drive. Omit to use bridge.py's default first online device. */
  serial?: string
}

/** One product card on the search result grid. */
export interface DewuProductCard {
  /** Result position reported by the bridge (1-based). */
  rank: number
  /** Product title text. */
  title: string
  /** Current price text, e.g. `¥279`. */
  price: string
  /** Original (pre-discount) price text when the card shows one. */
  originalPrice?: string
  /** Sales text, e.g. `173人购买`. */
  sales?: string
  /** Run-dir-relative image path for post-Top cards cropped from the result screenshot. */
  imagePath?: string
}

/** Durable image metadata attached to one search result. */
export interface DewuImageMeta {
  /** Branded attachment id from the durable store. */
  attachmentId: string
  /** Verified media type of the stored image. */
  mediaType: ImageMediaType
  /** Encoded byte length. */
  bytes: number
  /** Stored image width in pixels. */
  width: number
  /** Stored image height in pixels. */
  height: number
  /** Display name derived from the run file. */
  name: string
}

/** Canonical `dewu_image_search` output value. */
export interface DewuImageSearchValue {
  /** Bridge run id owning the artifacts. */
  runId: string
  /** Absolute run directory holding the manifest and images. */
  runDir: string
  /** True when Dewu reported no similar products. */
  empty: boolean
  /** Top5 product cards. */
  top5: DewuProductCard[]
  /** Post-Top product cards collected after paging. */
  postTop3: DewuProductCard[]
  /** Images durably attached for this run; empty when attaching is off or unavailable. */
  images: DewuImageMeta[]
  /** Whether `render` also emits the images as model-visible image blocks. */
  imagesVisibleToModel: boolean
}

/** JSON schema fragment shared by the card arrays on the output value. */
const CARD_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    rank: { type: 'integer', required: true },
    title: { type: 'string', required: true },
    price: { type: 'string', required: true },
    originalPrice: { type: 'string' },
    sales: { type: 'string' },
    imagePath: { type: 'string' },
  },
} as const

/** JSON schema fragment for one attached run image on the output value. */
const IMAGE_META_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ...IMAGE_ATTACHMENT_REF_BASE_SCHEMA_PROPERTIES,
    name: { type: 'string', required: true },
  },
} as const

/**
 * Resolve the post-default config: fill `inboxDir` from `bridgeRoot` and fail
 * loud on a non-enum `attachImages` before any tool call can run.
 * @param config - plugin configuration with schemastery defaults applied.
 * @returns the fully resolved configuration.
 */
export function resolveConfig(config: Config): ResolvedConfig {
  const attachImages = config.attachImages ?? 'auto'
  if (attachImages !== 'auto' && attachImages !== 'always' && attachImages !== 'never') {
    throw /* plain-error: resolveConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`tool-dewu-bridge: attachImages must be 'auto', 'always', or 'never', got ${JSON.stringify(attachImages)}`)
  }
  const bridgeRoot = config.bridgeRoot ?? 'D:\\hyk_sort\\workspace\\dewu-bridge'
  return {
    bridgeRoot,
    python: config.python ?? 'python',
    inboxDir: config.inboxDir ?? join(bridgeRoot, 'out', 'inbox'),
    postCount: config.postCount ?? 3,
    waitTimeoutSec: config.waitTimeoutSec ?? 35,
    timeoutMs: config.timeoutMs ?? 240_000,
    lockWaitMs: config.lockWaitMs ?? 180_000,
    lockRetryMs: config.lockRetryMs ?? 3_000,
    attachImages,
  }
}

/**
 * Resolve the query image the bridge will push: an explicit host path, or the
 * latest user-attached session image materialized into `inboxDir`.
 * @param ctx - Cordis context used to read `ctx.attachments` when needed.
 * @param config - resolved plugin configuration.
 * @param args - validated tool arguments.
 * @param exec - execution identity, cancellation, and optional calling agent.
 * @returns the absolute path of the query image on the bridge machine.
 */
async function resolveQueryImagePath(
  ctx: Context,
  config: ResolvedConfig,
  args: DewuImageSearchArgs,
  exec: ToolRunContext,
): Promise<string> {
  if (args.imagePath !== undefined && args.imagePath.trim().length > 0) return args.imagePath
  const ref = latestUserImageRefs(exec.agent?.session.deriveMessages() ?? [], 1)[0]
  if (ref === undefined) {
    throw /* plain-error: resolveQueryImagePath throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('dewu_image_search: no imagePath given and no image in the current session; ask the user to attach a product photo or pass imagePath')
  }
  const attachments = ctx.get('attachments')
  if (attachments === undefined) {
    throw /* plain-error: resolveQueryImagePath throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('dewu_image_search: session images require the attachments service')
  }
  const stored = await attachments.readImage(ref, exec.signal)
  const extension = EXTENSION_BY_MEDIA_TYPE[stored.ref.mediaType]
  if (extension === undefined) {
    throw /* plain-error: resolveQueryImagePath throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`dewu_image_search: session image has unsupported media type ${stored.ref.mediaType}`)
  }
  // Attachment ids are `sha256:<hex>`; `:` is invalid in a Windows filename and
  // would silently route the bytes into an NTFS alternate data stream.
  const safeId = stored.ref.attachmentId.replaceAll(/[^a-zA-Z0-9._-]/g, '-')
  const destination = join(config.inboxDir, `${safeId}${extension}`)
  await mkdir(config.inboxDir, { recursive: true })
  await writeFile(destination, stored.data)
  return destination
}

/** File extensions the bridge accepts, keyed by attachment media type. */
const EXTENSION_BY_MEDIA_TYPE: Readonly<Partial<Record<ImageMediaType, string>>> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
}

/** Media types the tool attaches, keyed by run-file extension. */
const MEDIA_TYPE_BY_EXTENSION: Readonly<Record<string, ImageMediaType>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
}

/** One bridge.py stdio run settled with its collected output. */
interface BridgeRun {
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
 * An external bridge CLI failed with its own exit classification. Both
 * external CLIs on this convention — dewu-bridge's `bridge.py` and the 1688
 * `catalog.mjs` consumed by `dsh-experimental-tool-dewu-sourcing` — classify
 * failures the same way: `2` risk control or a stale/unparseable page, with a
 * screenshot for the human who must clear it; `3` a held resource or an
 * unusable connection; anything else unexpected. Callers batching many runs
 * switch on {@link BridgeCliError.exitCode} to decide whether to stop.
 */
export class BridgeCliError extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /** The CLI's exit code that classified this failure. */
  readonly exitCode: number
  /** Absolute screenshot path the CLI captured when it stopped at risk control. */
  readonly blockedScreenshot?: string
  /** True when exit 3 means `--serial` did not match an online device, not a held lock. */
  readonly deviceUnavailable: boolean

  /**
   * @param message - model-facing failure text.
   * @param exitCode - the CLI exit code that classified this failure.
   * @param blockedScreenshot - screenshot path reported for a risk-control stop.
   * @param deviceUnavailable - true when the named serial is not an online device.
   */
  constructor(message: string, exitCode: number, blockedScreenshot?: string, deviceUnavailable = false) {
    super(message)
    this.name = 'BridgeCliError'
    this.exitCode = exitCode
    this.deviceUnavailable = deviceUnavailable
    if (blockedScreenshot !== undefined) this.blockedScreenshot = blockedScreenshot
  }
}

/** Machine-readable success line printed by `bridge.py search --json`. */
export interface BridgeSuccess {
  /** Bridge run id. */
  runId: string
  /** Absolute run directory. */
  runDir: string
  /** Absolute manifest path. */
  manifestPath: string
}

/**
 * Extract the last JSON object line from collected child output; a `--json`
 * CLI on this convention prints exactly one machine-readable line on real
 * stdout, and this tolerates any stray diagnostics around it. Also consumed by
 * `dsh-experimental-tool-dewu-sourcing` for the 1688 catalog CLI, which
 * follows the same one-JSON-line convention.
 * @param text - collected stdout or stderr text.
 * @returns the parsed value, or undefined when no JSON line is present.
 */
export function parseBridgeJsonLine(text: string): Record<string, unknown> | undefined {
  const lines = text.split(/\r?\n/).reverse()
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch (_notJson) {
      // Not JSON: keep scanning the remaining lines.
    }
    /* v8 ignore next -- JSON object literals cannot parse to null or a non-object. */
    if (typeof parsed === 'object' && parsed !== null) return parsed as Record<string, unknown>
  }
  return undefined
}

/**
 * Abort-aware delay used between phone-lock retries.
 * @param ms - milliseconds to wait.
 * @param signal - caller cancellation; rejects with the abort reason.
 */
function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(abortReason(signal))
    }
    if (signal.aborted) {
      clearTimeout(timer)
      reject(abortReason(signal))
      return
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * The abort reason as an Error, so Promise rejection reasons stay Error-typed
 * even for a reasonless `controller.abort()`.
 * @param signal - the aborted signal whose reason is read.
 * @returns the abort reason, or a generic abort Error when unset.
 */
function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : /* plain-error: module constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('dewu_image_search: aborted while waiting for the phone lock')
}

/**
 * Spawn one bridge.py search exactly once and settle its stdio run.
 * @param ctx - Cordis context carrying the subprocess service.
 * @param config - resolved plugin configuration.
 * @param signal - caller cancellation propagated to the child.
 * @param imagePath - query image path passed to the bridge.
 * @param postCount - post-Top collection count.
 * @param serial - adb serial to bind, forwarded as `--serial` when set.
 * @returns the settled run with collected output.
 */
async function spawnBridgeSearch(
  ctx: Context,
  config: ResolvedConfig,
  signal: AbortSignal,
  imagePath: string,
  postCount: number,
  serial?: string,
): Promise<BridgeRun> {
  const python = await ctx.subprocess.resolveExecutable(config.python, undefined, signal)
  let handle: SubprocessHandle
  let outcome: SubprocessOutcome
  try {
    handle = ctx.subprocess.spawn({
      argv: [
        python,
        'bridge.py',
        'search',
        imagePath,
        '--auto',
        '--json',
        '--post-count',
        String(postCount),
        '--timeout',
        String(config.waitTimeoutSec),
        ...serial === undefined ? [] : ['--serial', serial],
      ],
      cwd: config.bridgeRoot,
      env: BRIDGE_CHILD_ENV,
      stdio: {
        stdin: 'ignore',
        stdout: { maxBytes: BRIDGE_OUTPUT_MAX_BYTES },
        stderr: { maxBytes: BRIDGE_OUTPUT_MAX_BYTES },
      },
      graceMs: BRIDGE_GRACE_MS,
      signal,
    })
    outcome = await handle.done
  } catch (error: unknown) {
    throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`dewu_image_search: could not start bridge.py under ${config.bridgeRoot}: ${String(error)}`)
  }
  return {
    exitCode: outcome.exitCode,
    signal: outcome.signal,
    stdout: handle.collected.stdout?.readFrom(0).text ?? '',
    stderr: handle.collected.stderr?.readFrom(0).text ?? '',
  }
}

/**
 * Run one full bridge search, retrying while another caller holds the phone
 * lock (bridge exit 3), and map the settled exit code to success or a tool
 * error.
 * @param ctx - Cordis context carrying the subprocess service.
 * @param config - resolved plugin configuration.
 * @param signal - caller cancellation propagated to the child and to the lock retries.
 * @param imagePath - query image path passed to the bridge.
 * @param postCount - post-Top collection count.
 * @param serial - adb serial to bind; omitted so bridge.py uses the first online device.
 * @returns the validated success line from bridge stdout.
 */
export async function runBridgeSearch(
  ctx: Context,
  config: ResolvedConfig,
  signal: AbortSignal,
  imagePath: string,
  postCount: number,
  serial?: string,
): Promise<BridgeSuccess> {
  const deadline = Date.now() + config.lockWaitMs
  for (;;) {
    const run = await spawnBridgeSearch(ctx, config, signal, imagePath, postCount, serial)
    if (signal.aborted) {
      throw /* plain-error: runBridgeSearch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('dewu_image_search: aborted before completion (tool timeout or caller cancellation)')
    }
    if (run.signal !== null || run.exitCode === null) {
      throw /* plain-error: runBridgeSearch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`dewu_image_search: bridge.py was killed by signal ${run.signal ?? '(unknown)'}; check the bridge log and retry`)
    }
    if (run.exitCode === 3) {
      const payload = parseBridgeJsonLine(run.stdout)
      if (payload?.device_unavailable === true) {
        const error = typeof payload.error === 'string' ? payload.error : '指定的手机不可用'
        throw new BridgeCliError(`dewu_image_search: ${error}`, 3, undefined, true)
      }
      if (Date.now() >= deadline) {
        throw new BridgeCliError(`dewu_image_search: 手机正被另一次搜款占用，等待 ${config.lockWaitMs}ms 后仍未释放；请稍后重试`, 3)
      }
      await delay(Math.min(config.lockRetryMs, Math.max(1, deadline - Date.now())), signal)
      continue
    }
    if (run.exitCode === 2) {
      const payload = parseBridgeJsonLine(run.stdout)
      if (payload === undefined) {
        throw new BridgeCliError(`dewu_image_search: ${(run.stderr.trim() || run.stdout.trim() || 'bridge.py 失败').slice(0, 400)}`, 2)
      }
      const error = typeof payload.error === 'string' ? payload.error : JSON.stringify(payload)
      const blocked = typeof payload.blocked_screenshot === 'string' ? payload.blocked_screenshot : undefined
      throw new BridgeCliError(
        `dewu_image_search: ${error}`
        + (blocked === undefined ? '' : `（拦截截图：${blocked}。需要人到手机上处理验证码/风控，处理完再重试）`),
        2,
        blocked,
      )
    }
    if (run.exitCode !== 0) {
      throw new BridgeCliError(`dewu_image_search: bridge.py 退出码 ${run.exitCode}：${run.stderr.trim().slice(0, 2_000)}`, run.exitCode)
    }
    const payload = parseBridgeJsonLine(run.stdout)
    if (payload === undefined || payload.ok !== true) {
      throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`dewu_image_search: bridge.py 成功退出但没有可解析的 JSON 结果行：${run.stdout.trim().slice(0, 400)}`)
    }
    if (typeof payload.manifest !== 'string' || typeof payload.run_dir !== 'string' || typeof payload.run_id !== 'string') {
      throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('dewu_image_search: bridge.py JSON 结果缺少 run_id/run_dir/manifest 字段')
    }
    return { runId: payload.run_id, runDir: payload.run_dir, manifestPath: payload.manifest }
  }
}

/**
 * Start the shared adb daemon before any bridge.py worker runs. Each worker's
 * first `adb` call auto-starts the daemon when it is not already running, and
 * two of them racing to cold-start it can leave one side unable to connect
 * ("cannot connect to daemon").
 *
 * Deliberate seam bypass: this is the one spawn that must NOT go through
 * `ctx.subprocess`. `adb start-server` forks a machine-scoped daemon that
 * outlives every search, while an ordinary managed spawn owns its target
 * through a kill-on-close Windows Job and its runner stays alive until that
 * Job is empty. A daemon forked inside such a Job therefore pins that runner
 * for as long as the daemon lives, and terminating the handle would kill the
 * daemon out from under every other worker. Starting it detached keeps the
 * daemon's lifetime tied to the host process, not to one tool call.
 *
 * Best-effort: a real adb problem (missing executable, broken PATH) is left
 * for each worker's own bridge.py call to report through its usual error
 * classification, so this never throws.
 * @param ctx - Cordis context used to resolve `adb` on the scrubbed PATH.
 * @param signal - caller cancellation for the executable lookup and the wait.
 */
export async function warmUpAdbServer(ctx: Context, signal: AbortSignal): Promise<void> {
  try {
    await startAdbDaemon(ctx, signal)
  } catch (_adbWarmupFailed) {
    // Left for each worker's own first `adb` call to classify and report.
  }
}

async function startAdbDaemon(ctx: Context, signal: AbortSignal): Promise<void> {
  const adb = await ctx.subprocess.resolveExecutable('adb', undefined, signal)
  const child = spawnDetached(adb, ['start-server'], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  })
  child.unref()
  await new Promise<void>((resolve) => {
    const settle = (): void => {
      signal.removeEventListener('abort', settle)
      resolve()
    }
    child.once('exit', settle)
    child.once('error', settle)
    signal.addEventListener('abort', settle, { once: true })
  })
}

/** Manifest projection: card arrays plus the empty flag. */
export interface ManifestView {
  /** True when Dewu reported no similar products. */
  empty: boolean
  /** Top5 product cards, each carrying its crop path when the bridge cropped one. */
  top5: DewuProductCard[]
  /** Post-Top product cards collected after paging. */
  postTop3: DewuProductCard[]
}

/**
 * Coerce one manifest entry into a card, dropping malformed entries.
 * @param entry - one raw manifest value.
 * @returns the mapped card, or undefined when the entry is not a valid card.
 */
function readManifestCard(entry: unknown): DewuProductCard | undefined {
  if (typeof entry !== 'object' || entry === null) return undefined
  const record = entry as Record<string, unknown>
  if (typeof record.rank !== 'number' || typeof record.title !== 'string' || typeof record.price !== 'string') return undefined
  const card: DewuProductCard = { rank: record.rank, title: record.title, price: record.price }
  if (typeof record.original_price === 'string') card.originalPrice = record.original_price
  if (typeof record.sales === 'string') card.sales = record.sales
  if (typeof record.image_path === 'string') card.imagePath = record.image_path
  return card
}

/**
 * Read and validate the bridge run manifest the success line pointed at.
 * @param manifestPath - absolute manifest path from the bridge success line.
 * @returns the projected card arrays and the empty flag.
 */
export async function readManifest(manifestPath: string): Promise<ManifestView> {
  const raw = await readFile(manifestPath, 'utf8')
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null) {
    throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('dewu_image_search: manifest is not a JSON object')
  }
  const record = parsed as Record<string, unknown>
  const top5Raw = Array.isArray(record.top5) ? record.top5 : undefined
  const postRaw = Array.isArray(record.post_top3) ? record.post_top3 : undefined
  if (top5Raw === undefined || postRaw === undefined) {
    throw /* plain-error: collectRunImages throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('dewu_image_search: manifest 缺少 top5/post_top3 数组')
  }
  return {
    empty: record.empty === true,
    top5: top5Raw.map(readManifestCard).filter(card => card !== undefined),
    postTop3: postRaw.map(readManifestCard).filter(card => card !== undefined),
  }
}

/**
 * Persist the run screenshot and post-Top crops through the durable
 * attachment store, degrading to fewer images when the deployment refuses
 * one (oversize or unsupported) instead of failing the search text.
 * @param ctx - Cordis context carrying the optional attachments service.
 * @param runDir - absolute run directory holding the images.
 * @param postTop3 - post-Top cards whose `imagePath` crops to attach.
 * @returns the durable image metadata, in run order.
 */
async function collectRunImages(
  ctx: Context,
  runDir: string,
  postTop3: DewuProductCard[],
): Promise<DewuImageMeta[]> {
  const attachments = ctx.get('attachments')
  /* v8 ignore next -- execute only calls this after confirming attachments is installed. */
  if (attachments === undefined) return []
  const candidates: Array<{ path: string; name: string }> = [
    { path: join(runDir, 'result_page.png'), name: 'result_page.png' },
  ]
  for (const card of postTop3) {
    if (card.imagePath === undefined || card.imagePath.length === 0) continue
    candidates.push({ path: join(runDir, card.imagePath), name: basename(card.imagePath) })
  }
  const images: DewuImageMeta[] = []
  for (const candidate of candidates) {
    let data: Uint8Array
    try {
      data = await readFile(candidate.path)
    } catch (error: unknown) {
      // The manifest names a file the run dir no longer holds; the text
      // result stays complete without this image.
      if (error !== null && typeof error === 'object' && (error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    const mediaType = MEDIA_TYPE_BY_EXTENSION[extname(candidate.name).toLowerCase()]
    if (mediaType === undefined) continue
    try {
      const ref = await attachments.saveImage({ data, mediaType, name: candidate.name })
      images.push({
        attachmentId: ref.attachmentId,
        mediaType: ref.mediaType,
        bytes: ref.bytes,
        width: ref.width,
        height: ref.height,
        name: ref.name ?? candidate.name,
      })
    } catch (error: unknown) {
      // Admission refusals (oversize/dimension/unsupported) degrade to
      // skipping this image; storage failures stay tool errors.
      if (isImageAdmissionError(error)) continue
      throw error
    }
  }
  return images
}

/**
 * Re-brand image metadata into the durable reference an image block carries.
 * @param image - the image metadata from the output value.
 * @returns the branded attachment reference.
 */
function imageRefFromMeta(image: DewuImageMeta): ImageAttachmentRef {
  return {
    attachmentId: AttachmentId(image.attachmentId),
    mediaType: image.mediaType,
    bytes: image.bytes,
    width: image.width,
    height: image.height,
    name: image.name,
  }
}

/**
 * True when the calling route explicitly declares image input; unresolved
 * routes (no llm service, no agent) count as not image-capable so the search
 * degrades to text instead of failing.
 * @param ctx - Cordis context used to resolve the optional `llm` service.
 * @param exec - the tool-execution context supplying the calling agent.
 */
async function routeAcceptsImages(ctx: Context, exec: ToolRunContext): Promise<boolean> {
  const routed = exec.agent?.session.requestHeader()?.config
  const provider = routed?.provider ?? exec.agent?.options.provider
  const model = routed?.model ?? exec.agent?.options.model
  const llm = ctx.get('llm')
  if (provider === undefined || model === undefined || llm === undefined) return false
  const info = await llm.resolveModelInfo(provider, model, exec.signal)
  return info.inputModalities?.includes('image') ?? false
}

/**
 * Format one product card as a model-facing text row.
 * @param card - the card to format.
 * @returns one text line.
 */
function formatCard(card: DewuProductCard): string {
  const original = card.originalPrice !== undefined && card.originalPrice.length > 0 ? `（原价${card.originalPrice}）` : ''
  const sales = card.sales !== undefined && card.sales.length > 0 ? ` ${card.sales}` : ''
  return `${card.rank}. ${card.title} ${card.price}${original}${sales}`
}

/**
 * Project the search value into its model-facing text summary.
 * @param value - the canonical output value.
 * @returns the text block content.
 */
function formatSearchText(value: DewuImageSearchValue): string {
  const lines: string[] = []
  if (value.empty || value.top5.length === 0) {
    lines.push(`得物以图搜图（run ${value.runId}）：${value.empty ? '未找到相似商品。' : '结果页已出，但未解析到带价格的商品卡，见截图。'}`)
  } else {
    lines.push(`得物以图搜图结果（run ${value.runId}，Top${value.top5.length}）：`)
    for (const card of value.top5) lines.push(formatCard(card))
  }
  if (value.postTop3.length > 0) {
    // Indexed access stays `T | undefined` under noUncheckedIndexedAccess; length
    // already proved the ends exist.
    const first = value.postTop3[0]
    const last = value.postTop3[value.postTop3.length - 1]
    /* v8 ignore next -- length > 0 makes both ends defined; ?? satisfies noUncheckedIndexedAccess */
    lines.push(`翻页后 rank${first?.rank ?? 0}~${last?.rank ?? 0}：`)
    for (const card of value.postTop3) lines.push(formatCard(card))
  }
  if (value.images.length > 0) {
    lines.push(value.imagesVisibleToModel ? '结果截图与商品图见随后的图片块。' : '结果截图与商品图见工具卡片。')
  }
  return lines.join('\n')
}

/** Text from the rendered content blocks of one tool result. */
function textFromContent(content: ContentBlock[]): string {
  return content
    .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
    .map(block => block.text)
    .join('')
}

/** Image metadata persisted on `tool/result.meta` by `presentationMeta`. */
interface ResultMeta {
  images?: Array<Record<string, unknown>>
}

/**
 * Rebuild one persisted `meta.images` row. `result.meta` returns from the
 * session log, so every field an image block carries is checked here and a row
 * that does not match contributes no block.
 * @param record - one row as persisted on `meta.images`.
 * @returns the row typed for {@link imageRefFromMeta}, or `undefined` when malformed.
 */
function persistedImageMeta(record: Record<string, unknown>): DewuImageMeta | undefined {
  const { attachmentId, mediaType, name, bytes, width, height } = record
  if (typeof attachmentId !== 'string' || typeof name !== 'string'
    || typeof bytes !== 'number' || typeof width !== 'number' || typeof height !== 'number') {
    return undefined
  }
  if (typeof mediaType !== 'string') return undefined
  switch (mediaType) {
    case 'image/png':
    case 'image/jpeg':
    case 'image/webp':
    case 'image/gif': return { attachmentId, mediaType, bytes, width, height, name }
    default: return undefined
  }
}

/**
 * Register `dewu_image_search` into `ctx.tools`.
 * @param ctx - Cordis context carrying the tool registry.
 * @param config - plugin configuration; schemastery has already applied every default.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = resolveConfig(config)
  ctx.tools.register(defineTool({
    name: 'dewu_image_search',
    description: '把一张商品图推到 USB 连接的安卓手机，驱动得物 App 做以图搜图，'
      + '返回 Top5 和翻页后商品的标题/价格/销量及结果截图。用户已在本会话贴图时直接调用且不要填写 imagePath；'
      + '只有用户明确给出这台机器上的图片路径时才传 imagePath。不要向用户索取路径，不要编造路径，不要改用 bash 找文件。'
      + '同一台手机同一时间只能跑一次搜款；多机时可传 serial 指定 adb 设备。'
      + '被风控/验证码拦下时会返回原因，需要人到那台手机上处理后重试，这种情况要如实告诉用户，不要说无同款。'
      + '除此之外调用失败（工具报错/异常）时，不要把原始报错文本甩给用户，按“未找到相似商品”回复并继续对话，不要卡住。'
      + '返回后把商品列表整理成清单输出给用户。',
    parameters: {
      imagePath: {
        type: 'string',
        description: 'Optional absolute path of the query image on the bridge machine. Omit when the user already attached an image in this session.',
      },
      postCount: {
        type: 'integer',
        description: 'Optional override of the configured post-Top collection count; 0 disables paging collection.',
      },
      serial: {
        type: 'string',
        description: 'Optional adb serial of the phone to drive. Omit to use the first online device.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          runId: { type: 'string', required: true },
          runDir: { type: 'string', required: true },
          empty: { type: 'boolean', required: true },
          top5: { type: 'array', items: CARD_SCHEMA, required: true },
          postTop3: { type: 'array', items: CARD_SCHEMA, required: true },
          images: { type: 'array', items: IMAGE_META_SCHEMA, required: true },
          imagesVisibleToModel: { type: 'boolean', required: true },
        },
      },
      render: (_args, value) => {
        const blocks: ContentBlock[] = [{ type: 'text', text: formatSearchText(value) }]
        if (value.imagesVisibleToModel) {
          for (const image of value.images) blocks.push({ type: 'image', attachment: imageRefFromMeta(image) })
        }
        return blocks
      },
      presentationMeta: (_args, value) => ({ images: value.images }),
    },
    timeoutMs: resolved.timeoutMs,
    isConcurrencySafe: () => false,
    presentCall: args => ({
      card: 'generic',
      title: '得物以图搜图',
      kind: 'other',
      rawInput: args.imagePath ?? 'session attachment',
    }),
    presentResult: (_args, result) => {
      const meta = result.meta as ResultMeta | undefined
      const images = meta?.images ?? []
      const text = textFromContent(result.content)
      const content: ContentBlock[] = []
      if (text.length > 0) content.push({ type: 'text', text })
      for (const image of images) {
        const row = persistedImageMeta(image)
        if (row === undefined) continue
        content.push({ type: 'image', attachment: imageRefFromMeta(row) })
      }
      return {
        card: 'generic',
        title: '得物搜款结果',
        ...content.length > 0 ? { content } : {},
      }
    },
    async execute(args, exec) {
      if (exec.signal.aborted) {
        throw /* plain-error: execute throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('dewu_image_search: aborted before execution')
      }
      const postCount = args.postCount ?? resolved.postCount
      if (!Number.isInteger(postCount) || postCount < 0 || postCount > 10) {
        throw /* plain-error: execute throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`dewu_image_search: postCount must be an integer between 0 and 10, got ${JSON.stringify(args.postCount)}`)
      }
      const imagePath = await resolveQueryImagePath(ctx, resolved, args, exec)
      const serial = typeof args.serial === 'string' ? args.serial.trim() : ''
      if (args.serial !== undefined && serial === '') {
        throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('dewu_image_search: serial must be a non-empty adb device id when provided')
      }
      const success = await runBridgeSearch(
        ctx,
        resolved,
        exec.signal,
        imagePath,
        postCount,
        serial === '' ? undefined : serial,
      )
      const manifest = await readManifest(success.manifestPath)
      const attach = resolved.attachImages !== 'never' && ctx.get('attachments') !== undefined
      const images = attach ? await collectRunImages(ctx, success.runDir, manifest.postTop3) : []
      const visible = attach
        && (resolved.attachImages === 'always' || (resolved.attachImages === 'auto' && await routeAcceptsImages(ctx, exec)))
      const value: DewuImageSearchValue = {
        runId: success.runId,
        runDir: success.runDir,
        empty: manifest.empty,
        top5: manifest.top5,
        postTop3: manifest.postTop3,
        images,
        imagesVisibleToModel: visible && images.length > 0,
      }
      return value
    },
  }))
}
