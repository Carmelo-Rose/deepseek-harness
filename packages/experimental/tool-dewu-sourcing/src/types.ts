/**
 * Wire contract of the Dewu sourcing result trailer.
 *
 * `tool-dewu-sourcing` writes these rows into the job-output HTML comment and
 * `ui-dewu-sourcing` narrows the same shape back out, so this file is the one
 * home both sides read. Types only — no runtime imports — so the Host and the
 * Client compiler faces can each resolve it.
 * @module @deepseek-ai/dsh-experimental-tool-dewu-sourcing/types
 */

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
