/**
 * Product-set kernel (`ctx.productPipeline`): validates one folder run against
 * configured roots, then cutouts, WhiteField main/SKU, paid detail slots
 * through `ctx.imageGeneration`, layouts, and atomic publish into `detailRoot`.
 * Main images always run WhiteField V1 then calibrated-shadow v2 with
 * `hat-ps-shadow-v2.5`; there is no V1 product switch.
 * Plugin load succeeds without vendor URLs. ComfyUI, `product_cutout`, and
 * `imageGeneration` fail loud on first vendor use when URLs or tokens are
 * missing. Same-article `run` calls are serial; cutouts share a process-wide
 * scheduler; WhiteField takes exclusive GPU.
 * @module @deepseek-ai/dsh-product-pipeline
 */

import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-image-generation'
import type { Session } from '@deepseek-ai/dsh-session'
import { bindTypertRemote, Remote } from '@deepseek-ai/dsh-typert-protocol'
import { callerAbortError, mergeTimeout } from './abort.ts'
import { listProductCandidates } from './candidates.ts'
import { resolveComfyClient } from './comfyui.ts'
import {
  DEFAULT_GATEWAY_USER_ID, DEFAULT_GATEWAY_WORKSPACE_ID, readGatewayToken, resolveCutoutClient,
} from './cutout.ts'
import { MODEL_SLOT_IDS } from './images.ts'
import {
  assertTemplateServesRange, listProductTemplates, loadProductTemplate, validateTemplateBundle,
} from './template.ts'
import { runProductSet } from './pipeline.ts'
import type { ProductPipelineResult } from './pipeline.ts'
import { ProductCutoutScheduler, ProductFolderGate } from './scheduler.ts'
import {
  DEFAULT_ANGLE_PROTOTYPE_MIN_MARGIN,
  DEFAULT_ANGLE_PROTOTYPE_MIN_SIMILARITY,
  resolveAnglePrototypeConfig,
  type AnglePrototypeConfig,
} from './angle-reference.ts'
import { buildAnglePrototypeBank, type AnglePrototypeBank } from './angle-prototype.ts'
import {
  DEFAULT_ANGLE_VISION_API_KEY_ENV,
  DEFAULT_ANGLE_VISION_BASE_URL,
  DEFAULT_ANGLE_VISION_MODEL,
  type AngleVisionConfig,
} from './vision-angle.ts'
import {
  DEFAULT_CATEGORY_VISION_API_KEY_ENV,
  DEFAULT_CATEGORY_VISION_BASE_URL,
  DEFAULT_CATEGORY_VISION_MIN_CONFIDENCE,
  DEFAULT_CATEGORY_VISION_MODEL,
  DEFAULT_CATEGORY_VISION_TIMEOUT_MS,
  type CategoryVisionConfig,
  type ProductCategoryOption,
} from './vision-category.ts'
import { readCachedCategory, resolveProductCategory } from './category.ts'
import { productCategoryDomainSpec, type ProductCategoryRecord } from './category-store.ts'
import type {
  ProductPipelineCancelRequest,
  ProductPipelineCancelResult,
  ProductPipelineCancelValue,
  ProductPipelineFailure,
  ProductPipelineInvalidRequest,
  ProductPipelineJobEndEventData,
  ProductPipelineJobId,
  ProductPipelineJobStartEventData,
  ProductPipelineListCandidatesRequest,
  ProductPipelineListCandidatesResult,
  ProductPipelineListCandidatesValue,
  ProductPipelineRejected,
  ProductPipelineResolveCategoryRequest,
  ProductPipelineResolveCategoryResult,
  ProductPipelineResolveCategoryValue,
  ProductPipelineStartRequest,
  ProductPipelineStartResult,
  ProductPipelineStartValue,
  ProductPipelineSuccess,
  ProductPipelineRange,
  ProductPipelineListTemplatesRequest,
  ProductPipelineListTemplatesResult,
} from './types.ts'

/** Built-in hat template id used when callers omit `workflowId`. */
export const DEFAULT_PRODUCT_PIPELINE_WORKFLOW_ID = 'hat-62604171-v1'

export type * from './types.ts'

