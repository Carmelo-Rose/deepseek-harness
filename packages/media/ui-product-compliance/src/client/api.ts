/** Plain callbacks passed to the UI, with no framework service objects. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  ComplianceAccount, ComplianceAssetId, ComplianceBrowserAction, ComplianceBrowserFrame, ComplianceBrowseRequest,
  ComplianceCapabilities, ComplianceControlRequest, ComplianceControlId, ComplianceDirectory, ComplianceProduct, ComplianceProductId,
  CompliancePublished, ComplianceQueryRequest, ComplianceReport, ComplianceReportId, ComplianceReportRequest,
  ComplianceStartRequest, ComplianceStarted, ComplianceUpload,
} from '@deepseek-ai/dsh-product-compliance/types'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightResourceParamsMap {
    /** Product selected when opening an inspection report from its conversation card. */
    'product-compliance': { readonly product?: ComplianceProductId }
  }
}

/** Displayable failure whose message comes only from this plugin's locale dictionary. */
export class ComplianceActionError extends Error {}

/** Session-authorized operations consumed by intake and report views. */
export interface ComplianceApi {
  readonly capabilities: (sessionId: SessionId, signal?: AbortSignal) => Promise<ComplianceCapabilities>
  readonly browse: (sessionId: SessionId, request: ComplianceBrowseRequest, signal?: AbortSignal) => Promise<ComplianceDirectory>
  readonly prepare: (
    sessionId: SessionId, request: ComplianceStartRequest, signal?: AbortSignal,
  ) => Promise<{ products: readonly ComplianceProduct[] }>
  readonly start: (sessionId: SessionId, request: ComplianceStartRequest, signal?: AbortSignal) => Promise<ComplianceStarted>
  readonly report: (sessionId: SessionId, request: ComplianceQueryRequest, signal?: AbortSignal) => Promise<ComplianceReport>
  readonly list: (sessionId: SessionId, signal?: AbortSignal) => Promise<readonly CompliancePublished[]>
  readonly cancel: (sessionId: SessionId, request: ComplianceReportRequest, signal?: AbortSignal) => Promise<{ cancelled: boolean }>
  readonly resume: (sessionId: SessionId, request: ComplianceReportRequest, signal?: AbortSignal) => Promise<ComplianceStarted>
  readonly exportReport: (
    sessionId: SessionId, request: ComplianceReportRequest, signal?: AbortSignal,
  ) => Promise<{ data: Uint8Array; name: string }>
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
export interface ReportCoordinates { readonly sessionId: SessionId; readonly reportId: ComplianceReportId }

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
    return { sessionId: sessionId as SessionId, reportId: reportId as ComplianceReportId }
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
