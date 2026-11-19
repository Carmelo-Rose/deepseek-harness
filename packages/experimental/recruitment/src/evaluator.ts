/**
 * Isolated auxiliary `ctx.llm` calls (`temperature: 0`, `purpose: 'recruitment-scoring'`)
 * for compiling raw JD prose into structured rubrics, transcribing scanned resume pages,
 * and evaluating single candidates with ignorable Session audit records.
 * @module @deepseek-ai/dsh-recruitment/evaluator
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import { BlockAssembler, createUserMessage, type ContentBlock, type GenerateOptions, type LlmRuntime } from '@deepseek-ai/dsh-llm'
import { appendPluginRecord, type Session, type SessionStore } from '@deepseek-ai/dsh-session'
import { deepFreeze } from '@deepseek-ai/dsh-util-values'
import { RecruitmentError } from './error.ts'
import { normalizeStructuredRubric } from './scoring.ts'
import type {
  CriterionStatus,
  KnockoutStatus,
  ParsedResumeSnapshot,
  RawModelCandidateEvaluation,
  RecruitmentJobRecord,
  RecruitmentScoringAuditRecord,
  RubricCriterion,
  StructuredRubric,
} from './types.ts'

/** Resolved `{ provider, model }` route used for auxiliary recruitment model requests. */
export interface ScoringModelRoute {
  readonly provider: string
  readonly model: string
}

const RUBRIC_SYSTEM_PROMPT = [
  '你是严谨的企业招聘评估架构师。请将输入的岗位描述（JD）拆解为结构化评分标尺 JSON，只输出合法 JSON 对象，不要包含解释文字。',
  'JSON 结构必须严格包含：',
  '- knockouts: 数组，仅收录客观硬性一票否决条件（如法定执业资格、明确最低学历/年限硬性要求），每项含 { id, label, verificationQuestion }。',
  '- mustHaves: 数组（3 至 6 项核心胜任力），每项含 { id, label, weight (正数), anchors: { level3, level2, level1 } }，其中 level3 为主导生产落地且有量化结果，level2 为独立负责核心模块，level1 为基础了解或辅助参与。',
  '- bonusItems: 数组（0 至 4 项加分项），结构同 mustHaves。',
  '- riskSignals: 数组（1 至 3 项背景关注点，如频繁短任期或较长职业空窗），每项含 { id, label }。',
].join('\n')

const CANDIDATE_EVAL_SYSTEM_PROMPT = [
  '你是客观、基于证据的招聘初筛评估员。你每次只独立评估一份候选人简历，严格对照给定岗位标尺输出 JSON，禁止任何猜测或脑补。',
  '核心防误判规则：',
  '1. 硬门槛（knockouts）：只有简历原文出现明确相反事实（例如要求本科但原文写明大专）才能标为 "violated" 并附原文逐字 quote；若简历未提及（例如未写期望薪资或某细分证书），必须标为 "unknown"，绝不能判为 "violated"。',
  '2. 核心项与加分项（criteria）：level 取 0/1/2/3。凡是给 level >= 2，quote 字段必须逐字摘抄简历原文中的真实句子（不得改写或省略中间词），location 填写如 "Page 1"；没有原文证据支撑时只能给 level 0 或 1 并标 status 为 "unknown" 或 "unmet"。',
  '3. 只输出单个 JSON 对象：{ candidateName, profileSummary, summary, knockouts: [{ ruleId, status, quote, location, note }], criteria: [{ criterionId, status, level, quote, location, note }], risks: [{ ruleId, observed, quote, location, note }], followUpQuestions: [string] }。',
].join('\n')

const VISION_OCR_SYSTEM_PROMPT =
  '请逐页完整提取该简历图像中的所有可见文字（保留姓名、联系方式、教育经历、工作时间段、公司职位、项目描述与量化指标），每页以 [Page N] 开头，忠实原文输出纯文本，不要总结或改写。'

/**
 * Resolve the model route for auxiliary recruitment calls from explicit config, active Agent, or mounted providers.
 * @param llm - mounted LlmRuntime.
 * @param options - optional explicit provider/model override and calling Agent.
 * @returns resolved {@link ScoringModelRoute}.
 */
