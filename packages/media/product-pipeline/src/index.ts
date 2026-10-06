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
import { mkdir, mkdtemp, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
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
import { flatProductOutputName, listProductCandidates } from './candidates.ts'
import { handleProductDownloadHttp, PRODUCT_DOWNLOAD_PATH } from './download.ts'
import { resolveComfyClient } from './comfyui.ts'
import {
  DEFAULT_GATEWAY_USER_ID, DEFAULT_GATEWAY_WORKSPACE_ID, readGatewayToken, resolveCutoutClient,
} from './cutout.ts'
import { MODEL_SLOT_IDS } from './images.ts'
import {
  assertTemplateServesRange, listProductTemplates, loadProductTemplate, validateTemplateBundle,
} from './template.ts'
import { runProductSet } from './pipeline.ts'
import {
  assertProductCode, assertUploadId, commitUploadedOriginals, DEFAULT_MAX_UPLOAD_BYTES, DEFAULT_MAX_UPLOAD_FILES,
  discardUploadedOriginals, handleProductUploadHttp, PRODUCT_UPLOAD_PATH, ProductUploadError, type ProductUploadLimits,
} from './upload.ts'
import type { ProductPipelineResult } from './pipeline.ts'
import { ProductCutoutScheduler, ProductFolderGate } from './scheduler.ts'
import { productParameterDomain, productParametersSchema, productParameterKey, saveProductParameters } from './parameter-history.ts'
import { normalizeProductParameters, layoutProductParameters } from './parameters.ts'
import { productTemplateUsageDomain, recordProductTemplateUsage } from './template-usage.ts'
import type { ProductTemplateUsage, ProductTemplateUsageRequest } from './types.ts'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import type { ProductParameters, ProductParameterHistoryRequest, ProductParameterHistory, ProductParameterSaveRequest, ProductParameterVersion } from './types.ts'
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
import type {
  ProductPipelineCancelRequest,
  ProductPipelineCancelResult,
  ProductPipelineCancelValue,
  ProductPipelineCandidate,
  ProductPipelineCapabilities,
  ProductPipelineCapabilitiesRequest,
  ProductPipelineCommitUploadResult,
  ProductPipelineUploadBatchRequest,
  ProductPipelineFailure,
  ProductPipelineInvalidRequest,
  ProductPipelineJobEndEventData,
  ProductPipelineJobId,
  ProductPipelineJobStartEventData,
  ProductPipelineListCandidatesRequest,
  ProductPipelineListCandidatesResult,
  ProductPipelineListCandidatesValue,
  ProductPipelineRejected,
  ProductPipelineStartRequest,
  ProductPipelineStartResult,
  ProductPipelineStartValue,
  ProductPipelineSuccess,
  ProductPipelineRange,
  ProductPipelineListTemplatesRequest,
  ProductPipelineListTemplatesResult,
} from './types.ts'

/** Built-in hat template id used when callers omit `workflowId`. */
export const DEFAULT_PRODUCT_PIPELINE_WORKFLOW_ID = 'hat-62604171-v2'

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
  /** Two-segment brand/business folders shown before product codes. Empty keeps the flat picker. */
  browseFolders?: string[]
  /**
   * Absolute root of published 主图/SKU/images trees. No default: plugin load
   * succeeds and the first `run` fails loud.
   */
  detailRoot?: string
  /** Output directory naming under `detailRoot`; defaults to the source relative path. */
  outputFolderLayout?: 'relative' | 'flat'
  /**
   * One of `browseFolders` that receives browser-uploaded originals as
   * `<code>/原图/`. Set it on Hosts that cannot mount the shared source drive;
   * omitted keeps originals read-only from `sourceRoot`.
   */
  uploadFolder?: string
  /** Per-file upload ceiling in bytes. Defaults to 52428800 (50 MiB). */
  maxUploadBytes?: number
  /** Originals accepted for one uploaded product code. Defaults to 60. */
  maxUploadFiles?: number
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
}

