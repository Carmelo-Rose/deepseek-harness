/**
 * Coded domain errors and branded identifier constructors for recruitment matching.
 * @module @deepseek-ai/dsh-recruitment/error
 */

import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type {
  CandidateEntryId as CandidateEntryIdType,
  RecruitmentBatchId as RecruitmentBatchIdType,
  RecruitmentErrorCode as RecruitmentErrorCodeType,
  RecruitmentJobId as RecruitmentJobIdType,
} from './types.ts'

/** Branded job requisition identifier type. */
export type RecruitmentJobId = RecruitmentJobIdType
/** Branded screening batch identifier type. */
export type RecruitmentBatchId = RecruitmentBatchIdType
/** Branded candidate entry identifier type. */
export type CandidateEntryId = CandidateEntryIdType
/** Recruitment error code union. */
export type RecruitmentErrorCode = RecruitmentErrorCodeType

const SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]+$/u

function validateSafeId(id: string, kind: string): string {
  const trimmed = id.trim()
  if (trimmed.length === 0) {
    throw new RecruitmentError('RECRUITMENT_INVALID_INPUT', `${kind} id must not be empty.`)
  }
  if (!SAFE_ID_PATTERN.test(trimmed)) {
    throw new RecruitmentError(
      'RECRUITMENT_INVALID_INPUT',
      `${kind} id "${trimmed}" may contain only ASCII letters, digits, underscores, and hyphens.`,
    )
  }
  return trimmed
}

/**
 * Brand a validated non-empty string as a {@link RecruitmentJobId}.
 * @param id - raw job requisition identifier.
 * @returns branded job requisition identifier.
 */
export function RecruitmentJobId(id: string): RecruitmentJobId {
  return brandString<RecruitmentJobId>(validateSafeId(id, 'Job'))
}

/**
 * Brand a validated non-empty string as a {@link RecruitmentBatchId}.
 * @param id - raw screening batch identifier.
 * @returns branded screening batch identifier.
 */
export function RecruitmentBatchId(id: string): RecruitmentBatchId {
  return brandString<RecruitmentBatchId>(validateSafeId(id, 'Batch'))
}

/**
 * Brand a validated non-empty string as a {@link CandidateEntryId}.
 * @param id - raw candidate entry identifier.
 * @returns branded candidate entry identifier.
 */
export function CandidateEntryId(id: string): CandidateEntryId {
  return brandString<CandidateEntryId>(validateSafeId(id, 'Candidate'))
}

/**
 * Extract a concise diagnostic string from any thrown value.
 * @param error - caught value.
 * @returns `error.message` for `Error` instances, otherwise `String(error)`.
 */
export function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Domain error carrying a stable {@link RecruitmentErrorCode} for tool and service consumers.
 */
export class RecruitmentError extends HarnessError {
  override readonly code: RecruitmentErrorCode

  /**
   * Construct a coded recruitment failure.
   * @param code - machine-readable failure discriminant.
   * @param message - actionable diagnostic message.
   * @param options - optional underlying cause.
   */
  constructor(code: RecruitmentErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, code, options)
    this.name = 'RecruitmentError'
    this.code = code
  }
}