export async function resolveScoringRoute(
  llm: LlmRuntime | undefined,
  options: {
    readonly configuredProvider?: string | undefined
    readonly configuredModel?: string | undefined
    readonly agent?: Agent | undefined
    readonly signal: AbortSignal
  },
): Promise<ScoringModelRoute> {
  if (llm === undefined) {
    throw new RecruitmentError('RECRUITMENT_MODEL_FAILED', 'No LLM runtime service is mounted for recruitment scoring.')
  }
  const header = options.agent?.session.requestHeader()?.config
  const candidateProvider = options.configuredProvider ?? header?.provider ?? options.agent?.options.provider ?? llm.listProviders()[0]?.id
  if (candidateProvider === undefined) {
    throw new RecruitmentError('RECRUITMENT_MODEL_FAILED', 'No model provider is registered on ctx.llm.')
  }
  const candidateModel = options.configuredModel ?? header?.model ?? options.agent?.options.model ?? (await llm.listModels(candidateProvider))[0]?.id
  if (candidateModel === undefined) {
    throw new RecruitmentError('RECRUITMENT_MODEL_FAILED', `Provider "${candidateProvider}" returned no models for recruitment scoring.`)
  }
  return { provider: candidateProvider, model: candidateModel }
}

/**
 * Check whether the selected model route declares image input modality.
 * @param llm - mounted LlmRuntime.
 * @param route - resolved provider and model.
 * @param signal - cancellation signal.
 * @returns `true` when the model declares `'image'` in `inputModalities`.
 */
export async function routeSupportsVision(
  llm: LlmRuntime | undefined,
  route: ScoringModelRoute,
  signal: AbortSignal,
): Promise<boolean> {
  if (llm === undefined) return false
  try {
    const info = await llm.resolveModelInfo(route.provider, route.model, signal)
    return (info.inputModalities ?? []).includes('image')
  } catch {
    return false
  }
}

async function runAuxiliaryLlmText(params: {
  readonly llm: LlmRuntime
  readonly sessions?: SessionStore | undefined
  readonly session?: Session | undefined
  readonly audit: RecruitmentScoringAuditRecord
  readonly system: string
  readonly content: ContentBlock[]
  readonly signal: AbortSignal
}): Promise<string> {
  const { llm, sessions, session, audit, system, content, signal } = params
  signal.throwIfAborted()

  if (session !== undefined) {
    appendPluginRecord(session, 'plugin:recruitment/scoring-audit', deepFreeze({ ...audit }))
    await sessions?.flush(session)
  }

  const userMsg = createUserMessage({
    content,
    source: { kind: 'user' },
  })
  const options: GenerateOptions = deepFreeze({
    provider: audit.provider,
    model: audit.model,
    system,
    messages: [userMsg],
    temperature: 0,
    ...(session === undefined ? {} : { sessionId: session.id }),
    purpose: 'recruitment-scoring',
    signal,
  })

  const assembler = new BlockAssembler()
  let finished = false
  for await (const chunk of llm.stream(options)) {
    assembler.push(chunk)
    if (chunk.type === 'finish') {
      finished = true
      if (chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted') {
        throw new RecruitmentError(
          'RECRUITMENT_MODEL_FAILED',
          `Recruitment model call ended with ${chunk.reason.kind} (${chunk.reason.failure.code}): ${chunk.reason.failure.message}`,
        )
      }
    }
  }
  if (!finished) {
    throw new RecruitmentError('RECRUITMENT_MODEL_FAILED', 'Recruitment model stream ended without a terminal finish chunk.')
  }
  return assembler
    .blocks()
    .filter((block): block is Extract<ContentBlock, { readonly type: 'text' }> => block.type === 'text')
    .map(block => block.text)
    .join('')
    .trim()
}

/**
 * Extract and parse a JSON object from plain or Markdown-fenced model output.
 * @param text - raw model response text.
 * @returns parsed plain record.
 */
export function extractJsonObject(text: string): Record<string, unknown> {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/iu.exec(text)
  const candidate = (fenced?.[1] ?? text).trim()
  const firstBrace = candidate.indexOf('{')
  const lastBrace = candidate.lastIndexOf('}')
  const slice = firstBrace >= 0 && lastBrace > firstBrace
    ? candidate.slice(firstBrace, lastBrace + 1)
    : candidate
  let parsed: unknown
  try {
    parsed = JSON.parse(slice)
  } catch (error) {
    throw new RecruitmentError('RECRUITMENT_MODEL_FAILED', 'Model did not return valid JSON output.', { cause: error })
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new RecruitmentError('RECRUITMENT_MODEL_FAILED', 'Model JSON output must be an object.')
  }
  return parsed as Record<string, unknown>
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asRecordArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isPlainRecord) : []
}

