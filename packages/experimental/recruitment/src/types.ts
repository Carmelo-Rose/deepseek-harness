/**
 * Pure type declarations for job rubrics, candidate intake, evidence-anchored
 * evaluations, deterministic scoring, and Session audit records.
 * @module @deepseek-ai/dsh-recruitment/types
 */

import type { AttachmentId } from '@deepseek-ai/dsh-attachment/types'
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Opaque identifier of a persisted job requisition and its versioned rubric. */
export type RecruitmentJobId = Branded<'RecruitmentJobId'>

/** Opaque identifier of a persisted candidate screening batch. */
export type RecruitmentBatchId = Branded<'RecruitmentBatchId'>

/** Opaque identifier of one candidate entry within a screening batch. */
export type CandidateEntryId = Branded<'CandidateEntryId'>

/** Error codes thrown by {@link import('./error.ts').RecruitmentError}. */
export type RecruitmentErrorCode =
  | 'RECRUITMENT_INVALID_INPUT'
  | 'RECRUITMENT_JOB_NOT_FOUND'
  | 'RECRUITMENT_BATCH_NOT_FOUND'
  | 'RECRUITMENT_CANDIDATE_NOT_FOUND'
  | 'RECRUITMENT_LIMIT_EXCEEDED'
  | 'RECRUITMENT_STORAGE_UNAVAILABLE'
  | 'RECRUITMENT_MODEL_FAILED'
  | 'RECRUITMENT_EXPORT_FAILED'

/** Hard disqualification condition evaluated only against explicit contradicting resume facts. */
export interface KnockoutRule {
  /** Stable rule identifier within the rubric. */
  readonly id: string
  /** Human-readable hard requirement description. */
  readonly label: string
  /** Suggested phone-screen question asked when the resume omits this fact. */
  readonly verificationQuestion?: string | undefined
}

/** Behavioral anchor definitions for 1, 2, and 3 points on a competency dimension. */
export interface RubricAnchors {
  /** Led production delivery with measurable business outcomes. */
  readonly level3: string
  /** Owned core production modules independently. */
  readonly level2: string
  /** Introductory exposure, coursework, or assistive participation only. */
  readonly level1: string
}

/** Weighted competency or experience criterion with four-level behavioral anchors. */
export interface RubricCriterion {
  /** Stable criterion identifier within the rubric. */
  readonly id: string
  /** Short competency title shown in reports and cards. */
  readonly label: string
  /** Positive relative weight normalized across the rubric pool. */
  readonly weight: number
  /** Concrete anchor descriptions distinguishing levels 1, 2, and 3. */
  readonly anchors: RubricAnchors
}

/** Risk pattern checked for follow-up phone verification without automatic rejection. */
export interface RiskSignalRule {
  /** Stable risk-rule identifier within the rubric. */
  readonly id: string
  /** Risk signal description such as unexplained employment gaps or frequent short tenures. */
  readonly label: string
}

/** Versioned structured evaluation rubric compiled for one job requisition. */
export interface StructuredRubric {
  /** Hard disqualification rules that trigger only on verified contradicting resume text. */
  readonly knockouts: readonly KnockoutRule[]
  /** Core weighted criteria normalized into the 85-point primary pool. */
  readonly mustHaves: readonly RubricCriterion[]
  /** Optional bonus criteria normalized into the 15-point bonus pool. */
  readonly bonusItems: readonly RubricCriterion[]
  /** Risk signals converted into phone-screen verification questions when observed. */
  readonly riskSignals: readonly RiskSignalRule[]
}

/** Lifecycle state of a persisted job requisition. */
export type RecruitmentJobStatus = 'active' | 'archived'

/** Durable job requisition and its current structured rubric. */
export interface RecruitmentJobRecord {
  /** Stable branded job identifier. */
  readonly id: RecruitmentJobId
  /** Position title, such as "高级后端工程师". */
  readonly title: string
  /** Hiring department or team name. */
  readonly department: string
  /** Original job description prose supplied by HR. */
  readonly jdText: string
  /** Monotonic positive integer incremented whenever the rubric changes. */
  readonly rubricVersion: number
  /** Active structured scoring rubric. */
  readonly rubric: StructuredRubric
  /** Whether the job is active for screening or archived. */
  readonly status: RecruitmentJobStatus
  /** Epoch milliseconds when the job was first created. */
  readonly createdAtMs: number
  /** Epoch milliseconds when the job was last updated. */
  readonly updatedAtMs: number
}

