/**
 * Public Remote request, result, and session-event types for product-set jobs.
 * This module contains types only so generated Remote clients and the Web
 * Conversation Node can consume it without importing Host runtime code.
 * @module @deepseek-ai/dsh-product-pipeline/types
 */

import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import type { SkuVariantModelInput } from './sku-variants.ts'

/** Opaque identity of one product-set job. */
export type ProductPipelineJobId = Branded<'ProductPipelineJobId'>

/** Deliverable branches selected by the operator. */
export type ProductPipelineRange = 'main' | 'sku' | 'main-sku' | 'images' | 'all'

/** Main-image renderer selected before a task is admitted. */
export type ProductMainBackend = 'cloud' | 'comfyui'

/** Operator-confirmed product facts; empty strings omit rows from the parameter page. */
export interface ProductParameters {
  readonly code: string
  readonly brand: string
  readonly name: string
  readonly material: string
  readonly size: string
}

/** Immutable identity of one confirmed parameter revision. */
export type ProductParameterVersionId = Branded<'ProductParameterVersionId'>

/** One durable confirmation, independent of image generation success. */
export interface ProductParameterVersion {
  readonly id: ProductParameterVersionId
  readonly confirmedAt: number
  readonly parameters: ProductParameters
}

/** Parameter history for one product under the configured source root, newest first. */
export interface ProductParameterHistory {
  readonly relativePath: string
  readonly versions: readonly ProductParameterVersion[]
}

/** Select one product's history or list confirmations within a brand folder. */
export interface ProductParameterHistoryRequest {
  readonly relativePath?: string
  /** First-level brand folder or operations root label. An unfiltered listing covers sourceRoot. */
  readonly brandFolder?: string
}

/** Confirm a complete parameter snapshot, including intentional empty fields. */
export interface ProductParameterSaveRequest {
  readonly relativePath: string
  readonly parameters: ProductParameters
}

/** Localized template copy supplied by the template author. */
export interface ProductTemplateText {
  readonly zh: string
  readonly en: string
}

/** One shelf axis value: the brand or the product category a template serves. */
export interface ProductTemplateTaxon extends ProductTemplateText {
  /** Stable grouping key; templates sharing it belong to one shelf. */
  readonly id: string
  /** Authored shelf position; labels do not sort into the operators' order. */
  readonly order: number
}

/** Fixed value-column coordinates in the parameter card's 790-pixel reference layout. */
export interface ProductParameterLayout {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly rowHeight: number
  readonly fontSize: number
}

/** One verified template offered in the picker. */
export interface ProductTemplateChoice {
  readonly workflowId: string
  readonly name: ProductTemplateText
  readonly description: ProductTemplateText
  /** Stable templates appear first; omitted marks existing bundles as beta. */
  readonly release?: 'stable' | 'beta'
  /** Brand shelf this template belongs to. */
  readonly brand: ProductTemplateTaxon
  /** Product category shelf this template belongs to. */
  readonly category: ProductTemplateTaxon
  /**
   * Operator-chosen Chinese heading for this template's `brand`/`category` shelf.
   * Present only when the deployment's template-names document renames the shelf;
   * absent means the picker composes the heading from `brand` and `category`.
   */
  readonly shelfName?: { readonly zh: string }
  /** Source-sheet creator shown under the template name. Absent when that sheet recorded none. */
  readonly provider?: string
  /** Deliverable branches this template serves; other ranges are refused. */
  readonly supportedRanges: readonly ProductPipelineRange[]
  /** Card image URL; the Host catalog serves a compact thumbnail. */
  readonly preview: string
  /**
   * Page-ordered sample image URLs for the enlarged preview.
   * A bundle without extra samples includes the card image as its only page.
   */
  readonly previews: readonly string[]
  readonly paidCount: number
  readonly informationCount: number
  /** Geometry of the user-filled parameter page; absent for fixed-page templates. */
  readonly parameterPage?: {
    readonly width: number
    readonly height: number
    /** True retains all five rows and the page even with no supplied facts. */
    readonly alwaysPresent?: boolean
    /** Fixed rows over template artwork; absent uses the flowing parameter card. */
    readonly layout?: ProductParameterLayout
  }
}

/** Empty template catalog request. */
export interface ProductPipelineListTemplatesRequest {}

