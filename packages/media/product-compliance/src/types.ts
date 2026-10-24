/** Public, browser-safe product inspection requests and durable results. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AttachmentId, FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import type { FileUploadReceiptId } from '@deepseek-ai/dsh-client-file-upload/types'

/** Opaque inspection report identity. */
export type ComplianceReportId = Branded<'ComplianceReportId'>
/** Opaque product identity within one report. */
export type ComplianceProductId = Branded<'ComplianceProductId'>
/** Opaque evidence asset identity. */
export type ComplianceAssetId = Branded<'ComplianceAssetId'>
/** Temporary authority for interactive browser control. */
export type ComplianceControlId = Branded<'ComplianceControlId'>
/** Product section confirmed by the operator or the collector. */
export type CompliancePart = 'title' | 'main' | 'sku' | 'detail' | 'unclassified'
/** How a selected material directory maps to products. */
export type ComplianceGrouping = 'single' | 'subfolders'
/** One browser upload, resolved only in its receiving Agent scope. */
export interface ComplianceUpload {
  readonly receiptId: FileUploadReceiptId
  readonly relativePath: string
  readonly part?: CompliancePart | undefined
}
/** A source selected for one batch. Host absolute paths are never accepted. */
export type ComplianceSource =
  | { readonly kind: 'links'; readonly urls: readonly string[] }
  | { readonly kind: 'materials'; readonly files: readonly ComplianceUpload[]; readonly text?: string | undefined; readonly name?: string | undefined; readonly grouping: ComplianceGrouping }
  | { readonly kind: 'session'; readonly attachmentIds: readonly AttachmentId[]; readonly text?: string | undefined; readonly name?: string | undefined; readonly grouping: ComplianceGrouping }
  | { readonly kind: 'drive'; readonly rootId: string; readonly relativePath: string; readonly grouping: ComplianceGrouping }
