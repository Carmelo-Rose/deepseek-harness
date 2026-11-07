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
/** Operator-confirmed product membership before ZIP expansion. */
export interface ComplianceMaterialGroup {
  readonly name: string
  readonly paths: readonly string[]
  readonly text?: string | undefined
}
/** Files selected together from one browser folder, independently of product assignments. */
export interface ComplianceFolderOrigin {
  readonly name: string
  readonly paths: readonly string[]
}
/** One submitted material occurrence in the admitted user message. */
export interface ComplianceSubmittedMaterial {
  readonly contentIndex: number
  readonly attachmentId: AttachmentId
  readonly relativePath: string
}
/** Original folder selection retained with its admitted message attachments. */
export interface ComplianceSubmittedFolder {
  readonly name: string
  readonly bytes: number
  readonly materials: readonly ComplianceSubmittedMaterial[]
}
/** User input submitted through direct product inspection with its original folders. */
export interface ComplianceSubmissionSource {
  readonly kind: 'user'
  readonly toolFeature: 'product-compliance'
  readonly folders: readonly ComplianceSubmittedFolder[]
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /** Original folder membership accompanying direct inspection input. */
    'product-compliance-submission': ComplianceSubmissionSource
  }
}
/** A source selected for one batch. Host absolute paths are never accepted. */
export type ComplianceSource =
  | { readonly kind: 'links'; readonly urls: readonly string[] }
  | { readonly kind: 'report'; readonly reportId: ComplianceReportId }
  | { readonly kind: 'materials'; readonly files: readonly ComplianceUpload[]; readonly text?: string | undefined; readonly name?: string | undefined; readonly grouping: ComplianceGrouping; readonly groups?: readonly ComplianceMaterialGroup[] | undefined }
  | { readonly kind: 'session'; readonly attachmentIds: readonly AttachmentId[]; readonly text?: string | undefined; readonly name?: string | undefined; readonly grouping: ComplianceGrouping }
  | { readonly kind: 'drive'; readonly rootId: string; readonly relativePath: string; readonly grouping: ComplianceGrouping }