/** Empty request for the configured tenant's cumulative template usage. */
export interface ProductTemplateUsageRequest {}

/** One template's starts since collection began; no historical usage is inferred. */
export interface ProductTemplateUsage {
  readonly workspaceId: string
  readonly workflowId: string
  readonly useCount: number
  readonly firstUsedAt: number | null
  readonly lastUsedAt: number | null
  /** False when a previously used template is absent from the current picker catalog. */
  readonly available: boolean
  /** True when `useCount` is the sum across tenant homes, matching Baoluo Console. */
  readonly aggregated?: boolean
}

/** Template catalog, with a card image and page-ordered sample images. */
export type ProductPipelineListTemplatesResult =
  | ProductPipelineSuccess<{ readonly templates: readonly ProductTemplateChoice[]; readonly revalidate?: boolean }>
  | ProductPipelineRejected<ProductPipelineInvalidRequest>

/** Start one product-set run in a live Session. */
export interface ProductPipelineStartRequest {
  readonly colors?: ProductColors
  /** Recover the owning job's template and choices for a targeted retry. */
  readonly sourceJobId?: string
  readonly redoFile?: string
  /** Overrides the deployment main renderer; omitted resolves when start is called. */
  readonly mainBackend?: ProductMainBackend
  /** Immutable facts for this run; omitted skips user-filled parameter pages. */
  readonly parameters?: ProductParameters
  /** Omitted preserves legacy branch and retry selection. */
  readonly range?: ProductPipelineRange
  /** Live Session that receives `productPipeline/job-*` events. */
  readonly sessionId: SessionId
  /** Product folder path relative to the configured `sourceRoot`. */
  readonly relativePath: string
  /** Template bundle id under the configured `templatesDir`. */
  readonly workflowId: string
  /** Main-image source stems to rerun; omitted or empty selects every source, and other values require an array of non-empty file names. */
  readonly onlyMain?: readonly string[]
  /** Rerun every main when true. Implied by a non-empty `onlyMain`. */
  readonly retryMain?: boolean
  /** Optional page ids to retry; legacy templates accept paid pages only. */
  readonly onlySlots?: readonly string[]
}

/** Immediate acknowledgement returned after the background run is admitted. */
export interface ProductPipelineStartValue {
  /** Stable identity for the newly started job. */
  readonly jobId: ProductPipelineJobId
}

/** Cancel one live product-set job. */
export interface ProductPipelineCancelRequest {
  /** Live Session that owns the job. */
  readonly sessionId: SessionId
  /** Background job to abort. */
  readonly jobId: ProductPipelineJobId
}

/** Acknowledgement that cancellation reached a live job or it had already settled. */
export interface ProductPipelineCancelValue {
  /** True when a live job received an abort request. */
  readonly cancelled: boolean
}

/** The supplied Session no longer exists. */
export interface ProductPipelineSessionNotFound {
  readonly code: 'session-not-found'
  readonly sessionId: SessionId
}

/** Request fields or configured roots failed validation before job admission. */
export interface ProductPipelineInvalidRequest {
  readonly code: 'invalid-request'
  readonly message: string
}

/** Admission persisted an identity but its final acknowledgement was interrupted. */
export interface ProductPipelineAdmissionUnknown {
  readonly code: 'admission-outcome-unknown'
  readonly jobId: ProductPipelineJobId
  readonly message: string
}

/**
 * A configured product root could not be read on the Host. The message names the
 * failure kind only; absolute Host paths and configured folder names stay on the Host.
 */
export interface ProductPipelineRootUnavailable {
  readonly code: 'root-unavailable'
  /** Why the root failed to read: absent, not permitted, or unreachable from this Host session. */
  readonly reason: 'missing' | 'denied' | 'unavailable'
  readonly message: string
}

/** Stable business failures returned by the product-pipeline Remote. */
export type ProductPipelineFailure =
  | ProductPipelineSessionNotFound | ProductPipelineInvalidRequest | ProductPipelineAdmissionUnknown | ProductPipelineRootUnavailable

/** Successful public operation result. */
export interface ProductPipelineSuccess<T> {
  readonly ok: true
  readonly value: T
}