/** Default ComfyUI per-job budget in milliseconds. */
const DEFAULT_COMFY_TIMEOUT_MS = 600_000
/** Default whole-run budget in milliseconds (covers multi-frame Comfy + cutout + paid slots). */
const DEFAULT_TIMEOUT_MS = 3_600_000
const DEFAULT_ANGLE_VISION_MIN_CONFIDENCE = 0.7
const DEFAULT_ANGLE_VISION_TIMEOUT_MS = 30_000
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
/** Built-in template for the currently supported hat product category. */
const DEFAULT_HAT_WORKFLOW_ID = DEFAULT_PRODUCT_PIPELINE_WORKFLOW_ID
/** Packaged ComfyUI JSON (not `process.cwd()`). */
const DEFAULT_WORKFLOWS_DIR = fileURLToPath(new URL('../workflows', import.meta.url))
/** Packaged template bundles keyed by workflowId. */
const DEFAULT_TEMPLATES_DIR = fileURLToPath(new URL('../templates', import.meta.url))
/** Packaged `hat-ps-shadow-v2.5` bundle (manifest + regression PNGs). */
const DEFAULT_SHADOWS_DIR = fileURLToPath(new URL('../shadows/hat-ps-shadow-v2.5', import.meta.url))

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
   * Workbench tenant workspace id sent as `x-workbench-workspace-id` on every
   * gateway request. Defaults to `deepseek-harness`.
   */
  gatewayWorkspaceId?: string
  /**
   * Workbench tenant user id sent as `x-workbench-user-id` on every gateway
   * request. Defaults to `product-pipeline`.
   */
  gatewayUserId?: string
  /**
   * Directory of product template bundles keyed by `workflowId`. Defaults to
   * the packaged `templates/` directory. Runtime reads this path, never
   * `process.cwd()`.
   */
  templatesDir?: string
  /**
   * Directory of the pinned `hat-ps-shadow-v2.5` bundle. Defaults to the
   * packaged `shadows/hat-ps-shadow-v2.5/` directory. Runtime reads this path,
   * never `process.cwd()`. Missing or hash-mismatched files fail at first main
   * compose and every frame falls back to WhiteField V1.
   */
  shadowsDir?: string
  /** Concurrent product folders. Defaults to 4; ceiling 4. */
  activeFolders?: number
  /** Cutouts in flight for one folder. Defaults to 6; ceiling 6. */
  perFolderCutouts?: number
  /** Cutouts in flight across folders. Defaults to 12; ceiling 12. */
  globalCutouts?: number
  /** Paid model slots in flight. Defaults to 8; ceiling 8. */
  paidSlotConcurrency?: number
  /** Paid detail slots enabled. Defaults to true; set false to skip the images branch without a MONO_IMAGE vendor. */
  paidSlotsEnabled?: boolean
  /** Test-only path that writes a local completion marker without calling product vendors. Defaults to false. */
  testMode?: boolean
  /** Whole-run budget in milliseconds. Defaults to 3600000. */
  timeoutMs?: number
  /** When true, classify main angles through Ark vision when filename/manual tokens are absent. Defaults to true. */
  angleVisionEnabled?: boolean
  /** Ark OpenAI-compatible base URL. Defaults to `https://ark.cn-beijing.volces.com/api/v3`. */
  angleVisionBaseUrl?: string
  /** Ark vision model id. Defaults to `doubao-seed-2.0-lite`. */
  angleVisionModel?: string
  /** Environment variable holding the Ark API key. Defaults to `ARK_API_KEY`. */
  angleVisionApiKeyEnv?: string
  /** Minimum vision confidence before V2.5 compose. Defaults to 0.7. */
  angleVisionMinConfidence?: number
  /** Per-frame vision call budget in milliseconds. Defaults to 30000. */
  angleVisionTimeoutMs?: number
  /** When true, match unannotated frames against `angleReferenceRoot` before Ark vision. Defaults to true when the root is set. */
  anglePrototypeEnabled?: boolean
  /** Absolute path to `slot1`–`slot6` reference folders (e.g. `…/测试222`). */
  angleReferenceRoot?: string
  /** Minimum top1−top2 prototype cosine margin before Ark vision. Defaults to 0.02. */
  anglePrototypeMinMargin?: number
  /** Minimum top1 prototype cosine similarity to accept without Ark. Defaults to 0.75. */
  anglePrototypeMinSimilarity?: number
  /** When true, classify a picked product folder's category through Ark vision. Defaults to true. */
  categoryVisionEnabled?: boolean
  /** Ark OpenAI-compatible base URL for category classification. Defaults to the public Ark endpoint. */
  categoryVisionBaseUrl?: string
  /** Ark vision model id for per-folder category classification. Defaults to doubao-seed-2.0-lite. */
  categoryVisionModel?: string
  /** Environment variable holding the Ark API key for category classification. Defaults to ARK_API_KEY. */
  categoryVisionApiKeyEnv?: string
  /** Minimum confidence before a category is served to the picker. Defaults to 0.7. */
  categoryVisionMinConfidence?: number
  /** Per-folder category classification budget in milliseconds. Defaults to 30000. */
  categoryVisionTimeoutMs?: number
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
  gatewayWorkspaceId: z.string().default(DEFAULT_GATEWAY_WORKSPACE_ID).description('Workbench tenant workspace id sent as x-workbench-workspace-id on every gateway request.'),
  gatewayUserId: z.string().default(DEFAULT_GATEWAY_USER_ID).description('Workbench tenant user id sent as x-workbench-user-id on every gateway request.'),
  templatesDir: z.string().default(DEFAULT_TEMPLATES_DIR).description('Directory of product template bundles keyed by workflowId. Defaults to the packaged templates directory. Runtime reads this path, never process.cwd().'),
  shadowsDir: z.string().default(DEFAULT_SHADOWS_DIR).description('Directory of the pinned hat-ps-shadow-v2.5 bundle. Defaults to the packaged shadows/hat-ps-shadow-v2.5 directory. Runtime reads this path, never process.cwd().'),
  activeFolders: z.number().step(1).min(1).max(DEFAULT_ACTIVE_FOLDERS).default(DEFAULT_ACTIVE_FOLDERS).description('Concurrent product folders. Ceiling 4.'),
  perFolderCutouts: z.number().step(1).min(1).max(DEFAULT_PER_FOLDER_CUTOUTS).default(DEFAULT_PER_FOLDER_CUTOUTS).description('Cutouts in flight for one folder. Ceiling 6.'),
  globalCutouts: z.number().step(1).min(1).max(DEFAULT_GLOBAL_CUTOUTS).default(DEFAULT_GLOBAL_CUTOUTS).description('Cutouts in flight across folders. Ceiling 12.'),
  paidSlotConcurrency: z.number().step(1).min(1).max(DEFAULT_PAID_SLOT_CONCURRENCY).default(DEFAULT_PAID_SLOT_CONCURRENCY).description('Paid model slots in flight. Ceiling 8.'),
  paidSlotsEnabled: z.boolean().default(true).description('Paid detail slots enabled. Set false to skip the images branch without a MONO_IMAGE vendor.'),
  testMode: z.boolean().default(false).description('Test-only path that writes a local completion marker without calling product vendors.'),
  timeoutMs: z.number().step(1).min(1).default(DEFAULT_TIMEOUT_MS).description('Whole-run budget in milliseconds. Defaults to 3600000 so a multi-frame Comfy + cutout + paid-slot run can finish.'),
  angleVisionEnabled: z.boolean().default(true).description('When true, classify main angles through Ark vision when filename/manual tokens are absent.'),
  angleVisionBaseUrl: z.string().default(DEFAULT_ANGLE_VISION_BASE_URL).description('Ark OpenAI-compatible base URL; /chat/completions is appended.'),
  angleVisionModel: z.string().default(DEFAULT_ANGLE_VISION_MODEL).description('Ark vision model id for per-frame angle classification.'),
  angleVisionApiKeyEnv: z.string().default(DEFAULT_ANGLE_VISION_API_KEY_ENV).description('Environment variable holding the Ark API key.'),
  angleVisionMinConfidence: z.number().min(0).max(1).default(DEFAULT_ANGLE_VISION_MIN_CONFIDENCE).description('Minimum vision confidence before V2.5 compose.'),
  angleVisionTimeoutMs: z.number().step(1).min(1).default(DEFAULT_ANGLE_VISION_TIMEOUT_MS).description('Per-frame vision call budget in milliseconds.'),
  anglePrototypeEnabled: z.boolean().default(true).description('When true, match unannotated frames against angleReferenceRoot before Ark vision.'),
  angleReferenceRoot: z.string().description('Absolute path to slot1–slot6 reference folders. No default: prototype matching stays disabled until set.'),
  anglePrototypeMinMargin: z.number().min(0).default(DEFAULT_ANGLE_PROTOTYPE_MIN_MARGIN).description('Minimum top1−top2 prototype cosine margin before Ark vision.'),
  anglePrototypeMinSimilarity: z.number().min(0).max(1).default(DEFAULT_ANGLE_PROTOTYPE_MIN_SIMILARITY).description('Minimum top1 prototype cosine similarity to accept without Ark.'),
  categoryVisionEnabled: z.boolean().default(true).description('When true, classify a picked product folder into a template category through Ark vision.'),
  categoryVisionBaseUrl: z.string().default(DEFAULT_CATEGORY_VISION_BASE_URL).description('Ark OpenAI-compatible base URL for category classification; /chat/completions is appended.'),
  categoryVisionModel: z.string().default(DEFAULT_CATEGORY_VISION_MODEL).description('Ark vision model id for per-folder category classification.'),
  categoryVisionApiKeyEnv: z.string().default(DEFAULT_CATEGORY_VISION_API_KEY_ENV).description('Environment variable holding the Ark API key for category classification.'),
  categoryVisionMinConfidence: z.number().min(0).max(1).default(DEFAULT_CATEGORY_VISION_MIN_CONFIDENCE).description('Minimum confidence before a category is served to the picker.'),
  categoryVisionTimeoutMs: z.number().step(1).min(1).default(DEFAULT_CATEGORY_VISION_TIMEOUT_MS).description('Per-folder category classification budget in milliseconds.'),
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
  readonly gatewayWorkspaceId: string
  readonly gatewayUserId: string
  readonly templatesDir: string
  readonly shadowsDir: string
  readonly activeFolders: number
  readonly perFolderCutouts: number
  readonly globalCutouts: number
  readonly paidSlotConcurrency: number
  readonly paidSlotsEnabled: boolean
  readonly testMode: boolean
  readonly timeoutMs: number
  readonly angleVision: AngleVisionConfig
  readonly anglePrototype: AnglePrototypeConfig
  readonly categoryVision: CategoryVisionConfig
}

