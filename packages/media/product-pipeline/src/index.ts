/**
 * Product-set kernel (`ctx.productPipeline`): validates one folder run against
 * configured roots, then cloud main images, local SKU, paid detail slots,
 * layouts, and atomic publication into `detailRoot`. Explicit ComfyUI main
 * requests retain WhiteField V1 and calibrated-shadow v2.
 * Plugin load succeeds without vendor URLs. ComfyUI, `product_cutout`, and
 * `imageGeneration` fail loud on first vendor use when URLs or tokens are
 * missing. Same-article `run` calls are serial; cutouts share a process-wide
 * scheduler; WhiteField takes exclusive GPU.
 * @module @deepseek-ai/dsh-product-pipeline
 */

import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import { randomUUID, createHash } from 'node:crypto'
import { realpath as realpathCallback } from 'node:fs'
import path from 'node:path'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-image-generation'
import type {} from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import { bindTypertRemote, Remote } from '@deepseek-ai/dsh-typert-protocol'
import { callerAbortError, mergeTimeout } from './abort.ts'
import { assertProductFolder, browseChildPath, flatProductOutputName, listDirectoryEntries, listProductCandidates, ProductRootFailureError, productRootFailureText, toRootFailure } from './candidates.ts'
import { handleProductDownloadHttp, handleProductPreviewHttp, PRODUCT_DOWNLOAD_PATH, PRODUCT_PREVIEW_PATH, PublishedSetIndex } from './download.ts'
import { handleProductOriginalPreviewHttp, PRODUCT_ORIGINAL_PREVIEW_PATH } from './original-preview.ts'
import { resolveComfyClient } from './comfyui.ts'
import { comfyLogoInpainter, LOGO_REMOVAL_PATH, LogoRemovalService, publishLogoRemovalResult } from './logo-removal.ts'
import {
  DEFAULT_GATEWAY_USER_ID, DEFAULT_GATEWAY_WORKSPACE_ID, readGatewayToken, resolveCutoutClient,
} from './cutout.ts'
import { authorizeTemplateRoot, listIndexedTemplates } from './public-templates.ts'
import { PreviewRenditionCache } from './preview-cache.ts'
import { PRODUCT_TEMPLATE_PREVIEW_PATH, TemplatePreviewStore } from './template-preview.ts'
import { applyTemplateNames, readTemplateNames } from './template-names.ts'
import { runProductSet } from './pipeline.ts'
import { CLOUD_MAIN_HAT_PROMPT, CLOUD_MAIN_PRODUCT_PROMPT, type CloudMainConfig, type CloudMainRun } from './cloud-main.ts'
import { ProductJobs, productJobsDomain, type ProductJobCompletion, type ProductJobRecord } from './product-jobs.ts'
import { renderProductSetJobOutput, renderInterruptedProductSetJobOutput } from './job-output.ts'
import { summarizeMainResult, summarizeInterruptedMain } from './main-outcome.ts'
import { photoColorId, colorVersion, colorThumbnail, productColorsSchema } from './colors.ts'
import type { ProductColors, ProductColorOptions, ProductColorQuery } from './types.ts'
import { loadProductTemplate } from './template.ts'
import { templateSlots } from './images.ts'
import { partitionSources, ProductPreparationCache, listSourceImages } from './prepare.ts'
import { productJobSettlementProjection } from './job-projection.ts'
import { ProductJobStateFailure, ProductPipelineStateFailure } from './job-state-error.ts'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { JobId } from '@deepseek-ai/dsh-jobs'
import {
  assertProductCode, assertUploadId, commitUploadedOriginals, DEFAULT_MAX_UPLOAD_BYTES, DEFAULT_MAX_UPLOAD_FILES,
  discardUploadedOriginals, handleProductUploadHttp, PRODUCT_UPLOAD_PATH, ProductUploadError, type ProductUploadLimits,
} from './upload.ts'
import type { ProductPipelineResult } from './pipeline.ts'
import { ProductCutoutScheduler, ProductFolderGate } from './scheduler.ts'
import { productParameterDomain, productParametersSchema, productParameterKey, saveProductParameters } from './parameter-history.ts'
import { normalizeProductParameters } from './parameters.ts'
import { productTemplateUsageDomain, recordProductTemplateUsage, sumProductTemplateUsage } from './template-usage.ts'
import { TemplateReviewLedger, productTemplateReviewDomain, type TemplateReviewConfig } from './template-review.ts'
import type { ProductTemplateUsage, ProductTemplateUsageRequest } from './types.ts'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { SqliteProductJobsStore, domainProductJobsStore } from './job-store.ts'
import type { ProductJobsStore } from './job-store.ts'
import { ProductJobMigration, productJobMigrationDomain, reportProductJobMigration } from './product-job-migration.ts'
import type { UnifiedStorage, DatasetAction } from '@deepseek-ai/dsh-unified-storage'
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
  resolveManagedAngleVision,
  type AngleVisionConfig,
} from './vision-angle.ts'
import type {
  ProductPipelineCancelRequest,
  ProductPipelineCancelResult,
  ProductPipelineCandidate,
  ProductPipelineCapabilities,
  ProductPipelineCapabilitiesRequest,
  ProductPipelineCommitUploadResult,
  ProductPipelineUploadBatchRequest,
  ProductPipelineFailure,
  ProductPipelineInvalidRequest,
  ProductPipelineJobId,
  ProductPipelineBrowseEntry,
  ProductPipelineListBrowseRootRequest,
  ProductPipelineListBrowseRootResult,
  ProductPipelineListCandidatesRequest,
  ProductPipelineListCandidatesResult,
  ProductPipelineListCandidatesValue,
  ProductPipelineRejected,
  ProductPipelineRootUnavailable,
  ProductPipelineStartRequest,
  ProductPipelineStartResult,
  ProductPipelineSuccess,
  ProductPipelineRange,
  ProductPipelineListTemplatesRequest,
  ProductPipelineListTemplatesResult,
} from './types.ts'

declare module '@deepseek-ai/dsh-jobs' {
  interface JobKindMap { 'product-set': 'product-set' }
}

/** Built-in hat template id used when callers omit `workflowId`. */
export const DEFAULT_PRODUCT_PIPELINE_WORKFLOW_ID = 'hat-62604171-v2'

export type * from './types.ts'
export { renderProductSetJobOutput } from './job-output.ts'
export type { ProductSetDownload } from './job-output.ts'
export { productJobsDomain } from './product-jobs.ts'
export { TemplateReviewLedger, productTemplateReviewDomain } from './template-review.ts'
export { PRODUCT_DETAIL_MODEL, buildModelPrompt, loadProductTemplate } from './template.ts'
export { nearestAspectRatio } from './reference-frame.ts'
export { setPipelineTimingSink } from './timing.ts'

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
/** Packaged ComfyUI JSON (not `process.cwd()`). */
const DEFAULT_WORKFLOWS_DIR = fileURLToPath(new URL('../workflows', import.meta.url))
/** Packaged template bundles keyed by workflowId. */
const DEFAULT_TEMPLATES_DIR = fileURLToPath(new URL('../templates', import.meta.url))
/** Packaged `hat-ps-shadow-v2.5` bundle (manifest + regression PNGs). */
const DEFAULT_SHADOWS_DIR = fileURLToPath(new URL('../shadows/hat-ps-shadow-v2.5', import.meta.url))
/** Suffix appended to every flat output folder name below `detailRoot`. */
const DEFAULT_FLAT_OUTPUT_SUFFIX = '-AI'
/** Directory operations in flight while listing product candidates. */
const DEFAULT_CANDIDATE_SCAN_CONCURRENCY = 8
/** Default result window for a public product catalog request. */
const DEFAULT_CANDIDATE_PAGE_SIZE = 80
/** Bound public result windows so one picker request stays predictable. */
const MAX_CANDIDATE_PAGE_SIZE = 500
/** Logo repairs in flight. 1 shares the production GPU without overlapping it. */
const DEFAULT_LOGO_REMOVAL_CONCURRENCY = 1
/** Sampled CPU cost of one small logo repair, used until a batch has its own timings. */
const DEFAULT_LOGO_SECONDS_PER_IMAGE = 1
/** Images accepted in one logo-removal batch. */
const DEFAULT_LOGO_MAX_IMAGES = 500

/** Plugin config for the product-pipeline kernel. */
export interface Config {
  /** Main renderer resolved before admission; defaults to cloud. */
  mainBackend?: 'cloud' | 'comfyui'
  /** Cloud generator model; defaults to gpt-image-2-vip, the vendor's HD route. */
  cloudMainModel?: string
  /** Vendor size tier; defaults to 2K for gpt-image-2-vip and is omitted for models without an HD tier. */
  cloudMainImageSize?: '1K' | '2K' | '4K'
  /** Vendor compute-quality tier; defaults to medium for gpt-image-2-vip (its only legal tier) and is omitted otherwise. */
  cloudMainQuality?: 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  /** Square delivery edge in pixels; defaults to 1440. */
  cloudMainOutputSize?: number
  /** New cloud tasks submitted per original after the vendor reports one as failed; defaults to 2, 0 disables the retry. */
  cloudMainFailedTaskRetries?: number
  /** Wait in milliseconds before each such retry; defaults to 10000. */
  cloudMainFailedTaskRetryDelayMs?: number
  /** Cloud prompt revision persisted with every task. */
  cloudMainPromptVersion?: string
  /** Complete product-neutral refinement prompt. */
  cloudMainPrompt?: string
  /** Complete hat refinement prompt for explicitly selected hat workflows. */
  cloudMainHatPrompt?: string
  /** Independent cloud originals in flight; defaults to 2. */
  cloudMainConcurrency?: number
  /** Longest reference edge in pixels; defaults to 2000. */
  cloudMainReferenceMaxEdge?: number
  /** Reference JPEG quality; defaults to 95. */
  cloudMainReferenceJpegQuality?: number
  /** Classification output token budget; defaults to 256. */
  cloudMainSourceVisionMaxTokens?: number
  /** Visual SKU comparison output budget; defaults to 4096. */
  skuVisionMaxTokens?: number
  /** Maximum originals compared in one SKU classification; defaults to 60. */
  skuVisionMaxImages?: number
  /** Classification instruction revision persisted with every task. */
  cloudMainClassificationVersion?: string

  /**
   * Absolute root of product source folders. No default: a composition without
   * it loads successfully and the first `run` call fails loud.
   */
  sourceRoot?: string
  /** Two-segment brand/business folders shown before product codes. Empty keeps the flat picker. */
  browseFolders?: string[]
  /**
   * Absolute folders listed after the brand rows. Each row name is the path's
   * last segment. Opening a row lists that folder one level at a time.
   * A child directory of `【商品套图-原图-运营】` is a product run. Other roots
   * are not run sources. Omitted leaves the brand list unchanged.
   */
  browseRoots?: string[]
  /** Concurrent directory operations during product discovery; defaults to 8. */
  candidateScanConcurrency?: number
  /** Concurrent original rendition jobs per service, including foreground displays. Defaults to 4. */
  originalPreviewConcurrency?: number
  /**
   * Absolute root of published 主图/SKU/images trees. No default: plugin load
   * succeeds and the first `run` fails loud.
   */
  detailRoot?: string
  /** Output directory naming under `detailRoot`; defaults to the source relative path. */
  outputFolderLayout?: 'relative' | 'flat'
  /**
   * Suffix appended to every flat output folder name (e.g. code `XM123` publishes
   * to `XM123-AI`). Defaults to `-AI`; set to an empty string to keep the bare code.
   * Applies only when `outputFolderLayout` is `flat`.
   */
  flatOutputSuffix?: string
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
   * Absolute directory for logo-removal originals and results. Omitted uses
   * `<detailRoot>/.dsh-logo-removal` when `detailRoot` is set, and the page
   * answers 503 until one of those roots exists. Files are stored as uploaded,
   * not through attachment normalization.
   */
  logoStoreDir?: string
  /**
   * Absolute root that receives finished logo-removal results as
   * `<logoOutputDir>/<batch id>/<relative upload name>`. Omitted keeps results
   * only under `logoStoreDir`.
   */
  logoOutputDir?: string
  /** Logo repairs in flight in this process. Defaults to 1; ceiling 4. */
  logoRemovalConcurrency?: number
  /** Seconds used to estimate a batch before any image in it has finished. Defaults to 1. */
  logoSecondsPerImage?: number
  /** Image files accepted in one logo batch. Defaults to 500; ceiling 500. */
  logoMaxImages?: number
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
   * Absolute path of the version 1 JSON document that renames template cards
   * and picker shelves (Chinese only). Read on every catalog listing, so edits
   * apply without a restart. A missing file means no renames; an unreadable or
   * malformed one fails the listing. Template bundles are never modified.
   * Omitted disables renaming.
   */
  templateNamesFile?: string
  /**
   * Absolute directory of tenant homes. When set, usage queries sum each child's
   * `storages/product_template_usage.json`, the same total as Baoluo Console.
   * Omitted reads only this workspace. Recording stays in this workspace either way.
   */
  templateUsageTenantsDir?: string
  /** Private unsigned candidate admission and durable paid-submission budget; requires isolated explicit roots. */
  templateReview?: TemplateReviewConfig | undefined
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
  /** OpenAI-compatible vision base URL. Defaults to `https://api.deepseek.com`. */
  angleVisionBaseUrl?: string
  /** Vision model id. Defaults to `deepseek-flash`. */
  angleVisionModel?: string
  /** Environment variable holding the vision API key. Defaults to `DEEPSEEK_API_KEY`. */
  angleVisionApiKeyEnv?: string
  /** Minimum vision confidence before V2.5 compose. Defaults to 0.7. */
  angleVisionMinConfidence?: number
  /** Per-frame vision call budget in milliseconds. Defaults to 30000. */
  angleVisionTimeoutMs?: number
  /**
   * Send `thinking: {type: 'disabled'}` on the whole-product and hat-part classifier requests.
   * Defaults to false; turn on for DeepSeek reasoning models.
   */
  angleVisionDisableThinking?: boolean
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
  mainBackend: z.union(['cloud', 'comfyui']).default('cloud').description('Default main-image renderer; SKU stays local.'),
  cloudMainModel: z.string().min(1).default('gpt-image-2-vip').description('Cloud main-image model.'),
  cloudMainImageSize: z.union(['1K', '2K', '4K']).description('Vendor size tier; defaults to 2K for gpt-image-2-vip.'),
  cloudMainQuality: z.union(['auto', 'low', 'medium', 'high', 'xhigh', 'max']).description('Vendor compute-quality tier; defaults to medium for gpt-image-2-vip.'),
  cloudMainOutputSize: z.number().step(1).min(256).max(4096).default(1440).description('Square cloud main delivery edge in pixels.'),
  cloudMainFailedTaskRetries: z.number().step(1).min(0).max(5).default(2).description('New cloud tasks per original after the vendor reports one failed; 0 disables the retry.'),
  cloudMainFailedTaskRetryDelayMs: z.number().step(1).min(0).max(300_000).default(10_000).description('Wait in milliseconds before each failed-task retry.'),
  cloudMainPromptVersion: z.string().min(1).default('cloud-reference-v1').description('Frozen cloud prompt revision.'),
  cloudMainPrompt: z.string().min(1).default(CLOUD_MAIN_PRODUCT_PROMPT).description('Product-neutral cloud refinement prompt.'),
  cloudMainHatPrompt: z.string().min(1).default(CLOUD_MAIN_HAT_PROMPT).description('Approved hat cloud refinement prompt.'),
  cloudMainConcurrency: z.number().step(1).min(1).max(8).default(2).description('Concurrent cloud originals.'),
  cloudMainReferenceMaxEdge: z.number().step(1).min(1).default(2000).description('Longest cloud reference edge.'),
  cloudMainReferenceJpegQuality: z.number().step(1).min(1).max(100).default(95).description('Cloud reference JPEG quality.'),
  cloudMainSourceVisionMaxTokens: z.number().step(1).min(1).default(256).description('Source-classifier output token budget.'),
  skuVisionMaxTokens: z.number().step(1).min(1).default(4096).description('Visual SKU comparison output token budget.'),
  skuVisionMaxImages: z.number().step(1).min(1).default(60).description('Maximum originals compared in one visual SKU classification.'),
  cloudMainClassificationVersion: z.string().min(1).default('whole-product-v1').description('Source-classifier instruction revision.'),

