/**
 * Pure deterministic rubric normalization, verbatim quote verification,
 * anti-false-rejection knockout rules, weighted 0–100 scoring, and candidate ranking.
 * @module @deepseek-ai/dsh-recruitment/scoring
 */

import { RecruitmentError } from './error.ts'
import type {
  AnchorLevel,
  CandidateEntryId,
  CandidateMatchRecord,
  CandidateTier,
  CriterionEvaluation,
  CriterionStatus,
  KnockoutEvaluation,
  KnockoutRule,
  ParsedResumeSnapshot,
  RawModelCandidateEvaluation,
  RecruitmentBatchCounts,
  RecruitmentCardCandidateRow,
  RiskEvaluation,
  RiskSignalRule,
  RubricCriterion,
  StructuredRubric,
} from './types.ts'

const PRIMARY_SCORE_POOL = 85
const BONUS_SCORE_POOL = 15
const MIN_VERIFIABLE_QUOTE_CHARS = 4
const MAX_FOLLOW_UP_QUESTIONS = 6

/** Thresholds governing deterministic tier classification. */
export interface ScoringThresholds {
  /** Minimum total score (0–100) for `strong_match`; default `75`. */
  readonly strongMatchThreshold: number
  /** Minimum total score (0–100) for `potential`; default `50`. */
  readonly potentialMatchThreshold: number
}

/**
 * Normalize whitespace and CJK/ASCII spacing so verbatim resume quotes survive line-wrap differences.
 * @param text - raw resume or quote text.
 * @returns lowercase collapsed comparison string.
 */
