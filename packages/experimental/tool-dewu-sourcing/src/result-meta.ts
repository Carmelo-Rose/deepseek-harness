/**
 * Structured Dewu sourcing result payload for the Web result panel.
 *
 * The job-output text stays model-readable; a trailing HTML comment carries the
 * same rows as JSON so `ui-dewu-sourcing` can render the locked wireframe
 * without scraping markdown. The UI package re-parses the comment locally and
 * never imports this Host module.
 * @module @deepseek-ai/dsh-experimental-tool-dewu-sourcing/result-meta
 */

import { join } from 'node:path'
import type { SourcingRow } from './report.ts'

/** Marker opening the machine-readable trailer appended to job output. */
export const DEWU_RESULT_META_PREFIX = '<!--dsh-dewu-result:'
/** Marker closing the machine-readable trailer. */
export const DEWU_RESULT_META_SUFFIX = '-->'

/** Wire status used by the result panel (`ok` / `dup` / `error`). */
export type DewuResultRowStatus = 'ok' | 'dup' | 'error'

/** One offer row projected for structured result rendering. */
export interface DewuResultRow {
  /** Stable offer id. */
  readonly id: string
  /** Absolute main-image path when the run saved one. */
  readonly thumb?: string
  /** Offer title. */
  readonly title: string
  /** Panel status bucket. */
  readonly status: DewuResultRowStatus
  /** Canonical 1688 detail URL. */
  readonly url: string
  /** Failure remark for `error` rows; never carries a `reason：` prefix. */
  readonly reason?: string
}

/** Envelope persisted inside the job-output trailer and mirrored in UI parse. */
export interface DewuResultMeta {
  /** Discriminator so other HTML comments cannot collide. */
  readonly kind: 'dewu-sourcing-results'
  /** Wall-clock screening duration in milliseconds. */
  readonly elapsedMs: number
  /** Absolute `report.csv` path shown as the secondary CSV link. */
  readonly reportPath: string
  /** Counts mirrored from the durable tally. */
  readonly counts: {
    readonly ok: number
    readonly dup: number
    readonly error: number
  }
  /** Every concluded offer in screening order. */
  readonly rows: readonly DewuResultRow[]
}

/** Normalize a Host path for panel thumbs (drive/UNC kept; separators become `/`). */
function absoluteImagePath(path: string): string {
  if (/^[A-Za-z]:/.test(path)) return `${path[0]}:${path.slice(2).replaceAll('\\', '/')}`
  if (path.startsWith('\\\\')) return `//${path.slice(2).replaceAll('\\', '/')}`
  return path.replaceAll('\\', '/')
}

/** Map durable sourcing status onto the panel status vocabulary. */
function rowStatus(status: SourcingRow['status']): DewuResultRowStatus {
  switch (status) {
    case 'qualified': return 'ok'
    case 'matched': return 'dup'
    case 'failed': return 'error'
  }
}

/**
 * Project durable rows into panel rows (absolute thumbs, wire statuses).
 * @param reportDir - absolute run directory holding copied main images.
 * @param rows - concluded offers in screening order.
 * @returns panel rows in the same order.
 */
export function projectDewuResultRows(
  reportDir: string,
  rows: readonly SourcingRow[],
): readonly DewuResultRow[] {
  return rows.map(row => {
    const status = rowStatus(row.status)
    return {
      id: row.offerId,
      title: row.title,
      status,
      url: row.productUrl,
      ...row.imageFile === undefined
        ? {}
        : { thumb: absoluteImagePath(join(reportDir, row.imageFile)) },
      ...status === 'error' && row.note !== undefined && row.note.trim() !== ''
        ? { reason: row.note.trim() }
        : {},
    }
  })
}

/**
 * Build the structured envelope the Web panel consumes.
 * @param input - timing, report path, and durable rows.
 * @returns the JSON-serializable meta envelope.
 */
export function buildDewuResultMeta(input: {
  readonly elapsedMs: number
  readonly reportDir: string
  readonly reportPath: string
  readonly rows: readonly SourcingRow[]
}): DewuResultMeta {
  const projected = projectDewuResultRows(input.reportDir, input.rows)
  return {
    kind: 'dewu-sourcing-results',
    elapsedMs: Math.max(0, Math.round(input.elapsedMs)),
    reportPath: input.reportPath,
    counts: {
      ok: projected.filter(row => row.status === 'ok').length,
      dup: projected.filter(row => row.status === 'dup').length,
      error: projected.filter(row => row.status === 'error').length,
    },
    rows: projected,
  }
}

/**
 * Append the machine-readable trailer to model-facing job output.
 * @param text - human/model-readable body.
 * @param meta - structured panel payload.
 * @returns body plus a single trailing HTML comment.
 */
export function appendDewuResultMeta(text: string, meta: DewuResultMeta): string {
  const body = text.endsWith('\n') ? text.slice(0, -1) : text
  return `${body}\n${DEWU_RESULT_META_PREFIX}${JSON.stringify(meta)}${DEWU_RESULT_META_SUFFIX}`
}
