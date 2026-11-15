/**
 * Durable `ctx.storageDomain` declaration for job requisitions and candidate screening batches.
 * @module @deepseek-ai/dsh-recruitment/domain
 */

import { z, type ZodType } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { CandidateEntryId, RecruitmentBatchId, RecruitmentJobId } from './error.ts'
import type {
  CandidateMatchRecord,
  CriterionEvaluation,
  KnockoutEvaluation,
  KnockoutRule,
  ParsedResumeSnapshot,
  RecruitmentBatchCounts,
  RecruitmentBatchRecord,
  RecruitmentJobRecord,
  RiskEvaluation,
  RiskSignalRule,
  RubricCriterion,
  StructuredRubric,
} from './types.ts'

const knockoutRuleSchema: ZodType<KnockoutRule> = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  verificationQuestion: z.string().min(1).optional(),
})

const rubricCriterionSchema: ZodType<RubricCriterion> = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  weight: z.number().positive(),
  anchors: z.object({
    level3: z.string().min(1),
    level2: z.string().min(1),
    level1: z.string().min(1),
  }),
})

const riskSignalRuleSchema: ZodType<RiskSignalRule> = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
})

/** Zod validator for a persisted {@link StructuredRubric}. */
export const structuredRubricSchema: ZodType<StructuredRubric> = z.object({
  knockouts: z.array(knockoutRuleSchema),
  mustHaves: z.array(rubricCriterionSchema).min(1),
  bonusItems: z.array(rubricCriterionSchema),
  riskSignals: z.array(riskSignalRuleSchema),
})

/** Zod validator for a persisted {@link RecruitmentJobRecord}. */
export const recruitmentJobRecordSchema: ZodType<RecruitmentJobRecord> = z.object({
  id: z.string().min(1).transform(value => RecruitmentJobId(value)),
  title: z.string().min(1),
  department: z.string(),
  jdText: z.string(),
  rubricVersion: z.number().int().positive(),
  rubric: structuredRubricSchema,
  status: z.enum(['active', 'archived']),
  createdAtMs: z.number().nonnegative(),
  updatedAtMs: z.number().nonnegative(),
})

const knockoutEvaluationSchema: ZodType<KnockoutEvaluation> = z.object({
  ruleId: z.string().min(1),
  label: z.string().min(1),
  status: z.enum(['passed', 'violated', 'unknown']),
  quote: z.string(),
  location: z.string(),
  evidenceVerified: z.boolean(),
  note: z.string(),
})

const criterionEvaluationSchema: ZodType<CriterionEvaluation> = z.object({
  criterionId: z.string().min(1),
  label: z.string().min(1),
  kind: z.enum(['must_have', 'bonus']),
  weight: z.number().positive(),
  status: z.enum(['met', 'partial', 'unmet', 'unknown']),
  level: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  maxPoints: z.number().nonnegative(),
  awardedPoints: z.number().nonnegative(),
  quote: z.string(),
  location: z.string(),
  evidenceVerified: z.boolean(),
  note: z.string(),
})

const riskEvaluationSchema: ZodType<RiskEvaluation> = z.object({
  ruleId: z.string().min(1),
  label: z.string().min(1),
  observed: z.boolean(),
  quote: z.string(),
  location: z.string(),
  note: z.string(),
})

const uncheckedReasonSchema = z.enum([
  'file_too_large',
  'unsupported_format',
  'binary_or_corrupted_text',
  'office_converter_unavailable',
  'office_conversion_failed',
  'corrupted_or_encrypted_pdf',
  'scanned_pdf_requires_vision',
  'empty_resume_content',
  'model_evaluation_failed',
])

const parsedResumeSnapshotSchema: ZodType<ParsedResumeSnapshot> = z.object({
  fileName: z.string().min(1),
  extension: z.string(),
  bytes: z.number().int().nonnegative(),
  sha256: z.string().min(1),
  extractionMethod: z.enum([
    'utf8-text',
    'office-convert-txt',
    'pdf-text-layer',
    'pdf-vision-ocr',
    'image-vision-ocr',
    'none',
  ]),
  text: z.string(),
  uncheckedReason: uncheckedReasonSchema.optional(),
  uncheckedDetail: z.string().optional(),
})

const candidateMatchRecordSchema: ZodType<CandidateMatchRecord> = z.object({
  candidateId: z.string().min(1).transform(value => CandidateEntryId(value)),
  candidateName: z.string().min(1),
  profileSummary: z.string(),
  sourceFileName: z.string().min(1),
  resume: parsedResumeSnapshotSchema,
  tier: z.enum(['strong_match', 'potential', 'mismatch', 'unchecked']),
  totalScore: z.number().min(0).max(100).nullable(),
  mustHaveScore: z.number().min(0).max(85),
  bonusScore: z.number().min(0).max(15),
  knockoutTriggered: z.boolean(),
  knockouts: z.array(knockoutEvaluationSchema),
  criteria: z.array(criterionEvaluationSchema),
  risks: z.array(riskEvaluationSchema),
  strengths: z.array(z.string()),
  concerns: z.array(z.string()),
  followUpQuestions: z.array(z.string()),
  summary: z.string(),
  uncheckedReason: uncheckedReasonSchema.optional(),
  uncheckedDetail: z.string().optional(),
})

const batchCountsSchema: ZodType<RecruitmentBatchCounts> = z.object({
  total: z.number().int().nonnegative(),
  processed: z.number().int().nonnegative(),
  strongMatch: z.number().int().nonnegative(),
  potential: z.number().int().nonnegative(),
  mismatch: z.number().int().nonnegative(),
  unchecked: z.number().int().nonnegative(),
  duplicatesSkipped: z.number().int().nonnegative(),
})

/** Zod validator for a persisted {@link RecruitmentBatchRecord}. */
export const recruitmentBatchRecordSchema: ZodType<RecruitmentBatchRecord> = z.object({
  id: z.string().min(1).transform(value => RecruitmentBatchId(value)),
  sessionId: z.string().min(1).transform(value => value as SessionId).optional(),
  jobId: z.string().min(1).transform(value => RecruitmentJobId(value)),
  jobTitle: z.string().min(1),
  department: z.string(),
  rubricVersion: z.number().int().positive(),
  rubricSnapshot: structuredRubricSchema,
  state: z.enum(['running', 'completed', 'failed', 'cancelled', 'interrupted']),
  backgroundJobId: z.string().min(1).optional(),
  counts: batchCountsSchema,
  candidates: z.array(candidateMatchRecordSchema),
  duplicateFiles: z.array(z.string()),
  createdAtMs: z.number().nonnegative(),
  updatedAtMs: z.number().nonnegative(),
  errorMessage: z.string().optional(),
})

/** Per-record `ctx.storageDomain` specification owning `jobs` and `batches`. */
export const recruitmentDomainSpec = defineDomain({
  name: 'recruitment',
  version: 1,
  layout: 'per-record',
  tables: {
    jobs: domainTable<RecruitmentJobId, RecruitmentJobRecord>(recruitmentJobRecordSchema),
    batches: domainTable<RecruitmentBatchId, RecruitmentBatchRecord>(recruitmentBatchRecordSchema),
  },
})