/** Schemastery validator/default for {@link Config}. */
export const Config: Schema<Config> = z.object({
  sourceRoot: z.string().description('Absolute root of product source folders. No default: unset loads fine and the first run fails loud.'),
  browseFolders: z.array(z.string()).default([]).description('Brand/business folder paths relative to sourceRoot, each with two segments; empty keeps the flat picker.'),
  detailRoot: z.string().description('Absolute root of published 主图/SKU/images trees. No default.'),
  outputFolderLayout: z.union([z.const('relative'), z.const('flat')]).default('relative').description('Use the source path or a flat product-code-and-variant name below detailRoot.'),
  uploadFolder: z.string().description('One of browseFolders that receives browser-uploaded originals as <code>/原图/. Omitted keeps originals read-only from sourceRoot.'),
  maxUploadBytes: z.number().step(1).min(1).default(DEFAULT_MAX_UPLOAD_BYTES).description('Per-file upload ceiling in bytes.'),
  maxUploadFiles: z.number().step(1).min(1).default(DEFAULT_MAX_UPLOAD_FILES).description('Originals accepted for one uploaded product code.'),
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
})

/** {@link Config} after defaults are applied; path and vendor URL fields stay optional. */
export interface ResolvedConfig {
  readonly sourceRoot: string | undefined
  readonly browseFolders: readonly string[]
  readonly detailRoot: string | undefined
  readonly outputFolderLayout: 'relative' | 'flat'
  readonly uploadFolder: string | undefined
  readonly upload: ProductUploadLimits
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
}