export function normalizeForQuoteMatch(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u00a0\u200b-\u200d\ufeff]+/gu, '')
    .replace(/["""''`「」『』【】（）()[\]<>《》、，。；：！？,.;:!?·•\-_/\\|]+/gu, '')
}

/**
 * Check whether a model-supplied quote exists verbatim in the parsed resume text.
 * @param resumeText - complete extracted resume text.
 * @param quote - substring cited by the model.
 * @returns `true` when the normalized quote has at least 4 characters and appears in `resumeText`.
 */
export function verifyQuoteInResume(resumeText: string, quote: string): boolean {
  const normalizedQuote = normalizeForQuoteMatch(quote)
  if (normalizedQuote.length < MIN_VERIFIABLE_QUOTE_CHARS) return false
  const normalizedResume = normalizeForQuoteMatch(resumeText)
  return normalizedResume.includes(normalizedQuote)
}

function roundTenth(value: number): number {
  return Math.round(value * 10) / 10
}

function clampAnchorLevel(level: number): AnchorLevel {
  if (level >= 3) return 3
  if (level >= 2) return 2
  if (level >= 1) return 1
  return 0
}

function sanitizeId(raw: string, prefix: string, index: number): string {
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_\u4e00-\u9fa5-]+/gu, '-').replace(/^-+|-+$/gu, '')
  return cleaned.length > 0 ? cleaned : `${prefix}-${String(index + 1)}`
}

/**
 * Validate and canonicalize a {@link StructuredRubric}, ensuring unique rule ids and positive weights.
 * @param input - candidate rubric fields.
 * @returns normalized immutable rubric structure.
 */
export function normalizeStructuredRubric(input: {
  readonly knockouts?: readonly KnockoutRule[]
  readonly mustHaves: readonly RubricCriterion[]
  readonly bonusItems?: readonly RubricCriterion[]
  readonly riskSignals?: readonly RiskSignalRule[]
}): StructuredRubric {
  if (input.mustHaves.length === 0) {
    throw new RecruitmentError('RECRUITMENT_INVALID_INPUT', 'A job rubric requires at least one must-have criterion.')
  }
  const seenIds = new Set<string>()
  const uniqueId = (raw: string, prefix: string, index: number): string => {
    const base = sanitizeId(raw, prefix, index)
    let candidate = base
    let suffix = 2
    while (seenIds.has(candidate)) {
      candidate = `${base}-${String(suffix)}`
      suffix += 1
    }
    seenIds.add(candidate)
    return candidate
  }

  const normalizeCriterion = (item: RubricCriterion, prefix: string, index: number): RubricCriterion => {
    const label = item.label.trim()
    if (label.length === 0) {
      throw new RecruitmentError('RECRUITMENT_INVALID_INPUT', `Criterion ${String(index + 1)} label must not be empty.`)
    }
    if (!Number.isFinite(item.weight) || item.weight <= 0) {
      throw new RecruitmentError('RECRUITMENT_INVALID_INPUT', `Criterion "${label}" weight must be a positive number.`)
    }
    return {
      id: uniqueId(item.id, prefix, index),
      label,
      weight: roundTenth(item.weight),
      anchors: {
        level3: item.anchors.level3.trim() || `主导 ${label} 生产落地并取得可量化成果`,
        level2: item.anchors.level2.trim() || `独立负责 ${label} 核心模块研发或业务交付`,
        level1: item.anchors.level1.trim() || `具备 ${label} 基础了解、课程项目或辅助参与经历`,
      },
    }
  }

  const knockouts: KnockoutRule[] = (input.knockouts ?? []).map((rule, index) => {
    const label = rule.label.trim()
    if (label.length === 0) {
      throw new RecruitmentError('RECRUITMENT_INVALID_INPUT', `Knockout rule ${String(index + 1)} label must not be empty.`)
    }
    const question = rule.verificationQuestion?.trim()
    return {
      id: uniqueId(rule.id, 'ko', index),
      label,
      ...(question !== undefined && question.length > 0 ? { verificationQuestion: question } : {}),
    }
  })

  const mustHaves = input.mustHaves.map((item, index) => normalizeCriterion(item, 'must', index))
  const bonusItems = (input.bonusItems ?? []).map((item, index) => normalizeCriterion(item, 'bonus', index))
  const riskSignals: RiskSignalRule[] = (input.riskSignals ?? []).map((rule, index) => {
    const label = rule.label.trim()
    if (label.length === 0) {
      throw new RecruitmentError('RECRUITMENT_INVALID_INPUT', `Risk rule ${String(index + 1)} label must not be empty.`)
    }
    return { id: uniqueId(rule.id, 'risk', index), label }
  })

  return { knockouts, mustHaves, bonusItems, riskSignals }
}

/**
 * Fallback candidate display name derived from the source filename stem.
 * @param fileName - resume filename with extension.
 * @returns sanitized stem suitable as a candidate display name.
 */
export function fallbackCandidateName(fileName: string): string {
  const base = fileName.split(/[\\/]/u).at(-1)!
  const dot = base.lastIndexOf('.')
  const stem = (dot > 0 ? base.slice(0, dot) : base).trim()
  return stem.length > 0 ? stem : '未命名候选人'
}

function nonEmpty(value: string | undefined, fallback: string): string {
  const trimmed = (value ?? '').trim()
  return trimmed.length > 0 ? trimmed : fallback
}

/**
 * Construct an `unchecked` candidate entry without classifying the candidate as a mismatch.
 * @param candidateId - branded candidate id.
 * @param resume - parsed resume snapshot carrying `uncheckedReason` and `uncheckedDetail`.
 * @returns complete `unchecked` candidate record with `totalScore: null`.
 */
export function buildUncheckedCandidate(
  candidateId: CandidateEntryId,
  resume: ParsedResumeSnapshot,
): CandidateMatchRecord {
  const detail = resume.uncheckedDetail ?? '简历文档无法完整解析或核验，需人工打开原文件复核'
  return {
    candidateId,
    candidateName: fallbackCandidateName(resume.fileName),
    profileSummary: '待人工核验',
    sourceFileName: resume.fileName,
    resume,
    tier: 'unchecked',
    totalScore: null,
    mustHaveScore: 0,
    bonusScore: 0,
    knockoutTriggered: false,
    knockouts: [],
    criteria: [],
    risks: [],
    strengths: [],
    concerns: [detail],
    followUpQuestions: ['请人工打开原始简历核对内容后再决定是否安排初筛沟通'],
    summary: detail,
    ...(resume.uncheckedReason === undefined ? {} : { uncheckedReason: resume.uncheckedReason }),
    uncheckedDetail: detail,
  }
}

/**
 * Verify model evidence against the parsed resume and compute deterministic scores, tier, and follow-up questions.
 * @param params - candidate identity, parsed resume, active rubric, raw model output, and tier thresholds.
 * @returns deterministic {@link CandidateMatchRecord}.
 */
export function computeCandidateAssessment(params: {
  readonly candidateId: CandidateEntryId
  readonly resume: ParsedResumeSnapshot
  readonly rubric: StructuredRubric
  readonly raw: RawModelCandidateEvaluation
  readonly thresholds: ScoringThresholds
}): CandidateMatchRecord {
  const { candidateId, resume, rubric, raw, thresholds } = params
  if (resume.uncheckedReason !== undefined) {
    return buildUncheckedCandidate(candidateId, resume)
  }

  const followUps: string[] = []
  const concerns: string[] = []
  const strengths: string[] = []
  const pushQuestion = (question: string): void => {
    const trimmed = question.trim()
    if (trimmed.length > 0 && !followUps.includes(trimmed) && followUps.length < MAX_FOLLOW_UP_QUESTIONS) {
      followUps.push(trimmed)
    }
  }

  const rawKnockoutById = new Map((raw.knockouts ?? []).map(item => [item.ruleId, item]))
  const knockouts: KnockoutEvaluation[] = rubric.knockouts.map((rule) => {
    const found = rawKnockoutById.get(rule.id)
    const quote = (found?.quote ?? '').trim()
    const location = (found?.location ?? '').trim()
    const verified = quote.length > 0 && verifyQuoteInResume(resume.text, quote)
    const defaultQuestion = rule.verificationQuestion ?? `请核实候选人是否满足硬性要求：${rule.label}`

    if (found?.status === 'violated') {
      if (verified) {
        concerns.push(`触发硬性门槛：${rule.label}`)
        return {
          ruleId: rule.id,
          label: rule.label,
          status: 'violated',
          quote,
          location: nonEmpty(location, '原文'),
          evidenceVerified: true,
          note: nonEmpty(found.note, '简历原文存在明确不满足硬性门槛的事实'),
        }
      }
      concerns.push(`待核实硬性门槛：${rule.label}（缺乏原文反向证据，未直接淘汰）`)
      pushQuestion(defaultQuestion)
      return {
        ruleId: rule.id,
        label: rule.label,
        status: 'unknown',
        quote: '',
        location: '',
        evidenceVerified: false,
        note: '简历未提供可核验的明确反向事实，转为初筛追问项',
      }
    }

    if (found?.status === 'passed' && verified) {
      return {
        ruleId: rule.id,
        label: rule.label,
        status: 'passed',
        quote,
        location: nonEmpty(location, '原文'),
        evidenceVerified: true,
        note: nonEmpty(found.note, '已核验满足硬性要求'),
      }
    }

    concerns.push(`简历未明确提及：${rule.label}`)
    pushQuestion(defaultQuestion)
    return {
      ruleId: rule.id,
      label: rule.label,
      status: 'unknown',
      quote: '',
      location: '',
      evidenceVerified: false,
      note: nonEmpty(found?.note, '简历未明确提及，需电话初筛确认'),
    }
  })

  const knockoutTriggered = knockouts.some(item => item.status === 'violated' && item.evidenceVerified)

  const rawCriteriaById = new Map((raw.criteria ?? []).map(item => [item.criterionId, item]))
  const evaluatePool = (
    items: readonly RubricCriterion[],
    kind: 'must_have' | 'bonus',
    poolPoints: number,
  ): CriterionEvaluation[] => {
    if (items.length === 0) return []
    const totalWeight = items.reduce((sum, item) => sum + item.weight, 0)
    return items.map((criterion) => {
      const maxPoints = roundTenth((criterion.weight / totalWeight) * poolPoints)
      const found = rawCriteriaById.get(criterion.id)
      const quote = (found?.quote ?? '').trim()
      const location = (found?.location ?? '').trim()
      const verified = quote.length > 0 && verifyQuoteInResume(resume.text, quote)
      let level: AnchorLevel = found === undefined ? 0 : clampAnchorLevel(found.level)
      let status: CriterionStatus = found?.status ?? 'unknown'
      let note = (found?.note ?? '').trim()

      if (level >= 2 && !verified) {
        level = quote.length > 0 ? 1 : 0
        status = 'unknown'
        note = note.length > 0
          ? `${note}（未能在简历原文核验逐字引用，已自动降级待核实）`
          : '高分判定缺少可核验的简历原文引用，已自动降级待核实'
        concerns.push(`证据待核实：${criterion.label}`)
        pushQuestion(`请结合具体项目追问候选人在「${criterion.label}」上的实际职责与量化产出`)
      } else if (status === 'unknown' && level === 0) {
        if (kind === 'must_have') {
          concerns.push(`简历未展开：${criterion.label}`)
          pushQuestion(`简历未充分体现「${criterion.label}」，请确认是否有相关生产实践经验`)
        }
      } else if (level >= 2 && verified) {
        strengths.push(criterion.label)
      } else if (kind === 'must_have' && level <= 1) {
        concerns.push(`匹配偏弱：${criterion.label}`)
      }

      const awardedPoints = roundTenth((maxPoints * level) / 3)
      return {
        criterionId: criterion.id,
        label: criterion.label,
        kind,
        weight: criterion.weight,
        status,
        level,
        maxPoints,
        awardedPoints,
        quote: verified ? quote : '',
        location: verified ? nonEmpty(location, '原文') : '',
        evidenceVerified: verified,
        note: nonEmpty(note, level === 0 ? '未见相关经历支撑' : '已按原文证据锚定等级'),
      }
    })
  }

  const mustHaveEvaluations = evaluatePool(rubric.mustHaves, 'must_have', PRIMARY_SCORE_POOL)
  const bonusEvaluations = evaluatePool(rubric.bonusItems, 'bonus', BONUS_SCORE_POOL)
  const criteria = [...mustHaveEvaluations, ...bonusEvaluations]

  const rawRiskById = new Map((raw.risks ?? []).map(item => [item.ruleId, item]))
  const risks: RiskEvaluation[] = rubric.riskSignals.map((rule) => {
    const found = rawRiskById.get(rule.id)
    const quote = (found?.quote ?? '').trim()
    const verified = quote.length > 0 && verifyQuoteInResume(resume.text, quote)
    const observed = found?.observed === true && verified
    if (observed) {
      concerns.push(`关注点：${rule.label}`)
      pushQuestion(`请就简历中的「${rule.label}」（${quote.slice(0, 36)}）了解具体背景原因`)
    }
    return {
      ruleId: rule.id,
      label: rule.label,
      observed,
      quote: observed ? quote : '',
      location: observed ? nonEmpty(found?.location, '原文') : '',
      note: observed ? nonEmpty(found?.note, '建议面谈核实背景') : '未发现明显异常信号',
    }
  })

  for (const question of raw.followUpQuestions ?? []) {
    pushQuestion(question)
  }

  const mustHaveScore = Math.min(
    PRIMARY_SCORE_POOL,
    roundTenth(mustHaveEvaluations.reduce((sum, item) => sum + item.awardedPoints, 0)),
  )
  const bonusScore = Math.min(
    BONUS_SCORE_POOL,
    roundTenth(bonusEvaluations.reduce((sum, item) => sum + item.awardedPoints, 0)),
  )
  const totalScore = Math.min(100, Math.max(0, roundTenth(mustHaveScore + bonusScore)))

  const maxMustWeight = Math.max(...rubric.mustHaves.map(item => item.weight))
  const missingTopCore = mustHaveEvaluations.some(
    item => item.weight >= maxMustWeight * 0.8 && item.level === 0 && item.status === 'unmet',
  )

  let tier: CandidateTier
  if (knockoutTriggered) {
    tier = 'mismatch'
  } else if (totalScore >= thresholds.strongMatchThreshold && !missingTopCore) {
    tier = 'strong_match'
  } else if (totalScore >= thresholds.potentialMatchThreshold) {
    tier = 'potential'
  } else {
    tier = 'mismatch'
  }

  const candidateName = (raw.candidateName ?? '').trim() || fallbackCandidateName(resume.fileName)
  const profileSummary = (raw.profileSummary ?? '').trim() || '简历摘要未提取'
  const summary = (raw.summary ?? '').trim()
    || (knockoutTriggered
      ? '触发岗位硬性门槛，不建议进入下一轮'
      : `核心项得分 ${String(mustHaveScore)}/${String(PRIMARY_SCORE_POOL)}，加分项 ${String(bonusScore)}/${String(BONUS_SCORE_POOL)}`)

  return {
    candidateId,
    candidateName,
    profileSummary,
    sourceFileName: resume.fileName,
    resume,
    tier,
    totalScore,
    mustHaveScore,
    bonusScore,
    knockoutTriggered,
    knockouts,
    criteria,
    risks,
    strengths: strengths.slice(0, 5),
    concerns: concerns.slice(0, 5),
    followUpQuestions: followUps,
    summary,
  }
}

const TIER_RANK: Readonly<Record<CandidateTier, number>> = {
  strong_match: 0,
  potential: 1,
  unchecked: 2,
  mismatch: 3,
}

/**
 * Order candidates deterministically: `strong_match` -> `potential` -> `unchecked` -> `mismatch`, descending score.
 * @param candidates - unsorted candidate records.
 * @returns newly sorted candidate array.
 */
export function sortCandidates(candidates: readonly CandidateMatchRecord[]): CandidateMatchRecord[] {
  return [...candidates].sort((left, right) => {
    const tierDiff = TIER_RANK[left.tier] - TIER_RANK[right.tier]
    if (tierDiff !== 0) return tierDiff
    const leftScore = left.totalScore ?? -1
    const rightScore = right.totalScore ?? -1
    if (rightScore !== leftScore) return rightScore - leftScore
    return left.candidateId.localeCompare(right.candidateId)
  })
}

/**
 * Compute aggregate tier and progress counts for a batch.
 * @param total - total deduplicated candidate count.
 * @param candidates - evaluated candidate records so far.
 * @param duplicatesSkipped - duplicate files skipped during intake.
 * @returns aggregate {@link RecruitmentBatchCounts}.
 */
export function summarizeBatchCounts(
  total: number,
  candidates: readonly CandidateMatchRecord[],
  duplicatesSkipped: number,
): RecruitmentBatchCounts {
  let strongMatch = 0
  let potential = 0
  let mismatch = 0
  let unchecked = 0
  for (const candidate of candidates) {
    switch (candidate.tier) {
      case 'strong_match': strongMatch += 1; break
      case 'potential': potential += 1; break
      case 'mismatch': mismatch += 1; break
      case 'unchecked': unchecked += 1; break
    }
  }
  return {
    total,
    processed: candidates.length,
    strongMatch,
    potential,
    mismatch,
    unchecked,
    duplicatesSkipped,
  }
}

/**
 * Project one {@link CandidateMatchRecord} into a bounded replayable row for Web cards.
 * @param candidate - full persisted candidate evaluation.
 * @returns compact card row without the complete raw resume text.
 */
export function projectCardCandidateRow(candidate: CandidateMatchRecord): RecruitmentCardCandidateRow {
  const topQuotes = [
    ...candidate.knockouts
      .filter(item => item.evidenceVerified && item.quote.length > 0)
      .map(item => ({
        label: `[硬门槛] ${item.label}`,
        status: item.status,
        points: item.status === 'violated' ? '一票否决' : '通过',
        quote: item.quote.slice(0, 180),
        location: item.location,
      })),
    ...candidate.criteria
      .filter(item => item.evidenceVerified && item.quote.length > 0)
      .sort((left, right) => right.awardedPoints - left.awardedPoints)
      .slice(0, 4)
      .map(item => ({
        label: item.label,
        status: item.status,
        points: `${String(item.awardedPoints)}/${String(item.maxPoints)}`,
        quote: item.quote.slice(0, 180),
        location: item.location,
      })),
  ].slice(0, 5)

  return {
    candidateId: candidate.candidateId,
    candidateName: candidate.candidateName,
    profileSummary: candidate.profileSummary,
    sourceFileName: candidate.sourceFileName,
    tier: candidate.tier,
    totalScore: candidate.totalScore,
    knockoutTriggered: candidate.knockoutTriggered,
    strengths: [...candidate.strengths],
    concerns: [...candidate.concerns],
    followUpQuestions: [...candidate.followUpQuestions],
    summary: candidate.summary,
    ...(candidate.uncheckedDetail === undefined ? {} : { uncheckedDetail: candidate.uncheckedDetail }),
    topQuotes,
  }
}