  sourceRoot: z.string().description('Absolute root of product source folders. No default: unset loads fine and the first run fails loud.'),
  browseFolders: z.array(z.string()).default([]).description('Brand/business folder paths relative to sourceRoot, each with two segments; empty keeps the flat picker.'),
  browseRoots: z.array(z.string()).default([]).description('Absolute folders listed after the brand rows. Each row name is the path last segment. Opening a row lists that folder one level at a time. A child directory of 【商品套图-原图-运营】 is a product run. Other roots are not run sources.'),
  originalPreviewConcurrency: z.number().step(1).min(1).max(8).default(4).description('Concurrent original previews per service, from 1 to 8.'),
  candidateScanConcurrency: z.number().step(1).min(1).max(32).default(DEFAULT_CANDIDATE_SCAN_CONCURRENCY).description('Concurrent filesystem operations when listing product candidates; default 8, maximum 32.'),
  detailRoot: z.string().description('Absolute root of published 主图/SKU/images trees. No default.'),
  outputFolderLayout: z.union([z.const('relative'), z.const('flat')]).default('relative').description('Use the source path or a flat product-code-and-variant name below detailRoot.'),
  flatOutputSuffix: z.string().default(DEFAULT_FLAT_OUTPUT_SUFFIX).description('Suffix appended to every flat output folder name; empty keeps the bare code. Values containing backslash, slash, or colon are rejected. Applies only when outputFolderLayout is flat.'),
  uploadFolder: z.string().description('One of browseFolders that receives browser-uploaded originals as <code>/原图/. Omitted keeps originals read-only from sourceRoot.'),
  maxUploadBytes: z.number().step(1).min(1).default(DEFAULT_MAX_UPLOAD_BYTES).description('Per-file upload ceiling in bytes.'),
  maxUploadFiles: z.number().step(1).min(1).default(DEFAULT_MAX_UPLOAD_FILES).description('Originals accepted for one uploaded product code.'),
  comfyUrl: z.string().description('ComfyUI base URL. No default: unset loads fine and later WhiteField calls fail loud.'),
  comfyTimeoutMs: z.number().step(1).min(1).default(DEFAULT_COMFY_TIMEOUT_MS).description('Per-job ComfyUI budget in milliseconds.'),
  logoStoreDir: z.string().description('Absolute directory for logo-removal originals and results. Omitted uses <detailRoot>/.dsh-logo-removal when detailRoot is set.'),
  logoOutputDir: z.string().description('Absolute root that receives finished logo-removal results as <logoOutputDir>/<batch id>/<relative upload name>. Omitted keeps results only under logoStoreDir.'),
  logoRemovalConcurrency: z.number().step(1).min(1).max(4).default(DEFAULT_LOGO_REMOVAL_CONCURRENCY).description('Logo repairs in flight in this process. Default 1, ceiling 4, so the shared ComfyUI GPU stays serial or low-concurrency.'),
  logoSecondsPerImage: z.number().min(0.2).max(60).default(DEFAULT_LOGO_SECONDS_PER_IMAGE).description('Seconds used to estimate a logo batch before any image in it has finished.'),
  logoMaxImages: z.number().step(1).min(1).max(DEFAULT_LOGO_MAX_IMAGES).default(DEFAULT_LOGO_MAX_IMAGES).description('Image files accepted in one logo batch. Ceiling 500.'),
  workflowsDir: z.string().default(DEFAULT_WORKFLOWS_DIR).description('Directory of ComfyUI workflow JSON files. Defaults to the packaged workflows directory. Runtime reads this path, never process.cwd().'),
  gatewayUrl: z.string().description('Toolbox gateway base URL for product_cutout. No default: unset loads fine and later cutout calls fail loud.'),
  gatewayTokenEnv: z.string().default(DEFAULT_GATEWAY_TOKEN_ENV).description('Environment variable holding the Toolbox gateway token.'),
  gatewayWorkspaceId: z.string().default(DEFAULT_GATEWAY_WORKSPACE_ID).description('Workbench tenant workspace id sent as x-workbench-workspace-id on every gateway request.'),
  gatewayUserId: z.string().default(DEFAULT_GATEWAY_USER_ID).description('Workbench tenant user id sent as x-workbench-user-id on every gateway request.'),
  templatesDir: z.string().default(DEFAULT_TEMPLATES_DIR).description('Directory of product template bundles keyed by workflowId. Defaults to the packaged templates directory. Runtime reads this path, never process.cwd().'),
  templateReview: (z.object({
    workflowId: z.string().min(1).required().description('Single unsigned, unlisted beta candidate.'),
    campaignId: z.string().min(1).required().description('Durable sampling campaign identity; retain across revisions.'),
    paidLimit: z.number().step(1).min(1).required().description('Total reserved paid submissions, including failures and unknown outcomes.'),
    priorPaidSubmissions: z.number().step(1).min(0).required().description('Submissions made before this campaign ledger existed.'),
  }) as Schema<TemplateReviewConfig | undefined>).default(undefined)
    .description('Private Host candidate review; requires isolated explicit source, detail and template roots.'),
  templateNamesFile: z.string().description('Absolute path of the version 1 JSON document that renames template cards and picker shelves (Chinese only). Re-read on every catalog listing, so edits apply without restart; a missing file means no renames and a malformed one fails the listing. Never modifies template bundles. Omitted disables renaming.'),
  templateUsageTenantsDir: z.string().description('Absolute directory of tenant homes. When set, usage queries sum each child storages/product_template_usage.json, the same total as Baoluo Console. Omitted reads only this workspace. An empty string is omitted.'),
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
  angleVisionDisableThinking: z.boolean().default(false).description('Send thinking:{type:disabled} on the whole-product and hat-part classifier requests so a reasoning model cannot spend the response-token budget before answering.'),
  anglePrototypeEnabled: z.boolean().default(true).description('When true, match unannotated frames against angleReferenceRoot before Ark vision.'),
  angleReferenceRoot: z.string().description('Absolute path to slot1–slot6 reference folders. No default: prototype matching stays disabled until set.'),
  anglePrototypeMinMargin: z.number().min(0).default(DEFAULT_ANGLE_PROTOTYPE_MIN_MARGIN).description('Minimum top1−top2 prototype cosine margin before Ark vision.'),
  anglePrototypeMinSimilarity: z.number().min(0).max(1).default(DEFAULT_ANGLE_PROTOTYPE_MIN_SIMILARITY).description('Minimum top1 prototype cosine similarity to accept without Ark.'),
})