/** Input fields for creating or updating a job requisition and its rubric. */
export interface UpsertRecruitmentJobInput {
  /** Optional existing job id to update; omitted to mint or match a slugged id. */
  readonly jobId?: RecruitmentJobId | undefined
  /** Position title; required when creating a new job. */
  readonly title?: string | undefined
  /** Hiring department name. */
  readonly department?: string | undefined
  /** Raw job description text or incremental HR adjustment note. */
  readonly jdText?: string | undefined
  /** Optional explicit knockout rules overriding or defining the rubric. */
  readonly knockouts?: readonly KnockoutRule[] | undefined
  /** Optional explicit core criteria overriding or defining the rubric. */
  readonly mustHaves?: readonly RubricCriterion[] | undefined
  /** Optional explicit bonus criteria overriding or defining the rubric. */
  readonly bonusItems?: readonly RubricCriterion[] | undefined
  /** Optional explicit risk signals overriding or defining the rubric. */
  readonly riskSignals?: readonly RiskSignalRule[] | undefined
  /** Optional active Session id for recording auxiliary rubric-compilation audit logs. */
  readonly sessionId?: SessionId | undefined
}

/** Evaluation status of one hard knockout rule on a single resume. */
export type KnockoutStatus = 'passed' | 'violated' | 'unknown'

/** Evidence-checked knockout outcome for one candidate. */
export interface KnockoutEvaluation {
  /** Matching {@link KnockoutRule.id}. */
  readonly ruleId: string
  /** Human-readable rule label snapshot. */
  readonly label: string
  /** `violated` only when explicit contradicting resume text is verified; `unknown` when omitted. */
  readonly status: KnockoutStatus
  /** Exact verbatim substring from the parsed resume text, or empty when `unknown`. */
  readonly quote: string
  /** Page or section locator such as `"Page 1"`. */
  readonly location: string
  /** Whether `quote` matched the parsed resume text verbatim after whitespace normalization. */
  readonly evidenceVerified: boolean
  /** Brief factual explanation. */
  readonly note: string
}

/** Evaluation status of one weighted competency or bonus criterion. */
export type CriterionStatus = 'met' | 'partial' | 'unmet' | 'unknown'

/** Anchor level assigned to a competency or bonus criterion. */
export type AnchorLevel = 0 | 1 | 2 | 3

/** Evidence-checked competency or bonus evaluation for one candidate. */
export interface CriterionEvaluation {
  /** Matching {@link RubricCriterion.id}. */
  readonly criterionId: string
  /** Human-readable criterion label snapshot. */
  readonly label: string
  /** Pool membership of this criterion. */
  readonly kind: 'must_have' | 'bonus'
  /** Criterion weight snapshot from the rubric. */
  readonly weight: number
  /** Verified status after quote validation. */
  readonly status: CriterionStatus
  /** Verified 0–3 anchor level after quote validation. */
  readonly level: AnchorLevel
  /** Maximum points available for this criterion in the normalized 100-point scale. */
  readonly maxPoints: number
  /** Deterministic points awarded (`maxPoints * level / 3`). */
  readonly awardedPoints: number
  /** Verbatim substring cited from the parsed resume text. */
  readonly quote: string
  /** Page or section locator such as `"Page 1"`. */
  readonly location: string
  /** Whether `quote` matched the parsed resume text; unverified high levels are downgraded. */
  readonly evidenceVerified: boolean
  /** Concise explanation of how the evidence maps to the anchor level. */
  readonly note: string
}

