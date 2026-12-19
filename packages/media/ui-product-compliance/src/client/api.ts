/** Plain callbacks passed to the UI, with no framework service objects. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  ComplianceAccount, ComplianceAssetId, ComplianceBrowserAction, ComplianceBrowserFrame,
  ComplianceCapabilities, ComplianceControlRequest, ComplianceControlId, ComplianceProductId,
  CompliancePublished, ComplianceQueryRequest, ComplianceReport, ComplianceReportId, ComplianceReportRequest,
  ComplianceStartRequest, ComplianceStarted, ComplianceUpload, ComplianceResumeRequest,
  ComplianceForwardOptions, ComplianceSharePersonResult, ComplianceSharedListing,
  ComplianceWecomForwardRequest, ComplianceWecomForwardResult,
} from '@deepseek-ai/dsh-product-compliance/types'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightResourceParamsMap {
    /** Product, and optionally its finding, selected when opening an inspection report from its conversation card. */
    'product-compliance': { readonly product?: ComplianceProductId; readonly finding?: string }
  }
}

/** Displayable failure whose message comes only from this plugin's locale dictionary. */
export class ComplianceActionError extends /* plain-error: package-local error class; no coded public contract. */ Error {}

/** Forward failure that keeps the stable reason for a confirmation prompt. */
export class ComplianceForwardError extends ComplianceActionError {
  /** Stable forward failure identity. */
  readonly reason: string

  /**
   * @param message - localized text.
   * @param reason - stable forward failure identity.
   */
  constructor(message: string, reason: string) {
    super(message)
    this.name = 'ComplianceForwardError'
    this.reason = reason
  }
}

/** One workbook row offered for a product in its owning session. */
export interface ComplianceMasterChoice { readonly row: number; readonly code: string; readonly name: string }
/** Workbook version and rows used for a single explicit choice. */
export interface ComplianceMasterChoices { readonly version: string; readonly rows: readonly ComplianceMasterChoice[] }

/** Session-authorized operations consumed by direct submission and report views. */
export interface ComplianceApi {
  readonly capabilities: (sessionId: SessionId, signal?: AbortSignal) => Promise<ComplianceCapabilities>
  readonly start: (sessionId: SessionId, request: ComplianceStartRequest, signal?: AbortSignal) => Promise<ComplianceStarted>
  readonly report: (sessionId: SessionId, request: ComplianceQueryRequest, signal?: AbortSignal) => Promise<ComplianceReport>
  readonly refreshReport: (sessionId: SessionId, reportId: ComplianceReportId) => void
  readonly masterChoices: (sessionId: SessionId, request: { reportId: ComplianceReportId; productId: ComplianceProductId },
    signal?: AbortSignal) => Promise<ComplianceMasterChoices>
  readonly selectMaster: (sessionId: SessionId, request: {
    reportId: ComplianceReportId
    productId: ComplianceProductId
    row: number
    version: string
  }, signal?: AbortSignal) => Promise<void>
  readonly list: (sessionId: SessionId, signal?: AbortSignal) => Promise<readonly CompliancePublished[]>
  readonly cancel: (sessionId: SessionId, request: ComplianceReportRequest, signal?: AbortSignal) => Promise<{ cancelled: boolean }>
  readonly resume: (sessionId: SessionId, request: ComplianceResumeRequest, signal?: AbortSignal) => Promise<ComplianceStarted>
  readonly exportReport: (
    sessionId: SessionId, request: ComplianceReportRequest, signal?: AbortSignal,
  ) => Promise<{ data: Uint8Array; name: string }>
  readonly forwardOptions: (
    sessionId: SessionId, request: ComplianceReportRequest, signal?: AbortSignal,
  ) => Promise<ComplianceForwardOptions>
  readonly forwardWecom: (
    sessionId: SessionId, request: ComplianceWecomForwardRequest, signal?: AbortSignal,
  ) => Promise<ComplianceWecomForwardResult>
  readonly shareReport: (
    sessionId: SessionId,
    request: { reportId: ComplianceReportId; accountId: string } | { reportId: ComplianceReportId; recipients: readonly string[] },
    signal?: AbortSignal,
  ) => Promise<{ shared: true; results?: readonly ComplianceSharePersonResult[] }>
  readonly sharedReports: (sessionId: SessionId, signal?: AbortSignal) => Promise<readonly ComplianceSharedListing[]>
  readonly sharedReport: (sessionId: SessionId, request: ComplianceReportRequest, signal?: AbortSignal) => Promise<ComplianceReport>
  readonly asset: (
    sessionId: SessionId, request: { reportId: ComplianceReportId; assetId: ComplianceAssetId }, signal?: AbortSignal,
  ) => Promise<{ data: Uint8Array; mediaType: string; name: string }>
  readonly takeControl: (
    sessionId: SessionId, request: ComplianceReportRequest, signal?: AbortSignal,
  ) => Promise<{ controlId: ComplianceControlId }>
  readonly browserFrame: (sessionId: SessionId, request: ComplianceControlRequest, signal?: AbortSignal) => Promise<ComplianceBrowserFrame>
  readonly browserInput: (
    sessionId: SessionId, request: ComplianceControlRequest & { action: ComplianceBrowserAction }, signal?: AbortSignal,
  ) => Promise<{ ok: true }>
  readonly releaseControl: (sessionId: SessionId, request: ComplianceControlRequest, signal?: AbortSignal) => Promise<{ ok: true }>
  readonly logout: (sessionId: SessionId, signal?: AbortSignal) => Promise<{ ok: true }>
  readonly account: (sessionId: SessionId, signal?: AbortSignal) => Promise<ComplianceAccount>
  readonly loginOpen: (sessionId: SessionId) => Promise<{ controlId: ComplianceControlId }>
  readonly loginFrame: (sessionId: SessionId, controlId: ComplianceControlId, signal?: AbortSignal) => Promise<ComplianceBrowserFrame>
  readonly loginInput: (
    sessionId: SessionId, controlId: ComplianceControlId, action: ComplianceBrowserAction, signal?: AbortSignal,
  ) => Promise<{ ok: true }>
  readonly loginClose: (sessionId: SessionId, controlId: ComplianceControlId) => Promise<ComplianceAccount>
  readonly upload: (sessionId: SessionId, file: File, relativePath: string, signal: AbortSignal) => Promise<ComplianceUpload>
}

