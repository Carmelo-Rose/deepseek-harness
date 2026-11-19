/**
 * Replay-safe wire narrowing for `recruitment_match`, `recruitment_report`, and `recruitment_job` cards.
 * @module @deepseek-ai/dsh-ui-recruitment/client/card-model
 */

import { toolCallResultText } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type {
  CandidateTier,
  RecruitmentBatchCounts,
  RecruitmentCardCandidateRow,
} from '@deepseek-ai/dsh-recruitment/types'

/** Card execution state derived from a tool call block. */
export type RecruitmentRowState = 'running' | 'ok' | 'error' | 'stopped'

/** Validated job item rendered by the job-rubric list card. */
export interface ParsedJobSummary {
  readonly jobId: string
  readonly title: string
  readonly department: string
  readonly rubricVersion: number
  readonly status: 'active' | 'archived'
  readonly mustHaveCount: number
  readonly knockoutCount: number
}

/** Discriminated validated metadata rendered by {@link import('./RecruitmentLeaderboardCard.tsx').RecruitmentLeaderboardCard}. */
export type ParsedRecruitmentMeta =
  | {
    readonly kind: 'leaderboard'
    readonly batchId: string
    readonly jobTitle: string
    readonly department: string
    readonly rubricVersion: number
    readonly counts: RecruitmentBatchCounts
    readonly exportedPath?: string
    readonly candidates: readonly RecruitmentCardCandidateRow[]
  }
  | {
    readonly kind: 'background'
    readonly batchId: string
    readonly backgroundJobId?: string
    readonly jobTitle: string
    readonly rubricVersion: number
    readonly total: number
  }
  | {
    readonly kind: 'job_list'
    readonly jobs: readonly ParsedJobSummary[]
  }

/** Complete view model derived from one `ToolCallViewProps['block']`. */
export interface RecruitmentCardViewModel {
  readonly state: RecruitmentRowState
  readonly parsed: ParsedRecruitmentMeta | null
  readonly fallbackText: string
}

const VALID_TIERS = new Set<CandidateTier>(['strong_match', 'potential', 'mismatch', 'unchecked'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function strOr(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function numOr(value: unknown, fallback = 0): number {
  return typeof value === 'number' ? value : fallback
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function parseCounts(value: unknown): RecruitmentBatchCounts | null {
  if (!isRecord(value) || typeof value.total !== 'number') return null
  return {
    total: value.total,
    processed: numOr(value.processed),
    strongMatch: numOr(value.strongMatch),
    potential: numOr(value.potential),
    mismatch: numOr(value.mismatch),
    unchecked: numOr(value.unchecked),
    duplicatesSkipped: numOr(value.duplicatesSkipped),
  }
}

function parseCandidateRow(value: unknown): RecruitmentCardCandidateRow | null {
  if (!isRecord(value)) return null
  if (typeof value.candidateId !== 'string' || typeof value.candidateName !== 'string') return null
  if (typeof value.tier !== 'string' || !VALID_TIERS.has(value.tier as CandidateTier)) return null
  const topQuotes = Array.isArray(value.topQuotes)
    ? value.topQuotes
      .filter(isRecord)
      .filter(q => typeof q.label === 'string' && typeof q.quote === 'string')
      .map(q => ({
        label: strOr(q.label),
        status: strOr(q.status),
        points: strOr(q.points),
        quote: strOr(q.quote),
        location: strOr(q.location),
      }))
    : []
  return {
    candidateId: value.candidateId,
    candidateName: value.candidateName,
    profileSummary: strOr(value.profileSummary),
    sourceFileName: strOr(value.sourceFileName),
    tier: value.tier as CandidateTier,
    totalScore: typeof value.totalScore === 'number' ? value.totalScore : null,
    knockoutTriggered: value.knockoutTriggered === true,
    strengths: asStringArray(value.strengths),
    concerns: asStringArray(value.concerns),
    followUpQuestions: asStringArray(value.followUpQuestions),
    summary: strOr(value.summary),
    ...(typeof value.uncheckedDetail === 'string' ? { uncheckedDetail: value.uncheckedDetail } : {}),
    topQuotes,
  }
}

/**
 * Narrow unvalidated `tool/result.meta` into a typed {@link ParsedRecruitmentMeta}, or `null` for generic fallback.
 * @param meta - persisted wire metadata from `tool/result`.
 * @returns validated view structure or `null`.
 */
export function parseRecruitmentMeta(meta: unknown): ParsedRecruitmentMeta | null {
  if (!isRecord(meta) || !isRecord(meta.recruitment)) return null
  const body = meta.recruitment

  if (body.kind === 'leaderboard') {
    const counts = parseCounts(body.counts)
    if (counts === null || typeof body.batchId !== 'string' || !Array.isArray(body.candidates)) return null
    const candidates: RecruitmentCardCandidateRow[] = []
    for (const item of body.candidates) {
      const row = parseCandidateRow(item)
      if (row !== null) candidates.push(row)
    }
    return {
      kind: 'leaderboard',
      batchId: body.batchId,
      jobTitle: strOr(body.jobTitle, body.batchId),
      department: strOr(body.department),
      rubricVersion: numOr(body.rubricVersion, 1),
      counts,
      ...(typeof body.exportedPath === 'string' ? { exportedPath: body.exportedPath } : {}),
      candidates,
    }
  }

  if (body.kind === 'background') {
    if (typeof body.batchId !== 'string') return null
    const counts = parseCounts(body.counts)
    return {
      kind: 'background',
      batchId: body.batchId,
      ...(typeof body.backgroundJobId === 'string' ? { backgroundJobId: body.backgroundJobId } : {}),
      jobTitle: strOr(body.jobTitle, body.batchId),
      rubricVersion: numOr(body.rubricVersion, 1),
      total: counts?.total ?? 0,
    }
  }

  if (body.kind === 'job_list' && Array.isArray(body.jobs)) {
    const jobs: ParsedJobSummary[] = body.jobs
      .filter(isRecord)
      .filter(j => typeof j.jobId === 'string' && typeof j.title === 'string')
      .map(j => ({
        jobId: String(j.jobId),
        title: String(j.title),
        department: strOr(j.department),
        rubricVersion: numOr(j.rubricVersion, 1),
        status: j.status === 'archived' ? 'archived' : 'active',
        mustHaveCount: numOr(j.mustHaveCount),
        knockoutCount: numOr(j.knockoutCount),
      }))
    return { kind: 'job_list', jobs }
  }

  return null
}

/**
 * Derive the complete card view model from one frozen `ToolCallViewProps['block']`.
 * @param block - running call or settled result block.
 * @returns state, validated metadata (when settled and valid), and plain-text fallback.
 */
export function recruitmentCardModel(block: ToolCallViewProps['block']): RecruitmentCardViewModel {
  const settled = 'kind' in block
  const state: RecruitmentRowState = !settled
    ? 'running'
    : block.error?.code === 'interrupted'
      ? 'stopped'
      : block.isError
        ? 'error'
        : 'ok'
  return {
    state,
    parsed: settled && !block.isError ? parseRecruitmentMeta(block.meta) : null,
    fallbackText: toolCallResultText(block) ?? '',
  }
}