/** Observed risk signal requiring phone-screen clarification. */
export interface RiskEvaluation {
  /** Matching {@link RiskSignalRule.id}. */
  readonly ruleId: string
  /** Human-readable risk label snapshot. */
  readonly label: string
  /** Whether the resume shows a concrete signal worth asking about. */
  readonly observed: boolean
  /** Verbatim substring cited from the resume when observed. */
  readonly quote: string
  /** Page or section locator. */
  readonly location: string
  /** Clarification note or suggested question context. */
  readonly note: string
}

/** Final screening recommendation tier for a candidate. */
export type CandidateTier = 'strong_match' | 'potential' | 'mismatch' | 'unchecked'

/** Machine code explaining why a candidate entry stayed `unchecked`. */
export type UncheckedReasonCode =
  | 'file_too_large'
  | 'unsupported_format'
  | 'binary_or_corrupted_text'
  | 'office_converter_unavailable'
  | 'office_conversion_failed'
  | 'corrupted_or_encrypted_pdf'
  | 'scanned_pdf_requires_vision'
  | 'empty_resume_content'
  | 'model_evaluation_failed'

/** Extraction method that produced the candidate's parsed resume text. */
export type ResumeExtractionMethod =
  | 'utf8-text'
  | 'office-convert-txt'
  | 'pdf-text-layer'
  | 'pdf-vision-ocr'
  | 'image-vision-ocr'
  | 'none'

/** Retained parsed resume snapshot allowing rubric updates to re-score without re-uploading. */
export interface ParsedResumeSnapshot {
  /** Original display file name. */
  readonly fileName: string
  /** Lowercase file extension without leading dot. */
  readonly extension: string
  /** Byte length of the raw resume file. */
  readonly bytes: number
  /** Hex SHA-256 digest of the raw resume bytes for deduplication. */
  readonly sha256: string
  /** Extraction path used to obtain `text`. */
  readonly extractionMethod: ResumeExtractionMethod
  /** Extracted UTF-8 text with page/section markers, or empty when `uncheckedReason` is set. */
  readonly text: string
  /** Populated when parsing could not verify the document completely. */
  readonly uncheckedReason?: UncheckedReasonCode | undefined
  /** Human-readable diagnostic when `uncheckedReason` is set. */
  readonly uncheckedDetail?: string | undefined
}

/** Complete persisted evaluation record for one candidate in a batch. */
export interface CandidateMatchRecord {
  /** Stable candidate entry id within the batch. */
  readonly candidateId: CandidateEntryId
  /** Extracted candidate name, falling back to the sanitized filename stem. */
  readonly candidateName: string
  /** Extracted summary of years of experience, highest degree, and recent role. */
  readonly profileSummary: string
  /** Original file name of the resume. */
  readonly sourceFileName: string
  /** Retained parsed resume snapshot for deterministic quote checks and batch re-scoring. */
  readonly resume: ParsedResumeSnapshot
  /** Recommendation tier: never `mismatch` when `uncheckedReason` is present. */
  readonly tier: CandidateTier
  /** Deterministic 0–100 score, or `null` when `tier === 'unchecked'`. */
  readonly totalScore: number | null
  /** Deterministic points from the 85-point primary competency pool. */
  readonly mustHaveScore: number
  /** Deterministic points from the 15-point bonus pool. */
  readonly bonusScore: number
  /** Whether a verified hard knockout rule disqualified the candidate. */
  readonly knockoutTriggered: boolean
  /** Per-rule knockout evaluations. */
  readonly knockouts: readonly KnockoutEvaluation[]
  /** Per-criterion evaluations across both `mustHaves` and `bonusItems`. */
  readonly criteria: readonly CriterionEvaluation[]
  /** Per-rule risk signal observations. */
  readonly risks: readonly RiskEvaluation[]
  /** Top matched strengths labels for compact leaderboard tags. */
  readonly strengths: readonly string[]
  /** Unverified claims, missing facts, or observed risk summaries for HR review. */
  readonly concerns: readonly string[]
  /** Concrete phone-screen follow-up questions derived from `unknown` items and risks. */
  readonly followUpQuestions: readonly string[]
  /** Concise 1–2 sentence overall screening rationale. */
  readonly summary: string
  /** Machine reason when the candidate could not be evaluated reliably. */
  readonly uncheckedReason?: UncheckedReasonCode | undefined
  /** Actionable human-readable reason when `uncheckedReason` is set. */
  readonly uncheckedDetail?: string | undefined
}