function strProp(obj: Record<string, unknown>, key: string): string | undefined {
  const val = obj[key]
  return typeof val === 'string' ? val : undefined
}

function parseRawCriterionList(value: unknown, prefix: string, defaultWeight: number): RubricCriterion[] {
  return asRecordArray(value).map((item, idx) => {
    const anchorsObj = isPlainRecord(item.anchors) ? item.anchors : {}
    return {
      id: strProp(item, 'id') ?? `${prefix}-${String(idx + 1)}`,
      label: strProp(item, 'label') ?? '',
      weight: typeof item.weight === 'number' ? item.weight : defaultWeight,
      anchors: {
        level3: strProp(anchorsObj, 'level3') ?? '',
        level2: strProp(anchorsObj, 'level2') ?? '',
        level1: strProp(anchorsObj, 'level1') ?? '',
      },
    }
  })
}

/**
 * Compile raw JD prose into a validated {@link StructuredRubric} using `ctx.llm`.
 * @param params - LLM service, route, job metadata, raw JD text, and optional Session for audit logging.
 * @returns validated {@link StructuredRubric}.
 */
export async function compileRubricFromJd(params: {
  readonly llm: LlmRuntime
  readonly route: ScoringModelRoute
  readonly jobId: string
  readonly title: string
  readonly department: string
  readonly jdText: string
  readonly rubricVersion: number
  readonly sessions?: SessionStore | undefined
  readonly session?: Session | undefined
  readonly signal: AbortSignal
}): Promise<StructuredRubric> {
  const prompt = [
    `岗位名称：${params.title}`,
    params.department.length > 0 ? `所属部门：${params.department}` : '',
    '岗位描述（JD）原文：',
    params.jdText,
  ].filter(line => line.length > 0).join('\n')

  const rawText = await runAuxiliaryLlmText({
    llm: params.llm,
    sessions: params.sessions,
    session: params.session,
    audit: {
      operation: 'compile-rubric',
      jobId: params.jobId,
      provider: params.route.provider,
      model: params.route.model,
      rubricVersion: params.rubricVersion,
    },
    system: RUBRIC_SYSTEM_PROMPT,
    content: [{ type: 'text', text: prompt }],
    signal: params.signal,
  })

  const obj = extractJsonObject(rawText)
  const mustHaves = parseRawCriterionList(obj.mustHaves, 'must', 20)
  const bonusItems = parseRawCriterionList(obj.bonusItems, 'bonus', 10)
  const knockouts = asRecordArray(obj.knockouts).map((item, idx) => ({
    id: asString(item.id) ?? `ko-${String(idx + 1)}`,
    label: asString(item.label) ?? '',
    verificationQuestion: asString(item.verificationQuestion),
  }))
  const riskSignals = asRecordArray(obj.riskSignals).map((item, idx) => ({
    id: asString(item.id) ?? `risk-${String(idx + 1)}`,
    label: asString(item.label) ?? '',
  }))

  return normalizeStructuredRubric({ knockouts, mustHaves, bonusItems, riskSignals })
}

/**
 * Transcribe rendered scanned resume page images into plain text via `ctx.llm`.
 * @param params - LLM service, vision-capable route, page image refs, and audit metadata.
 * @returns transcribed UTF-8 text.
 */
export async function transcribeResumeImages(params: {
  readonly llm: LlmRuntime
  readonly route: ScoringModelRoute
  readonly images: readonly ImageAttachmentRef[]
  readonly fileName: string
  readonly jobId: string
  readonly batchId: string
  readonly rubricVersion: number
  readonly sessions?: SessionStore | undefined
  readonly session?: Session | undefined
  readonly signal: AbortSignal
}): Promise<string> {
  const content: ContentBlock[] = [
    { type: 'text', text: `文件名：${params.fileName}\n请逐页完整识别以下简历图片中的全部文字：` },
    ...params.images.map(attachment => ({ type: 'image' as const, attachment })),
  ]
  return runAuxiliaryLlmText({
    llm: params.llm,
    sessions: params.sessions,
    session: params.session,
    audit: {
      operation: 'vision-ocr',
      jobId: params.jobId,
      batchId: params.batchId,
      provider: params.route.provider,
      model: params.route.model,
      rubricVersion: params.rubricVersion,
    },
    system: VISION_OCR_SYSTEM_PROMPT,
    content,
    signal: params.signal,
  })
}