/** Rejected public operation result with a stable business failure. */
export interface ProductPipelineRejected<E extends ProductPipelineFailure> {
  readonly ok: false
  readonly error: E
}

/** Result returned by the `start` Remote operation. */
export type ProductPipelineStartResult =
  | ProductPipelineSuccess<ProductPipelineStartValue>
  | ProductPipelineRejected<ProductPipelineSessionNotFound | ProductPipelineInvalidRequest | ProductPipelineAdmissionUnknown>

/** Result returned by the `cancel` Remote operation. */
export type ProductPipelineCancelResult =
  | ProductPipelineSuccess<ProductPipelineCancelValue>
  | ProductPipelineRejected<ProductPipelineSessionNotFound>

/** Request for navigation metadata or one business folder's product codes. */
export interface ProductPipelineListCandidatesRequest {
  /** Explicit picker refresh bypasses the short-lived output directory listing. */
  readonly refresh?: boolean
  /** Configured brand/business folder to scan; omitted returns navigation metadata when folders are configured. */
  readonly browseFolder?: string
  /** Optional case-insensitive substring search. */
  readonly query?: string
  /** Page size for an indexed public catalog; the Host default is 80. */
  readonly limit?: number
  /** Opaque catalog cursor returned by the previous page. */
  readonly cursor?: string
}

/** One product folder that contains `原图/` under `sourceRoot`. */
export interface ProductPipelineCandidate {
  /** Path relative to the configured `sourceRoot`. */
  readonly relativePath: string
  /** True when `detailRoot/<relativePath>` already exists as a directory. */
  readonly hasPublishedOutput: boolean
}

/** Successful candidate listing. */
export interface ProductPipelineListCandidatesValue {
  /** Configured brand/business folders, in picker order, relative to `sourceRoot`. */
  readonly browseFolders: readonly string[]
  /**
   * Last path segment of each configured `browseRoots` entry, in config order.
   * Omitted when none are configured. Absolute paths stay on the Host.
   */
  readonly browseRootLabels?: readonly string[]
  /** Sorted relative product folders. */
  readonly candidates: readonly ProductPipelineCandidate[]
  /** Total rows matching an indexed public query. */
  readonly total?: number
  /** Version of the public directory snapshot used by this page. */
  readonly indexVersion?: string
  /** Cursor for the next indexed page. */
  readonly nextCursor?: string
}

/** Result returned by the `listCandidates` Remote operation. */
export type ProductPipelineListCandidatesResult =
  | ProductPipelineSuccess<ProductPipelineListCandidatesValue>
  | ProductPipelineRejected<ProductPipelineInvalidRequest | ProductPipelineRootUnavailable>

/** One immediate child of a configured absolute browse root. */
export interface ProductPipelineBrowseEntry {
  /** Child file or directory name, one path segment. */
  readonly name: string
  /** `directory` can be opened; `file` is a leaf of this listing. */
  readonly kind: 'directory' | 'file'
  /**
   * True when this product's mapped publish folder already exists.
   * Present only on a directory listed directly under `【商品套图-原图-运营】`.
   */
  readonly hasPublishedOutput?: boolean
}

/** Request for one directory level under a configured absolute browse root. */
export interface ProductPipelineListBrowseRootRequest {
  /** Last path segment of one configured `browseRoots` entry. */
  readonly label: string
  /** `/`-separated path below that root. Empty lists the root itself. */
  readonly relativePath: string
}

/** Immediate children of one browse-root directory. */
export interface ProductPipelineListBrowseRootValue {
  /** Recheck the current grant with the Host before reusing this listing. */
  readonly revalidate?: boolean
  /** Directories first, then files, each ordered by name. */
  readonly entries: readonly ProductPipelineBrowseEntry[]
}

/** Result returned by the `listBrowseRoot` Remote operation. */
export type ProductPipelineListBrowseRootResult =
  | ProductPipelineSuccess<ProductPipelineListBrowseRootValue>
  | ProductPipelineRejected<ProductPipelineInvalidRequest | ProductPipelineRootUnavailable>

/** Empty request for the `capabilities` Remote operation. */
export interface ProductPipelineCapabilitiesRequest {}

