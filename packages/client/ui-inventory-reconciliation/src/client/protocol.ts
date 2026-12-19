/** Values exchanged by the browser panel and its workbook Worker. */
import type { Config } from '../config.ts'
import type { InventoryErrorCode } from '../types.ts'
import type { ReconciliationSummary } from './reconcile.ts'

/** Supported workbook and calculation limits. */
export type InventoryLimits = Config

/** A generated workbook and the totals from its unique debts. */
export interface InventoryRunResult {
  /** Downloadable XLSX bytes, transferred from the Worker. */
  bytes: ArrayBuffer
  /** Totals shown in the panel. */
  summary: ReconciliationSummary
  /** Distinct product codes with missing or conflicting prices across transfers and uncovered shortages. */
  pricingIssues?: { readonly missingCount: number; readonly conflictCount: number }
}

/** Failures that the inventory panel can explain. */
export type { InventoryErrorCode } from '../types.ts'

/** Workbook failure with an optional Excel location for correction. */
export class InventoryWorkbookError extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /**
   * @param code - Localizable failure category.
   * @param sheet - Affected worksheet, if known.
   * @param cell - Affected address within that worksheet, if known.
   */
  constructor(readonly code: InventoryErrorCode, readonly sheet?: string, readonly cell?: string) {
    super(code)
    this.name = 'InventoryWorkbookError'
  }
}

/** One calculation request to a newly created Worker. */
export interface InventoryWorkerRequest {
  /** Transferred input bytes. */
  bytes: ArrayBuffer
  /** Limits for this run. */
  limits: InventoryLimits
}

/** Terminal response from the package's own Worker script. */
export type InventoryWorkerResponse = { ok: true; result: InventoryRunResult }
  | { ok: false; code: InventoryErrorCode; sheet?: string | undefined; cell?: string | undefined }
