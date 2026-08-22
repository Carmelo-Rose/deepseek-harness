/**
 * Product-set kernel (`ctx.productPipeline`): validates one folder run against
 * configured roots, then cutouts, WhiteField main/SKU, paid detail slots
 * through `ctx.imageGeneration`, layouts, and atomic publish into `detailRoot`.
 * Plugin load succeeds without vendor URLs. ComfyUI, `product_cutout`, and
 * `imageGeneration` fail loud on first vendor use when URLs or tokens are
 * missing. Same-article `run` calls are serial; cutouts share a process-wide
 * scheduler; WhiteField takes exclusive GPU.
 * @module @deepseek-ai/dsh-experimental-product-pipeline
 */

import path from 'node:path'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-image-generation'
import { callerAbortError, mergeTimeout } from './abort.ts'
import { resolveComfyClient } from './comfyui.ts'
import { readGatewayToken, resolveCutoutClient } from './cutout.ts'
import { runProductSet } from './pipeline.ts'
import type { ProductPipelineResult } from './pipeline.ts'
import { ProductCutoutScheduler, ProductFolderGate } from './scheduler.ts'

/** Default ComfyUI per-job budget in milliseconds. */
const DEFAULT_COMFY_TIMEOUT_MS = 600_000
/** Default whole-run budget in milliseconds (covers multi-frame Comfy + cutout + paid slots). */
const DEFAULT_TIMEOUT_MS = 3_600_000
/** Default concurrent product folders, and the Workbench-safe ceiling. */
const DEFAULT_ACTIVE_FOLDERS = 4
/** Default cutouts per folder, and the Workbench-safe ceiling. */
const DEFAULT_PER_FOLDER_CUTOUTS = 6
/** Default global cutouts, and the Workbench-safe ceiling. */
const DEFAULT_GLOBAL_CUTOUTS = 12
/** Default paid-slot concurrency, and the Workbench-safe ceiling. */
const DEFAULT_PAID_SLOT_CONCURRENCY = 8
/** Environment variable holding the Toolbox gateway token. */
const DEFAULT_GATEWAY_TOKEN_ENV = 'TOOLBOX_TOKEN'
/** Packaged ComfyUI JSON (not `process.cwd()`). */
const DEFAULT_WORKFLOWS_DIR = fileURLToPath(new URL('../workflows', import.meta.url))
/** Packaged template bundles keyed by workflowId. */
const DEFAULT_TEMPLATES_DIR = fileURLToPath(new URL('../templates', import.meta.url))

/** Plugin config for the product-pipeline kernel. */
export interface Config {
  /**
   * Absolute root of product source folders. No default: a composition without
   * it loads successfully and the first `run` call fails loud.
   */
  sourceRoot?: string
  /**
   * Absolute root of published 主图/SKU/images trees. No default: plugin load
   * succeeds and the first `run` fails loud.
   */
  detailRoot?: string
  /**
   * ComfyUI base URL. No default: plugin load succeeds and later WhiteField
   * calls fail loud.
   */
  comfyUrl?: string
  /** Per-job ComfyUI budget in milliseconds. Defaults to 600000. */
  comfyTimeoutMs?: number
  /**
   * Directory of ComfyUI workflow JSON files. Defaults to the packaged
   * `workflows/` directory. Runtime reads this path, never `process.cwd()`.
   */
  workflowsDir?: string
  /**
   * Toolbox gateway base URL for `product_cutout`. No default: plugin load
   * succeeds and later cutout calls fail loud.
   */
  gatewayUrl?: string
  /** Environment variable holding the Toolbox gateway token. Defaults to `TOOLBOX_TOKEN`. */
  gatewayTokenEnv?: string
  /**
   * Directory of product template bundles keyed by `workflowId`. Defaults to
   * the packaged `templates/` directory. Runtime reads this path, never
   * `process.cwd()`.
   */
  templatesDir?: string
  /** Concurrent product folders. Defaults to 4; ceiling 4. */
  activeFolders?: number
  /** Cutouts in flight for one folder. Defaults to 6; ceiling 6. */
  perFolderCutouts?: number
  /** Cutouts in flight across folders. Defaults to 12; ceiling 12. */
  globalCutouts?: number
  /** Paid model slots in flight. Defaults to 8; ceiling 8. */
  paidSlotConcurrency?: number
  /** Whole-run budget in milliseconds. Defaults to 3600000. */
  timeoutMs?: number
}