/** {@link Config} after defaults are applied; path and vendor URL fields stay optional. */
export interface ResolvedConfig {
  readonly mainBackend: 'cloud' | 'comfyui'
  readonly cloudMain: Omit<CloudMainConfig, 'classifier'>
  readonly cloudMainHatPrompt: string
  readonly skuVisionMaxTokens: number
  readonly skuVisionMaxImages: number
  readonly sourceRoot: string | undefined
  readonly browseFolders: readonly string[]
  /** Absolute browse-root paths, in config order. The picker receives only their labels. */
  readonly browseRoots: readonly string[]
  /** Last path segment of each {@link browseRoots} entry, in the same order. */
  readonly browseRootLabels: readonly string[]
  readonly candidateScanConcurrency: number
  readonly originalPreviewConcurrency: number
  readonly detailRoot: string | undefined
  readonly outputFolderLayout: 'relative' | 'flat'
  readonly flatOutputSuffix: string
  readonly uploadFolder: string | undefined
  readonly upload: ProductUploadLimits
  readonly comfyUrl: string | undefined
  readonly comfyTimeoutMs: number
  readonly logoStoreDir: string | undefined
  readonly logoOutputDir: string | undefined
  readonly logoRemovalConcurrency: number
  readonly logoSecondsPerImage: number
  readonly logoMaxImages: number
  readonly workflowsDir: string
  readonly gatewayUrl: string | undefined
  readonly gatewayTokenEnv: string
  readonly gatewayWorkspaceId: string
  readonly gatewayUserId: string
  readonly templatesDir: string
  readonly templateReview: TemplateReviewConfig | undefined
  readonly templateNamesFile: string | undefined
  readonly templateUsageTenantsDir: string | undefined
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
  readonly colors?: ProductColors
  readonly onlySku?: number
  readonly redoFile?: string
  readonly redoHash?: string | undefined
  /** Overrides the deployment renderer; resolved once before admission. */
  readonly mainBackend?: 'cloud' | 'comfyui'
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
  /** Main-image source stems to rerun; omitted or empty selects every source, and other values require an array of non-empty file names. */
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

/** Last segment of an absolute browse root, using the path style that accepted it. */
function browseRootLabel(root: string): string {
  return path.win32.isAbsolute(root) ? path.win32.basename(root) : path.posix.basename(root)
}

/**
 * Listing key for the operations browse root.
 * A child directory of this root is one product run. The same literal is the
 * picker row key in `ui-product-pipeline`.
 */
const OPERATIONS_BROWSE_FOLDER = '【商品套图-原图-运营】'

const portableRealpath = promisify(realpathCallback)

async function parameterRealpath(folder: string, operations: boolean): Promise<string> {
  try {
    return await realpath(folder)
  } catch (error: unknown) {
    if (!operations || process.platform !== 'win32' || !(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error
    return await portableRealpath(folder)
  }
}

/**
 * Product-code segment when `relativePath` names one child of the operations root.
 * @param relativePath - caller path. Anything else returns undefined.
 * @returns the child folder name, including an unsafe one the caller must reject.
 */
function operationsProductCode(relativePath: string): string | undefined {
  const parts = relativePath.split('/')
  if (parts.length !== 2 || parts[0] !== OPERATIONS_BROWSE_FOLDER) return undefined
  return parts[1]
}

/**
 * Build one candidate listing. Absolute browse-root paths stay on the Host;
 * only their labels travel, and only when at least one root is configured.
 * @param browseFolders - configured brand/business paths.
 * @param browseRootLabels - last segments of configured absolute browse roots.
 * @param candidates - product folders for this response.
 * @returns the Remote listing value.
 */
function candidateCatalog(
  browseFolders: readonly string[],
  browseRootLabels: readonly string[],
  candidates: readonly ProductPipelineCandidate[],
  page?: Pick<ProductPipelineListCandidatesValue, 'total' | 'indexVersion' | 'nextCursor'>,
): ProductPipelineListCandidatesValue {
  return Object.freeze({
    browseFolders,
    ...(browseRootLabels.length === 0 ? {} : { browseRootLabels }),
    candidates: Object.freeze(candidates.map(candidate => Object.freeze({ ...candidate }))),
    ...(page ?? {}),
  })
}


/**
 * Accept absolute folders the brand list can name without reading them.
 * A relative path, an empty folder name, a repeated label, or a label equal
 * to a `browseFolders` brand stops plugin load.
 * @param roots - configured absolute folders.
 * @param browseFolders - already validated two-segment picker paths.
 * @returns the same paths, frozen.
 */
function resolveBrowseRoots(roots: readonly string[], browseFolders: readonly string[]): readonly string[] {
  const brands = new Set(browseFolders.map(folder => folder.split('/')[0] ?? ''))
  const seen = new Set<string>()
  for (const root of roots) {
    if (!path.win32.isAbsolute(root) && !path.posix.isAbsolute(root)) {
      throw /* plain-error: resolveBrowseRoots throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: browseRoot must be an absolute path: ${root}`)
    }
    const label = browseRootLabel(root)
    if (label === '' || label === '.' || label === '..') {
      throw /* plain-error: resolveBrowseRoots throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: browseRoot must name a folder: ${root}`)
    }
    if (seen.has(label)) throw /* plain-error: resolveBrowseRoots throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: duplicate browseRoot label: ${label}`)
    if (brands.has(label)) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: browseRoot label matches a browseFolder brand: ${label}`)
    seen.add(label)
  }
  return Object.freeze([...roots])
}

/** Reject ambiguous or escaping configured browse paths before the plugin loads. */
function resolveBrowseFolders(folders: readonly string[]): readonly string[] {
  const seen = new Set<string>()
  for (const folder of folders) {
    const parts = folder.split('/')
    if (parts.length !== 2 || parts.some(part => part === '' || part === '.' || part === '..'
      || part.includes('\\') || part.includes(':'))) {
      throw /* plain-error: resolveBrowseFolders throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: browseFolder must be a brand/business path: ${folder}`)
    }
    if (seen.has(folder)) throw /* plain-error: resolveConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: duplicate browseFolder: ${folder}`)
    seen.add(folder)
  }
  return Object.freeze([...folders])
}

/** Apply config defaults for hand-mounted instances; the Loader path already defaulted them. */
function resolveConfig(config: Config): ResolvedConfig {
  const browseFolders = resolveBrowseFolders(config.browseFolders ?? [])
  const browseRoots = resolveBrowseRoots(config.browseRoots ?? [], browseFolders)
  const originalPreviewConcurrency = config.originalPreviewConcurrency ?? 4
  if (!Number.isInteger(originalPreviewConcurrency) || originalPreviewConcurrency < 1 || originalPreviewConcurrency > 8) {
    throw /* plain-error: resolveConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: originalPreviewConcurrency must be an integer from 1 to 8')
  }
  const candidateScanConcurrency = config.candidateScanConcurrency ?? DEFAULT_CANDIDATE_SCAN_CONCURRENCY
  if (!Number.isInteger(candidateScanConcurrency) || candidateScanConcurrency < 1 || candidateScanConcurrency > 32) {
    throw /* plain-error: resolveConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: candidateScanConcurrency must be an integer from 1 to 32')
  }
  const outputFolderLayout = config.outputFolderLayout ?? 'relative'
  const flatOutputSuffix = config.flatOutputSuffix ?? DEFAULT_FLAT_OUTPUT_SUFFIX
  if (/[\\/:]/.test(flatOutputSuffix)) {
    throw /* plain-error: resolveConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: flatOutputSuffix must be one safe path segment')
  }
  if (outputFolderLayout === 'flat' && browseFolders.length === 0) {
    throw /* plain-error: resolveConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: flat output requires browseFolders')
  }
  if (config.uploadFolder !== undefined && !browseFolders.includes(config.uploadFolder)) {
    throw /* plain-error: resolveConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: uploadFolder must be one of browseFolders: ${config.uploadFolder}`)
  }
  const review = config.templateReview
  if (review !== undefined) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/u.test(review.workflowId) || review.workflowId.startsWith('managed-')
      || review.campaignId.trim().length === 0 || !Number.isSafeInteger(review.paidLimit) || review.paidLimit < 1
      || !Number.isSafeInteger(review.priorPaidSubmissions) || review.priorPaidSubmissions < 0
      || review.priorPaidSubmissions > review.paidLimit) {
      throw /* plain-error: resolveConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: invalid templateReview candidate or paid-submission budget')
    }
    if ([config.sourceRoot, config.detailRoot, config.templatesDir].some(root => root === undefined || !path.isAbsolute(root))
      || path.resolve(config.templatesDir ?? DEFAULT_TEMPLATES_DIR) === path.resolve(DEFAULT_TEMPLATES_DIR)
      || config.testMode === true) {
      throw /* plain-error: resolveConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: templateReview requires explicit private sourceRoot, detailRoot and templatesDir without testMode')
    }
  }
  if (config.templateNamesFile !== undefined && !path.isAbsolute(config.templateNamesFile)) {
    throw /* plain-error: resolveConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: templateNamesFile must be an absolute path')
  }
  if (config.templateUsageTenantsDir !== undefined && config.templateUsageTenantsDir.length > 0
    && !path.isAbsolute(config.templateUsageTenantsDir)) {
    throw /* plain-error: resolveConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: templateUsageTenantsDir must be an absolute path')
  }
  if (config.logoStoreDir !== undefined && !path.isAbsolute(config.logoStoreDir)) {
    throw /* plain-error: resolveConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: logoStoreDir must be an absolute path')
  }
  if (config.logoOutputDir !== undefined && (!path.isAbsolute(config.logoOutputDir) || config.logoOutputDir.trim().length === 0)) {
    throw /* plain-error: resolveConfig throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: logoOutputDir must be a non-empty absolute path')
  }
  const cloudMainModel = config.cloudMainModel ?? 'gpt-image-2-vip'
  // gpt-image-2-vip is pixel-dimension only: it needs a size tier and accepts only the medium compute tier.
  const vipDefaults = cloudMainModel === 'gpt-image-2-vip'
  const cloudMainImageSize = config.cloudMainImageSize ?? (vipDefaults ? '2K' : undefined)
  const cloudMainQuality = config.cloudMainQuality ?? (vipDefaults ? 'medium' : undefined)
  return {
    mainBackend: config.mainBackend ?? 'cloud',
    cloudMain: {
      model: cloudMainModel,
      ...(cloudMainImageSize === undefined ? {} : { imageSize: cloudMainImageSize }),
      ...(cloudMainQuality === undefined ? {} : { quality: cloudMainQuality }),
      outputSize: config.cloudMainOutputSize ?? 1440,
      failedTaskRetries: config.cloudMainFailedTaskRetries ?? 2,
      failedTaskRetryDelayMs: config.cloudMainFailedTaskRetryDelayMs ?? 10_000,
      promptVersion: config.cloudMainPromptVersion ?? 'cloud-reference-v1',
      prompt: config.cloudMainPrompt ?? CLOUD_MAIN_PRODUCT_PROMPT,
      concurrency: config.cloudMainConcurrency ?? 2,
      referenceMaxEdge: config.cloudMainReferenceMaxEdge ?? 2000,
      referenceJpegQuality: config.cloudMainReferenceJpegQuality ?? 95,
      sourceVisionMaxTokens: config.cloudMainSourceVisionMaxTokens ?? 256,
      skuVisionMaxTokens: config.skuVisionMaxTokens ?? 4096,
      skuVisionMaxImages: config.skuVisionMaxImages ?? 60,
      classificationVersion: config.cloudMainClassificationVersion ?? 'whole-product-v1',
    },
    cloudMainHatPrompt: config.cloudMainHatPrompt ?? CLOUD_MAIN_HAT_PROMPT,
    skuVisionMaxTokens: config.skuVisionMaxTokens ?? 4096,
    skuVisionMaxImages: config.skuVisionMaxImages ?? 60,
    sourceRoot: config.sourceRoot,
    browseFolders,
    browseRoots,
    browseRootLabels: Object.freeze(browseRoots.map(browseRootLabel)),
    candidateScanConcurrency,
    originalPreviewConcurrency,
    detailRoot: config.detailRoot,
    outputFolderLayout,
    flatOutputSuffix,
    uploadFolder: config.uploadFolder,
    upload: {
      maxFileBytes: config.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES,
      maxFiles: config.maxUploadFiles ?? DEFAULT_MAX_UPLOAD_FILES,
    },
    comfyUrl: config.comfyUrl,
    comfyTimeoutMs: config.comfyTimeoutMs ?? DEFAULT_COMFY_TIMEOUT_MS,
    logoStoreDir: config.logoStoreDir,
    logoOutputDir: config.logoOutputDir,
    logoRemovalConcurrency: config.logoRemovalConcurrency ?? DEFAULT_LOGO_REMOVAL_CONCURRENCY,
    logoSecondsPerImage: config.logoSecondsPerImage ?? DEFAULT_LOGO_SECONDS_PER_IMAGE,
    logoMaxImages: config.logoMaxImages ?? DEFAULT_LOGO_MAX_IMAGES,
    workflowsDir: config.workflowsDir ?? DEFAULT_WORKFLOWS_DIR,
    gatewayUrl: config.gatewayUrl,
    gatewayTokenEnv: config.gatewayTokenEnv ?? DEFAULT_GATEWAY_TOKEN_ENV,
    gatewayWorkspaceId: config.gatewayWorkspaceId ?? DEFAULT_GATEWAY_WORKSPACE_ID,
    gatewayUserId: config.gatewayUserId ?? DEFAULT_GATEWAY_USER_ID,
    templatesDir: config.templatesDir ?? DEFAULT_TEMPLATES_DIR,
    templateReview: review === undefined ? undefined : Object.freeze({ ...review }),
    templateNamesFile: config.templateNamesFile,
    templateUsageTenantsDir: config.templateUsageTenantsDir === undefined || config.templateUsageTenantsDir.length === 0
      ? undefined : config.templateUsageTenantsDir,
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
      disableThinking: config.angleVisionDisableThinking ?? false,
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
    throw /* plain-error: assertRequestFields throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: relativePath must be relative to ${label}`)
  }
  const resolvedRoot = path.resolve(root)
  const resolved = path.resolve(resolvedRoot, relativePath)
  const relative = path.relative(resolvedRoot, resolved)
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw /* plain-error: assertRequestFields throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: relativePath escapes ${label}`)
  }
  return resolved
}

/**
 * Reject an illegal request before resolving its folder.
 * @param request - caller-supplied run arguments.
 */
function assertRequestFields(request: ProductPipelineRequest): void {
  if (request.onlySku !== undefined && (!Number.isSafeInteger(request.onlySku) || request.onlySku < 1
    || request.range !== 'sku' || request.redoFile !== `SKU/SKU${request.onlySku}.png`)) {
    throw /* plain-error: assertRequestFields throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: invalid SKU redo position')
  }
  if (request.redoFile !== undefined && (!request.redoHash || !request.colors || request.colors.overrides.length !== 1)) {
    throw /* plain-error: assertRequestFields throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: incomplete redo request')
  }
  if (request.range !== undefined && !['main', 'sku', 'main-sku', 'images', 'all'].includes(request.range)) {
    throw /* plain-error: assertRequestFields throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: range must be main, sku, main-sku, images, or all')
  }
  if ((['main', 'sku', 'main-sku'].includes(request.range ?? '') && request.onlySlots !== undefined)
    || ((request.range === 'images' || request.range === 'sku') && (request.retryMain === true || request.onlyMain !== undefined))) {
    throw /* plain-error: assertRequestFields throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: retry fields conflict with the selected range')
  }
  if (request.mainBackend !== undefined && !['cloud', 'comfyui'].includes(request.mainBackend)) throw /* plain-error: assertRequestFields throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: mainBackend must be cloud or comfyui')
  if (typeof request.relativePath !== 'string' || request.relativePath.trim().length === 0) {
    throw /* plain-error: assertRequestFields throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: relativePath must be a non-empty string')
  }
  if (typeof request.workflowId !== 'string' || request.workflowId.trim().length === 0
    || isUnsafeWorkflowId(request.workflowId.trim())) {
    throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: workflowId must be a single non-empty path segment')
  }
  if (request.onlyMain !== undefined) {
    if (!Array.isArray(request.onlyMain)) {
      throw /* plain-error: candidateOutputName throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: onlyMain must be an array of non-empty strings when provided')
    }
    for (const stem of request.onlyMain) {
      if (typeof stem !== 'string' || stem.trim().length === 0) {
        throw /* plain-error: operationsRoot throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: onlyMain must be an array of non-empty strings when provided')
      }
      const name: string = stem
      if (path.basename(name) !== name || name === '.' || name === '..') {
        throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: onlyMain stems must be file names, not paths')
      }
    }
  }
  if (request.retryMain !== undefined && typeof request.retryMain !== 'boolean') {
    throw /* plain-error: resolveOperationsFolders throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: retryMain must be a boolean when provided')
  }
  if (request.onlySlots !== undefined) {
    if (!Array.isArray(request.onlySlots) || request.onlySlots.length === 0) {
      throw /* plain-error: resolveOperationsFolders throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: onlySlots must be a non-empty array of template page ids when provided')
    }
    const invalid = request.onlySlots.filter(slot => typeof slot !== 'string' || !/^\d{2}$/u.test(slot))
    if (invalid.length > 0) {
      throw /* plain-error: resolveOperationsFolders throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: onlySlots contains illegal slot ids: ${invalid.join(', ')}`)
    }
  }
}

/** Source and publish folders for one validated request. */
interface ProductRunFolders {
  readonly sourceFolder: string
  /** Directory whose immediate image files are this run's inputs. */
  readonly originalsDir: string
  readonly detailFolder: string
  readonly outputName: string
}

/** Map one candidate below a business folder to its published relative path. */
function candidateOutputName(
  folder: string, productPath: string, layout: 'relative' | 'flat', suffix = '',
): string {
  return layout === 'flat' ? flatProductOutputName(productPath, suffix) : `${folder}/${productPath}`
}

function configuredOperationsRoot(config: ResolvedConfig): string | undefined {
  const index = config.browseRootLabels.indexOf(OPERATIONS_BROWSE_FOLDER)
  return index < 0 ? undefined : config.browseRoots[index]
}

function operationsRoot(config: ResolvedConfig): string {
  const root = configuredOperationsRoot(config)
  if (root === undefined) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: operations browse root is not configured')
  return root
}

/**
 * Resolve one child of the operations browse root.
 * The child folder is the task. Its image files sit in that folder, not in `原图/`.
 * @param code - single folder name below the operations root.
 * @param config - resolved plugin configuration.
 * @returns source, image directory, and the published folder under `detailRoot`.
 */
function resolveOperationsFolders(code: string, config: ResolvedConfig): ProductRunFolders {
  if (code === '' || code === '.' || code === '..' || code.includes('\\') || code.includes(':')) {
    throw /* plain-error: resolveOutputFolder throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: operations product path must name one folder')
  }
  const root = operationsRoot(config)
  if (config.sourceRoot === undefined || config.sourceRoot.length === 0) {
    throw /* plain-error: resolveOutputFolder throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: sourceRoot is not configured')
  }
  if (config.detailRoot === undefined || config.detailRoot.length === 0) {
    throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: detailRoot is not configured')
  }
  const sourceFolder = browseChildPath(root, code)
  const outputName = config.outputFolderLayout === 'flat'
    ? flatProductOutputName(code, config.flatOutputSuffix)
    : `${OPERATIONS_BROWSE_FOLDER}/${code}`
  return {
    sourceFolder,
    originalsDir: sourceFolder,
    detailFolder: resolveContained(config.detailRoot, outputName, 'detailRoot'),
    outputName,
  }
}

/**
 * Resolve a selected folder to its source images and published output.
 * An operations product path uses that browse-root child. Every other path
 * stays under `sourceRoot` and `browseFolders`.
 */
function resolveRunFolders(request: ProductPipelineRequest, config: ResolvedConfig): ProductRunFolders {
  assertRequestFields(request)
  const code = operationsProductCode(request.relativePath)
  if (code !== undefined) return resolveOperationsFolders(code, config)
  if (config.sourceRoot === undefined || config.sourceRoot.length === 0) {
    throw /* plain-error: asError throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: sourceRoot is not configured')
  }
  const sourceFolder = resolveContained(config.sourceRoot, request.relativePath, 'sourceRoot')
  return {
    sourceFolder,
    originalsDir: path.join(sourceFolder, '原图'),
    ...resolveOutputFolder(request.relativePath, config),
  }
}

/** Map a source-relative product path to its published folder below `detailRoot`. */
function resolveOutputFolder(
  relativePath: string, config: ResolvedConfig,
): Omit<ProductRunFolders, 'sourceFolder' | 'originalsDir'> {
  if (config.detailRoot === undefined || config.detailRoot.length === 0) {
    throw /* plain-error: rejected throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: detailRoot is not configured')
  }
  let outputName = relativePath
  if (config.browseFolders.length > 0) {
    const segments = relativePath.split('/')
    if (segments.some(segment => segment === '' || segment === '.' || segment === '..'
      || segment.includes('\\') || segment.includes(':'))) {
      throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: relativePath must use safe source folder segments')
    }
    const folder = config.browseFolders.find(candidate => relativePath.startsWith(`${candidate}/`))
    if (folder === undefined) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: relativePath is outside browseFolders')
    outputName = candidateOutputName(folder, relativePath.slice(folder.length + 1), config.outputFolderLayout, config.flatOutputSuffix)
  }
  return {
    detailFolder: resolveContained(config.detailRoot, outputName, 'detailRoot'),
    outputName,
  }
}

/**
 * Published folder for a product path.
 * An operations path publishes from that browse-root child. Every other path
 * stays on the brand mapping.
 * @param relativePath - selected product path.
 * @param config - resolved plugin configuration.
 * @returns the contained publish folder and its relative name.
 */
function resolvePublishedFolder(
  relativePath: string, config: ResolvedConfig,
): { readonly detailFolder: string; readonly outputName: string } {
  const code = operationsProductCode(relativePath)
  if (code === undefined) return resolveOutputFolder(relativePath, config)
  const folders = resolveOperationsFolders(code, config)
  return { detailFolder: folders.detailFolder, outputName: folders.outputName }
}

/** Case-folded on Windows so `A/123` and `a/123` are one folder. */
function folderKeyOf(folder: string): string {
  return process.platform === 'win32' ? folder.toLowerCase() : folder
}

/** Coerce an unknown throw into an Error for Promise rejection. */
function asError(error: unknown): Error {
  return error instanceof Error ? error : /* plain-error: local failure; no coded HarnessError contract. */ new Error(String(error))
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
  private outputNames: { storage: UnifiedStorage; root: string; until: number; names: Promise<ReadonlySet<string>> } | undefined
  private readonly previewCache: PreviewRenditionCache
  private readonly templatePreviews: TemplatePreviewStore
  private templatePreviewInitialization: Promise<boolean> | undefined
  private readonly cutouts: ProductCutoutScheduler
  private readonly colorCache = new ProductPreparationCache()
  private readonly folders: ProductFolderGate
  private jobsReady: Promise<ProductJobs> | undefined
  private legacyJobsStore: Promise<ProductJobsStore> | undefined
  private tenantJobsStore: Promise<SqliteProductJobsStore> | undefined
  private jobMigrationDomain: Promise<Domain<typeof productJobMigrationDomain>> | undefined
  private jobMigration: Promise<ProductJobMigration> | undefined
  private unifiedStorage: UnifiedStorage | undefined
  private jobProviderContext: Context | undefined
  private jobProviderDisposer: (() => void) | undefined
  private jobProviderRevision = 0
  private productJobsProvider: ProductJobs | undefined
  private activeJobStore: 'legacy' | 'sqlite' = 'legacy'
  private jobWritesPaused = false
  private publishedSets: PublishedSetIndex | undefined
  /** Reader of the committed-settlement fold, present while its registration is live. */
  private settlementProjection: ProjectionHandle<readonly string[]> | undefined
  private jobsClosing = false
  private storageContext: Context | undefined
  /** In-flight runs per source folder; an upload commit must not swap `原图/` under one. */
  private readonly activeSources = new Map<string, number>()
  /** Keep one owner's durable preadmission from counting against another in flight. */
  private readonly ownerAdmissionTails = new Map<Session['id'], Promise<void>>()
  private prototypeBank?: Promise<AnglePrototypeBank>
  private parameterDomain: Promise<Domain<typeof productParameterDomain>> | undefined
  private usageDomain: Promise<Domain<typeof productTemplateUsageDomain>> | undefined
  private reviewDomain: Promise<Domain<typeof productTemplateReviewDomain>> | undefined
  private reviewLedger: Promise<TemplateReviewLedger> | undefined
  private storageTail: Promise<void> = Promise.resolve()
  private storageClosed = false
  /** Created on the first logo-removal request so plugin load does not create the store. */
  private logoRuntime: LogoRemovalService | undefined

  /**
   * @param ctx - Host context carrying `imageGeneration` and `attachments`.
   * @param config - plugin configuration; defaults apply for omitted fields.
   */
  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'productPipeline')
    this.resolved = resolveConfig(config)
    this.previewCache = new PreviewRenditionCache(undefined, undefined, undefined,
      () => this.ctx.get('unifiedStorage'), this.resolved.originalPreviewConcurrency)
    this.templatePreviews = new TemplatePreviewStore(this.previewCache)
    this.cutouts = new ProductCutoutScheduler({
      globalCutouts: this.resolved.globalCutouts,
      perFolderCutouts: this.resolved.perFolderCutouts,
    })
    this.folders = new ProductFolderGate(this.resolved.activeFolders)
    if (this.resolved.logoStoreDir !== undefined || this.resolved.detailRoot) {
      ctx.provide('imageLogoRemoval', {
        remove: (input, signal) => {
          const service = this.openLogoRemoval()
          if (service === undefined) throw /* plain-error: constructor throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: logo removal storage is not configured')
          return service.removeImage(input, signal)
        },
      })
    }
    this.registerRoutes()
    this.ctx.inject(['storageDomain'], (storageCtx) => {
      this.storageContext = storageCtx
      this.storageClosed = false
      storageCtx.effect(() => async () => {
        this.storageContext = undefined
        this.storageClosed = true
        const pendingJobs = this.jobsReady
        const legacyJobsStore = this.legacyJobsStore
        const tenantJobsStore = this.tenantJobsStore
        const jobMigrationDomain = this.jobMigrationDomain
        const parameterDomain = this.parameterDomain
        const usageDomain = this.usageDomain
        const reviewDomain = this.reviewDomain
        const closeJobsAndReview = async (): Promise<void> => {
          try {
            await pendingJobs?.then(jobs => jobs.close(), (error: unknown) => {
              this.ctx.logger('productPipeline').error('Product task storage did not initialize; its failed instance has no recoverable executor.', error)
            })
          } finally {
            await Promise.all([
              legacyJobsStore?.then(store => store.close()),
              tenantJobsStore?.then(store => store.close()),
              jobMigrationDomain?.then(domain => domain.close()),
            ])
            await reviewDomain?.then(domain => domain.close(), (error: unknown) => {
              this.ctx.logger('productPipeline').error('Template review storage did not open; recover the retained job after restoring storage.', error)
            })
          }
        }
        try {
          await Promise.all([
            closeJobsAndReview(),
            this.storageTail.then(async () => {
              await Promise.all([parameterDomain?.then(domain => domain.close()), usageDomain?.then(domain => domain.close())])
            }),
          ])
        } finally {
          this.jobsReady = undefined
          this.legacyJobsStore = undefined
          this.tenantJobsStore = undefined
          this.jobMigrationDomain = undefined
          this.jobMigration = undefined
          this.productJobsProvider = undefined
          this.jobProviderContext = undefined
          this.jobProviderDisposer = undefined
          this.parameterDomain = undefined
          this.usageDomain = undefined
          this.reviewDomain = undefined
          this.reviewLedger = undefined
        }
      }, 'productPipeline.storageLifetime')
      storageCtx.inject(['sessionProjections'], async (projectionCtx) => {
        this.settlementProjection = await projectionCtx.sessionProjections.register(productJobSettlementProjection)
        projectionCtx.effect(() => () => { this.settlementProjection = undefined }, 'productPipeline.settlementProjection')
        projectionCtx.inject(['jobs', 'workspaceRegistry'], async (bridgeCtx) => {
          try {
            this.jobProviderContext = bridgeCtx
            const jobs = await this.openProductJobs()
            const registration = bridgeCtx.effect(
              () => bridgeCtx.jobs.registerExternalProvider('product-set', jobs),
              'productPipeline.externalJobs',
            )
            this.jobProviderDisposer = () => { void registration() }
            this.productJobsProvider = jobs
            await jobs.reconnect()
          } catch (error: unknown) {
            this.ctx.logger('productPipeline').error('Product task recovery is unavailable; no replacement jobs were submitted.', error)
          }
        })
      })
    })
    this.ctx.inject(['unifiedStorage'], (unifiedCtx) => {
      unifiedCtx.effect(() => {
        const unifiedStorage = unifiedCtx.unifiedStorage
        const publishedSets = new PublishedSetIndex(unifiedStorage)
        this.unifiedStorage = unifiedStorage
        this.publishedSets = publishedSets
        let unregister: (() => void) | undefined
        try {
          unregister = unifiedStorage.registerDataset('jobs', {
            report: () => this.reportJobMigration(),
            run: (action: DatasetAction, batchSize: number) => this.runJobMigration(action, batchSize),
          })
        } catch (error: unknown) {
          this.publishedSets = undefined
          this.unifiedStorage = undefined
          void publishedSets.close()
          throw error
        }
        void this.restoreJobStoreSelection().catch((error: unknown) => {
          this.ctx.logger('productPipeline').error('Product task storage selection could not be restored; job operations are unavailable until storage is repaired.', error)
        })
        return () => {
          if (this.unifiedStorage === unifiedStorage) this.unifiedStorage = undefined
          if (this.publishedSets === publishedSets) this.publishedSets = undefined
          unregister()
          void publishedSets.close()
        }
      }, 'productPipeline.unifiedJobDataset')
    })
    this.ctx.on('session/created', (session) => {
      if (this.jobsReady === undefined) return
      void this.jobsReady.then(async (jobs) => {
        for (const job of jobs.list(session.id)) await jobs.flushSettlement(job.id)
      }).catch((error: unknown) => { this.ctx.logger('productPipeline').error(error) })
    })
    this.ctx.effect(() => async () => {
      this.jobsClosing = true
      this.storageClosed = true
      await this.storageTail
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
   * Upload, download and original preview features for the browser panel.
   * @param _request - empty request.
   * @returns the ZIP route, upload controls when `uploadFolder` is set, and original preview when `sourceRoot` is set.
   */
  @Remote('capabilities')
  capabilities(_request: ProductPipelineCapabilitiesRequest): ProductPipelineCapabilities {
    const folder = this.resolved.uploadFolder
    return Object.freeze({
      mainBackend: this.resolved.mainBackend, cloudMainModel: this.resolved.cloudMain.model,
      upload: folder === undefined ? null : Object.freeze({
        folder,
        route: PRODUCT_UPLOAD_PATH.slice(1),
        maxFileBytes: this.resolved.upload.maxFileBytes,
        maxFiles: this.resolved.upload.maxFiles,
      }),
      downloadRoute: PRODUCT_DOWNLOAD_PATH.slice(1),
      ...(this.resolved.sourceRoot ? { originalPreviewRoute: PRODUCT_ORIGINAL_PREVIEW_PATH.slice(1) } : {}),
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

  /** Mount download and preview routes, plus uploads on upload Hosts, once a Connection exists. */
  private registerRoutes(): void {
    this.ctx.inject(['connection'], (scope) => {
      const connection = Reflect.get(scope, 'connection') as ProductPipelineConnection
      scope.effect(() => connection.fetch.register({
        path: PRODUCT_DOWNLOAD_PATH,
        methods: ['GET', 'HEAD'],
        requestBody: 'buffered',
        fetch: request => handleProductDownloadHttp(
          request,
          relativePath => resolvePublishedFolder(relativePath, this.resolved),
          this.publishedSets,
        ),
      }), 'productPipeline.downloadRoute')
      scope.effect(() => connection.fetch.register({
        path: PRODUCT_PREVIEW_PATH,
        methods: ['GET', 'HEAD'],
        requestBody: 'buffered',
        fetch: request => handleProductPreviewHttp(
          request,
          relativePath => resolvePublishedFolder(relativePath, this.resolved),
          this.publishedSets,
          this.previewCache,
        ),
      }), 'productPipeline.previewRoute')
      const { sourceRoot, browseFolders } = this.resolved
      if (sourceRoot) {
        scope.effect(() => connection.fetch.register({
          path: PRODUCT_ORIGINAL_PREVIEW_PATH,
          methods: ['GET', 'HEAD'],
          requestBody: 'buffered',
          fetch: (request) => {
            const operationsRoot = configuredOperationsRoot(this.resolved)
            const relativePath = new URL(request.url).searchParams.get('relativePath') ?? undefined
            const storage = this.unifiedStorage ?? this.ctx.get('unifiedStorage')
            const authorize = () => {
              if ((this.unifiedStorage ?? this.ctx.get('unifiedStorage')) !== storage) throw /* plain-error: openLogoRemoval throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Storage changed')
              this.authorizeProductSource(relativePath)
            }
            authorize()
            return handleProductOriginalPreviewHttp(request, sourceRoot, browseFolders, {
              cache: this.previewCache,
              storage,
              authorize,
              cacheImmutable: storage === undefined,
              ...(operationsRoot === undefined ? {} : { operationsRoot }),
            })
          },
        }), 'productPipeline.originalPreviewRoute')
      }
      scope.effect(() => connection.fetch.register({
        path: PRODUCT_TEMPLATE_PREVIEW_PATH,
        methods: ['GET', 'HEAD'],
        requestBody: 'buffered',
        fetch: async (request) => {
          request.signal.throwIfAborted()
          const authorize = () =>{  authorizeTemplateRoot(this.ctx, this.resolved.templatesDir) }
          authorize()
          if (!this.templatePreviews.initialized && !(await this.initializeTemplatePreviews())) {
            return new Response(request.method === 'HEAD' ? null : 'product-pipeline: template catalog unavailable',
              { status: 503, headers: { 'cache-control': 'no-store' } })
          }
          return this.templatePreviews.respond(request, this.resolved.templatesDir,
            this.ctx.get('unifiedStorage') === undefined, authorize)
        },
      }), 'productPipeline.templatePreviewRoute')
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
    this.ctx.inject(['connection'], (scope) => {
      const connection = Reflect.get(scope, 'connection') as ProductPipelineConnection
      scope.effect(() => connection.fetch.register({
        path: LOGO_REMOVAL_PATH,
        methods: ['GET', 'HEAD', 'POST'],
        requestBody: 'streaming',
        fetch: async (request) => {
          const service = this.openLogoRemoval()
          if (service === undefined) {
            return new Response('product-pipeline: logo removal storage is not configured', { status: 503 })
          }
          const response = await service.fetch(request)
          await publishLogoRemovalResult(request, response, this.ctx.sessions, this.ctx.logger('productPipeline'))
          return response
        },
      }), 'productPipeline.logoRemovalRoute')
    })
  }

  private async initializeTemplatePreviews(): Promise<boolean> {
    if (this.templatePreviews.initialized) return true
    if (this.templatePreviewInitialization === undefined) {
      this.templatePreviewInitialization = this.listTemplates({}).then(result => result.ok || this.templatePreviews.initialized)
        .finally(() => { this.templatePreviewInitialization = undefined })
    }
    return this.templatePreviewInitialization
  }

  /**
   * Open the logo-removal queue on first use.
   * @returns the queue, or undefined until `logoStoreDir` or `detailRoot` is set.
   */
  private openLogoRemoval(): LogoRemovalService | undefined {
    if (this.logoRuntime !== undefined) return this.logoRuntime
    const storeDir = this.resolved.logoStoreDir
      ?? (this.resolved.detailRoot === undefined || this.resolved.detailRoot.length === 0
        ? undefined
        : path.join(this.resolved.detailRoot, '.dsh-logo-removal'))
    if (storeDir === undefined) return undefined
    const comfyUrl = this.resolved.comfyUrl
    const service = new LogoRemovalService({
      storeDir,
      outputDir: this.resolved.logoOutputDir,
      concurrency: this.resolved.logoRemovalConcurrency,
      secondsPerImage: this.resolved.logoSecondsPerImage,
      maxImages: this.resolved.logoMaxImages,
      maxFileBytes: this.resolved.upload.maxFileBytes,
      ...(comfyUrl === undefined || comfyUrl.length === 0 ? {} : {
        inpaint: comfyLogoInpainter(resolveComfyClient({
          comfyUrl, timeoutMs: this.resolved.comfyTimeoutMs,
        }), this.resolved.workflowsDir),
      }),
    })
    this.logoRuntime = service
    this.ctx.effect(() => () => service.close(), 'productPipeline.logoRemoval')
    return service
  }

  /**
   * Read template starts. With `templateUsageTenantsDir`, each row is the sum across those homes.
   * Otherwise the row is this workspace only.
   * @param _request - empty usage request; tenant identity comes from configuration.
   * @returns rows ordered by descending starts, then template id; unavailable storage or a missing tenants directory rejects.
   */
  @Remote('templateUsage')
  templateUsage(_request: ProductTemplateUsageRequest): Promise<readonly ProductTemplateUsage[]> {
    return this.storageOperation(async () => {
      const workspaceId = this.resolved.gatewayWorkspaceId
      const catalog = await listIndexedTemplates(this.ctx, this.resolved.templatesDir, this.resolved.templateReview?.workflowId,
        () => '')
      const rows = new Map<string, ProductTemplateUsage>(catalog.map(template => [template.workflowId, {
        workspaceId, workflowId: template.workflowId, useCount: 0, firstUsedAt: null, lastUsedAt: null, available: true,
      }]))
      const tenantsDir = this.resolved.templateUsageTenantsDir
      if (tenantsDir !== undefined) {
        const { totals } = await sumProductTemplateUsage(tenantsDir)
        for (const [workflowId, total] of totals) {
          const current = rows.get(workflowId)
          rows.set(workflowId, {
            workspaceId, workflowId, useCount: total.useCount,
            firstUsedAt: total.firstUsedAt, lastUsedAt: total.lastUsedAt,
            available: current?.available ?? false, aggregated: true,
          })
        }
        for (const [workflowId, row] of rows) {
          if (row.aggregated !== true) rows.set(workflowId, { ...row, aggregated: true })
        }
      } else {
        for (const [, record] of (await this.openUsageDomain()).table('templates').entries()) {
          if (record.workspaceId !== workspaceId) continue
          rows.set(record.workflowId, { ...record, available: rows.has(record.workflowId) })
        }
      }
      return [...rows.values()].sort((a, b) => b.useCount - a.useCount || a.workflowId.localeCompare(b.workflowId))
    })
  }

  private async openUsageDomain(): Promise<Domain<typeof productTemplateUsageDomain>> {
    if (this.usageDomain !== undefined) return await this.usageDomain
    const storage = this.storageContext?.get('storageDomain')
    if (storage === undefined) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: template usage requires storageDomain')
    const pending = storage.open(productTemplateUsageDomain)
    this.usageDomain = pending
    try {
      return await pending
    } catch (error: unknown) {
      this.usageDomain = undefined
      throw error
    }
  }

  private openReviewLedger(): Promise<TemplateReviewLedger> {
    if (this.reviewLedger !== undefined) return this.reviewLedger
    const review = this.resolved.templateReview
    const storage = this.storageContext?.get('storageDomain')
    if (review === undefined || storage === undefined || this.storageClosed) {
      throw /* plain-error: readParameterHistory throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: private template review requires active storageDomain')
    }
    this.reviewDomain = storage.open(productTemplateReviewDomain).catch((error: unknown) => {
      throw new ProductPipelineStateFailure('template review storage initialization; restore storage before recovering the same job', error)
    })
    this.reviewLedger = this.reviewDomain.then(domain => new TemplateReviewLedger(domain, review, this.resolved.gatewayWorkspaceId))
    return this.reviewLedger
  }

  /**
   * List original photographs without preparing or classifying the product.
   * @param request - authorized product path and optional detail template.
   * @returns compact photographs and real output positions.
   */
  @Remote('colorOptions')
  async colorOptions(request: ProductColorQuery): Promise<ProductColorOptions> {
    const { relativePath, workflowId } = request
    const folders = resolveRunFolders({ relativePath, workflowId: workflowId ?? DEFAULT_PRODUCT_PIPELINE_WORKFLOW_ID }, this.resolved)
    this.authorizeProductSource(relativePath)
    authorizeTemplateRoot(this.ctx, this.resolved.templatesDir)
    const signal = AbortSignal.timeout(this.resolved.timeoutMs)
    if (this.resolved.testMode) throw /* plain-error: readParameterHistory throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: colour preparation requires local photographs')
    const { sourceRoot, operations } = await this.parameterSourceRoot(relativePath)
    const canonical = await parameterRealpath(folders.originalsDir, operations)
    resolveContained(sourceRoot, path.relative(sourceRoot, canonical), 'sourceRoot')
    const previews = new Map<string, string>()
    const sources = await listSourceImages(folders.originalsDir, async (source, bytes) => {
      signal.throwIfAborted()
      previews.set(source.name, await colorThumbnail(bytes))
    })
    const version = colorVersion(sources)
    const { article, details } = partitionSources(sources)
    const colors = [...article, ...details].map(source => ({
      id: photoColorId(source), name: source.stem, thumbnail: previews.get(source.name) ?? '',
    }))
    const frames = colors.slice(0, article.length).map(({ name, thumbnail }) => ({
      stem: name, angle: name, thumbnail,
    }))
    const pages = workflowId === undefined ? [] : templateSlots(
      await loadProductTemplate(path.join(this.resolved.templatesDir, workflowId)),
    ).flatMap(([id, , , kind], index) => kind === 'fixed' || kind === 'parameters' ? []
      : [{ id, index, multi: kind === 'tiled' || kind === 'care-tiled' }])
    return { version, colors, frames, pages }
  }

  /**
   * Read confirmed revisions for one product or products within a brand folder.
   * @param request - optional product path and first-level brand folder or operations label.
   * @returns newest-first revisions; rejects unavailable storage, escaping paths or products outside the brand.
   */
  @Remote('parameterHistory')
  parameterHistory(request: ProductParameterHistoryRequest): Promise<readonly ProductParameterHistory[]> {
    const snapshot = Object.freeze({ ...request })
    return this.storageOperation(() => this.readParameterHistory(snapshot))
  }

  private async readParameterHistory(request: ProductParameterHistoryRequest): Promise<readonly ProductParameterHistory[]> {
    const { sourceRoot, operations } = await this.parameterSourceRoot(request.relativePath, request.brandFolder)
    const brand = request.brandFolder === undefined || operations ? undefined
      : await this.parameterIdentity(sourceRoot, request.brandFolder)
    if (brand !== undefined && (brand.relativePath === '' || brand.relativePath.includes('/'))) {
      throw /* plain-error: parameterSourceRoot throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: brandFolder must name a first-level sourceRoot folder')
    }
    if (brand !== undefined && !(await stat(brand.folder)).isDirectory()) {
      throw /* plain-error: parameterIdentity throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: brandFolder must be a directory')
    }
    const domain = await this.openParameterDomain()
    if (request.relativePath !== undefined) {
      const identity = await this.parameterIdentity(sourceRoot, request.relativePath, operations)
      if (brand !== undefined && !identity.relativePath.startsWith(`${brand.relativePath}/`)) {
        throw /* plain-error: parameterIdentity throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: product is outside the selected brandFolder')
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
   * @param request - brand or operations product path and complete parameter snapshot.
   * @returns the new revision, or the latest revision when its facts are identical.
   */
  @Remote('saveParameters')
  saveParameters(request: ProductParameterSaveRequest): Promise<ProductParameterVersion> {
    const { relativePath } = request
    const parameters = normalizeProductParameters(productParametersSchema.parse(request.parameters))
    return this.storageOperation(async () => {
      const { sourceRoot, operations } = await this.parameterSourceRoot(relativePath)
      const identity = await this.parameterIdentity(sourceRoot, relativePath, operations)
      await assertOriginalsDir(operations ? identity.folder : path.join(identity.folder, '原图'))
      return await saveProductParameters(await this.openParameterDomain(), identity.key, sourceRoot, identity.relativePath, parameters)
    })
  }

  private storageOperation<T>(run: () => Promise<T>): Promise<T> {
    if (this.storageClosed) return Promise.reject(/* plain-error: cancel constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('product-pipeline: product storage is closed'))
    const pending = this.storageTail.then(run)
    this.storageTail = pending.then(() => {}, () => {})
    return pending
  }

  private async parameterSourceRoot(relativePath?: string, brandFolder?: string): Promise<{ sourceRoot: string; operations: boolean }> {
    const operations = relativePath === undefined
      ? brandFolder === OPERATIONS_BROWSE_FOLDER : relativePath.startsWith(`${OPERATIONS_BROWSE_FOLDER}/`)
    if (brandFolder !== undefined && operations !== (brandFolder === OPERATIONS_BROWSE_FOLDER)) {
      throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: product is outside the selected brandFolder')
    }
    const configured = operations ? operationsRoot(this.resolved) : this.resolved.sourceRoot
    if (configured === undefined) throw /* plain-error: listCandidates throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: sourceRoot is not configured')
    const root = await parameterRealpath(configured, operations)
    return { sourceRoot: process.platform === 'win32' ? root.toLowerCase() : root, operations }
  }

  private async parameterIdentity(
    sourceRoot: string, relativePath: string, operations = false,
  ): Promise<{ key: string; folder: string; relativePath: string }> {
    const code = operations ? operationsProductCode(relativePath) : undefined
    if (operations && !code) throw /* plain-error: listCandidates throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: operations product path must name one folder')
    const folder = await parameterRealpath(code === undefined
      ? resolveContained(sourceRoot, relativePath, 'sourceRoot') : browseChildPath(sourceRoot, code), operations)
    const canonical = process.platform === 'win32' ? folder.toLowerCase() : folder
    resolveContained(sourceRoot, path.relative(sourceRoot, canonical), 'sourceRoot')
    const productPath = operations ? relativePath : path.relative(sourceRoot, folder).split(path.sep).join('/')
    return { key: productParameterKey(canonical), folder, relativePath: productPath }
  }

  private async openParameterDomain(): Promise<Domain<typeof productParameterDomain>> {
    if (this.parameterDomain !== undefined) return await this.parameterDomain
    const storage = this.storageContext?.get('storageDomain')
    if (storage === undefined) throw /* plain-error: listCandidates throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: parameter history requires storageDomain')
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
   * @param request - live Session and product folder/template inputs, copied before admission waits.
   * @returns a job id or a tagged request/session failure.
   */
  @Remote('start')
  async start(request: ProductPipelineStartRequest): Promise<ProductPipelineStartResult> {
    const session = this.ctx.sessions.get(request.sessionId)
    if (session === undefined) return rejected({ code: 'session-not-found', sessionId: request.sessionId })
    return await this.startJob(session, request)
  }

  /**
   * Abort one live product-set run owned by the requested Session.
   * @param request - Session and background job identities.
   * @returns whether a live run accepted the abort request.
   */
  @Remote('cancel')
  async cancel(request: ProductPipelineCancelRequest): Promise<ProductPipelineCancelResult> {
    if (this.ctx.sessions.get(request.sessionId) === undefined) return rejected({ code: 'session-not-found', sessionId: request.sessionId })
    const jobs = await this.openProductJobs()
    const idText: string = request.jobId
    const id = idText as JobId
    const record = jobs.record(id)
    if (record === undefined || record.owner !== request.sessionId) return success({ cancelled: false })
    return success({ cancelled: await jobs.kill(id, request.sessionId) === 'requested' })
  }

  /**
   * List product folders containing an immediate `原图/` directory, grouped
   * by configured brand/business folders when present. Absolute browse-root
   * paths stay on the Host; callers receive only their last path segment.
   * `browseRoots` are not scanned for product folders; {@link listBrowseRoot}
   * reads one directory level when a row is opened.
   * @param request - selected business folder, optional search, and stable indexed-page cursor.
   * @returns candidates, browse folders, and browse-root labels, `invalid-request` for an unconfigured
   * folder, `root-unavailable` when a root is unreadable.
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
      const flatShared = this.resolved.outputFolderLayout === 'flat' && this.resolved.browseFolders.length > 0
        && this.resolved.detailRoot !== undefined && this.ctx.get('unifiedStorage') !== undefined
      if (!flatShared) this.authorizeTenantOutput()
      if (request.browseFolder !== undefined && !this.resolved.browseFolders.includes(request.browseFolder)) {
        throw /* plain-error: listCandidates throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: browseFolder is not configured')
      }
      const query = request.query?.trim() || undefined
      const limit = request.limit ?? DEFAULT_CANDIDATE_PAGE_SIZE
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_CANDIDATE_PAGE_SIZE) {
        throw /* plain-error: listCandidates throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: candidate page limit must be from 1 to ${MAX_CANDIDATE_PAGE_SIZE}`)
      }
      if (request.cursor !== undefined && request.cursor.length > 4096) {
        throw /* plain-error: listCandidates throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: candidate cursor is invalid')
      }
      if (this.resolved.browseFolders.length > 0 && request.browseFolder === undefined
        && query === undefined && request.cursor === undefined) {
        if (flatShared && this.resolved.detailRoot) {
          this.authorizeTenantOutput()
          // Start the shared status lookup while the operator chooses a brand and folder.
          void this.flatOutputNames(this.resolved.detailRoot, request.refresh, true).catch(() => {
            // A failed warmup is evicted. The folder request will retry and report any error.
          })
        }
        return success(candidateCatalog(this.resolved.browseFolders, this.resolved.browseRootLabels, []))
      }
      const catalogRoot = request.browseFolder === undefined
        ? sourceRoot : resolveContained(sourceRoot, request.browseFolder, 'sourceRoot')
      const indexed = await this.ctx.get('unifiedStorage')?.products(catalogRoot, {
        limit,
        ...(request.browseFolder === undefined && this.resolved.browseFolders.length > 0
          ? { folders: this.resolved.browseFolders } : {}),
        ...(query === undefined ? {} : { query }), ...(request.cursor === undefined ? {} : { cursor: request.cursor }),
      })
      if (indexed !== undefined) {
        // A flat share can answer the whole page with one directory read, including negative lookups.
        const publishedNames = indexed.items.length > 0 && this.resolved.outputFolderLayout === 'flat'
          && this.resolved.browseFolders.length > 0 && this.resolved.detailRoot !== undefined
          ? await this.flatOutputNames(this.resolved.detailRoot, request.refresh)
          : undefined
        const inspect = async (item: { relativePath: string }): Promise<ProductPipelineCandidate | undefined> => {
          const absolute = browseChildPath(catalogRoot, item.relativePath)
          const relativePath = path.relative(sourceRoot, absolute).split(path.sep).join('/')
          if (relativePath === '' || relativePath === '..' || relativePath.startsWith('../') || path.isAbsolute(relativePath)) {
            throw /* plain-error: rejectBrowseFailure throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: indexed product path escaped the configured source root')
          }
          const folder = this.resolved.browseFolders.find(candidate => relativePath.startsWith(`${candidate}/`))
          if (this.resolved.browseFolders.length > 0 && folder === undefined) return undefined
          const child = folder === undefined ? relativePath : relativePath.slice(folder.length + 1)
          const outputName = folder === undefined ? relativePath
            : candidateOutputName(folder, child, this.resolved.outputFolderLayout, this.resolved.flatOutputSuffix)
          const hasPublishedOutput = publishedNames?.has(outputName) ?? (this.resolved.detailRoot !== undefined &&
            await this.hasPublishedDirectory(path.join(this.resolved.detailRoot, outputName)))
          return { relativePath, hasPublishedOutput }
        }
        const candidates: (ProductPipelineCandidate | undefined)[] = []
        const width = this.resolved.candidateScanConcurrency
        for (let i = 0; i < indexed.items.length; i += width) {
          candidates.push(...await Promise.all(indexed.items.slice(i, i + width).map(inspect)))
        }
        this.ctx.get('unifiedStorage')?.authorizeRoot(catalogRoot)
        this.authorizeTenantOutput()
        return success(candidateCatalog(this.resolved.browseFolders, this.resolved.browseRootLabels,
          candidates.filter((candidate): candidate is ProductPipelineCandidate => candidate !== undefined), {
            total: indexed.total, indexVersion: indexed.indexVersion,
            ...(indexed.nextCursor === undefined ? {} : { nextCursor: indexed.nextCursor }),
          }))
      }
      if (this.resolved.browseFolders.length > 0 && request.browseFolder === undefined) {
        return success(candidateCatalog(this.resolved.browseFolders, this.resolved.browseRootLabels, []))
      }
      if (flatShared) this.authorizeTenantOutput()
      this.authorizeProductSource(request.browseFolder === undefined ? undefined : `${request.browseFolder}/`)
      const candidates: ProductPipelineCandidate[] = []
      const publishedNames = this.resolved.outputFolderLayout === 'flat' && this.resolved.detailRoot !== undefined
        ? await listPublishedNames(this.resolved.detailRoot)
        : null
      if (this.resolved.browseFolders.length === 0) {
        candidates.push(...await listProductCandidates(
          sourceRoot, this.resolved.detailRoot, undefined, this.resolved.candidateScanConcurrency,
        ))
      } else {
        for (const folder of this.resolved.browseFolders.filter(folder => folder === request.browseFolder)) {
          const absolute = resolveContained(sourceRoot, folder, 'sourceRoot')
          await assertProductFolder(absolute)
          const found = await listProductCandidates(absolute, publishedNames === null ? this.resolved.detailRoot : undefined,
            relativePath => candidateOutputName(folder, relativePath, this.resolved.outputFolderLayout, this.resolved.flatOutputSuffix),
            this.resolved.candidateScanConcurrency)
          candidates.push(...found.map(candidate => ({
            relativePath: `${folder}/${candidate.relativePath}`,
            hasPublishedOutput: publishedNames?.has(candidateOutputName(folder, candidate.relativePath, 'flat', this.resolved.flatOutputSuffix))
              ?? candidate.hasPublishedOutput,
          })))
        }
        candidates.sort((left, right) => left.relativePath.localeCompare(right.relativePath))
      }
      return success(candidateCatalog(this.resolved.browseFolders, this.resolved.browseRootLabels, candidates))
    } catch (error: unknown) {
      return this.rejectBrowseFailure(error)
    }
  }

  /**
   * Map one browse-operation failure to its Remote result rejection.
   * @param error - the caught failure; `ProductRootFailureError` carries its absolute Host path.
   * @returns the matching rejected result union member.
   */
  private rejectBrowseFailure(
    error: unknown,
  ): ProductPipelineRejected<ProductPipelineRootUnavailable> | ProductPipelineRejected<ProductPipelineInvalidRequest> {
    if (error instanceof ProductRootFailureError) {
      // The absolute Host path identifies the root for the operator's own log; it never crosses the Remote.
      this.ctx.logger('productPipeline').error(`${productRootFailureText(error)}: ${error.absolute}`, error)
      return rejected<ProductPipelineRootUnavailable>({
        code: 'root-unavailable',
        reason: error.reason,
        message: productRootFailureText(error),
      })
    }
    return rejected<ProductPipelineInvalidRequest>({
      code: 'invalid-request',
      message: asError(error).message,
    })
  }

  /**
   * Mark each operations product directory with whether its publish folder exists.
   * Files stay unmarked. One output directory is read, not each product folder.
   * @param entries - immediate children of the operations root.
   * @returns the same children. Directories gain `hasPublishedOutput`.
   */
  private async operationsPublication(
    entries: readonly ProductPipelineBrowseEntry[],
  ): Promise<readonly ProductPipelineBrowseEntry[]> {
    const detailRoot = this.resolved.detailRoot
    if (detailRoot === undefined || detailRoot.length === 0) {
      return entries.map(entry => entry.kind === 'directory' ? { ...entry, hasPublishedOutput: false } : entry)
    }
    this.authorizeTenantOutput()
    const flat = this.resolved.outputFolderLayout === 'flat'
    const names = await listPublishedNames(flat ? detailRoot : path.join(detailRoot, OPERATIONS_BROWSE_FOLDER))
    return entries.map((entry) => {
      if (entry.kind !== 'directory') return entry
      const outputName = flat ? flatProductOutputName(entry.name, this.resolved.flatOutputSuffix) : entry.name
      return { ...entry, hasPublishedOutput: names.has(outputName) }
    })
  }

  /**
   * List the immediate children of one configured absolute browse root.
   * The caller names the root by its last path segment and a `/`-separated
   * path below it. Child names come back; the absolute path stays on the Host.
   * A listed file is not a product-folder run. A directory under
   * `【商品套图-原图-运营】` is a product folder for {@link run}; other
   * browse-root directories are only another level to list.
   * A directory at that operations root includes `hasPublishedOutput`.
   * @param request - root label and path below that root. An empty path lists the root.
   * @returns child names and kinds, `invalid-request` for an unknown root or an escaping path,
   * `root-unavailable` when that directory cannot be read.
   */
  @Remote('listBrowseRoot')
  async listBrowseRoot(
    request: ProductPipelineListBrowseRootRequest,
  ): Promise<ProductPipelineListBrowseRootResult> {
    try {
      const index = this.resolved.browseRootLabels.indexOf(request.label)
      const root = index < 0 ? undefined : this.resolved.browseRoots[index]
      if (root === undefined) throw /* plain-error: runFolders throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: browse root is not configured')
      ;(this.unifiedStorage ?? this.ctx.get('unifiedStorage'))?.authorizeRoot(root)
      const absolute = browseChildPath(root, request.relativePath)
      const entries = await this.ctx.get('unifiedStorage')?.directory(root, request.relativePath)
        ?? await listDirectoryEntries(absolute)
      const listed = request.label === OPERATIONS_BROWSE_FOLDER && request.relativePath === ''
        ? await this.operationsPublication(entries)
        : entries
      return success({
        entries: Object.freeze(listed.map(entry => Object.freeze({ ...entry }))),
        ...(this.ctx.get('unifiedStorage') ? { revalidate: true } : {}),
      })
    } catch (error: unknown) {
      return this.rejectBrowseFailure(error)
    }
  }


  /**
   * List verified templates with localized labels, a thumbnail URL, and page-ordered sample image URLs.
   * When `templateNamesFile` is configured, its Chinese template names replace `name.zh` and its
   * shelf names appear as `shelfName`; the file is re-read on every call and bundles are untouched.
   * @param _request - empty catalog request.
   * @returns choices, or a template validation failure including an unusable names file.
   */
  @Remote('listTemplates')
  async listTemplates(_request: ProductPipelineListTemplatesRequest): Promise<ProductPipelineListTemplatesResult> {
    try {
      const previews = this.templatePreviews.begin()
      authorizeTemplateRoot(this.ctx, this.resolved.templatesDir)
      const templates = await listIndexedTemplates(
        this.ctx, this.resolved.templatesDir, this.resolved.templateReview?.workflowId, previews.url,
      )
      const namesFile = this.resolved.templateNamesFile
      const named = namesFile === undefined ? templates : applyTemplateNames(templates, await readTemplateNames(namesFile))
      if (!previews.publish(named)) throw /* plain-error: runFolders throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: template catalog changed; retry')
      return success({ templates: named, ...(this.ctx.get('unifiedStorage') ? { revalidate: true } : {}) })
    } catch (error: unknown) {
      return rejected({ code: 'invalid-request', message: asError(error).message })
    }
  }

  /**
   * Prepare the product image directory, classify, write calibrated mains into `主图/`, SKU squares, paid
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
      ...(request.colors === undefined ? {} : { colors: productColorsSchema.parse(request.colors) }),
      mainBackend: request.mainBackend ?? this.resolved.mainBackend,
      ...(request.parameters === undefined ? {} : {
        parameters: normalizeProductParameters(productParametersSchema.parse(request.parameters)),
      }),
    })
    authorizeTemplateRoot(this.ctx, this.resolved.templatesDir)
    this.authorizeTenantOutput()
    this.authorizeProductSource(request.relativePath)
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
    request: ProductPipelineRequest, { sourceFolder, originalsDir, detailFolder, outputName }: ProductRunFolders,
    record?: ProductJobRecord, executionSignal?: AbortSignal,
  ): Promise<ProductPipelineResult> {
    authorizeTemplateRoot(this.ctx, this.resolved.templatesDir)
    this.authorizeTenantOutput()
    this.validatePaidRange(request)
    const review = this.resolved.templateReview?.workflowId === request.workflowId
    if (review && record === undefined) throw /* plain-error: runFolders throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: template review requires durable start, not direct run')
    if (this.resolved.outputFolderLayout === 'flat') await this.assertUniqueCandidate(request.relativePath, outputName)
    const deadline = record?.deadline ?? Date.now() + this.resolved.timeoutMs
    if (deadline <= Date.now()) throw /* plain-error: runFolders throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: task deadline exceeded; retry only unfinished work')
    const signal = mergeTimeout(executionSignal ?? request.signal, Math.max(1, deadline - Date.now()))
    const folderKey = folderKeyOf(detailFolder)
    if (this.resolved.testMode) return await this.folders.run(folderKey,
      async () => await runTestProductSet(request, detailFolder, signal), signal)
    const range = request.range ?? 'all'
    await assertOriginalsDir(originalsDir)
    const jobs = record === undefined ? undefined : await this.openProductJobs()
    const reviewLedger = review ? await this.openReviewLedger() : undefined
    const initiator = this.ctx.get('agents')?.currentInitiator()
    const owner = record?.owner ?? initiator?.id
    const operationId = record?.id ?? randomUUID()
    const cloudConfig = record?.cloudConfig ?? this.cloudConfig(request)
    const cloudMain: CloudMainRun = {
      config: cloudConfig, vendor: this.ctx.imageGeneration, attachments: this.ctx.attachments, deadline,
      assertOwnerActive: () => { if (record !== undefined) this.assertOwnerActive(record) },
      resolveClassifierCredential: async () => {
        const credentials = this.ctx.get('credentials')
        return credentials === undefined ? process.env[cloudConfig.classifier.apiKeyEnv]
          : (await credentials.resolve(credentialRef(cloudConfig.classifier.apiKeyEnv)))?.value
      },
      ...(record === undefined || jobs === undefined ? {} : {
        sourceManifest: record.sourceManifest,
        checkpoint: {
          read: stem => this.persistJobState(record.id, () => jobs.record(record.id)?.cloud[stem]),
          save: checkpoint => this.persistJobState(record.id,
            () => jobs.update(record.id, current => ({
              ...current, cloud: { ...current.cloud, [checkpoint.stem]: checkpoint },
            }))).then(() => {}),
        },
        classificationCache: {
          read: (hash, key) => this.persistJobState(record.id, () => jobs.classification(hash + ':' + key)),
          save: (hash, key, classification) => this.persistJobState(record.id,
            () => jobs.saveClassification(hash + ':' + key, classification)),
        },
      }),
      onPlan: async (plan) => {
        if (record !== undefined) this.assertOwnerActive(record)
        if (record !== undefined && jobs !== undefined) {
          await this.persistJobState(record.id, () => jobs.update(record.id, current => ({ ...current, plan })))
        }
        if (owner !== undefined && (plan.pending > 0 || this.ctx.sessions.get(owner) !== undefined)) {
          const session = await this.waitForOwner(owner, signal)
          session.append('productPipeline/main-plan', { jobId: String(operationId) as ProductPipelineJobId, ...plan })
          await this.flushOwnerSession(session, record?.id)
        }
      },
      onModelInput: async (input) => {
        if (record !== undefined) this.assertOwnerActive(record)
        if (owner === undefined) throw /* plain-error: runFolders throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: cloud generation requires an owner Session')
        const session = await this.waitForOwner(owner, signal)
        session.append('productPipeline/cloud-input', { jobId: String(operationId) as ProductPipelineJobId, ...input })
        await this.flushOwnerSession(session, record?.id)
        if (record !== undefined) this.assertOwnerActive(record)
      },
    }
    return await this.folders.run(folderKey, async () => {
      const stagingRoot = record?.stagingRoot ?? await mkdtemp(path.join(tmpdir(), 'dsh-product-pipeline-'))
      try {
        const assertTarget = async (): Promise<void> => {
          if (!request.redoFile || !request.redoHash) return
          const bytes = await readFile(resolveContained(detailFolder, request.redoFile, '成品'))
          const hash = createHash('sha256').update(bytes).digest('hex')
          if (hash !== request.redoHash && !record?.published.some(item => item.path === request.redoFile && item.sha256 === hash)) {
            throw /* plain-error: runFolders throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('成品已变化，请从最新结果重新选择')
          }
        }
        await assertTarget()
        if (record && request.redoFile && record.published.some(item => item.path === request.redoFile)) {
          return {
            relativePath: request.relativePath, workflowId: request.workflowId, stagingRoot, publishedRoot: detailFolder,
            ...(request.range ? { range: request.range } : {}),
            warnings: [], mains: [], failedMain: [], skus: [], slots: [], failedSlots: [], failedBranches: [],
          }
        }
        return await runProductSet({
          sourceFolder, originalsDir, relativePath: request.relativePath, workflowId: request.workflowId,
          ...(request.parameters === undefined ? {} : { parameters: request.parameters }),
          ...(request.range === undefined ? {} : { range: request.range }),
          ...(request.colors === undefined ? {} : { colors: request.colors, colorCache: this.colorCache,
            colorTenant: this.resolved.gatewayWorkspaceId,
            resolveColorCutout: () => resolveCutoutClient({ gatewayUrl: this.resolved.gatewayUrl,
              token: readGatewayToken(this.resolved.gatewayTokenEnv), workspaceId: this.resolved.gatewayWorkspaceId,
              userId: this.resolved.gatewayUserId }) }),
          ...(request.onlySku === undefined ? {} : { onlySku: request.onlySku }),
          ...(request.redoFile === undefined ? {} : { redoFile: request.redoFile }),
          onlyMain: request.onlyMain, retryMain: request.retryMain === true, onlySlots: request.onlySlots,
          stagingRoot,
          onDetailsReady: () => this.storageOperation(async () => {
            signal.throwIfAborted()
            if (record !== undefined) this.assertOwnerActive(record)
            await recordProductTemplateUsage(await this.openUsageDomain(), this.resolved.gatewayWorkspaceId, request.workflowId)
          }),
          ...((record === undefined || jobs === undefined) && this.publishedSets === undefined ? {} : {
            onPublished: async (branch, fileNames) => {
              if (record !== undefined && jobs !== undefined) {
                await this.persistJobState(record.id, async () => {
                  let directory = 'images'
                  if (branch === 'main') directory = '主图'
                  else if (branch === 'sku') directory = 'SKU'
                  const published = await Promise.all(fileNames.map(async (fileName) => {
                    if (path.basename(fileName) !== fileName) throw /* plain-error: runFolders throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: invalid published filename')
                    const bytes = await readFile(path.join(detailFolder, directory, fileName))
                    return { branch, path: directory + '/' + fileName, sha256: createHash('sha256').update(bytes).digest('hex') }
                  }))
                  await jobs.update(record.id, current => ({ ...current,
                    published: [...current.published.filter(item => !published.some(next => next.path === item.path)), ...published] }))
                })
              }
              this.outputNames = undefined
              await this.publishedSets?.refresh(detailFolder)
            },
          }),
          ...(record === undefined ? {} : { assertSourceVersion: async () => {
            await assertTarget()
            this.assertOwnerActive(record)
            const sources = await listSourceImages(originalsDir)
            if (sources.length !== record.sourceManifest.length || record.sourceManifest.some(source =>
              !sources.some(candidate => candidate.name === source.name && candidate.hash === source.hash))) {
              throw /* plain-error: waitForOwner throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: original inputs changed before publication; existing outputs were retained')
            }
          } }),
          mainBackend: record?.request.mainBackend ?? request.mainBackend ?? this.resolved.mainBackend,
          cloudMain,
          resolveSkuVariants: async () => ({
            config: cloudConfig.classifier, apiKey: await cloudMain.resolveClassifierCredential?.(),
            maxTokens: cloudConfig.skuVisionMaxTokens ?? this.resolved.skuVisionMaxTokens,
            maxSources: cloudConfig.skuVisionMaxImages ?? this.resolved.skuVisionMaxImages,
            referenceMaxEdge: cloudConfig.referenceMaxEdge, referenceJpegQuality: cloudConfig.referenceJpegQuality,
            attachments: this.ctx.attachments,
            assertOwnerActive: () => { if (record !== undefined) this.assertOwnerActive(record) },
            onModelInput: async (input) => {
              if (record !== undefined) this.assertOwnerActive(record)
              if (owner === undefined) throw /* plain-error: validatePaidRange throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: SKU classification requires an owner Session')
              const session = await this.waitForOwner(owner, signal)
              session.append('productPipeline/sku-input', { jobId: String(operationId) as ProductPipelineJobId, ...input })
              await this.flushOwnerSession(session, record?.id)
              if (record !== undefined) this.assertOwnerActive(record)
            },
          }),
          resolveLocal: async () => {
            if (record !== undefined) this.assertOwnerActive(record)
            if (record !== undefined) {
              const current = await listSourceImages(originalsDir)
              if (current.length !== record.sourceManifest.length || record.sourceManifest.some(source =>
                !current.some(candidate => candidate.name === source.name && candidate.hash === source.hash))) {
                throw /* plain-error: assertUniqueCandidate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: original inputs changed since admission; start a new job for changed sources')
              }
            }
            const prototypeBank = request.mainBackend === 'comfyui' && range !== 'images' && range !== 'sku'
              ? await this.loadPrototypeBank() : undefined
            return {
              comfy: resolveComfyClient({ comfyUrl: this.resolved.comfyUrl, timeoutMs: this.resolved.comfyTimeoutMs,
                deadline, ...(record === undefined || jobs === undefined ? {} : { checkpoint: {
                  read: key => this.persistJobState(record.id, () => jobs.record(record.id)?.comfy[key]),
                  save: (key, checkpoint) => this.persistJobState(record.id,
                    () => jobs.update(record.id, current => ({
                      ...current, comfy: { ...current.comfy, [key]: checkpoint },
                    }))).then(() => {}),
                } }) }),
              cutout: resolveCutoutClient({ gatewayUrl: this.resolved.gatewayUrl,
                token: readGatewayToken(this.resolved.gatewayTokenEnv), workspaceId: this.resolved.gatewayWorkspaceId,
                userId: this.resolved.gatewayUserId }),
              ...(prototypeBank === undefined ? {} : { prototypeBank }),
            }
          },
          workflowsDir: this.resolved.workflowsDir, templatesDir: this.resolved.templatesDir, shadowsDir: this.resolved.shadowsDir,
          signal, perFolderCutouts: this.resolved.perFolderCutouts, paidSlotConcurrency: this.resolved.paidSlotConcurrency,
          paidSlotsEnabled: this.resolved.paidSlotsEnabled, angleVision: resolveManagedAngleVision(this.resolved.angleVision),
          anglePrototype: this.resolved.anglePrototype,
          scheduler: this.cutouts, imageGeneration: this.ctx.imageGeneration, attachments: this.ctx.attachments, detailFolder,
          ...(reviewLedger === undefined ? {} : { templateReview: {
            workflowId: request.workflowId, ledger: reviewLedger, vendor: this.ctx.imageGeneration,
          } }),
        })
      } finally {
        if (record === undefined) await rm(stagingRoot, { recursive: true, force: true })
      }
    }, signal)
  }

  private async persistJobState<T>(id: JobId | undefined, write: () => T | Promise<T>): Promise<T> {
    try { return await write() }
    catch (error: unknown) {
      if (id === undefined || error instanceof ProductPipelineStateFailure) throw error
      throw new ProductJobStateFailure(id, error)
    }
  }

  private async flushOwnerSession(session: Session, id?: JobId): Promise<void> {
    await this.persistJobState(id, async () => {
      if (!await this.ctx.sessions.flush(session)) {
        throw /* plain-error: flatOutputNames throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: a durable Session writer is required before task submission or notification acknowledgement')
      }
    })
  }

  private async waitForOwner(owner: import('@deepseek-ai/dsh-session/types').SessionId, signal: AbortSignal): Promise<Session> {
    signal.throwIfAborted()
    const current = this.ctx.sessions.get(owner)
    if (current !== undefined) return current
    return await new Promise<Session>((resolve, reject) => {
      const off = this.ctx.on('session/created', (session) => {
        if (session.id !== owner) return
        cleanup(); resolve(session)
      })
      const abort = (): void => { cleanup(); reject(callerAbortError(signal)) }
      const cleanup = (): void => { off(); signal.removeEventListener('abort', abort) }
      signal.addEventListener('abort', abort, { once: true })
    })
  }

  private validatePaidRange(request: ProductPipelineRequest): void {
    if (this.resolved.templateReview?.workflowId === request.workflowId && request.range !== 'images') {
      throw /* plain-error: authorizeProductSource throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: private template review requires range images')
    }
    if ((request.range === 'images' || request.range === 'all') && !this.resolved.paidSlotsEnabled) {
      throw /* plain-error: hasPublishedDirectory throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: paid images are disabled; enable paidSlotsEnabled or select main-sku')
    }
  }

  /**
   * Refuse a second source that would publish to the same flat folder.
   * A brand path must still be a candidate that contains `原图/`.
   * An operations product path is selected without that child directory.
   */
  private async assertUniqueCandidate(relativePath: string, outputName: string): Promise<void> {
    const sourceRoot = this.resolved.sourceRoot
    if (sourceRoot === undefined) throw /* plain-error: openProductJobs throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: sourceRoot is not configured')
    let selected = false
    for (const folder of this.resolved.browseFolders) {
      const absolute = resolveContained(sourceRoot, folder, 'sourceRoot')
      const info = await stat(absolute)
      if (!info.isDirectory()) throw /* plain-error: openProductJobs throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: browseFolder is not a directory: ${folder}`)
      const found = await listProductCandidates(absolute, undefined, undefined, this.resolved.candidateScanConcurrency)
      for (const candidate of found) {
        const candidatePath = `${folder}/${candidate.relativePath}`
        if (candidateOutputName(folder, candidate.relativePath, 'flat', this.resolved.flatOutputSuffix) !== outputName) continue
        if (candidatePath !== relativePath) {
          throw /* plain-error: openProductJobs throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: output folder ${outputName} also belongs to ${candidatePath}`)
        }
        selected = true
      }
    }
    if (!selected && operationsProductCode(relativePath) === undefined) {
      throw /* plain-error: openProductJobs throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: selected folder has no 原图 directory')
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

  private cloudConfig(request: ProductPipelineRequest): CloudMainConfig {
    return { ...this.resolved.cloudMain,
      prompt: request.workflowId.startsWith('hat-') ? this.resolved.cloudMainHatPrompt : this.resolved.cloudMain.prompt,
      classifier: { ...this.resolved.angleVision } }
  }

  private jobRoots(): { sourceRoot: string; detailRoot: string } {
    const { sourceRoot, detailRoot } = this.resolved
    if (sourceRoot === undefined || detailRoot === undefined) throw /* plain-error: createProductJobs throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: sourceRoot and detailRoot are required for persistent jobs')
    return { sourceRoot, detailRoot }
  }

  // Callers authorize again before exposing any status. Cache hits never read the output share.
  private async flatOutputNames(root: string, refresh = false, authorized = false): Promise<ReadonlySet<string>> {
    const storage = this.unifiedStorage ?? this.ctx.get('unifiedStorage')
    if (!storage) return listPublishedNames(root)
    let current = this.outputNames
    if (refresh || !current || current.storage !== storage || current.root !== root || current.until <= performance.now()) {
      if (!authorized) storage.authorizeOutput(root)
      current = { storage, root, until: performance.now() + 10_000, names: listPublishedNames(root) }
      this.outputNames = current
    }
    try {
      const names = await current.names
      if ((this.unifiedStorage ?? this.ctx.get('unifiedStorage')) !== storage) throw /* plain-error: openLegacyJobsStore throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Storage changed')
      if (names.size > 20_000 && this.outputNames === current) this.outputNames = undefined
      return names
    } catch (error) {
      if (this.outputNames === current) this.outputNames = undefined
      throw error
    }
  }

  /** Refuse to publish tenant results under a directory granted only for shared browsing. */
  private authorizeTenantOutput(): void {
    const root = this.resolved.detailRoot
    const unified = this.unifiedStorage ?? this.ctx.get('unifiedStorage')
    if (root !== undefined && unified !== undefined) unified.authorizeOutput(root)
  }

  /** Recheck the configured source grant immediately before reading source files. */
  private authorizeProductSource(relativePath?: string): void {
    const unified = this.unifiedStorage ?? this.ctx.get('unifiedStorage')
    if (unified === undefined) return
    const operationsSourceRoot = relativePath === undefined || operationsProductCode(relativePath) === undefined
      ? undefined : operationsRoot(this.resolved)
    const folder = relativePath === undefined ? undefined
      : this.resolved.browseFolders.find(candidate => relativePath.startsWith(`${candidate}/`))
    const root = operationsSourceRoot ?? (folder === undefined || this.resolved.sourceRoot === undefined
      ? this.resolved.sourceRoot : resolveContained(this.resolved.sourceRoot, folder, 'sourceRoot'))
    if (root !== undefined) unified.authorizeRoot(root)
  }

  private async hasPublishedDirectory(absolute: string): Promise<boolean> {
    try { return (await stat(absolute)).isDirectory() }
    catch (error: unknown) {
      const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
      if (code === 'ENOENT' || code === 'ENOTDIR') return false
      throw toRootFailure(error, 'published output folder', absolute)
    }
  }

  private async openProductJobs(): Promise<ProductJobs> {
    if (this.jobsClosing) throw /* plain-error: selectedJobStore throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: backend is closing')
    if (this.jobsReady !== undefined) return await this.jobsReady
    const storageCtx = this.storageContext
    const storage = storageCtx?.get('storageDomain')
    const projections = this.ctx.get('sessionProjections')
    const workspace = this.ctx.get('workspaceRegistry')
    if (this.ctx.get('jobs') === undefined || storage === undefined || projections === undefined || workspace === undefined) {
      throw /* plain-error: openJobMigration throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: persistent jobs require jobs, storageDomain, sessionProjections and workspaceRegistry')
    }
    const pending = (async () => {
      let jobs: ProductJobs | undefined
      let selected: 'legacy' | 'sqlite' | undefined
      try {
        selected = await this.selectedJobStore()
        const store = selected === 'sqlite' ? await this.openTenantJobsStore(false) : await this.openLegacyJobsStore()
        jobs = this.createProductJobs(store)
        if (this.jobsClosing || this.storageContext !== storageCtx) throw /* plain-error: openJobMigration throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: backend closed during job storage initialization')
        await jobs.restore()
        this.activeJobStore = selected
        this.productJobsProvider = jobs
        return jobs
      } catch (error: unknown) {
        await jobs?.close()
        if (selected === 'sqlite') this.tenantJobsStore = undefined
        else if (selected === 'legacy') this.legacyJobsStore = undefined
        if (jobs !== undefined) this.jobMigration = undefined
        throw error
      }
    })()
    this.jobsReady = pending
    try { return await pending }
    catch (error: unknown) {
      if (this.jobsReady === pending) this.jobsReady = undefined
      throw error
    }
  }

  private createProductJobs(store: ProductJobsStore): ProductJobs {
    return new ProductJobs(this.ctx, store, {
      ownerArchived: (owner) => {
        const current = this.ctx.get('workspaceRegistry')
        if (current === undefined) throw new ProductPipelineStateFailure('owner archive lookup', /* plain-error: runJobMigration constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('workspace registry is unavailable'))
        return current.archivedSessionIds.includes(owner)
      },
      publishedFiles: record => this.publishedFiles(record),
      run: (record, signal) => this.executeProductJob(record, signal),
      cleanup: async (record) => {
        const expected = path.join(path.resolve(this.jobRoots().detailRoot), '.dsh-product-jobs')
        const stage = path.resolve(record.stagingRoot)
        if (path.dirname(stage) !== expected || !path.basename(stage).startsWith('job-')) throw /* plain-error: reportJobMigration throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: retained job stage is outside the configured staging root')
        await rm(stage, { recursive: true, force: true })
      },
      recordSettlement: async (record) => {
        const session = this.ctx.sessions.get(record.owner)
        if (session === undefined || record.settled === undefined) return false
        const committed = this.settlementProjection?.stateOf(session)
        if (committed === undefined) throw /* plain-error: replaceProductJobsProvider throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: settlement projection is unavailable')
        if (!committed.includes(record.id)) session.append('productPipeline/job-settled', record.settled)
        await this.flushOwnerSession(session, record.id)
        return true
      },
    }, this.delivery === 'download')
  }

  private async openLegacyJobsStore(): Promise<ProductJobsStore> {
    if (this.legacyJobsStore !== undefined) return await this.legacyJobsStore
    const storage = this.storageContext?.get('storageDomain')
    if (storage === undefined) throw /* plain-error: replaceProductJobsProvider throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: product jobs require storageDomain')
    const pending = storage.open(productJobsDomain).then(domainProductJobsStore)
    this.legacyJobsStore = pending
    try { return await pending }
    catch (error: unknown) { if (this.legacyJobsStore === pending) this.legacyJobsStore = undefined; throw error }
  }

  private async openTenantJobsStore(create = true): Promise<SqliteProductJobsStore> {
    if (this.tenantJobsStore !== undefined) return await this.tenantJobsStore
    const unified = this.unifiedStorage ?? this.ctx.get('unifiedStorage')
    if (unified === undefined) throw /* plain-error: replaceProductJobsProvider throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: active product jobs require the configured unifiedStorage tenant service')
    const pending = SqliteProductJobsStore.open(unified.databasePath('jobs'), create)
    this.tenantJobsStore = pending
    try { return await pending }
    catch (error: unknown) { if (this.tenantJobsStore === pending) this.tenantJobsStore = undefined; throw error }
  }

  private async openJobMigrationDomain(): Promise<Domain<typeof productJobMigrationDomain>> {
    if (this.jobMigrationDomain !== undefined) return await this.jobMigrationDomain
    const storage = this.storageContext?.get('storageDomain')
    if (storage === undefined) throw /* plain-error: startJob throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: job migration requires storageDomain')
    const pending = storage.open(productJobMigrationDomain)
    this.jobMigrationDomain = pending
    try { return await pending }
    catch (error: unknown) { if (this.jobMigrationDomain === pending) this.jobMigrationDomain = undefined; throw error }
  }

  private async selectedJobStore(): Promise<'legacy' | 'sqlite'> {
    const state = (await this.openJobMigrationDomain()).table('state').get('jobs')
    const selected = state?.activeStore ?? 'legacy'
    if (selected === 'sqlite' && (this.unifiedStorage ?? this.ctx.get('unifiedStorage')) === undefined) {
      throw /* plain-error: startJob throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: jobs were switched to SQLite; restore the unifiedStorage tenant plugin before accepting work')
    }
    return selected
  }

  private async openJobMigration(): Promise<ProductJobMigration> {
    if (this.jobMigration !== undefined) return await this.jobMigration
    if ((this.unifiedStorage ?? this.ctx.get('unifiedStorage')) === undefined) {
      throw /* plain-error: startJob throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: job migration requires the optional unifiedStorage tenant service')
    }
    const pending = (async () => {
      const state = await this.openJobMigrationDomain()
      const selected = state.table('state').get('jobs')?.activeStore ?? 'legacy'
      const [legacy, sqlite] = await Promise.all([
        this.openLegacyJobsStore(), this.openTenantJobsStore(selected !== 'sqlite'),
      ])
      return new ProductJobMigration(state, legacy, sqlite, {
        pauseWrites: async () => {
          this.jobWritesPaused = true
          await this.productJobsProvider?.pauseWrites()
        },
        resumeWrites: () => {
          this.jobWritesPaused = false
          this.productJobsProvider?.resumeWrites()
        },
        activate: store => this.replaceProductJobsProvider(store),
        hasActiveJobs: () => {
          if (this.productJobsProvider !== undefined) return this.productJobsProvider.hasActiveJobs()
          const current = this.activeJobStore === 'sqlite' ? sqlite : legacy
          return [...current.recoveryEntries(false)].some(([, record]) => record.status === 'running' || record.status === 'stopping')
        },
      })
    })()
    this.jobMigration = pending
    try { return await pending }
    catch (error: unknown) { if (this.jobMigration === pending) this.jobMigration = undefined; throw error }
  }

  private async runJobMigration(action: DatasetAction, batchSize: number): Promise<void> {
    const active = await this.selectedJobStore()
    if (active === 'sqlite' && action !== 'rollback') {
      throw /* plain-error: startJob throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: only rollback is available after the SQLite job store is active')
    }
    if (active === 'legacy' && action === 'rollback') {
      throw /* plain-error: startJob throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: job rollback requires an active SQLite cutover')
    }
    await (await this.openJobMigration()).run(action, batchSize)
    if (action === 'switch' && this.activeJobStore === 'sqlite') {
      const old = this.legacyJobsStore
      this.legacyJobsStore = undefined
      this.jobMigration = undefined
      await (await old)?.close()
    }
  }

  private async restoreJobStoreSelection(): Promise<void> {
    const selected = await this.selectedJobStore()
    const previous = this.activeJobStore
    if (this.jobsReady !== undefined) {
      await this.jobsReady
      if (previous !== selected) await this.replaceProductJobsProvider(selected)
    } else {
      this.activeJobStore = selected
    }
  }

  private async reportJobMigration() {
    const state = await this.openJobMigrationDomain()
    const active = state.table('state').get('jobs')?.activeStore
    let count: number | null
    if (active === 'sqlite') count = (await this.openTenantJobsStore(false)).count('jobs')
    else count = this.legacyJobsStore === undefined ? null : (await this.legacyJobsStore).count('jobs')
    return reportProductJobMigration(state, count)
  }

  private async replaceProductJobsProvider(storeName: 'legacy' | 'sqlite'): Promise<void> {
    const store = storeName === 'sqlite' ? await this.openTenantJobsStore(false) : await this.openLegacyJobsStore()
    const previous = this.productJobsProvider
    if (previous !== undefined && this.activeJobStore === storeName) return
    const next = this.createProductJobs(store)
    await next.restore()
    const context = this.jobProviderContext
    if (context === undefined) {
      await previous?.detach()
      this.productJobsProvider = next
      this.jobsReady = Promise.resolve(next)
      this.activeJobStore = storeName
      return
    }
    const oldRegistration = this.jobProviderDisposer
    oldRegistration?.()
    let nextRegistration: (() => void) | undefined
    try {
      const registered = context.effect(
        () => context.jobs.registerExternalProvider('product-set', next),
        `productPipeline.externalJobs.${storeName}.${++this.jobProviderRevision}`,
      )
      nextRegistration = () => { void registered() }
      this.jobProviderDisposer = nextRegistration
      this.productJobsProvider = next
      this.jobsReady = Promise.resolve(next)
      await next.reconnect()
      await previous?.detach()
      this.activeJobStore = storeName
    } catch (error: unknown) {
      nextRegistration?.()
      await next.detach()
      if (previous !== undefined) {
        const restored = context.effect(
          () => context.jobs.registerExternalProvider('product-set', previous),
          `productPipeline.externalJobs.restore.${++this.jobProviderRevision}`,
        )
        this.jobProviderDisposer = () => { void restored() }
        this.productJobsProvider = previous
        this.jobsReady = Promise.resolve(previous)
        await previous.reconnect()
      }
      throw error
    }
  }

  private async startJob(session: Session, input: ProductPipelineJobRequest): Promise<ProductPipelineStartResult> {
    let request: ProductPipelineRequest & ProductJobRecord['request']
    try {
      const onlyMain = input.onlyMain
      if (onlyMain !== undefined && !Array.isArray(onlyMain)) {
        throw /* plain-error: admitJob throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: onlyMain must be an array of non-empty strings when provided')
      }
      // Capture caller-owned values before the first await, including a queued owner's wait.
      request = {
        ...(input.colors === undefined ? {} : { colors: productColorsSchema.parse(input.colors) }),
        relativePath: input.relativePath, workflowId: input.workflowId, mainBackend: input.mainBackend ?? this.resolved.mainBackend,
        ...(input.range === undefined ? {} : { range: input.range }),
        ...(input.parameters === undefined ? {} : {
          parameters: normalizeProductParameters(productParametersSchema.parse(input.parameters)),
        }),
        ...(input.onlyMain === undefined ? {} : { onlyMain: [...input.onlyMain] }),
        ...(input.retryMain === undefined ? {} : { retryMain: input.retryMain }),
        ...(input.onlySlots === undefined ? {} : { onlySlots: [...input.onlySlots] }),
      }
      const { sourceJobId, redoFile } = input
      if (redoFile !== undefined && !sourceJobId) throw /* plain-error: admitJob throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('指定颜色重做需要原任务')
      if (sourceJobId !== undefined) {
        const previous = (await this.openProductJobs()).record(sourceJobId as JobId)
        const roots = this.jobRoots()
        if (!previous || previous.sourceRoot !== path.resolve(roots.sourceRoot) || previous.detailRoot !== path.resolve(roots.detailRoot)
          || previous.owner !== session.id || previous.request.relativePath !== request.relativePath
          || previous.tenant !== this.resolved.gatewayWorkspaceId || !previous.settled) throw /* plain-error: assertOwnerActive throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('原任务不可用')
        const { workflowId, parameters, mainBackend, colors } = previous.request
        const base = { relativePath: request.relativePath, workflowId, mainBackend,
          ...(parameters === undefined ? {} : { parameters }) }
        if (redoFile === undefined) {
          const stems = request.onlyMain
          if (!stems?.length || stems.some(stem => !previous.settled?.main?.failed.some(frame =>
            frame.stem === stem && frame.retryable))) throw /* plain-error: executeProductJob throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('只能重试已确认失败的主图')
          const mainChoices = colors?.overrides.filter(item => stems.some(stem => item.target === 'main:' + stem)) ?? []
          request = { ...base, range: 'main', onlyMain: stems, ...(colors && (mainChoices.length || colors.primary)
            ? { colors: { ...colors, overrides: mainChoices } } : {}) }
        } else {
          const receipt = previous.published.find(item => item.path === redoFile)
          const choice = request.colors
          const override = choice?.overrides[0]
          if (!receipt || !choice || !override || choice.overrides.length !== 1
            || choice.version !== colorVersion(previous.sourceManifest)) throw /* plain-error: selected throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('成品或原图已变化，请重新选择')
          const stem = redoFile.slice(3, -4)
          const page = /_(\d{2})\.(?:jpg|png)$/u.exec(redoFile)?.[1]
          const sku = /^SKU\/SKU([1-9]\d*)\.png$/u.exec(redoFile)?.[1]
          if ((receipt.branch === 'images' && !page) || (receipt.branch === 'sku' && !sku)
            || (receipt.branch === 'main' && !redoFile.endsWith('.png'))) throw /* plain-error: selected throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('成品位置不可用')
          let target = `images:${page}`
          if (receipt.branch === 'main') target = `main:${stem}`
          else if (receipt.branch === 'sku') target = `sku:${sku}`
          if (override.target !== target) throw /* plain-error: executeProductJob throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('指定颜色与成品位置不一致')
          let onlyMain: string[] | undefined
          let onlySku: number | undefined
          let onlySlots: string[] | undefined
          if (receipt.branch === 'main') onlyMain = [stem]
          else if (sku) onlySku = Number(sku)
          else if (page) onlySlots = [page]
          request = { ...base, range: receipt.branch, redoFile, redoHash: receipt.sha256,
            colors: { version: choice.version, overrides: [override] },
            ...(onlyMain === undefined ? {} : { onlyMain }),
            ...(onlySku === undefined ? {} : { onlySku }),
            ...(onlySlots === undefined ? {} : { onlySlots }) }
        }
      }
    } catch (error: unknown) {
      return rejected({ code: 'invalid-request', message: asError(error).message })
    }
    const owner = session.id
    const previous = this.ownerAdmissionTails.get(owner)
    let release!: () => void
    const tail = new Promise<void>((resolve) => { release = resolve })
    this.ownerAdmissionTails.set(owner, tail)
    try {
      await previous
      return await this.admitJob(session, request)
    } finally {
      if (this.ownerAdmissionTails.get(owner) === tail) this.ownerAdmissionTails.delete(owner)
      release()
    }
  }

  private async admitJob(session: Session, request: ProductPipelineRequest & ProductJobRecord['request']): Promise<ProductPipelineStartResult> {
    let admitted: { jobs: ProductJobs; record: ProductJobRecord } | undefined
    try {
      if (this.jobWritesPaused) throw /* plain-error: executeProductJob throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: job storage is switching; retry after the storage operation finishes')
      const folders = resolveRunFolders(request, this.resolved)
      this.validatePaidRange(request)
      const jobs = await this.openProductJobs()
      const roots = this.jobRoots()
      authorizeTemplateRoot(this.ctx, this.resolved.templatesDir)
      this.authorizeTenantOutput()
      this.authorizeProductSource(request.relativePath)
      const sources = this.resolved.testMode ? [] : await listSourceImages(folders.originalsDir)
      if (!this.resolved.testMode && request.colors && request.colors.version !== colorVersion(sources)) throw /* plain-error: executeProductJob throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('原图已变化，请重新指定颜色')
      const stageBase = path.join(path.resolve(roots.detailRoot), '.dsh-product-jobs')
      await mkdir(stageBase, { recursive: true })
      const stagingRoot = await mkdtemp(path.join(stageBase, 'job-'))
      const startedAt = Date.now()
      const record = await jobs.admit({
        owner: session.id, tenant: this.resolved.gatewayWorkspaceId,
        sourceRoot: path.resolve(roots.sourceRoot), detailRoot: path.resolve(roots.detailRoot),
        request, cloudConfig: this.cloudConfig(request),
        sourceManifest: sources.map(source => ({ stem: source.stem, name: source.name, hash: source.hash })),
        stagingRoot, startedAt, deadline: startedAt + this.resolved.timeoutMs,
      })
      admitted = { jobs, record }
      session.append('productPipeline/job-start', {
        jobId: String(record.id) as ProductPipelineJobId, relativePath: request.relativePath,
        ...(request.colors ? { colors: request.colors } : {}),
        workflowId: request.workflowId, ...(request.parameters === undefined ? {} : { parameters: request.parameters }),
        ...(request.range === undefined ? {} : { range: request.range }),
      })
      await this.flushOwnerSession(session, record.id)
      const registry = this.ctx.get('jobs')
      if (registry === undefined) throw /* plain-error: executeProductJob throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: background job registry became unavailable during admission')
      registry.start({ id: record.id, kind: 'product-set', owner: record.owner,
        label: 'product-set ' + request.relativePath,
        run: () => { throw /* plain-error: executeProductJob throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: durable provider owns execution') } })
      await jobs.activate(record.id, record.owner)
      return success({ jobId: String(record.id) as ProductPipelineJobId })
    } catch (error: unknown) {
      if (admitted !== undefined) {
        try { await admitted.jobs.kill(admitted.record.id, admitted.record.owner, 'admission-interrupted') }
        catch (cancelError: unknown) { this.ctx.logger('productPipeline').error('Product admission outcome is unknown; query the stable task before submitting another.', cancelError) }
        return rejected({ code: 'admission-outcome-unknown', jobId: String(admitted.record.id) as ProductPipelineJobId,
          message: '任务准入未确认（' + admitted.record.id + '）：' + asError(error).message + '。请先查询该任务，不要重复提交。' })
      }
      return rejected({ code: 'invalid-request', message: asError(error).message })
    }
  }

  /** Refuse further model or publication effects for a durably archived owner. */
  private assertOwnerActive(record: ProductJobRecord): void {
    const workspace = this.ctx.get('workspaceRegistry')
    if (workspace === undefined) throw new ProductPipelineStateFailure('owner archive lookup', /* plain-error: executeProductJob constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('workspace registry is unavailable'))
    if (workspace.archivedSessionIds.includes(record.owner)) throw new DOMException('商品会话已归档，任务已取消；已交付成品保留', 'AbortError')
  }

  private async executeProductJob(record: ProductJobRecord, signal: AbortSignal): Promise<ProductJobCompletion> {
    const jobId = String(record.id) as ProductPipelineJobId
    const request: ProductPipelineRequest = {
      ...(record.request.colors ? { colors: record.request.colors } : {}),
      ...(record.request.onlySku ? { onlySku: record.request.onlySku } : {}),
      ...(record.request.redoFile ? { redoFile: record.request.redoFile, redoHash: record.request.redoHash } : {}),
      relativePath: record.request.relativePath, workflowId: record.request.workflowId, mainBackend: record.request.mainBackend,
      ...(record.request.range === undefined ? {} : { range: record.request.range }),
      ...(record.request.parameters === undefined ? {} : { parameters: record.request.parameters }),
      ...(record.request.onlyMain === undefined ? {} : { onlyMain: record.request.onlyMain }),
      ...(record.request.retryMain === undefined ? {} : { retryMain: record.request.retryMain }),
      ...(record.request.onlySlots === undefined ? {} : { onlySlots: record.request.onlySlots }),
    }
    const branchIds = ['main', 'sku', 'images'] as const
    const selected = (branch: typeof branchIds[number]): boolean => {
      const range = record.request.range ?? 'all'
      const targetedMain = record.request.retryMain === true || (record.request.onlyMain?.length ?? 0) > 0
      const targetedSlots = (record.request.onlySlots?.length ?? 0) > 0
      if (branch === 'main') return range !== 'sku' && range !== 'images' && (!targetedSlots || targetedMain)
      if (branch === 'sku') return range !== 'main' && range !== 'images' && !targetedMain && !targetedSlots
      return (range === 'images' || range === 'all') && this.resolved.paidSlotsEnabled && (!targetedMain || targetedSlots)
    }
    try {
      signal.throwIfAborted()
      if (Date.now() >= record.deadline) throw /* plain-error: runTestProductSet throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('商品任务已超过生成时限，请检查已有成品后重试未完成部分')
      const roots = this.jobRoots()
      if (record.tenant !== this.resolved.gatewayWorkspaceId
        || record.sourceRoot !== path.resolve(roots.sourceRoot)
        || record.detailRoot !== path.resolve(roots.detailRoot)) {
        throw /* plain-error: runTestProductSet throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('商品输入或交付位置已变更，旧任务已停止；请确认原成品后重新提交')
      }
      const folders = resolveRunFolders(request, this.resolved)
      const sourceKey = folderKeyOf(folders.sourceFolder)
      this.activeSources.set(sourceKey, (this.activeSources.get(sourceKey) ?? 0) + 1)
      let result: ProductPipelineResult
      try { result = await this.runFolders(request, folders, record, signal) }
      finally {
        const remaining = (this.activeSources.get(sourceKey) ?? 1) - 1
        if (remaining === 0) this.activeSources.delete(sourceKey)
        else this.activeSources.set(sourceKey, remaining)
      }
      let publishedFiles: string[]
      if (this.resolved.testMode) {
        const mains = result.failedBranches.some(branch => branch.branch === 'main') ? [] : result.mains.map(main => '主图/' + main.fileName)
        const skus = result.failedBranches.some(branch => branch.branch === 'sku') ? [] : result.skus.map(sku => 'SKU/' + sku.fileName)
        const slots = result.recoveryRoot !== undefined || result.failedBranches.some(branch => branch.branch === 'images')
          ? [] : result.slots.map(slot => 'images/' + path.basename(record.request.relativePath) + '_' + slot.slot + '.jpg')
        publishedFiles = [...mains, ...skus, ...slots]
      } else {
        publishedFiles = await this.publishedFiles((await this.openProductJobs()).record(record.id) ?? record)
      }
      const allFailed = !this.resolved.testMode && publishedFiles.length === 0
      const partial = allFailed || result.failedMain.length > 0 || result.failedSlots.length > 0 || result.failedBranches.length > 0
      let overall: 'failed' | 'partial-success' | 'succeeded'
      if (allFailed) overall = 'failed'
      else if (partial) overall = 'partial-success'
      else overall = 'succeeded'
      const settled = { jobId, relativePath: record.request.relativePath,
        ...(record.request.colors ? { hasColors: true } : {}),
        mainBackend: record.request.mainBackend, overall,
        branches: branchIds.map((branch) => {
          let status: 'not-selected' | 'failed' | 'succeeded'
          if (!selected(branch)) status = 'not-selected'
          else if (allFailed || result.failedBranches.some(failure => failure.branch === branch)
            || (branch === 'main' && result.failedMain.length > 0) || (branch === 'images' && result.failedSlots.length > 0)) status = 'failed'
          else status = 'succeeded'
          let failedSources: string[]
          if (branch === 'main') failedSources = result.failedMain.map(frame => frame.name)
          else if (branch === 'images') failedSources = result.failedSlots.map(slot => slot.slot)
          else failedSources = []
          return { branch, status, failedSources }
        }),
        publishedFiles, error: allFailed ? '本次没有新增可交付图片，请确认完整原图并重试未完成分支' : null,
        ...(!selected('main') ? {} : { main: summarizeMainResult(result.failedMain, publishedFiles.filter(file => file.startsWith('主图/')).length) }) }
      return { settled, outcome: { status: allFailed ? 'failed' : 'completed',
        ...(allFailed ? { detail: 'no-deliverables' } : {}), ...(!allFailed && partial ? { detail: 'partial-success' } : {}),
        result: renderProductSetJobOutput(result, this.delivery === 'download' ? {
          href: this.downloadHref(record.request.relativePath), name: record.request.relativePath.split('/').at(-1) ?? record.request.relativePath,
        } : undefined) } }
    } catch (error: unknown) {
      if (signal.aborted && signal.reason instanceof Error && signal.reason.name === 'ProductPipelineSuspended') throw signal.reason
      if (error instanceof ProductPipelineStateFailure) throw error
      const cancelled = signal.aborted || (error instanceof Error && error.name === 'AbortError')
      const message = asError(error).message
      const current = this.jobsReady === undefined ? record : (await this.jobsReady).record(record.id) ?? record
      const publishedFiles = await this.publishedFiles(current)
      const unresolved = Object.values(current.cloud).some(slot => ['submitting', 'accepted', 'unknown'].includes(slot.state))
        || Object.values(current.comfy).some(slot => ['submitting', 'accepted', 'unknown'].includes(slot.state))
      const main = selected('main') ? summarizeInterruptedMain(current, publishedFiles) : undefined
      const partial = publishedFiles.length > 0
      let cancelledOverall: 'cancelled' | 'partial-success' | 'failed'
      if (cancelled) cancelledOverall = 'cancelled'
      else if (partial) cancelledOverall = 'partial-success'
      else cancelledOverall = 'failed'
      return {
        outcome: { status: cancelled ? 'killed' : 'failed', detail: cancelled ? 'cancelled' : message,
          result: renderInterruptedProductSetJobOutput({ relativePath: record.request.relativePath,
            publishedFiles, cancelled, unresolved, reason: message, ...(main === undefined ? {} : { main }) },
          resolvePublishedFolder(record.request.relativePath, this.resolved).detailFolder, this.delivery === 'download' ? {
            href: this.downloadHref(record.request.relativePath), name: record.request.relativePath.split('/').at(-1) ?? record.request.relativePath,
          } : undefined) },
        settled: { jobId, relativePath: record.request.relativePath, overall: cancelledOverall,
          ...(record.request.colors ? { hasColors: true } : {}),
          mainBackend: record.request.mainBackend,
          branches: branchIds.map(branch => ({ branch, status: selected(branch) ? 'failed' : 'not-selected', failedSources: branch === 'main' ? Object.values(current.cloud).flatMap(slot => slot.state === 'failed' || slot.state === 'unknown' ? [slot.name] : []) : [] })),
          publishedFiles, error: message, ...(main === undefined ? {} : { main }) },
      }
    }
  }

  /** Return committed publication facts whose destination bytes still match. */
  private async publishedFiles(record: ProductJobRecord): Promise<string[]> {
    const destination = resolvePublishedFolder(record.request.relativePath, this.resolved).detailFolder
    const files: string[] = []
    for (const item of record.published) {
      let directory = 'images'
      if (item.branch === 'main') directory = '主图'
      else if (item.branch === 'sku') directory = 'SKU'
      const fileName = item.path.slice(directory.length + 1)
      if (!item.path.startsWith(directory + '/') || path.basename(fileName) !== fileName || fileName.length === 0) {
        throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: invalid persisted publication path')
      }
      try {
        const bytes = await readFile(path.join(destination, directory, fileName))
        if (createHash('sha256').update(bytes).digest('hex') === item.sha256) files.push(item.path)
      } catch (error: unknown) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
      }
    }
    return files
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
 * @throws {ProductRootFailureError} when the root is denied or unreachable.
 */
async function listPublishedNames(detailRoot: string): Promise<ReadonlySet<string>> {
  try {
    const entries = await readdir(detailRoot, { withFileTypes: true })
    return new Set(entries.filter(entry => entry.isDirectory()).map(entry => entry.name))
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return new Set()
    throw toRootFailure(error, 'published output root', detailRoot)
  }
}

/**
 * Require the product image directory to exist.
 * Brand runs pass `sourceFolder/原图`. An operations product folder passes itself.
 * @param originalsDir - absolute directory of the source images.
 */
async function assertOriginalsDir(originalsDir: string): Promise<void> {
  try {
    const info = await stat(originalsDir)
    if (!info.isDirectory()) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: 原图 is not a directory')
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: 原图 directory is missing')
    }
    throw asError(error)
  }
}

export type { ProductPipelineResult }
export default ProductPipeline