/** Start one inspection using the receiving Agent's Session. */
export interface ComplianceStartRequest {
  readonly source: ComplianceSource
  readonly partOverrides?: readonly { readonly relativePath: string; readonly part: CompliancePart }[] | undefined
  /** Original composer text to record with admitted attachments without a chat turn; omission records no extra message. */
  readonly userText?: string | undefined
}
/** Read, cancel, or continue a report owned by the receiving Session. */
export interface ComplianceReportRequest { readonly reportId: ComplianceReportId }
/** Narrow an existing report without submitting another model call. */
export interface ComplianceQueryRequest extends ComplianceReportRequest {
  readonly productId?: ComplianceProductId | undefined
  readonly ruleId?: string | undefined
}
/** A resolved immutable file before archive expansion and grouping. */
export interface ComplianceMaterialFile {
  readonly relativePath: string
  readonly file?: FileAttachmentRef | undefined
  readonly part?: CompliancePart | undefined
  readonly unavailableReason?: string | undefined
}
/** Text and its source address; sheet cells retain their sheet and coordinate. */
export interface ComplianceText { readonly text: string; readonly location: string }
/** Immutable evidence preserved independently of the source drive or website. */
export interface ComplianceAsset {
  readonly id: ComplianceAssetId
  readonly relativePath: string
  readonly part: CompliancePart
  readonly kind: 'image' | 'text' | 'unsupported'
  readonly file?: FileAttachmentRef | undefined
  readonly mediaType?: string | undefined
  readonly sourceUrl?: string | undefined
  readonly texts?: readonly ComplianceText[] | undefined
  readonly width?: number | undefined
  readonly height?: number | undefined
  readonly unavailableReason?: string | undefined
}
/** Finding classification; uncertainty never means a completed clean check. */
export type ComplianceFindingStatus = 'issue' | 'suspected' | 'needs-evidence' | 'unchecked'
/** Coordinates on the orientation-corrected original image, in pixels. */
export interface ComplianceBox { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
/** One traceable business-rule observation. */
export interface ComplianceFinding {
  readonly id: string
  readonly ruleId: string
  readonly status: ComplianceFindingStatus
  readonly summary: string
  readonly suggestion: string
  readonly evidence: {
    readonly assetId?: ComplianceAssetId | undefined
    readonly quote: string
    readonly location: string
    readonly box?: ComplianceBox | undefined
  }
}
/** What was actually obtained for one required product section. */
export interface ComplianceCoverage {
  readonly part: Exclude<CompliancePart, 'unclassified'>
  readonly status: 'complete' | 'partial' | 'missing'
  readonly reason?: string | undefined
}
/** One product and its retained partial progress. */
export interface ComplianceProduct {
  readonly id: ComplianceProductId
  readonly name: string
  readonly sourceUrl?: string | undefined
  readonly state: 'queued' | 'running' | 'awaiting-user' | 'completed' | 'failed' | 'cancelled'
  readonly assets: readonly ComplianceAsset[]
  readonly coverage: readonly ComplianceCoverage[]
  readonly findings: readonly ComplianceFinding[]
  readonly error?: string | undefined
}
/** Versioned durable report; all reads require matching Session ownership. */
export interface ComplianceReport {
  readonly version: 1
  readonly id: ComplianceReportId
  readonly owner: SessionId
  readonly createdAt: number
  readonly updatedAt: number
  readonly rulesVersion: string
  readonly model: string
  readonly state: 'running' | 'awaiting-user' | 'completed' | 'cancelled' | 'interrupted' | 'failed'
  readonly products: readonly ComplianceProduct[]
  readonly error?: string | undefined
}
/** A bounded intake or model limit exposed by deployment configuration. */
export interface ComplianceLimits {
  /** Maximum products admitted by one batch. */
  readonly maxProducts: number
  /** Maximum files after archive expansion. */
  readonly maxFiles: number
  /** Maximum encoded bytes read for one material file. */
  readonly maxFileBytes: number
  /** Maximum admitted material bytes across the batch. */
  readonly maxTotalBytes: number
  /** Maximum expanded bytes declared and produced by one ZIP or XLSX. */
  readonly maxArchiveBytes: number
  /** Maximum retained text characters and contextual model input. */
  readonly maxTextCharacters: number
  /** Maximum decoded pixels admitted from one original image. */
  readonly maxImagePixels: number
  /** Maximum original-pixel width of one recognition tile. */
  readonly tileWidth: number
  /** Maximum original-pixel height of one recognition tile. */
  readonly tileHeight: number
  /** Shared original pixels between adjacent recognition tiles. */
  readonly tileOverlap: number
}
/** Source roots and limits available to this Host; paths remain private. */
export interface ComplianceCapabilities {
  readonly roots: readonly { readonly id: string; readonly label: string; readonly available: boolean }[]
  readonly limits: ComplianceLimits
  readonly rulesVersion: string
}
/** Browse one configured source root. */
export interface ComplianceBrowseRequest { readonly rootId: string; readonly relativePath: string }
/** Read-only folder contents. */
export interface ComplianceDirectory {
  readonly relativePath: string
  readonly entries: readonly { readonly name: string; readonly relativePath: string; readonly directory: boolean }[]
}
/** Stable acknowledgement of admitted background work. */
export interface ComplianceStarted { readonly reportId: ComplianceReportId; readonly jobId: string }
/** Nonpersistent keyboard and pointer actions for the login page. */
export type ComplianceBrowserAction =
  | { readonly kind: 'move' | 'down' | 'up'; readonly x: number; readonly y: number }
  | { readonly kind: 'wheel'; readonly deltaX: number; readonly deltaY: number }
  | { readonly kind: 'key'; readonly key: string }
  | { readonly kind: 'text'; readonly text: string }
/** Interactive requests contain a short-lived lease, never credentials in URLs. */
export interface ComplianceControlRequest extends ComplianceReportRequest { readonly controlId: ComplianceControlId }
/** One ephemeral browser frame; callers must not persist or log it. */
export interface ComplianceBrowserFrame {
  readonly data: Uint8Array
  readonly width: number
  readonly height: number
  readonly hostname: string
}
/** One product's visible conclusion, without its retained evidence. */
export interface CompliancePublishedItem {
  readonly productId: ComplianceProductId
  readonly name: string
  readonly state: ComplianceProduct['state']
  readonly issues: number
  /** Uncertain findings, excluding empty internal-record placeholders. */
  readonly confirm: number
  /** Operator-facing collection or inspection failure. */
  readonly reason?: string
}
/** Published summary retained in the conversation without the full evidence payload. */
export interface CompliancePublished {
  readonly reportId: ComplianceReportId
  readonly state: ComplianceReport['state']
  readonly products: number
  readonly findings: number
  /** Findings that must be changed. */
  readonly issues?: number
  /** Findings an operator must confirm, excluding the fixed internal-record placeholders. */
  readonly confirm?: number
  /** Products that could not be inspected. */
  readonly failedProducts?: number
  /** Operator-facing cause of the first failure. */
  readonly reason?: string
  /** Per-product conclusions; absent in previously recorded publications. */
  readonly items?: readonly CompliancePublishedItem[]
}
/** Taobao browser readiness shown before a batch starts. */
export type ComplianceAccount =
  | { readonly state: 'logged-in'; readonly nick?: string }
  | { readonly state: 'logged-out' | 'busy' }
  | { readonly state: 'unavailable'; readonly reason: 'not-configured' | 'not-running' }

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Link input rejected before report or browser work starts. */
    'product-compliance/invalid-link': Record<string, never>
    /** Actionable setup and source failures; clients localize the stable reason. */
    'product-compliance/unavailable': {
      readonly reason: 'model-configuration' | 'browser-configuration' | 'source-unavailable' | 'browser-busy' | 'report-configuration'
    }
  }
}

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * Replayable inspection summary; full evidence is read through the owning report service.
     * @param data - committed report identity, state, and summary counts.
     */
    'productCompliance/report-published': CompliancePublished
  }
}
