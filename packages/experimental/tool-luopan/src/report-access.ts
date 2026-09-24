/** Tenant-owned authorization used by report-aware model tools. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Frozen query coordinates after the owning Session has authorized access. */
export interface AuthorizedLuopanReport {
  batchId: string
  runIds: string[]
  scopePrefixes: string[]
}

/** Host provider resolves reports only within the caller's Session. */
export interface LuopanReportAccess {
  /**
   * Authorize one published report without creating a missing Session.
   * @param sessionId - caller's Session identity.
   * @param reportId - published card sequence.
   * @returns frozen coordinates; rejects unknown or unauthorized reports.
   */
  resolve(sessionId: SessionId, reportId: string): Promise<AuthorizedLuopanReport>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    luopanReportAccess: LuopanReportAccess
  }
}