/** One product-folder run. Consumers own listing and defaulting `workflowId`. */
export interface ProductPipelineRequest {
  /** Omitted preserves the legacy branch selection. */
  readonly range?: ProductPipelineRange
  /** Path relative to `sourceRoot`; must stay inside that root. */
  readonly relativePath: string
  /** Template bundle id under `templatesDir`. */
  readonly workflowId: string
  /** Hard cancellation for later I/O; already-aborted signals reject immediately. */
  readonly signal?: AbortSignal
  /** Optional main-image source stems to rerun; omitted means every main source. */
  readonly onlyMain?: readonly string[]
  /** Rerun every main when true. Implied by a non-empty `onlyMain`. */
  readonly retryMain?: boolean
  /** Optional template page ids to retry; skips main and SKU without retryMain/onlyMain. */
  readonly onlySlots?: readonly string[]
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
    gatewayWorkspaceId: config.gatewayWorkspaceId ?? DEFAULT_GATEWAY_WORKSPACE_ID,
    gatewayUserId: config.gatewayUserId ?? DEFAULT_GATEWAY_USER_ID,
    templatesDir: config.templatesDir ?? DEFAULT_TEMPLATES_DIR,
    shadowsDir: config.shadowsDir ?? DEFAULT_SHADOWS_DIR,
    activeFolders: config.activeFolders ?? DEFAULT_ACTIVE_FOLDERS,
    perFolderCutouts: config.perFolderCutouts ?? DEFAULT_PER_FOLDER_CUTOUTS,
    globalCutouts: config.globalCutouts ?? DEFAULT_GLOBAL_CUTOUTS,
    paidSlotConcurrency: config.paidSlotConcurrency ?? DEFAULT_PAID_SLOT_CONCURRENCY,
    paidSlotsEnabled: config.paidSlotsEnabled ?? true,
    testMode: config.testMode ?? false,
    timeoutMs: config.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    angleVision: {
      enabled: config.angleVisionEnabled ?? true,
      baseUrl: config.angleVisionBaseUrl ?? DEFAULT_ANGLE_VISION_BASE_URL,
      model: config.angleVisionModel ?? DEFAULT_ANGLE_VISION_MODEL,
      apiKeyEnv: config.angleVisionApiKeyEnv ?? DEFAULT_ANGLE_VISION_API_KEY_ENV,
      minConfidence: config.angleVisionMinConfidence ?? DEFAULT_ANGLE_VISION_MIN_CONFIDENCE,
      timeoutMs: config.angleVisionTimeoutMs ?? DEFAULT_ANGLE_VISION_TIMEOUT_MS,
    },
    anglePrototype: resolveAnglePrototypeConfig({
      anglePrototypeEnabled: config.anglePrototypeEnabled,
      angleReferenceRoot: config.angleReferenceRoot,
      anglePrototypeMinMargin: config.anglePrototypeMinMargin,
      anglePrototypeMinSimilarity: config.anglePrototypeMinSimilarity,
    }),
    categoryVision: {
      enabled: config.categoryVisionEnabled ?? true,
      baseUrl: config.categoryVisionBaseUrl ?? DEFAULT_CATEGORY_VISION_BASE_URL,
      model: config.categoryVisionModel ?? DEFAULT_CATEGORY_VISION_MODEL,
      apiKeyEnv: config.categoryVisionApiKeyEnv ?? DEFAULT_CATEGORY_VISION_API_KEY_ENV,
      minConfidence: config.categoryVisionMinConfidence ?? DEFAULT_CATEGORY_VISION_MIN_CONFIDENCE,
      timeoutMs: config.categoryVisionTimeoutMs ?? DEFAULT_CATEGORY_VISION_TIMEOUT_MS,
    },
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
  if (request.range !== undefined && !['main-sku', 'images', 'all'].includes(request.range)) {
    throw new Error('product-pipeline: range must be main-sku, images, or all')
  }
  if ((request.range === 'main-sku' && request.onlySlots !== undefined)
    || (request.range === 'images' && (request.retryMain === true || request.onlyMain !== undefined))) {
    throw new Error('product-pipeline: retry fields conflict with the selected range')
  }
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
  if (request.retryMain !== undefined && typeof request.retryMain !== 'boolean') {
    throw new Error('product-pipeline: retryMain must be a boolean when provided')
  }
  if (request.onlySlots !== undefined) {
    if (!Array.isArray(request.onlySlots) || request.onlySlots.length === 0) {
      throw new Error('product-pipeline: onlySlots must be a non-empty array of template page ids when provided')
    }
    const invalid = request.onlySlots.filter(slot => typeof slot !== 'string' || !/^\d{2}$/u.test(slot))
    if (invalid.length > 0) {
      throw new Error(`product-pipeline: onlySlots contains illegal slot ids: ${invalid.join(', ')}`)
    }
  }
  return resolveContained(sourceRoot, request.relativePath, 'sourceRoot')
}