/** Schemastery validator/default for {@link Config}. */
export const Config: Schema<Config> = z.object({
  sourceRoot: z.string().description('Absolute root of product source folders. No default: unset loads fine and the first run fails loud.'),
  detailRoot: z.string().description('Absolute root of published 主图/SKU/images trees. No default.'),
  comfyUrl: z.string().description('ComfyUI base URL. No default: unset loads fine and later WhiteField calls fail loud.'),
  comfyTimeoutMs: z.number().step(1).min(1).default(DEFAULT_COMFY_TIMEOUT_MS).description('Per-job ComfyUI budget in milliseconds.'),
  workflowsDir: z.string().default(DEFAULT_WORKFLOWS_DIR).description('Directory of ComfyUI workflow JSON files. Defaults to the packaged workflows directory. Runtime reads this path, never process.cwd().'),
  gatewayUrl: z.string().description('Toolbox gateway base URL for product_cutout. No default: unset loads fine and later cutout calls fail loud.'),
  gatewayTokenEnv: z.string().default(DEFAULT_GATEWAY_TOKEN_ENV).description('Environment variable holding the Toolbox gateway token.'),
  templatesDir: z.string().default(DEFAULT_TEMPLATES_DIR).description('Directory of product template bundles keyed by workflowId. Defaults to the packaged templates directory. Runtime reads this path, never process.cwd().'),
  activeFolders: z.number().step(1).min(1).max(DEFAULT_ACTIVE_FOLDERS).default(DEFAULT_ACTIVE_FOLDERS).description('Concurrent product folders. Ceiling 4.'),
  perFolderCutouts: z.number().step(1).min(1).max(DEFAULT_PER_FOLDER_CUTOUTS).default(DEFAULT_PER_FOLDER_CUTOUTS).description('Cutouts in flight for one folder. Ceiling 6.'),
  globalCutouts: z.number().step(1).min(1).max(DEFAULT_GLOBAL_CUTOUTS).default(DEFAULT_GLOBAL_CUTOUTS).description('Cutouts in flight across folders. Ceiling 12.'),
  paidSlotConcurrency: z.number().step(1).min(1).max(DEFAULT_PAID_SLOT_CONCURRENCY).default(DEFAULT_PAID_SLOT_CONCURRENCY).description('Paid model slots in flight. Ceiling 8.'),
  timeoutMs: z.number().step(1).min(1).default(DEFAULT_TIMEOUT_MS).description('Whole-run budget in milliseconds. Defaults to 3600000 so a multi-frame Comfy + cutout + paid-slot run can finish.'),
})

/** {@link Config} after defaults are applied; path and vendor URL fields stay optional. */
export interface ResolvedConfig {
  readonly sourceRoot: string | undefined
  readonly detailRoot: string | undefined
  readonly comfyUrl: string | undefined
  readonly comfyTimeoutMs: number
  readonly workflowsDir: string
  readonly gatewayUrl: string | undefined
  readonly gatewayTokenEnv: string
  readonly templatesDir: string
  readonly activeFolders: number
  readonly perFolderCutouts: number
  readonly globalCutouts: number
  readonly paidSlotConcurrency: number
  readonly timeoutMs: number
}

/** One product-folder run. Consumers own listing and defaulting `workflowId`. */
export interface ProductPipelineRequest {
  /** Path relative to `sourceRoot`; must stay inside that root. */
  readonly relativePath: string
  /** Template bundle id under `templatesDir`. */
  readonly workflowId: string
  /** Hard cancellation for later I/O; already-aborted signals reject immediately. */
  readonly signal?: AbortSignal
  /** Optional main-image source stems to rerun; omitted means every main source. */
  readonly onlyMain?: readonly string[]
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    productPipeline: ProductPipeline
  }
}