/** Browser upload of originals, offered when the Host cannot share a source drive. */
export interface ProductPipelineUploadCapability {
  /** Configured browse folder that receives uploaded product codes. */
  readonly folder: string
  /** Document-relative route taking one original per POST. */
  readonly route: string
  /** Per-file ceiling in bytes. */
  readonly maxFileBytes: number
  /** Originals accepted for one product code. */
  readonly maxFiles: number
}

/** Delivery features the panel offers for this Host. */
export interface ProductPipelineCapabilities {
  /** Deployment-resolved default renderer for newly admitted main jobs. */
  readonly mainBackend: ProductMainBackend
  /** Model used by new cloud main jobs, displayed before submission. */
  readonly cloudMainModel: string
  /** Upload controls, or null when originals come from the configured source drive. */
  readonly upload: ProductPipelineUploadCapability | null
  /** Document-relative route answering `?relativePath=` with the published set as a ZIP. */
  readonly downloadRoute: string
  /** Document-relative route for the product's source-image list, thumbnails and originals when configured. */
  readonly originalPreviewRoute?: string
}

/** One finished or abandoned upload batch. */
export interface ProductPipelineUploadBatchRequest {
  /** Product code folder under the upload folder. */
  readonly code: string
  /** Browser-chosen UUID shared by every file of the batch. */
  readonly uploadId: string
}

/** A committed batch, ready to select in the picker. */
export interface ProductPipelineCommitUploadValue {
  /** Path relative to `sourceRoot`, as listed by `listCandidates`. */
  readonly relativePath: string
  /** Originals now in `原图/`. */
  readonly files: number
}

/** Result returned by the `commitUpload` Remote operation. */
export type ProductPipelineCommitUploadResult =
  | ProductPipelineSuccess<ProductPipelineCommitUploadValue>
  | ProductPipelineRejected<ProductPipelineInvalidRequest>

/** Data emitted when one product-set job begins. */
export interface ProductPipelineJobStartEventData {
  readonly colors?: ProductColors
  /** Parameter snapshot supplied at admission; absent in historical events. */
  readonly parameters?: ProductParameters
  /** Operator selection; absent in historical events. */
  readonly range?: ProductPipelineRange
  /** Stable identity of the background run. */
  readonly jobId: ProductPipelineJobId
  /** Product folder path relative to `sourceRoot`. */
  readonly relativePath: string
  /** Template bundle selected for this run. */
  readonly workflowId: string
}

/** Final state recorded for one product-set job. */
export type ProductPipelineJobStatus = 'succeeded' | 'failed' | 'cancelled'

/** Data emitted when one product-set job settles. */
export interface ProductPipelineJobEndEventData extends ProductPipelineJobStartEventData {
  /** Terminal job state. */
  readonly status: ProductPipelineJobStatus
  /** Detail-tree root written by the run when at least one branch published. */
  readonly publishedRoot?: string
  /** Count of paid model slots that failed after the pipeline settled. */
  readonly failedSlotCount: number
  /** Failure message when the run did not finish successfully. */
  readonly error?: string
}

/** One recorded vendor input, committed before classification or generation. */
export interface ProductPipelineCloudInputEventData {
  readonly jobId: ProductPipelineJobId
  readonly stem: string
  readonly sourceHash: string
  readonly referenceImage: ImageAttachmentRef
  readonly structureHash?: string
  readonly colorReference?: ImageAttachmentRef
  readonly colorHash?: string
  readonly kind: 'classification' | 'generation'
  readonly model: string
  readonly prompt: string
}

/** Exact classified cloud plan before new vendor submissions. */
export interface ProductPipelineMainPlanEventData {
  readonly jobId: ProductPipelineJobId
  readonly eligible: number
  readonly pending: number
  readonly model: string
  readonly sourceStems: readonly string[]
}

/** Exact original references and instruction sent to the visual SKU classifier. */
export interface ProductPipelineSkuInputEventData extends SkuVariantModelInput {
  readonly jobId: ProductPipelineJobId
}

/** Stable main-image failure identity for reporting and retry selection. */
export type ProductPipelineMainFailureCode = 'source-changed' | 'selection-required' | 'detail-source'
  | 'submission-outcome-unknown' | 'generation-failed' | 'checkpoint-invalid'