/** One product-folder run. Consumers own listing and defaulting `workflowId`. */
export interface ProductPipelineRequest {
  /** Confirmed facts frozen at run entry; omitted skips parameter pages. */
  readonly parameters?: ProductParameters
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

/** Reject ambiguous or escaping configured browse paths before the plugin loads. */
function resolveBrowseFolders(folders: readonly string[]): readonly string[] {
  const seen = new Set<string>()
  for (const folder of folders) {
    const parts = folder.split('/')
    if (parts.length !== 2 || parts.some(part => part === '' || part === '.' || part === '..'
      || part.includes('\\') || part.includes(':'))) {
      throw new Error(`product-pipeline: browseFolder must be a brand/business path: ${folder}`)
    }
    if (seen.has(folder)) throw new Error(`product-pipeline: duplicate browseFolder: ${folder}`)
    seen.add(folder)
  }
  return Object.freeze([...folders])
}

/** Apply config defaults for hand-mounted instances; the Loader path already defaulted them. */
function resolveConfig(config: Config): ResolvedConfig {
  const browseFolders = resolveBrowseFolders(config.browseFolders ?? [])
  const outputFolderLayout = config.outputFolderLayout ?? 'relative'
  if (outputFolderLayout === 'flat' && browseFolders.length === 0) {
    throw new Error('product-pipeline: flat output requires browseFolders')
  }
  if (config.uploadFolder !== undefined && !browseFolders.includes(config.uploadFolder)) {
    throw new Error(`product-pipeline: uploadFolder must be one of browseFolders: ${config.uploadFolder}`)
  }
  return {
    sourceRoot: config.sourceRoot,
    browseFolders,
    detailRoot: config.detailRoot,
    outputFolderLayout,
    uploadFolder: config.uploadFolder,
    upload: {
      maxFileBytes: config.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES,
      maxFiles: config.maxUploadFiles ?? DEFAULT_MAX_UPLOAD_FILES,
    },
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

/** Source and publish folders for one validated request. */
interface ProductRunFolders {
  readonly sourceFolder: string
  readonly detailFolder: string
  readonly outputName: string
}

/** Map one candidate below a business folder to its published relative path. */
function candidateOutputName(folder: string, productPath: string, layout: 'relative' | 'flat'): string {
  return layout === 'flat' ? flatProductOutputName(productPath) : `${folder}/${productPath}`
}

/**
 * Resolve a selected business folder to one output folder without accepting
 * source paths outside the configured picker branches.
 */
function resolveRunFolders(request: ProductPipelineRequest, config: ResolvedConfig): ProductRunFolders {
  const sourceFolder = validateRequest(request, config.sourceRoot)
  return { sourceFolder, ...resolveOutputFolder(request.relativePath, config) }
}

/** Map a source-relative product path to its published folder below `detailRoot`. */
function resolveOutputFolder(
  relativePath: string, config: ResolvedConfig,
): Omit<ProductRunFolders, 'sourceFolder'> {
  if (config.detailRoot === undefined || config.detailRoot.length === 0) {
    throw new Error('product-pipeline: detailRoot is not configured')
  }
  let outputName = relativePath
  if (config.browseFolders.length > 0) {
    const segments = relativePath.split('/')
    if (segments.some(segment => segment === '' || segment === '.' || segment === '..'
      || segment.includes('\\') || segment.includes(':'))) {
      throw new Error('product-pipeline: relativePath must use safe source folder segments')
    }
    const folder = config.browseFolders.find(candidate => relativePath.startsWith(`${candidate}/`))
    if (folder === undefined) throw new Error('product-pipeline: relativePath is outside browseFolders')
    outputName = candidateOutputName(folder, relativePath.slice(folder.length + 1), config.outputFolderLayout)
  }
  return {
    detailFolder: resolveContained(config.detailRoot, outputName, 'detailRoot'),
    outputName,
  }
}

/** Case-folded on Windows so `A/123` and `a/123` are one folder. */
function folderKeyOf(folder: string): string {
  return process.platform === 'win32' ? folder.toLowerCase() : folder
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

/** The Connection Fetch registry this kernel mounts its upload and download routes on. */
interface ProductPipelineConnection {
  readonly fetch: {
    register(route: {
      readonly path: string
      readonly methods: readonly ('GET' | 'HEAD' | 'POST')[]
      readonly requestBody: 'buffered' | 'streaming'
      readonly fetch: (request: Request) => Promise<Response>
    }): () => Promise<void>
  }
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
  /** Paid slots read generation results through the attachment store. */
  static inject = ['imageGeneration', 'attachments', 'sessions']

  /** Visible binding consumed by Typert Gateway source-mode discovery. */
  readonly typertRemote = bindTypertRemote(this, 'productPipeline')

  /** Loader validation for {@link Config}. */
  static Config: Schema<Config> = Config

  private readonly resolved: ResolvedConfig
  private readonly cutouts: ProductCutoutScheduler
  private readonly folders: ProductFolderGate
  private readonly liveJobs = new Map<ProductPipelineJobId, LiveJob>()
  private readonly jobTails = new Set<Promise<void>>()
  /** In-flight runs per source folder; an upload commit must not swap `原图/` under one. */
  private readonly activeSources = new Map<string, number>()
  private prototypeBank?: Promise<AnglePrototypeBank>
  private parameterDomain: Promise<Domain<typeof productParameterDomain>> | undefined
  private usageDomain: Promise<Domain<typeof productTemplateUsageDomain>> | undefined
  private storageTail: Promise<void> = Promise.resolve()
  private storageClosed = false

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
    this.registerRoutes()
    this.ctx.effect(() => async () => {
      for (const { controller } of this.liveJobs.values()) controller.abort()
      await Promise.all(this.jobTails)
      this.storageClosed = true
      await this.storageTail
      if (this.parameterDomain !== undefined) await (await this.parameterDomain).close()
      if (this.usageDomain !== undefined) await (await this.usageDomain).close()
    }, 'productPipeline.jobsAndStorage')
  }

  /** How finished sets reach the operator: a shared-drive path, or a browser download on upload Hosts. */
  get delivery(): 'path' | 'download' {
    return this.resolved.uploadFolder === undefined ? 'path' : 'download'
  }

  /**
   * Document-relative ZIP link for one product's published set.
   * @param relativePath - product path relative to `sourceRoot`.
   * @returns the download route with its query.
   */
  downloadHref(relativePath: string): string {
    return `${PRODUCT_DOWNLOAD_PATH.slice(1)}?${new URLSearchParams({ relativePath }).toString()}`
  }

  /**
   * Upload and download features for the browser panel.
   * @param _request - empty request.
   * @returns upload controls when `uploadFolder` is set, and the ZIP route.
   */
  @Remote('capabilities')
  capabilities(_request: ProductPipelineCapabilitiesRequest): ProductPipelineCapabilities {
    const folder = this.resolved.uploadFolder
    return Object.freeze({
      upload: folder === undefined ? null : Object.freeze({
        folder,
        route: PRODUCT_UPLOAD_PATH.slice(1),
        maxFileBytes: this.resolved.upload.maxFileBytes,
        maxFiles: this.resolved.upload.maxFiles,
      }),
      downloadRoute: PRODUCT_DOWNLOAD_PATH.slice(1),
    })
  }

  /**
   * Replace one product's `原图/` with a finished upload batch.
   * @param request - product code and the batch id its files were posted with.
   * @returns the product path to select, or a reason without Host paths.
   */
  @Remote('commitUpload')
  async commitUpload(request: ProductPipelineUploadBatchRequest): Promise<ProductPipelineCommitUploadResult> {
    try {
      const target = this.uploadTarget(request.code)
      const uploadId = assertUploadId(request.uploadId)
      if (this.activeSources.has(folderKeyOf(target.folder))) {
        throw new ProductUploadError('product-pipeline: this product set is generating; upload again after it finishes', 409)
      }
      const files = await commitUploadedOriginals(target.folder, uploadId, this.resolved.upload.maxFiles)
      return success(Object.freeze({ relativePath: target.relativePath, files }))
    } catch (error: unknown) {
      return rejected<ProductPipelineInvalidRequest>({
        code: 'invalid-request',
        message: error instanceof ProductUploadError ? error.message : 'product-pipeline: upload commit failed on the Host',
      })
    }
  }

  /**
   * Drop an abandoned upload batch; `原图/` is left as it was.
   * @param request - product code and batch id.
   */
  @Remote('discardUpload')
  async discardUpload(request: ProductPipelineUploadBatchRequest): Promise<void> {
    const target = this.uploadTarget(request.code)
    await discardUploadedOriginals(target.folder, assertUploadId(request.uploadId))
  }

  /** Resolve an uploaded product code to its folder below `uploadFolder`. */
  private uploadTarget(code: string): { folder: string; relativePath: string } {
    const { sourceRoot, uploadFolder } = this.resolved
    if (uploadFolder === undefined) throw new ProductUploadError('product-pipeline: uploads are not enabled')
    if (sourceRoot === undefined || sourceRoot.length === 0) {
      throw new ProductUploadError('product-pipeline: sourceRoot is not configured')
    }
    const relativePath = `${uploadFolder}/${assertProductCode(code)}`
    return { folder: resolveContained(sourceRoot, relativePath, 'sourceRoot'), relativePath }
  }

  /** Mount the ZIP download route, and the upload route on upload Hosts, once a Connection exists. */
  private registerRoutes(): void {
    this.ctx.inject(['connection'], (scope) => {
      const connection = Reflect.get(scope, 'connection') as ProductPipelineConnection
      scope.effect(() => connection.fetch.register({
        path: PRODUCT_DOWNLOAD_PATH,
        methods: ['GET', 'HEAD'],
        requestBody: 'buffered',
        fetch: request => handleProductDownloadHttp(request, relativePath => resolveOutputFolder(relativePath, this.resolved)),
      }), 'productPipeline.downloadRoute')
      if (this.resolved.uploadFolder === undefined) return
      scope.effect(() => connection.fetch.register({
        path: PRODUCT_UPLOAD_PATH,
        methods: ['POST'],
        requestBody: 'streaming',
        fetch: request => handleProductUploadHttp({
          productFolder: code => this.uploadTarget(code).folder,
          limits: this.resolved.upload,
        }, request),
      }), 'productPipeline.uploadRoute')
    })
  }

  /**
   * Read the configured tenant's counters, including unused current templates and retained removed templates.
   * @param _request - empty usage request; tenant identity comes from gatewayWorkspaceId.
   * @returns rows ordered by descending starts, then template id; unavailable storage rejects.
   */
  @Remote('templateUsage')
  templateUsage(_request: ProductTemplateUsageRequest): Promise<readonly ProductTemplateUsage[]> {
    return this.storageOperation(async () => {
      const workspaceId = this.resolved.gatewayWorkspaceId
      const catalog = await listProductTemplates(this.resolved.templatesDir)
      const rows = new Map<string, ProductTemplateUsage>(catalog.map(template => [template.workflowId, {
        workspaceId, workflowId: template.workflowId, useCount: 0, firstUsedAt: null, lastUsedAt: null, available: true,
      }]))
      for (const [, record] of (await this.openUsageDomain()).table('templates').entries()) {
        if (record.workspaceId !== workspaceId) continue
        rows.set(record.workflowId, { ...record, available: rows.has(record.workflowId) })
      }
      return [...rows.values()].sort((a, b) => b.useCount - a.useCount || a.workflowId.localeCompare(b.workflowId))
    })
  }

  private async openUsageDomain(): Promise<Domain<typeof productTemplateUsageDomain>> {
    if (this.usageDomain !== undefined) return await this.usageDomain
    const storage = this.ctx.get('storageDomain')
    if (storage === undefined) throw new Error('product-pipeline: template usage requires storageDomain')
    const pending = storage.open(productTemplateUsageDomain)
    this.usageDomain = pending
    try {
      return await pending
    } catch (error: unknown) {
      this.usageDomain = undefined
      throw error
    }
  }

  /**
   * Read confirmed revisions for one product or products within a brand folder.
   * @param request - optional product path and first-level brand folder under sourceRoot.
   * @returns newest-first revisions; rejects unavailable storage, escaping paths or products outside the brand.
   */
  @Remote('parameterHistory')
  parameterHistory(request: ProductParameterHistoryRequest): Promise<readonly ProductParameterHistory[]> {
    const snapshot = Object.freeze({ ...request })
    return this.storageOperation(() => this.readParameterHistory(snapshot))
  }

  private async readParameterHistory(request: ProductParameterHistoryRequest): Promise<readonly ProductParameterHistory[]> {
    const sourceRoot = await this.parameterSourceRoot()
    const brand = request.brandFolder === undefined ? undefined
      : await this.parameterIdentity(sourceRoot, request.brandFolder)
    if (brand !== undefined && (brand.relativePath === '' || brand.relativePath.includes('/'))) {
      throw new Error('product-pipeline: brandFolder must name a first-level sourceRoot folder')
    }
    if (brand !== undefined && !(await stat(brand.folder)).isDirectory()) {
      throw new Error('product-pipeline: brandFolder must be a directory')
    }
    const domain = await this.openParameterDomain()
    if (request.relativePath !== undefined) {
      const identity = await this.parameterIdentity(sourceRoot, request.relativePath)
      if (brand !== undefined && !identity.relativePath.startsWith(`${brand.relativePath}/`)) {
        throw new Error('product-pipeline: product is outside the selected brandFolder')
      }
      const record = domain.table('products').get(identity.key)
      return record === undefined ? [] : [{ relativePath: record.relativePath, versions: record.versions }]
    }
    return [...domain.table('products').entries()]
      .filter(([, record]) => record.sourceRoot === sourceRoot
        && (brand === undefined || record.relativePath.startsWith(`${brand.relativePath}/`)))
      .map(([, record]) => ({ relativePath: record.relativePath, versions: record.versions }))
      .sort((a, b) => (b.versions[0]?.confirmedAt ?? 0) - (a.versions[0]?.confirmedAt ?? 0))
  }

  /**
   * Durably save changed operator facts before the composer draft is confirmed.
   * @param request - source-relative product folder and complete parameter snapshot.
   * @returns the new revision, or the latest revision when its facts are identical.
   */
  @Remote('saveParameters')
  saveParameters(request: ProductParameterSaveRequest): Promise<ProductParameterVersion> {
    const { relativePath } = request
    const parameters = normalizeProductParameters(productParametersSchema.parse(request.parameters))
    return this.storageOperation(async () => {
      const sourceRoot = await this.parameterSourceRoot()
      const identity = await this.parameterIdentity(sourceRoot, relativePath)
      await assertOriginalsDir(identity.folder)
      return await saveProductParameters(await this.openParameterDomain(), identity.key, sourceRoot, identity.relativePath, parameters)
    })
  }

  private storageOperation<T>(run: () => Promise<T>): Promise<T> {
    if (this.storageClosed) return Promise.reject(new Error('product-pipeline: product storage is closed'))
    const pending = this.storageTail.then(run)
    this.storageTail = pending.then(() => {}, () => {})
    return pending
  }

  private async parameterSourceRoot(): Promise<string> {
    if (this.resolved.sourceRoot === undefined) throw new Error('product-pipeline: sourceRoot is not configured')
    const root = await realpath(this.resolved.sourceRoot)
    return process.platform === 'win32' ? root.toLowerCase() : root
  }

  private async parameterIdentity(
    sourceRoot: string, relativePath: string,
  ): Promise<{ key: string; folder: string; relativePath: string }> {
    const folder = await realpath(resolveContained(sourceRoot, relativePath, 'sourceRoot'))
    const canonical = process.platform === 'win32' ? folder.toLowerCase() : folder
    resolveContained(sourceRoot, path.relative(sourceRoot, canonical), 'sourceRoot')
    return { key: productParameterKey(canonical), folder, relativePath: path.relative(sourceRoot, folder).split(path.sep).join('/') }
  }

  private async openParameterDomain(): Promise<Domain<typeof productParameterDomain>> {
    if (this.parameterDomain !== undefined) return await this.parameterDomain
    const storage = this.ctx.get('storageDomain')
    if (storage === undefined) throw new Error('product-pipeline: parameter history requires storageDomain')
    const pending = storage.open(productParameterDomain)
    this.parameterDomain = pending
    try {
      return await pending
    } catch (error: unknown) {
      this.parameterDomain = undefined
      throw error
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
   * List product folders containing an immediate `原图/` directory, grouped
   * by configured brand/business folders when present. Absolute paths stay on
   * the Host; callers receive paths relative to `sourceRoot`.
   * @param request - selected business folder; omitted returns navigation metadata without filesystem access when folders are configured.
   * @returns sorted candidates and browse folders, or `invalid-request` for an unconfigured or unavailable selected folder.
   */
  @Remote('listCandidates')
  async listCandidates(
    request: ProductPipelineListCandidatesRequest,
  ): Promise<ProductPipelineListCandidatesResult> {
    const sourceRoot = this.resolved.sourceRoot
    if (sourceRoot === undefined || sourceRoot.length === 0) {
      return rejected<ProductPipelineInvalidRequest>({
        code: 'invalid-request',
        message: 'product-pipeline: sourceRoot is not configured',
      })
    }
    try {
      if (request.browseFolder !== undefined && !this.resolved.browseFolders.includes(request.browseFolder)) {
        throw new Error('product-pipeline: browseFolder is not configured')
      }
      if (this.resolved.browseFolders.length > 0 && request.browseFolder === undefined) {
        return success({ browseFolders: this.resolved.browseFolders, candidates: [] })
      }
      const candidates: ProductPipelineCandidate[] = []
      const publishedNames = this.resolved.outputFolderLayout === 'flat' && this.resolved.detailRoot !== undefined
        ? await listPublishedNames(this.resolved.detailRoot)
        : null
      if (this.resolved.browseFolders.length === 0) {
        candidates.push(...await listProductCandidates(sourceRoot, this.resolved.detailRoot))
      } else {
        for (const folder of this.resolved.browseFolders.filter(folder => folder === request.browseFolder)) {
          const absolute = resolveContained(sourceRoot, folder, 'sourceRoot')
          const info = await stat(absolute)
          if (!info.isDirectory()) throw new Error(`product-pipeline: browseFolder is not a directory: ${folder}`)
          const found = await listProductCandidates(absolute, publishedNames === null ? this.resolved.detailRoot : undefined,
            relativePath => candidateOutputName(folder, relativePath, this.resolved.outputFolderLayout))
          candidates.push(...found.map(candidate => ({
            relativePath: `${folder}/${candidate.relativePath}`,
            hasPublishedOutput: publishedNames?.has(candidateOutputName(folder, candidate.relativePath, 'flat'))
              ?? candidate.hasPublishedOutput,
          })))
        }
        candidates.sort((left, right) => left.relativePath.localeCompare(right.relativePath))
      }
      return success<ProductPipelineListCandidatesValue>(Object.freeze({
        browseFolders: this.resolved.browseFolders,
        candidates: Object.freeze(candidates.map(candidate => Object.freeze({ ...candidate }))),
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
   * Prepare `原图/`, classify, write calibrated mains into `主图/`, SKU squares, paid
   * slots and layouts, then atomically publish into `detailRoot`.
   * Incomplete detail pages are attempted three times in this run before they
   * are listed as failed; `images/` is replaced only when the set is complete.
   * @param request - relative source folder, template id, optional main-stem filter, optional abort.
   * Detail-inclusive production starts commit a tenant/template counter before generation;
   * unavailable usage storage rejects before generation. Automatic page retries do not add starts.
   * @returns staging and publish result; `request.signal` already aborted rejects with that abort reason.
   */
  async run(request: ProductPipelineRequest): Promise<ProductPipelineResult> {
    if (request.signal?.aborted) throw callerAbortError(request.signal)
    request = Object.freeze({ ...request,
      ...(request.parameters === undefined ? {} : {
        parameters: normalizeProductParameters(productParametersSchema.parse(request.parameters)),
      }),
    })
    const folders = resolveRunFolders(request, this.resolved)
    const sourceKey = folderKeyOf(folders.sourceFolder)
    this.activeSources.set(sourceKey, (this.activeSources.get(sourceKey) ?? 0) + 1)
    try {
      return await this.runFolders(request, folders)
    } finally {
      const remaining = (this.activeSources.get(sourceKey) ?? 1) - 1
      if (remaining === 0) this.activeSources.delete(sourceKey)
      else this.activeSources.set(sourceKey, remaining)
    }
  }

  private async runFolders(
    request: ProductPipelineRequest,
    { sourceFolder, detailFolder, outputName }: ProductRunFolders,
  ): Promise<ProductPipelineResult> {
    this.validatePaidRange(request)
    if (this.resolved.outputFolderLayout === 'flat') {
      await this.assertUniqueCandidate(request.relativePath, outputName)
    }
    const signal = mergeTimeout(request.signal, this.resolved.timeoutMs)
    // Serialize on the resolved output folder, not the caller's spelling:
    // `a/123`, `a\123`, `a/./123` (and `A/123` on Windows) are one folder.
    const folderKey = folderKeyOf(detailFolder)
    if (this.resolved.testMode) {
      return await this.folders.run(
        folderKey,
        async () => await runTestProductSet(request, detailFolder, signal),
        signal,
      )
    }
    const templateRoot = path.join(this.resolved.templatesDir, request.workflowId)
    await validateTemplateBundle(templateRoot, request.workflowId)
    const template = await loadProductTemplate(templateRoot)
    if (template.version !== request.workflowId) throw new Error('product-pipeline: template version mismatch')
    assertTemplateServesRange(template, request.workflowId, request.range)
    if (request.range !== 'main-sku' && request.parameters !== undefined) {
      const page = template.detail?.slots.find(slot => slot[3] === 'parameters')
      if (page !== undefined) {
        const layout = layoutProductParameters(request.parameters, page[1], page[2])
        if (!layout.ok) throw new Error(`product-pipeline: parameter ${layout.field} exceeds page capacity`)
      }
    }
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
    return await this.folders.run(folderKey, async () => {
      const hasOnlySlots = (request.onlySlots?.length ?? 0) > 0
      const hasMainRetry = request.retryMain === true || (request.onlyMain?.length ?? 0) > 0
      if (this.resolved.paidSlotsEnabled && request.range !== 'main-sku' && (!hasMainRetry || hasOnlySlots)) {
        await this.storageOperation(async () => {
          if (signal.aborted) throw callerAbortError(signal)
          await recordProductTemplateUsage(await this.openUsageDomain(), this.resolved.gatewayWorkspaceId, request.workflowId)
        })
      }
      const stagingRoot = await mkdtemp(path.join(tmpdir(), 'dsh-product-pipeline-'))
      try {
        const prototypeBank = request.range === 'images' ? undefined : await this.loadPrototypeBank()
        const result = await runProductSet({
          sourceFolder,
          relativePath: request.relativePath,
          workflowId: request.workflowId,
          ...(request.parameters === undefined ? {} : { parameters: request.parameters }),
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

  /** Refuse an absent candidate or a second source that would publish to the same flat folder. */
  private async assertUniqueCandidate(relativePath: string, outputName: string): Promise<void> {
    const sourceRoot = this.resolved.sourceRoot
    if (sourceRoot === undefined) throw new Error('product-pipeline: sourceRoot is not configured')
    let selected = false
    for (const folder of this.resolved.browseFolders) {
      const absolute = resolveContained(sourceRoot, folder, 'sourceRoot')
      const info = await stat(absolute)
      if (!info.isDirectory()) throw new Error(`product-pipeline: browseFolder is not a directory: ${folder}`)
      const found = await listProductCandidates(absolute, undefined)
      for (const candidate of found) {
        const candidatePath = `${folder}/${candidate.relativePath}`
        if (candidateOutputName(folder, candidate.relativePath, 'flat') !== outputName) continue
        if (candidatePath !== relativePath) {
          throw new Error(`product-pipeline: output folder ${outputName} also belongs to ${candidatePath}`)
        }
        selected = true
      }
    }
    if (!selected) throw new Error('product-pipeline: selected folder has no 原图 directory')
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
      request = Object.freeze({ ...request,
        ...(request.parameters === undefined ? {} : {
          parameters: normalizeProductParameters(productParametersSchema.parse(request.parameters)),
        }),
      })
      resolveRunFolders(request, this.resolved)
      this.validatePaidRange(request)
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
      ...(request.parameters === undefined ? {} : { parameters: request.parameters }),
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
        ...(request.parameters === undefined ? {} : { parameters: request.parameters }),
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
        ...(request.parameters === undefined ? {} : { parameters: request.parameters }),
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
 * Directory names already published under a flat `detailRoot`.
 * @param detailRoot - configured output root; the first publish creates it.
 * @returns the published names, empty while the root does not exist yet.
 */
async function listPublishedNames(detailRoot: string): Promise<ReadonlySet<string>> {
  try {
    const entries = await readdir(detailRoot, { withFileTypes: true })
    return new Set(entries.filter(entry => entry.isDirectory()).map(entry => entry.name))
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return new Set()
    throw asError(error)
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