/** Start one inspection using the receiving Agent's Session. */
export interface ComplianceStartRequest {
  readonly source: ComplianceSource
  /** Original browser-folder membership, recorded separately from product grouping. */
  readonly folderOrigins?: readonly ComplianceFolderOrigin[] | undefined
  readonly partOverrides?: readonly { readonly relativePath: string; readonly part: CompliancePart }[] | undefined
  /** Original composer text to record with admitted attachments without a chat turn; omission records no extra message. */
  readonly userText?: string | undefined
}
/** Read, cancel, or continue a report owned by the receiving Session. */
export interface ComplianceReportRequest { readonly reportId: ComplianceReportId }
/** Continue eligible unfinished inspection for one product or the whole report. */
export interface ComplianceResumeRequest extends ComplianceReportRequest { readonly productId?: ComplianceProductId | undefined }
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
export interface ComplianceBox {
  /** Left edge. */
  readonly x: number
  /** Top edge. */
  readonly y: number
  /** Width. */
  readonly width: number
  /** Height. */
  readonly height: number
}
/** Recognition evidence admitted separately from shop and platform content. */
export interface ComplianceRecognition {
  readonly key: string
  readonly assetId: ComplianceAssetId
  readonly text: string
  readonly observations: readonly {
    readonly kind: 'brand' | 'logo' | 'person' | 'layout' | 'text' | 'other'
    readonly scope: 'product' | 'shop' | 'platform' | 'uncertain'
    readonly description: string
    readonly box?: ComplianceBox | undefined
  }[]
  readonly uncertain: boolean
}
/** One traceable business-rule observation. */
export interface ComplianceFinding {
  readonly id: string
  /** Affected business rule; new unchecked results reserve source-coverage for material or whole-assessment failures. */
  readonly ruleId: string
  readonly status: ComplianceFindingStatus
  readonly summary: string
  readonly suggestion: string
  readonly evidence: {
    readonly assetId?: ComplianceAssetId | undefined
    readonly quote: string
    readonly location: string
    readonly box?: ComplianceBox | undefined
    /** Other source locations for the same observation or a comparison. */
    readonly related?: readonly { readonly assetId: ComplianceAssetId; readonly quote: string; readonly location: string }[] | undefined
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
  /** Digest of the reference rows used in this inspection; absent if the workbook was unavailable. */
  readonly masterVersion?: string | undefined
  /** Workbook row explicitly selected by the operator for this product. */
  readonly masterSelectedRow?: number | undefined
  /** Reference values actually used, retained for review even when the source workbook changes. */
  readonly masterRecord?: {
    readonly sheet: string
    readonly row: number
    readonly code: string
    readonly name: string
    readonly composition: string
    readonly size: string
    /** Unit used for bare workbook dimensions; absent in reports that did not retain this setting. */
    readonly sizeDefaultUnit?: 'mm' | 'cm' | 'm' | undefined
    readonly approval: 'checked' | 'unchecked' | 'unknown'
  } | undefined
  readonly error?: string | undefined
  /** Successful image recognition retained for safe partial retries; absent in earlier reports. */
  readonly recognition?: readonly ComplianceRecognition[] | undefined
  /** Whether another model attempt can recover missing inspection; absent means legacy progress is unknown. */
  readonly retryable?: boolean | undefined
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
  /** Conservative minimum of unchecked findings, unavailable assets or incomplete sections; absent in earlier publications. */
  readonly unchecked?: number
  /** Whether the product has work eligible for a targeted continuation. */
  readonly retryable?: boolean
  /** Operator-facing collection or inspection failure. */
  readonly reason?: string
  /** First few changes, then confirmations, so the card can name problems; absent in earlier publications. */
  readonly highlights?: readonly CompliancePublishedFinding[]
}
/** One named problem on the card; the evidence stays in the report. */
export interface CompliancePublishedFinding {
  readonly findingId: string
  readonly ruleId: string
  readonly kind: 'fix' | 'confirm'
  readonly summary: string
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
  /** Sum of per-product conservative unchecked minimums; absent in earlier publications. */
  readonly unchecked?: number
  /** Products that could not be inspected. */
  readonly failedProducts?: number
  /** Operator-facing cause of the first failure. */
  readonly reason?: string
  /** Per-product conclusions; absent in previously recorded publications. */
  readonly items?: readonly CompliancePublishedItem[]
}
/** One configured WeCom member as shown before a send. `userId` is empty until operations fills the address-book id. */
export interface ComplianceWecomRecipientView {
  /** Address-book UserID. Empty when the member has not been identified yet. */
  readonly userId: string
  /** Human-readable label. This is never sent as `touser`. */
  readonly label: string
  /** Whether `userId` is present and is not the display name. */
  readonly ready: boolean
  /** When this report was last sent to this UserID. */
  readonly sentAt?: number
}
/** One configured dsh account that may receive this report. */
export interface ComplianceShareRecipientView {
  /** Logged-in account id. Callers never supply their own identity. */
  readonly accountId: string
  /** Human-readable label stored beside the account id. */
  readonly label: string
  /** Whether this report is already shared with the account. */
  readonly shared: boolean
}
/** Recipients available for one owned report. Secrets are not included. */
export interface ComplianceForwardOptions {
  /** Whether both WeCom credential environment variables are non-empty. Demo mode is ready without them. */
  readonly wecomReady: boolean
  /**
   * True only while the deployment demo switch is on.
   * Absent on a live deployment. Demo mode lists only the configured demo members and does not call WeCom.
   */
  readonly wecomDemo?: boolean
  /**
   * Set only after a live department read failed. Absent when credentials are missing, demo mode is on,
   * or the member list was read. The dialog shows one localized line and does not send.
   */
  readonly wecomBlock?: 'forbidden' | 'untrusted-ip' | 'network' | 'unavailable'
  readonly wecom: readonly ComplianceWecomRecipientView[]
  readonly share: readonly ComplianceShareRecipientView[]
  /**
   * True when this Host was launched with `DSH_GATEWAY_USER`.
   * The workbench list then comes from the gateway directory. The share token is not included.
   */
  readonly gateway?: true
  /** Gateway login for this Host, including the operator. Absent outside a gateway launch. */
  readonly gatewayUser?: string
}
/** Send one owned report to one configured WeCom UserID. */
export interface ComplianceWecomForwardRequest extends ComplianceReportRequest {
  /** Address-book UserID selected from the configured list. */
  readonly userId: string
  /** Set after the operator confirms a repeat send of the same report to the same UserID. */
  readonly confirmRepeat?: boolean
}
/** Acknowledgement that WeCom accepted the overview image, the KPI text, and the Excel file, or that demo mode only simulated that send. */
export interface ComplianceWecomForwardResult {
  readonly sent: true
  readonly userId: string
  /** Present only when the server simulated the send and did not call WeCom. */
  readonly demo?: true
}
/** Grant this report to one configured dsh account, or ask the gateway to copy it to the named logins. */
export type ComplianceShareRequest = ComplianceReportRequest & (
  | { readonly accountId: string }
  | { readonly recipients: readonly string[] }
)
/**
 * Failure reason returned by the gateway for one login.
 * Unknown values are stored as `internal` and are not the gateway's original text.
 */
export type ShareFailureReason =
  | 'unknown_user' | 'self' | 'recipient_unavailable' | 'rejected' | 'too_large' | 'incomplete' | 'internal'
/** One gateway login after a workbench send. Gateway error text is not included. */
export interface ComplianceSharePersonResult {
  readonly name: string
  readonly ok: boolean
  /** Present when `ok` is false. Absent when the login received the report. */
  readonly reason?: ShareFailureReason
}
/** A report the signed-in account may open. */
export interface ComplianceSharedListing {
  readonly reportId: ComplianceReportId
  readonly ownerSessionId: SessionId
  readonly updatedAt: number
  readonly fix: number
  readonly confirm: number
  readonly unchecked: number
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
    /**
     * Report forward failed. `wecomCode` and `wecomError` are present only when WeCom returned them.
     * Credential values are never included.
     */
    'product-compliance/forward': {
      readonly reason: 'not-configured' | 'missing-userid' | 'display-name' | 'unknown-recipient' | 'already-sent'
        | 'rate-limited' | 'wecom-rejected' | 'in-progress' | 'not-shared' | 'sign-in-required' | 'unknown-account'
        | 'gateway-rejected' | 'gateway-too-large'
      readonly wecomCode?: number
      readonly wecomError?: string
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