/** One unfinished original and whether a fresh submission is known to be safe. */
export interface ProductPipelineMainFailure {
  readonly stem: string
  readonly name: string
  /** Submitted generation attempts; null when historical or local execution did not record the count. */
  readonly attempts: number | null
  readonly reasonCode: ProductPipelineMainFailureCode
  readonly reason: string
  readonly retryable: boolean
}

/** Main-image completion counts and source-specific failures. */
export interface ProductPipelineMainOutcome {
  readonly planned: number
  readonly completed: number
  readonly failed: readonly ProductPipelineMainFailure[]
}

/** One logo-removal image as the conversation card lists it. */
export interface LogoRemovalPublicationItem {
  readonly id: string
  readonly name: string
  readonly verdict: 'has-logo' | 'needs-confirm' | 'no-logo' | 'ignored'
  readonly status: 'pending' | 'queued' | 'processing' | 'done' | 'failed' | 'skipped'
  readonly ignored: boolean
  readonly error?: string
}

/**
 * Conversation snapshot of one logo-removal batch.
 * It is not a model input. `needs-confirm` items are not repaired by auto-submit.
 */
export interface LogoRemovalPublication {
  readonly id: string
  readonly phase: 'draft' | 'running' | 'done'
  /** Batch export directory under `logoOutputDir`, or the batch store when export is not configured. */
  readonly outputDir: string
  readonly processCount: number
  readonly estimateMinutes: number
  readonly completedCount: number
  readonly totalCount: number
  readonly remainingMinutes: number
  readonly concurrency: number
  readonly secondsPerImage: number
  readonly items: readonly LogoRemovalPublicationItem[]
}

/** Independent branch settlement without changing historical job-end interpretation. */
export interface ProductPipelineJobSettledEventData {
  readonly hasColors?: boolean | undefined
  readonly jobId: ProductPipelineJobId
  readonly relativePath: string
  readonly overall: 'succeeded' | 'partial-success' | 'failed' | 'cancelled'
  readonly mainBackend: ProductMainBackend
  readonly branches: readonly {
    readonly branch: 'main' | 'sku' | 'images'
    readonly status: 'succeeded' | 'failed' | 'not-selected'
    readonly failedSources: readonly string[]
  }[]
  readonly publishedFiles: readonly string[]
  readonly error: string | null
  /** Absent in historical settlements; absence never authorizes another generation. */
  readonly main?: ProductPipelineMainOutcome | undefined
}

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** Opens one product-set background job. @param data - job identity and request echo. */
    'productPipeline/job-start': ProductPipelineJobStartEventData
    /** Closes one product-set background job. @param data - request echo and terminal summary. */
    'productPipeline/job-end': ProductPipelineJobEndEventData
    /** Records actual model inputs. @param data - source attachment and complete prompt. */
    'productPipeline/cloud-input': ProductPipelineCloudInputEventData
    /** Records cloud count and model admission. @param data - new and recoverable source slots. */
    'productPipeline/main-plan': ProductPipelineMainPlanEventData
    /** Records visual SKU grouping inputs before the request. @param data - original references and complete instruction. */
    'productPipeline/sku-input': ProductPipelineSkuInputEventData
    /** Records independent deliverable outcomes. @param data - branch states and published files. */
    'productPipeline/job-settled': ProductPipelineJobSettledEventData
    /**
     * Records one composer logo-removal batch. Not model-visible.
     * @param data - verdicts, item status, and the host output directory.
     */
    'productPipeline/logo-removal': LogoRemovalPublication
  }
}

/** Colour references bind the source inventory to individual photos or historical colour groups. */
export interface ProductColors {
  readonly version: string
  readonly primary?: string | undefined
  readonly overrides: readonly { readonly target: string; readonly color: string }[]
}

/** Operator choices prepared on demand for a single product. */
export interface ProductColorOptions {
  readonly version: string
  readonly colors: readonly { readonly id: string; readonly name: string; readonly thumbnail: string }[]
  readonly frames: readonly { readonly stem: string; readonly angle: string; readonly thumbnail: string }[]
  readonly pages: readonly { readonly id: string; readonly index: number; readonly multi: boolean }[]
}

/** The template is omitted when selecting colours for standalone main or SKU images. */
export interface ProductColorQuery {
  readonly relativePath: string
  readonly workflowId?: string
}