/** Execution state of a screening batch. */
export type RecruitmentBatchState = 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'

/** Aggregate tier counts for a screening batch. */
export interface RecruitmentBatchCounts {
  /** Total unique resume entries in the batch. */
  readonly total: number
  /** Candidates completed so far (including `unchecked`). */
  readonly processed: number
  /** Count in `strong_match`. */
  readonly strongMatch: number
  /** Count in `potential`. */
  readonly potential: number
  /** Count in `mismatch`. */
  readonly mismatch: number
  /** Count in `unchecked` requiring human inspection. */
  readonly unchecked: number
  /** Duplicate files skipped by SHA-256 content hash. */
  readonly duplicatesSkipped: number
}

/** Durable candidate screening batch record. */
export interface RecruitmentBatchRecord {
  /** Stable branded batch identifier. */
  readonly id: RecruitmentBatchId
  /** Owning Session id when started from an Agent turn. */
  readonly sessionId?: SessionId | undefined
  /** Evaluated job identifier. */
  readonly jobId: RecruitmentJobId
  /** Snapshot of the job title at evaluation time. */
  readonly jobTitle: string
  /** Snapshot of the job department at evaluation time. */
  readonly department: string
  /** Exact rubric version used for every candidate in this batch. */
  readonly rubricVersion: number
  /** Snapshot of the exact rubric used for scoring and Excel export. */
  readonly rubricSnapshot: StructuredRubric
  /** Lifecycle state of the batch. */
  readonly state: RecruitmentBatchState
  /** Background job id when launched asynchronously via `ctx.jobs`. */
  readonly backgroundJobId?: string | undefined
  /** Aggregate tier and progress counts. */
  readonly counts: RecruitmentBatchCounts
  /** Ranked candidate results (`strong_match` -> `potential` -> `unchecked` -> `mismatch`). */
  readonly candidates: readonly CandidateMatchRecord[]
  /** Filenames skipped because an identical SHA-256 resume already appeared in the batch. */
  readonly duplicateFiles: readonly string[]
  /** Epoch milliseconds when the batch started. */
  readonly createdAtMs: number
  /** Epoch milliseconds when the batch last updated. */
  readonly updatedAtMs: number
  /** Failure message when `state === 'failed'`. */
  readonly errorMessage?: string | undefined
}

/** Exclusive resume source supplied to `matchBatch`. */
export type RecruitmentResumeSource =
  | { readonly kind: 'attachments'; readonly attachmentIds: readonly AttachmentId[] }
  | { readonly kind: 'directory'; readonly directoryPath: string }
  | { readonly kind: 'batch'; readonly sourceBatchId: RecruitmentBatchId }

/** Request to score one or more resumes against a persisted job requisition. */
export interface RecruitmentMatchRequest {
  /** Target job requisition id. */
  readonly jobId: RecruitmentJobId
  /** Exclusive resume source (Session attachments, workspace directory, or prior batch re-score). */
  readonly source: RecruitmentResumeSource
  /** Force background execution via `ctx.jobs` even when candidate count is within the sync threshold. */
  readonly runInBackground?: boolean | undefined
}

/** Result returned from `matchBatch`: completed synchronously or running as a background job. */
export type RecruitmentMatchOutcome =
  | { readonly mode: 'completed'; readonly batch: RecruitmentBatchRecord }
  | { readonly mode: 'background'; readonly batchId: RecruitmentBatchId; readonly jobId: string; readonly candidateCount: number; readonly jobTitle: string; readonly rubricVersion: number }

/** Filter and export options for reading a persisted screening batch. */
export interface RecruitmentReportQuery {
  /** Batch id to inspect; omit in `listBatches` discovery mode. */
  readonly batchId: RecruitmentBatchId
  /** Optional tier filter. */
  readonly tier?: CandidateTier | undefined
  /** Optional minimum deterministic score filter (excludes lower scores; retains `unchecked` only when `tier === 'unchecked'`). */
  readonly minScore?: number | undefined
  /** Optional single candidate id for deep evidence inspection. */
  readonly candidateId?: CandidateEntryId | undefined
}