/** Apply config defaults for hand-mounted instances; the Loader path already defaulted them. */
function resolveConfig(config: Config): ResolvedConfig {
  return {
    sourceRoot: config.sourceRoot,
    detailRoot: config.detailRoot,
    comfyUrl: config.comfyUrl,
    comfyTimeoutMs: config.comfyTimeoutMs ?? DEFAULT_COMFY_TIMEOUT_MS,
    workflowsDir: config.workflowsDir ?? DEFAULT_WORKFLOWS_DIR,
    gatewayUrl: config.gatewayUrl,
    gatewayTokenEnv: config.gatewayTokenEnv ?? DEFAULT_GATEWAY_TOKEN_ENV,
    templatesDir: config.templatesDir ?? DEFAULT_TEMPLATES_DIR,
    activeFolders: config.activeFolders ?? DEFAULT_ACTIVE_FOLDERS,
    perFolderCutouts: config.perFolderCutouts ?? DEFAULT_PER_FOLDER_CUTOUTS,
    globalCutouts: config.globalCutouts ?? DEFAULT_GLOBAL_CUTOUTS,
    paidSlotConcurrency: config.paidSlotConcurrency ?? DEFAULT_PAID_SLOT_CONCURRENCY,
    timeoutMs: config.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  }
}

/** True when `workflowId` cannot be joined under `templatesDir` as a single segment. */
function isUnsafeWorkflowId(workflowId: string): boolean {
  return workflowId.includes('/') || workflowId.includes('\\') || workflowId === '.' || workflowId === '..'
    || workflowId.includes('..')
}

/**
 * Resolve `relativePath` under `root` and reject escapes.
 * @param root - absolute root.
 * @param relativePath - caller-supplied path; must be relative.
 * @param label - error prefix (`sourceRoot` or `detailRoot`).
 * @returns the resolved absolute folder path.
 */
function resolveContained(root: string, relativePath: string, label: string): string {
  if (path.isAbsolute(relativePath)) {
    throw new Error(`product-pipeline: relativePath must be relative to ${label}`)
  }
  const resolvedRoot = path.resolve(root)
  const resolved = path.resolve(resolvedRoot, relativePath)
  const relative = path.relative(resolvedRoot, resolved)
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`product-pipeline: relativePath escapes ${label}`)
  }
  return resolved
}

/**
 * Reject an illegal request and return the resolved source folder.
 * @param request - caller-supplied run arguments.
 * @param sourceRoot - configured source root; required before path checks.
 * @returns absolute folder path inside `sourceRoot`.
 */
function validateRequest(request: ProductPipelineRequest, sourceRoot: string | undefined): string {
  if (sourceRoot === undefined || sourceRoot.length === 0) {
    throw new Error('product-pipeline: sourceRoot is not configured')
  }
  if (typeof request.relativePath !== 'string' || request.relativePath.trim().length === 0) {
    throw new Error('product-pipeline: relativePath must be a non-empty string')
  }
  if (typeof request.workflowId !== 'string' || request.workflowId.trim().length === 0
    || isUnsafeWorkflowId(request.workflowId.trim())) {
    throw new Error('product-pipeline: workflowId must be a single non-empty path segment')
  }
  if (request.onlyMain !== undefined) {
    if (!Array.isArray(request.onlyMain)) {
      throw new Error('product-pipeline: onlyMain must be an array of non-empty strings when provided')
    }
    for (const stem of request.onlyMain) {
      if (typeof stem !== 'string' || stem.trim().length === 0) {
        throw new Error('product-pipeline: onlyMain must be an array of non-empty strings when provided')
      }
      const name: string = stem
      if (path.basename(name) !== name || name === '.' || name === '..') {
        throw new Error('product-pipeline: onlyMain stems must be file names, not paths')
      }
    }
  }
  return resolveContained(sourceRoot, request.relativePath, 'sourceRoot')
}