/** Coerce an unknown throw into an Error for Promise rejection. */
function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

/** One live product-set job and the Session allowed to cancel it. */
interface LiveJob {
  readonly sessionId: string
  readonly controller: AbortController
}

/** Request fields shared by Remote and slash-command callers. */
type ProductPipelineJobRequest = Omit<ProductPipelineStartRequest, 'sessionId'>

/** Build a frozen success branch. */
function success<T>(value: T): ProductPipelineSuccess<T> {
  return Object.freeze({ ok: true, value })
}

/** Build a frozen business-failure branch. */
function rejected<E extends ProductPipelineFailure>(error: E): ProductPipelineRejected<E> {
  return Object.freeze({ ok: false, error: Object.freeze(error) })
}

/** Parse the product folder and optional template argument without accepting extra fields. */
function parseProductSetInput(rawInput: string): ProductPipelineJobRequest | undefined {
  const fields = rawInput.trim().split(/\s+/).filter(field => field !== '')
  const [relativePath, workflowId] = fields
  if (fields.length < 1 || fields.length > 2 || relativePath === undefined) return undefined
  return { relativePath, workflowId: workflowId ?? DEFAULT_HAT_WORKFLOW_ID }
}

/**
 * Product-set kernel. One instance serves Host callers and owns the in-process
 * cutout scheduler plus folder gate. Each `run` still owns its staging directory.
 */