/** Compact replayable candidate row stored in `tool/result.meta` for the Web leaderboard card. */
export interface RecruitmentCardCandidateRow {
  readonly candidateId: string
  readonly candidateName: string
  readonly profileSummary: string
  readonly sourceFileName: string
  readonly tier: CandidateTier
  readonly totalScore: number | null
  readonly knockoutTriggered: boolean
  readonly strengths: string[]
  readonly concerns: string[]
  readonly followUpQuestions: string[]
  readonly summary: string
  readonly uncheckedDetail?: string
  readonly topQuotes: {
    readonly label: string
    readonly status: string
    readonly points: string
    readonly quote: string
    readonly location: string
  }[]
}

/** Replayable `presentationMeta` payload persisted on `recruitment_match` and `recruitment_report` results. */
export interface RecruitmentPresentationMeta {
  readonly recruitment: {
    readonly kind: 'leaderboard' | 'background' | 'job_list'
    readonly batchId?: string
    readonly backgroundJobId?: string
    readonly jobId?: string
    readonly jobTitle?: string
    readonly department?: string
    readonly rubricVersion?: number
    readonly state?: RecruitmentBatchState
    readonly counts?: RecruitmentBatchCounts
    readonly exportedPath?: string
    readonly truncatedCount?: number
    readonly candidates?: readonly RecruitmentCardCandidateRow[]
    readonly jobs?: readonly {
      readonly jobId: string
      readonly title: string
      readonly department: string
      readonly rubricVersion: number
      readonly status: RecruitmentJobStatus
      readonly mustHaveCount: number
      readonly knockoutCount: number
    }[]
  }
}

/** Raw model JSON response before deterministic quote verification and arithmetic scoring. */
export interface RawModelCandidateEvaluation {
  readonly candidateName?: string | undefined
  readonly profileSummary?: string | undefined
  readonly summary?: string | undefined
  readonly knockouts?: readonly {
    readonly ruleId: string
    readonly status: KnockoutStatus
    readonly quote?: string | undefined
    readonly location?: string | undefined
    readonly note?: string | undefined
  }[]
  readonly criteria?: readonly {
    readonly criterionId: string
    readonly status: CriterionStatus
    readonly level: number
    readonly quote?: string | undefined
    readonly location?: string | undefined
    readonly note?: string | undefined
  }[]
  readonly risks?: readonly {
    readonly ruleId: string
    readonly observed: boolean
    readonly quote?: string | undefined
    readonly location?: string | undefined
    readonly note?: string | undefined
  }[]
  readonly followUpQuestions?: readonly string[]
}

/** Ignorable Session audit record written before/after auxiliary `ctx.llm` calls in `recruitment`. */
export interface RecruitmentScoringAuditRecord {
  /** Auxiliary operation kind. */
  readonly operation: 'compile-rubric' | 'score-candidate' | 'vision-ocr'
  /** Associated job requisition id. */
  readonly jobId: string
  /** Associated batch id for candidate operations. */
  readonly batchId?: string
  /** Associated candidate entry id for candidate operations. */
  readonly candidateId?: string
  /** Provider id used for the auxiliary call. */
  readonly provider: string
  /** Model id used for the auxiliary call. */
  readonly model: string
  /** Rubric version evaluated. */
  readonly rubricVersion: number
}

declare module '@deepseek-ai/dsh-jobs' {
  interface JobKindMap {
    'recruitment-match': 'recruitment-match'
  }
}

declare module '@deepseek-ai/dsh-llm/types' {
  interface LlmRequestPurposeMap {
    'recruitment-scoring': true
  }
}

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    /** Ignorable audit metadata for auxiliary recruitment rubric and candidate scoring calls. */
    'plugin:recruitment/scoring-audit': RecruitmentScoringAuditRecord
  }
}