/** Coerce an unknown throw into an Error for Promise rejection. */
function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

/**
 * Product-set kernel. One instance serves Host callers and owns the in-process
 * cutout scheduler plus folder gate. Each `run` still owns its staging directory.
 */
export class ProductPipeline extends Service {
  /** Paid slots read generation results through the attachment store. */
  static inject = ['imageGeneration', 'attachments']

  /** Loader validation for {@link Config}. */
  static Config: Schema<Config> = Config

  private readonly resolved: ResolvedConfig
  private readonly cutouts: ProductCutoutScheduler
  private readonly folders: ProductFolderGate

  /**
   * @param ctx - Host context carrying `imageGeneration` and `attachments`.
   * @param config - plugin configuration; defaults apply for omitted fields.
   */
  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'productPipeline')
    this.resolved = resolveConfig(config)
    this.cutouts = new ProductCutoutScheduler({
      globalCutouts: this.resolved.globalCutouts,
      perFolderCutouts: this.resolved.perFolderCutouts,
    })
    this.folders = new ProductFolderGate(this.resolved.activeFolders)
  }

  /**
   * Prepare `原图/`, classify, write WhiteField V1 mains, SKU squares, paid
   * slots and layouts, then atomically publish into `detailRoot`.
   * @param request - relative source folder, template id, optional main-stem filter, optional abort.
   * @returns staging and publish result; `request.signal` already aborted rejects with that abort reason.
   */
  async run(request: ProductPipelineRequest): Promise<ProductPipelineResult> {
    if (request.signal?.aborted) throw callerAbortError(request.signal)
    const sourceFolder = validateRequest(request, this.resolved.sourceRoot)
    if (this.resolved.detailRoot === undefined || this.resolved.detailRoot.length === 0) {
      throw new Error('product-pipeline: detailRoot is not configured')
    }
    const detailFolder = resolveContained(this.resolved.detailRoot, request.relativePath, 'detailRoot')
    await assertOriginalsDir(sourceFolder)
    const signal = mergeTimeout(request.signal, this.resolved.timeoutMs)
    const comfy = resolveComfyClient({
      comfyUrl: this.resolved.comfyUrl,
      timeoutMs: this.resolved.comfyTimeoutMs,
    })
    const cutout = resolveCutoutClient({
      gatewayUrl: this.resolved.gatewayUrl,
      token: readGatewayToken(this.resolved.gatewayTokenEnv),
    })
    return await this.folders.run(request.relativePath, async () => {
      const stagingRoot = await mkdtemp(path.join(tmpdir(), 'dsh-product-pipeline-'))
      try {
        const result = await runProductSet({
          sourceFolder,
          relativePath: request.relativePath,
          workflowId: request.workflowId,
          onlyMain: request.onlyMain,
          stagingRoot,
          comfy,
          workflowsDir: this.resolved.workflowsDir,
          templatesDir: this.resolved.templatesDir,
          cutout,
          signal,
          perFolderCutouts: this.resolved.perFolderCutouts,
          paidSlotConcurrency: this.resolved.paidSlotConcurrency,
          scheduler: this.cutouts,
          imageGeneration: this.ctx.imageGeneration,
          attachments: this.ctx.attachments,
          detailFolder,
        })
        await rm(stagingRoot, { recursive: true, force: true })
        return result
      } catch (error: unknown) {
        await rm(stagingRoot, { recursive: true, force: true })
        throw asError(error)
      }
    }, signal)
  }
}

/**
 * Require `sourceFolder/原图` to exist as a directory.
 * @param sourceFolder - resolved product folder.
 */
async function assertOriginalsDir(sourceFolder: string): Promise<void> {
  const originals = path.join(sourceFolder, '原图')
  try {
    const info = await stat(originals)
    if (!info.isDirectory()) throw new Error('product-pipeline: 原图 is not a directory')
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      throw new Error('product-pipeline: 原图 directory is missing')
    }
    throw asError(error)
  }
}

export type { ProductPipelineResult }
export default ProductPipeline