export class ProductPipeline extends Service {
  /**
   * Paid slots read generation results through the attachment store, and
   * `storageDomain` remembers category verdicts so picking a product folder
   * costs one Ark call per folder rather than one per picker open.
   */
  static inject = ['imageGeneration', 'attachments', 'sessions', 'storageDomain']

  /** Visible binding consumed by Typert Gateway source-mode discovery. */
  readonly typertRemote = bindTypertRemote(this, 'productPipeline')

  /** Loader validation for {@link Config}. */
  static Config: Schema<Config> = Config

  private readonly resolved: ResolvedConfig
  private readonly cutouts: ProductCutoutScheduler
  private readonly folders: ProductFolderGate
  private readonly liveJobs = new Map<ProductPipelineJobId, LiveJob>()
  private readonly jobTails = new Set<Promise<void>>()
  private prototypeBank?: Promise<AnglePrototypeBank>
  /** Remembered category verdicts; absent until {@link Service.init} opens the domain. */
  private categoryCache: {
    get(key: string): ProductCategoryRecord | undefined
    put(key: string, value: ProductCategoryRecord): Promise<void>
  } | undefined
  /**
   * One classification per folder at a time. Selecting the same product folder
   * twice before the first answer lands must not buy a second Ark call.
   */
  private readonly categoryTails = new Map<string, Promise<ProductPipelineResolveCategoryValue>>()
  /** Memoized template-catalog categories; see {@link ProductPipeline.categoryOptions}. */
  private categoryOptionsTail: Promise<readonly ProductCategoryOption[]> | undefined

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
    this.registerCommand()
    this.ctx.effect(() => async () => {
      for (const { controller } of this.liveJobs.values()) controller.abort()
      await Promise.all(this.jobTails)
    }, 'productPipeline.liveJobs')
  }

  /** Open and own the workspace-level category cache. */
  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(productCategoryDomainSpec)
    this.categoryCache = domain.table('folders')
    this.ctx.effect(() => async () => {
      this.categoryCache = undefined
      // Classification tails never reject, so waiting on them cannot fail the
      // teardown; they only have to finish before the domain closes under them.
      await Promise.all(this.categoryTails.values())
      await domain.close()
    }, 'productPipeline.categoryCache')
  }

  /**
   * Read the categories the verified template catalog currently offers.
   *
   * Memoized because `listCandidates` consults it on every picker open while
   * the packaged bundles do not change under a running Host; `resolveCategory`
   * with `refresh` drops the memo so a newly dropped bundle is picked up.
   * @returns one option per distinct `detail.taxonomy.category`, in catalog order.
   */
  private async categoryOptions(): Promise<readonly ProductCategoryOption[]> {
    this.categoryOptionsTail ??= listProductTemplates(this.resolved.templatesDir).then((templates) => {
      const options = new Map<string, ProductCategoryOption>()
      for (const template of templates) {
        if (options.has(template.category.id)) continue
        options.set(template.category.id, {
          id: template.category.id,
          zh: template.category.zh,
          en: template.category.en,
        })
      }
      return [...options.values()]
    })
    try {
      return await this.categoryOptionsTail
    } catch (error: unknown) {
      // A broken bundle must not poison every later read; the picker's own
      // `listTemplates` call is what reports it loudly.
      this.categoryOptionsTail = undefined
      throw asError(error)
    }
  }

  /**
   * Start one background product-set run and return after the job is admitted.
   * @param request - live Session and product folder/template inputs.
   * @returns a job id or a tagged request/session failure.
   */
  @Remote('start')
  start(request: ProductPipelineStartRequest): ProductPipelineStartResult {
    const session = this.ctx.sessions.get(request.sessionId)
    if (session === undefined) return rejected({ code: 'session-not-found', sessionId: request.sessionId })
    return this.startJob(session, request)
  }

  /**
   * Abort one live product-set run owned by the requested Session.
   * @param request - Session and background job identities.
   * @returns whether a live run accepted the abort request.
   */
  @Remote('cancel')
  cancel(request: ProductPipelineCancelRequest): ProductPipelineCancelResult {
    if (this.ctx.sessions.get(request.sessionId) === undefined) {
      return rejected({ code: 'session-not-found', sessionId: request.sessionId })
    }
    const live = this.liveJobs.get(request.jobId)
    if (live === undefined || live.sessionId !== request.sessionId) {
      return success<ProductPipelineCancelValue>(Object.freeze({ cancelled: false }))
    }
    live.controller.abort()
    return success<ProductPipelineCancelValue>(Object.freeze({ cancelled: true }))
  }

  /**
   * List product folders under `sourceRoot` that contain an immediate `原图/`
   * directory. Absolute paths stay on the Host; callers receive relative paths.
   * @param _request - empty request object for the Typert Remote signature.
   * @returns sorted candidates, or `invalid-request` when `sourceRoot` is unset.
   */
  @Remote('listCandidates')
  async listCandidates(
    _request: ProductPipelineListCandidatesRequest,
  ): Promise<ProductPipelineListCandidatesResult> {
    const sourceRoot = this.resolved.sourceRoot
    if (sourceRoot === undefined || sourceRoot.length === 0) {
      return rejected<ProductPipelineInvalidRequest>({
        code: 'invalid-request',
        message: 'product-pipeline: sourceRoot is not configured',
      })
    }
    try {
      const candidates = await listProductCandidates(sourceRoot, this.resolved.detailRoot)
      // Categories come from the cache only. Classifying here would spend one
      // Ark call per folder every time the picker opens; the picker asks for
      // the folder it actually selected through `resolveCategory`.
      const options = await this.categoryOptions().catch(() => [])
      return success<ProductPipelineListCandidatesValue>(Object.freeze({
        candidates: Object.freeze(candidates.map((candidate) => {
          const cached = readCachedCategory(this.categoryCache, candidate.relativePath, options)
          const category = cached?.category
          return Object.freeze({
            ...candidate,
            ...category === undefined || category === null ? {} : { category },
          })
        })),
      }))
    } catch (error: unknown) {
      return rejected<ProductPipelineInvalidRequest>({
        code: 'invalid-request',
        message: asError(error).message,
      })
    }
  }

  /**
   * List verified templates with localized labels and packaged previews.
   * @param _request - empty catalog request.
   * @returns choices or a template validation failure.
   */
  @Remote('listTemplates')
  async listTemplates(_request: ProductPipelineListTemplatesRequest): Promise<ProductPipelineListTemplatesResult> {
    try {
      return success({ templates: await listProductTemplates(this.resolved.templatesDir) })
    } catch (error: unknown) {
      return rejected({ code: 'invalid-request', message: asError(error).message })
    }
  }

  /**
   * Resolve one product folder's category so the picker can narrow its
   * template shelves to the ones that article can actually use.
   *
   * This is the only path that spends an Ark call, and it spends at most one
   * per folder: a remembered verdict is served without a request, and two
   * callers racing the same folder share one classification. A folder with no
   * readable frame, a disabled classifier, a missing key, and a vendor outage
   * are all successful results carrying no category and a reason — the picker
   * falls back to offering every template rather than blocking the operator.
   * @param request - product folder relative to `sourceRoot`, and whether to re-ask.
   * @returns the category verdict, or `invalid-request` for an unusable path.
   */
  @Remote('resolveCategory')
  async resolveCategory(
    request: ProductPipelineResolveCategoryRequest,
  ): Promise<ProductPipelineResolveCategoryResult> {
    const sourceRoot = this.resolved.sourceRoot
    if (sourceRoot === undefined || sourceRoot.length === 0) {
      return rejected<ProductPipelineInvalidRequest>({
        code: 'invalid-request',
        message: 'product-pipeline: sourceRoot is not configured',
      })
    }
    const relativePath = request.relativePath
    if (typeof relativePath !== 'string' || relativePath.trim().length === 0) {
      return rejected<ProductPipelineInvalidRequest>({
        code: 'invalid-request',
        message: 'product-pipeline: relativePath must be a non-empty string',
      })
    }

    let folder: string
    try {
      folder = resolveContained(sourceRoot, relativePath, 'sourceRoot')
    } catch (error: unknown) {
      return rejected<ProductPipelineInvalidRequest>({
        code: 'invalid-request',
        message: asError(error).message,
      })
    }

    const refresh = request.refresh === true
    if (refresh) this.categoryOptionsTail = undefined
    const pending = this.categoryTails.get(relativePath)
    if (pending !== undefined && !refresh) return success(await pending)

    const tail = this.classifyFolder(folder, relativePath, refresh)
    this.categoryTails.set(relativePath, tail)
    try {
      return success(await tail)
    } finally {
      if (this.categoryTails.get(relativePath) === tail) this.categoryTails.delete(relativePath)
    }
  }

  /**
   * Classify one folder, turning every failure into a reasoned non-answer.
   * @param folder - absolute product folder inside `sourceRoot`.
   * @param relativePath - the same folder as the caller named it.
   * @param refresh - ignore any remembered verdict.
   * @returns the verdict; this promise never rejects.
   */
  private async classifyFolder(
    folder: string,
    relativePath: string,
    refresh: boolean,
  ): Promise<ProductPipelineResolveCategoryValue> {
    const unavailable = (reason: string): ProductPipelineResolveCategoryValue =>
      Object.freeze({ relativePath, confidence: 0, source: 'unavailable' as const, reason })

    let options: readonly ProductCategoryOption[]
    try {
      options = await this.categoryOptions()
    } catch (error: unknown) {
      return unavailable(asError(error).message)
    }

    try {
      const resolution = await resolveProductCategory({
        originalDir: path.join(folder, '原图'),
        relativePath,
        options,
        config: this.resolved.categoryVision,
        table: this.categoryCache,
        signal: mergeTimeout(undefined, this.resolved.categoryVision.timeoutMs),
        refresh,
      })
      return Object.freeze({
        relativePath,
        ...resolution.category === null ? {} : { category: resolution.category },
        confidence: resolution.confidence,
        source: resolution.source,
        ...resolution.reason === undefined ? {} : { reason: resolution.reason },
      })
    } catch (error: unknown) {
      return unavailable(asError(error).message)
    }
  }

  /**
   * Prepare `原图/`, classify, write calibrated mains into `主图/`, SKU squares, paid
   * slots and layouts, then atomically publish into `detailRoot`.
   * Incomplete detail pages are attempted three times in this run before they
   * are listed as failed; `images/` is replaced only when the set is complete.
   * @param request - relative source folder, template id, optional main-stem filter, optional abort.
   * @returns staging and publish result; `request.signal` already aborted rejects with that abort reason.
   */
  async run(request: ProductPipelineRequest): Promise<ProductPipelineResult> {
    if (request.signal?.aborted) throw callerAbortError(request.signal)
    const sourceFolder = validateRequest(request, this.resolved.sourceRoot)
    this.validatePaidRange(request)
    if (this.resolved.detailRoot === undefined || this.resolved.detailRoot.length === 0) {
      throw new Error('product-pipeline: detailRoot is not configured')
    }
    const detailFolder = resolveContained(this.resolved.detailRoot, request.relativePath, 'detailRoot')
    const signal = mergeTimeout(request.signal, this.resolved.timeoutMs)
    if (this.resolved.testMode) {
      return await this.folders.run(
        request.relativePath,
        async () => await runTestProductSet(request, detailFolder, signal),
        signal,
      )
    }
    const templateRoot = path.join(this.resolved.templatesDir, request.workflowId)
    await validateTemplateBundle(templateRoot, request.workflowId)
    const template = await loadProductTemplate(templateRoot)
    if (template.version !== request.workflowId) throw new Error('product-pipeline: template version mismatch')
    assertTemplateServesRange(template, request.workflowId, request.range)
    if (request.range !== 'main-sku') {
      const retryIds = new Set(template.detail?.slots.map(slot => slot[0]) ?? MODEL_SLOT_IDS)
      if (request.onlySlots?.some(slot => !retryIds.has(slot))) {
        throw new Error('product-pipeline: retry page is absent from selected template')
      }
    }
    await assertOriginalsDir(sourceFolder)
    const comfy = resolveComfyClient({
      comfyUrl: this.resolved.comfyUrl,
      timeoutMs: this.resolved.comfyTimeoutMs,
    })
    const cutout = resolveCutoutClient({
      gatewayUrl: this.resolved.gatewayUrl,
      token: readGatewayToken(this.resolved.gatewayTokenEnv),
      workspaceId: this.resolved.gatewayWorkspaceId,
      userId: this.resolved.gatewayUserId,
    })
    return await this.folders.run(request.relativePath, async () => {
      const stagingRoot = await mkdtemp(path.join(tmpdir(), 'dsh-product-pipeline-'))
      try {
        const prototypeBank = request.range === 'images' ? undefined : await this.loadPrototypeBank()
        const result = await runProductSet({
          sourceFolder,
          relativePath: request.relativePath,
          workflowId: request.workflowId,
          ...(request.range === undefined ? {} : { range: request.range }),
          onlyMain: request.onlyMain,
          retryMain: request.retryMain === true,
          onlySlots: request.onlySlots,
          stagingRoot,
          comfy,
          workflowsDir: this.resolved.workflowsDir,
          templatesDir: this.resolved.templatesDir,
          shadowsDir: this.resolved.shadowsDir,
          cutout,
          signal,
          perFolderCutouts: this.resolved.perFolderCutouts,
          paidSlotConcurrency: this.resolved.paidSlotConcurrency,
          paidSlotsEnabled: this.resolved.paidSlotsEnabled,
          angleVision: this.resolved.angleVision,
          anglePrototype: this.resolved.anglePrototype,
          ...(prototypeBank !== undefined ? { prototypeBank } : {}),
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

  private validatePaidRange(request: ProductPipelineRequest): void {
    if ((request.range === 'images' || request.range === 'all') && !this.resolved.paidSlotsEnabled) {
      throw new Error('product-pipeline: paid images are disabled; enable paidSlotsEnabled or select main-sku')
    }
  }

  /** Load the configured angle prototypes once per service instance. */
  private async loadPrototypeBank(): Promise<AnglePrototypeBank | undefined> {
    if (!this.resolved.anglePrototype.enabled) return undefined
    const referenceRoot = this.resolved.anglePrototype.referenceRoot
    if (referenceRoot === undefined || referenceRoot.length === 0) return undefined
    this.prototypeBank ??= buildAnglePrototypeBank(referenceRoot)
    return await this.prototypeBank
  }

  private registerCommand(): void {
    const commands = this.ctx.get('commands') as Readonly<{
      register(definition: {
        name: string
        description: string
        input: { hint: string }
        handler: (invocation: { agent: { session: Session }; rawInput: string }) => { kind: 'success' | 'error'; text: string }
      }): () => void
    }> | undefined
    if (commands === undefined) return
    this.ctx.effect(() => commands.register({
      name: 'product-set',
      description: '启动商品套图后台任务',
      input: { hint: '<relativePath> [workflowId]' },
      handler: ({ agent, rawInput }: { agent: { session: Session }; rawInput: string }) => {
        const request = parseProductSetInput(rawInput)
        if (request === undefined) return { kind: 'error' as const, text: '用法：/product-set <relativePath> [workflowId]；省略模板时默认使用帽子模板' }
        const result = this.startJob(agent.session, request)
        if (result.ok) return { kind: 'success' as const, text: '商品套图已开始生成；完成后可在聊天记录中打开输出文件夹。' }
        return {
          kind: 'error' as const,
          text: result.error.code === 'invalid-request' ? result.error.message : '会话不存在',
        }
      },
    }), 'productPipeline.command')
  }

  /** Validate, append the start event, and schedule the run without blocking the caller. */
  private startJob(session: Session, request: ProductPipelineJobRequest): ProductPipelineStartResult {
    try {
      validateRequest(request, this.resolved.sourceRoot)
      this.validatePaidRange(request)
      if (this.resolved.detailRoot === undefined || this.resolved.detailRoot.length === 0) {
        throw new Error('product-pipeline: detailRoot is not configured')
      }
    } catch (error: unknown) {
      return rejected<ProductPipelineInvalidRequest>({ code: 'invalid-request', message: asError(error).message })
    }

    const jobId = randomUUID() as ProductPipelineJobId
    const controller = new AbortController()
    const live: LiveJob = { sessionId: session.id, controller }
    this.liveJobs.set(jobId, live)
    session.append('productPipeline/job-start', Object.freeze({
      jobId,
      relativePath: request.relativePath,
      workflowId: request.workflowId,
      ...(request.range === undefined ? {} : { range: request.range }),
    } satisfies ProductPipelineJobStartEventData))

    const task = this.runJob(session, jobId, request, controller).finally(() => {
      this.liveJobs.delete(jobId)
      this.jobTails.delete(task)
    })
    this.jobTails.add(task)
    void task
    return success<ProductPipelineStartValue>(Object.freeze({ jobId }))
  }

  /** Execute a background run and record exactly one terminal event. */
  private async runJob(
    session: Session,
    jobId: ProductPipelineJobId,
    request: ProductPipelineJobRequest,
    controller: AbortController,
  ): Promise<void> {
    try {
      const result = await this.run({ ...request, signal: controller.signal })
      session.append('productPipeline/job-end', Object.freeze({
        jobId,
        relativePath: request.relativePath,
        workflowId: request.workflowId,
        ...(request.range === undefined ? {} : { range: request.range }),
        status: 'succeeded',
        ...result.publishedRoot === undefined ? {} : { publishedRoot: result.publishedRoot },
        failedSlotCount: result.failedSlots.length,
      } satisfies ProductPipelineJobEndEventData))
    } catch (error: unknown) {
      const failure = asError(error)
      session.append('productPipeline/job-end', Object.freeze({
        jobId,
        relativePath: request.relativePath,
        workflowId: request.workflowId,
        ...(request.range === undefined ? {} : { range: request.range }),
        status: controller.signal.aborted ? 'cancelled' : 'failed',
        failedSlotCount: 0,
        error: failure.message,
      } satisfies ProductPipelineJobEndEventData))
    }
  }
}

/**
 * Write a deterministic local completion marker for the browser test path.
 * @param request - validated product-set request echoed into the test result.
 * @param detailFolder - contained output folder for the test marker.
 * @param signal - caller cancellation and the configured timeout.
 * @returns a successful pipeline result without vendor-generated artifacts.
 */
async function runTestProductSet(
  request: ProductPipelineRequest,
  detailFolder: string,
  signal: AbortSignal,
): Promise<ProductPipelineResult> {
  if (signal.aborted) throw callerAbortError(signal)
  await mkdir(detailFolder, { recursive: true })
  await writeFile(path.join(detailFolder, 'TEST_RESULT.txt'), [
    '商品套图测试闭环已完成。',
    `商品路径: ${request.relativePath}`,
    `模板: ${request.workflowId}`,
    ...(request.range === undefined ? [] : [`范围: ${request.range}`]),
    '真实抠图、ComfyUI 与付费图片生成均未调用。',
    '',
  ].join('\n'))
  return {
    relativePath: request.relativePath,
    workflowId: request.workflowId,
    ...(request.range === undefined ? {} : { range: request.range }),
    stagingRoot: detailFolder,
    publishedRoot: detailFolder,
    warnings: ['product-pipeline test mode: returned a local completion marker without vendor calls'],
    mains: [],
    failedMain: [],
    skus: [],
    slots: [],
    failedSlots: [],
    failedBranches: [],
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