/** Parsed, owned coordinates of a report navigation address. */
export interface ReportCoordinates {
  readonly sessionId: SessionId
  readonly reportId: ComplianceReportId
  /** True when the address is a login-required share rather than the owning Session. */
  readonly shared?: boolean
}

/**
 * Construct the report's shareable in-app resource address.
 * @param sessionId - owning Session.
 * @param reportId - report identity.
 * @returns a resource address with escaped path components.
 */
export function reportAddress(sessionId: SessionId, reportId: ComplianceReportId): string {
  return `dsh-resource://product-compliance/${encodeURIComponent(sessionId)}/${encodeURIComponent(reportId)}`
}

/**
 * Address a report opened through a login-required share.
 * The address carries no access token. The Host still checks the signed-in account.
 * @param sessionId - Session the signed-in recipient is using.
 * @param reportId - report identity.
 * @returns a resource address on the same report protocol.
 */
export function shareAddress(sessionId: SessionId, reportId: ComplianceReportId): string {
  return `${reportAddress(sessionId, reportId)}?share=1`
}

/**
 * Decode report addresses without accepting an arbitrary remote endpoint.
 * @param address - sidebar or resource address.
 * @returns coordinates when it identifies this report type.
 */
export function parseReportAddress(address: string): ReportCoordinates | undefined {
  try {
    const url = new URL(address)
    if (url.protocol !== 'dsh-resource:' || url.hostname !== 'product-compliance') return undefined
    const parts = url.pathname.split('/').filter(Boolean).map(value => decodeURIComponent(value))
    const sessionId = parts[0]
    const reportId = parts[1]
    if (parts.length !== 2 || sessionId === undefined || reportId === undefined
      || !/^[\w-]{1,200}$/.test(sessionId) || !/^[\w-]{1,200}$/.test(reportId)) return undefined
    return { sessionId: sessionId as SessionId, reportId: reportId as ComplianceReportId, shared: url.searchParams.get('share') === '1' }
  } catch (error) {
    // Malformed navigation addresses have no report target.
    void error
    return undefined
  }
}

/**
 * Download an authorized byte result without retaining an object URL.
 * @param data - complete response bytes.
 * @param name - suggested display filename.
 * @param mediaType - verified content type.
 */
export function downloadBytes(data: Uint8Array, name: string, mediaType: string): void {
  const url = URL.createObjectURL(new Blob([new Uint8Array(data)], { type: mediaType }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() =>{  URL.revokeObjectURL(url) }, 0)
}