const VALID_KNOCKOUT_STATUSES = new Set<KnockoutStatus>(['passed', 'violated', 'unknown'])
const VALID_CRITERION_STATUSES = new Set<CriterionStatus>(['met', 'partial', 'unmet', 'unknown'])

/**
 * Evaluate one parsed resume against a job rubric in an isolated zero-temperature request.
 * @param params - LLM service, route, job record, batch/candidate ids, parsed resume, and optional Session.
 * @returns structured {@link RawModelCandidateEvaluation} ready for quote verification and deterministic scoring.
 */
export async function evaluateResumeWithModel(params: {
  readonly llm: LlmRuntime
  readonly route: ScoringModelRoute
  readonly job: RecruitmentJobRecord
  readonly batchId: string
  readonly candidateId: string
  readonly resume: ParsedResumeSnapshot
  readonly sessions?: SessionStore | undefined
  readonly session?: Session | undefined
  readonly signal: AbortSignal
}): Promise<RawModelCandidateEvaluation> {
  const deptLabel = params.job.department.length > 0 ? `（${params.job.department}）` : ''
  const prompt = [
    `评估岗位：${params.job.title}${deptLabel}`,
    `标尺版本：v${String(params.job.rubricVersion)}`,
    '结构化评分标尺 JSON：',
    JSON.stringify(params.job.rubric, null, 2),
    '---',
    `候选人简历文件名：${params.resume.fileName}`,
    '候选人简历解析原文（quote 字段必须严格从此原文逐字截取）：',
    params.resume.text,
  ].join('\n')

  const responseText = await runAuxiliaryLlmText({
    llm: params.llm,
    sessions: params.sessions,
    session: params.session,
    audit: {
      operation: 'score-candidate',
      jobId: params.job.id,
      batchId: params.batchId,
      candidateId: params.candidateId,
      provider: params.route.provider,
      model: params.route.model,
      rubricVersion: params.job.rubricVersion,
    },
    system: CANDIDATE_EVAL_SYSTEM_PROMPT,
    content: [{ type: 'text', text: prompt }],
    signal: params.signal,
  })

  const obj = extractJsonObject(responseText)
  const knockouts = asRecordArray(obj.knockouts).map((item) => {
    const rawStatus = asString(item.status)
    const status: KnockoutStatus = rawStatus !== undefined && VALID_KNOCKOUT_STATUSES.has(rawStatus as KnockoutStatus)
      ? rawStatus as KnockoutStatus
      : 'unknown'
    return {
      ruleId: asString(item.ruleId) ?? '',
      status,
      quote: asString(item.quote),
      location: asString(item.location),
      note: asString(item.note),
    }
  })

  const criteria = asRecordArray(obj.criteria).map((item) => {
    const rawStatus = asString(item.status)
    const status: CriterionStatus = rawStatus !== undefined && VALID_CRITERION_STATUSES.has(rawStatus as CriterionStatus)
      ? rawStatus as CriterionStatus
      : 'unknown'
    return {
      criterionId: asString(item.criterionId) ?? '',
      status,
      level: typeof item.level === 'number' && Number.isFinite(item.level) ? item.level : 0,
      quote: asString(item.quote),
      location: asString(item.location),
      note: asString(item.note),
    }
  })

  const risks = asRecordArray(obj.risks).map(item => ({
    ruleId: asString(item.ruleId) ?? '',
    observed: item.observed === true,
    quote: asString(item.quote),
    location: asString(item.location),
    note: asString(item.note),
  }))

  const followUpQuestions = Array.isArray(obj.followUpQuestions)
    ? obj.followUpQuestions.filter((q): q is string => typeof q === 'string')
    : []

  return {
    candidateName: asString(obj.candidateName),
    profileSummary: asString(obj.profileSummary),
    summary: asString(obj.summary),
    knockouts,
    criteria,
    risks,
    followUpQuestions,
  }
}
