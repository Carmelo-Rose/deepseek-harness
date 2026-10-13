/**
 * Line vocabulary of the feedback ledger file. Each line is one JSON object;
 * readers fold lines by `id`, keeping the line with the greatest `at` and,
 * on equal `at`, the later line. Types only.
 * @module @deepseek-ai/dsh-experimental-feedback-ledger/types
 */

import type { FeedbackCategory } from '@deepseek-ai/dsh-command-feedback/types'

/** Current ledger line format. */
export type FeedbackLedgerVersion = 1

/**
 * The exchange a feedback entry describes, copied from the Session log when
 * the entry is recorded. Every member is absent when the log no longer holds
 * its source.
 */
export interface FeedbackLedgerExchange {
  /** Text of the nearest preceding human prompt, cut to the prompt bound. */
  readonly prompt?: string
  /** Present when `prompt` was cut. */
  readonly promptTruncated?: true
  /** Text of the described assistant message, cut to the response bound. */
  readonly response?: string
  /** Present when `response` was cut. */
  readonly responseTruncated?: true
  /** Provider route that produced the described assistant message. */
  readonly provider?: string
  /** Provider model id that produced the described assistant message. */
  readonly model?: string
  /** Distinct tool names the model called between the prompt and the described message, in first-call order. */
  readonly tools?: readonly string[]
  /** Latest Session title in the log at the time of recording. */
  readonly sessionTitle?: string
  /** Session working directory from its stored header. */
  readonly cwd?: string
}

/** Current rating, category, and note of one assistant message. */
export interface FeedbackLedgerMessagePut extends FeedbackLedgerExchange {
  readonly v: FeedbackLedgerVersion
  readonly op: 'put'
  readonly kind: 'message'
  /** `m:<sessionId>:<messageId>`. */
  readonly id: string
  /** Logical fold time: newer sequences advance beyond the current row; older recovery rows stay below it. */
  readonly at: number
  /** Source Session sequence; absent on legacy rows. New writers use it to suppress replay duplicates. */
  readonly seq?: number
  readonly sessionId: string
  readonly messageId: string
  readonly rating: 'positive' | 'negative'
  readonly category?: FeedbackCategory
  readonly note?: string
  readonly createdAt: number
  readonly updatedAt: number
}

/** Removal of one assistant message's rating. */
export interface FeedbackLedgerMessageDelete {
  readonly v: FeedbackLedgerVersion
  readonly op: 'delete'
  readonly kind: 'message'
  /** `m:<sessionId>:<messageId>`. */
  readonly id: string
  /** Logical fold time: newer sequences advance beyond the current row; older recovery rows stay below it. */
  readonly at: number
  /** Source Session sequence; absent on legacy rows. New writers use it to suppress replay duplicates. */
  readonly seq?: number
  /** Original removal time; absent on legacy rows where `at` was the removal time. */
  readonly deletedAt?: number
  readonly sessionId: string
  readonly messageId: string
}

/** One Session-level remark; never edited or removed. */
export interface FeedbackLedgerSessionPut extends FeedbackLedgerExchange {
  readonly v: FeedbackLedgerVersion
  readonly op: 'put'
  readonly kind: 'session'
  /** `s:<sessionId>:<seq>`. */
  readonly id: string
  /** Fold order: the time the remark entered the Session log. */
  readonly at: number
  readonly sessionId: string
  /** Sequence number of the remark in its Session log. */
  readonly seq: number
  readonly category?: FeedbackCategory
  readonly note?: string
  readonly createdAt: number
}

/** Any ledger line. */
export type FeedbackLedgerLine = FeedbackLedgerMessagePut | FeedbackLedgerMessageDelete | FeedbackLedgerSessionPut

/** Contents of the latest startup reconciliation report beside the ledger; not a recovery cursor. */
export interface FeedbackLedgerBackfillMarker {
  readonly v: FeedbackLedgerVersion
  readonly completedAt: number
  /** Stored Sessions scanned. */
  readonly sessions: number
  /** Feedback events considered by the scan, including events already present in the ledger. */
  readonly lines: number
  /** Sessions that could not be reconciled; missing feedback is retried on the next start. */
  readonly failed: readonly string[]
}
