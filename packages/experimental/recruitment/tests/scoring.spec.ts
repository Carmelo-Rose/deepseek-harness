import { describe, expect, it } from 'vitest'
import { CandidateEntryId, RecruitmentBatchId, RecruitmentError, RecruitmentJobId } from '../src/error.ts'
import {
  buildUncheckedCandidate,
  computeCandidateAssessment,
  fallbackCandidateName,
  normalizeForQuoteMatch,
  normalizeStructuredRubric,
  projectCardCandidateRow,
  sortCandidates,
  summarizeBatchCounts,
  verifyQuoteInResume,
} from '../src/scoring.ts'
import type { ParsedResumeSnapshot, StructuredRubric } from '../src/types.ts'

const SAMPLE_RUBRIC: StructuredRubric = normalizeStructuredRubric({
  knockouts: [
    {
      id: 'degree-bachelor',
      label: '全日制本科及以上学历',
      verificationQuestion: '请确认候选人最高统招学历是否为本科及以上？',
    },
    {
      id: 'salary-cap',
      label: '期望年薪不超过 80 万',
    },
  ],
  mustHaves: [
    {
      id: 'distributed-backend',
      label: '分布式高并发后端架构',
      weight: 50,
      anchors: {
        level3: '主导日活千万级分布式服务架构演进并取得延迟或稳定性量化成果',
        level2: '独立负责核心微服务模块生产研发与线上治理',
        level1: '仅参与基础接口开发或校内项目',
      },
    },
    {
      id: 'search-rec',
      label: '搜索推荐工程落地',
      weight: 35,
      anchors: {
        level3: '主导召回或粗排链路改造带来核心指标正向增长',
        level2: '独立维护在线检索服务',
        level1: '了解基础向量检索概念',
      },
    },
  ],
  bonusItems: [
    {
      id: 'open-source',
      label: '开源社区贡献',
      weight: 15,
      anchors: {
        level3: '知名开源项目 Maintainer',
        level2: '合入多个核心 PR',
        level1: '提交过小型文档或修复补丁',
      },
    },
  ],
  riskSignals: [
    { id: 'short-tenure', label: '连续两段工作不满一年' },
  ],
})

const SAMPLE_RESUME: ParsedResumeSnapshot = {
  fileName: '张三-高级后端工程师.pdf',
  extension: 'pdf',
  bytes: 4096,
  sha256: 'abc123',
  extractionMethod: 'pdf-text-layer',
  text: [
    '[Page 1]',
    '姓名：张三 | 浙江大学 计算机科学与技术 全日制本科（2018-2022）',
    '工作经历：2022.07 - 至今 某互联网公司 高级后端研发工程师',
    '核心项目：主导交易核心分布式网关重构，峰值 QPS 18 万，P99 延迟降低 42%。',
    '负责在线商品检索召回服务迭代，支撑双十一流量洪峰零故障。',
    '2021.09 - 2022.02 某创业团队 实习研发（5个月）；2022.03 - 2022.06 某实验室 短期助理（3个月）。',
    'GitHub 向主流 RPC 框架合入 6 个性能优化 PR。',
  ].join('\n'),
}

describe('branded identifiers and rubric validation', () => {
  it('validates non-empty branded identifiers and preserves error codes', () => {
    expect(RecruitmentJobId('  backend-01  ')).toBe('backend-01')
    expect(RecruitmentBatchId(' batch-01 ')).toBe('batch-01')
    expect(CandidateEntryId(' cand-01 ')).toBe('cand-01')
    expect(() => RecruitmentJobId('   ')).toThrowError(RecruitmentError)
    expect(() => RecruitmentJobId('bad/id!')).toThrow(/ASCII letters/)
    expect(() => RecruitmentBatchId('')).toThrow(/Batch id must not be empty/)
    expect(() => CandidateEntryId('')).toThrow(/Candidate id must not be empty/)
    expect(fallbackCandidateName('plainname')).toBe('plainname')
  })

  it('rejects empty mustHaves, blank labels, non-positive weights, and deduplicates colliding ids', () => {
    expect(() => normalizeStructuredRubric({ mustHaves: [] })).toThrow(/at least one must-have/)
    expect(() => normalizeStructuredRubric({
      mustHaves: [{ id: 'a', label: '   ', weight: 10, anchors: { level3: '3', level2: '2', level1: '1' } }],
    })).toThrow(/label must not be empty/)
    expect(() => normalizeStructuredRubric({
      mustHaves: [{ id: 'a', label: 'Go', weight: 0, anchors: { level3: '3', level2: '2', level1: '1' } }],
    })).toThrow(/positive number/)
    expect(() => normalizeStructuredRubric({
      knockouts: [{ id: 'k', label: '' }],
      mustHaves: [{ id: 'a', label: 'Go', weight: 10, anchors: { level3: '3', level2: '2', level1: '1' } }],
    })).toThrow(/Knockout rule 1 label/)
    expect(() => normalizeStructuredRubric({
      riskSignals: [{ id: 'r', label: ' ' }],
      mustHaves: [{ id: 'a', label: 'Go', weight: 10, anchors: { level3: '3', level2: '2', level1: '1' } }],
    })).toThrow(/Risk rule 1 label/)

    const deduped = normalizeStructuredRubric({
      knockouts: [{ id: 'dup', label: '硬门槛A' }],
      mustHaves: [
        { id: 'dup', label: 'Go研发', weight: 10, anchors: { level3: '', level2: '', level1: '' } },
        { id: '!!!', label: 'Rust研发', weight: 10, anchors: { level3: 'L3', level2: 'L2', level1: 'L1' } },
      ],
    })
    expect(deduped.knockouts[0]?.id).toBe('dup')
    expect(deduped.mustHaves[0]?.id).toBe('dup-2')
    expect(deduped.mustHaves[1]?.id).toBe('must-2')
    expect(deduped.mustHaves[0]?.anchors.level3).toContain('Go研发')
  })
})

describe('verbatim quote verification and anti-hallucination scoring', () => {
  it('matches quotes across whitespace/punctuation differences and rejects short or fabricated quotes', () => {
    expect(normalizeForQuoteMatch('P99 延迟降低 42%！')).toBe('p99延迟降低42%')
    expect(verifyQuoteInResume(SAMPLE_RESUME.text, '主导交易核心分布式网关重构，峰值 QPS 18 万，P99 延迟降低 42%')).toBe(true)
    expect(verifyQuoteInResume(SAMPLE_RESUME.text, '本科')).toBe(false)
    expect(verifyQuoteInResume(SAMPLE_RESUME.text, '主导推荐大模型百亿参数训练并提升 GMV 30%')).toBe(false)
  })

  it('computes deterministic strong_match scores and converts omitted knockouts into follow-up questions', () => {
    const record = computeCandidateAssessment({
      candidateId: CandidateEntryId('cand-001'),
      resume: SAMPLE_RESUME,
      rubric: SAMPLE_RUBRIC,
      raw: {
        candidateName: '张三',
        profileSummary: '4年经验 · 浙大本科 · 高级后端',
        summary: '分布式网关与检索经验扎实，期望薪资待电话确认',
        knockouts: [
          { ruleId: 'degree-bachelor', status: 'passed', quote: '浙江大学 计算机科学与技术 全日制本科', location: 'Page 1' },
          { ruleId: 'salary-cap', status: 'violated', quote: '虚构年薪要求120万', location: 'Page 1' },
        ],
        criteria: [
          {
            criterionId: 'distributed-backend',
            status: 'met',
            level: 3,
            quote: '主导交易核心分布式网关重构，峰值 QPS 18 万，P99 延迟降低 42%',
            location: 'Page 1',
            note: '有明确峰值与延迟量化指标',
          },
          {
            criterionId: 'search-rec',
            status: 'met',
            level: 2,
            quote: '负责在线商品检索召回服务迭代，支撑双十一流量洪峰零故障',
            location: 'Page 1',
          },
          {
            criterionId: 'open-source',
            status: 'partial',
            level: 2,
            quote: '向主流 RPC 框架合入 6 个性能优化 PR',
            location: 'Page 1',
          },
        ],
        risks: [
          {
            ruleId: 'short-tenure',
            observed: true,
            quote: '2021.09 - 2022.02 某创业团队 实习研发（5个月）',
            location: 'Page 1',
          },
        ],
        followUpQuestions: ['请确认候选人最早可到岗时间？'],
      },
      thresholds: { strongMatchThreshold: 75, potentialMatchThreshold: 50 },
    })

    // Salary knockout had an unverified quote -> must NOT trigger knockout disqualification!
    expect(record.knockoutTriggered).toBe(false)
    expect(record.knockouts.find(k => k.ruleId === 'salary-cap')?.status).toBe('unknown')
    expect(record.tier).toBe('strong_match')
    // Must-have: 50 + (35 * 2 / 3 = 23.3) = 73.3; Bonus: 15 * 2 / 3 = 10 -> Total = 83.3
    expect(record.mustHaveScore).toBe(73.3)
    expect(record.bonusScore).toBe(10)
    expect(record.totalScore).toBe(83.3)
    expect(record.followUpQuestions.some(q => q.includes('期望年薪不超过 80 万'))).toBe(true)
    expect(record.followUpQuestions.some(q => q.includes('连续两段工作不满一年'))).toBe(true)
    expect(record.followUpQuestions).toContain('请确认候选人最早可到岗时间？')

    const projected = projectCardCandidateRow(record)
    expect(projected.candidateName).toBe('张三')
    expect(projected.topQuotes.length).toBeGreaterThan(0)
  })

  it('downgrades unverified high-level criteria and disqualifies verified knockout violations', () => {
    const resumeWithJuniorCollege: ParsedResumeSnapshot = {
      ...SAMPLE_RESUME,
      fileName: '李四.txt',
      text: '姓名：李四 | 最高学历：全日制大专（计算机应用技术） | 参与内部后台管理系统日常接口维护。',
    }
    const evaluated = computeCandidateAssessment({
      candidateId: CandidateEntryId('cand-002'),
      resume: resumeWithJuniorCollege,
      rubric: SAMPLE_RUBRIC,
      raw: {
        knockouts: [
          { ruleId: 'degree-bachelor', status: 'violated', quote: '最高学历：全日制大专（计算机应用技术）', location: 'Page 1', note: '学历不符' },
        ],
        criteria: [
          { criterionId: 'distributed-backend', status: 'met', level: 3, quote: '这段话不在简历里', note: '夸大评估' },
          { criterionId: 'search-rec', status: 'unknown', level: 0, quote: '' },
          { criterionId: 'open-source', status: 'met', level: 2, quote: '' },
        ],
        risks: [
          { ruleId: 'short-tenure', observed: true, quote: '参与内部后台管理系统日常接口维护', location: 'Page 1', note: '需核实项目周期' },
        ],
        followUpQuestions: ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7'],
      },
      thresholds: { strongMatchThreshold: 75, potentialMatchThreshold: 50 },
    })

    expect(evaluated.knockoutTriggered).toBe(true)
    expect(evaluated.tier).toBe('mismatch')
    expect(evaluated.followUpQuestions.length).toBeLessThanOrEqual(6)
    expect(projectCardCandidateRow(evaluated).topQuotes[0]?.points).toBe('一票否决')
    // Unverified non-empty quote on level 3 drops to level 1; empty quote on level 2 drops to level 0
    expect(evaluated.criteria.find(c => c.criterionId === 'distributed-backend')?.level).toBe(1)
    expect(evaluated.criteria.find(c => c.criterionId === 'open-source')?.level).toBe(0)
    expect(evaluated.candidateName).toBe('李四')
  })

  it('classifies potential, low-score mismatch, unchecked candidates, and sorts deterministically', () => {
    const potentialCandidate = computeCandidateAssessment({
      candidateId: CandidateEntryId('cand-pot'),
      resume: SAMPLE_RESUME,
      rubric: SAMPLE_RUBRIC,
      raw: {
        knockouts: [{ ruleId: 'degree-bachelor', status: 'passed', quote: '浙江大学 计算机科学与技术 全日制本科' }],
        criteria: [
          { criterionId: 'distributed-backend', status: 'partial', level: 2, quote: '主导交易核心分布式网关重构，峰值 QPS 18 万' },
          { criterionId: 'search-rec', status: 'partial', level: 2, quote: '负责在线商品检索召回服务迭代，支撑双十一流量洪峰零故障' },
        ],
      },
      thresholds: { strongMatchThreshold: 75, potentialMatchThreshold: 50 },
    })
    expect(potentialCandidate.tier).toBe('potential')

    const lowMismatch = computeCandidateAssessment({
      candidateId: CandidateEntryId('cand-low'),
      resume: SAMPLE_RESUME,
      rubric: SAMPLE_RUBRIC,
      raw: {
        criteria: [
          { criterionId: 'distributed-backend', status: 'unmet', level: 0 },
          { criterionId: 'search-rec', status: 'unmet', level: 1, quote: '负责在线商品检索召回服务迭代' },
        ],
      },
      thresholds: { strongMatchThreshold: 75, potentialMatchThreshold: 50 },
    })
    expect(lowMismatch.tier).toBe('mismatch')

    const unchecked = computeCandidateAssessment({
      candidateId: CandidateEntryId('cand-unc'),
      resume: {
        ...SAMPLE_RESUME,
        fileName: 'damaged.pdf',
        uncheckedReason: 'corrupted_or_encrypted_pdf',
        uncheckedDetail: 'PDF 损坏',
      },
      rubric: SAMPLE_RUBRIC,
      raw: {},
      thresholds: { strongMatchThreshold: 75, potentialMatchThreshold: 50 },
    })
    expect(unchecked.tier).toBe('unchecked')
    expect(unchecked.totalScore).toBeNull()
    expect(fallbackCandidateName('   .pdf')).toBe('未命名候选人')
    expect(fallbackCandidateName('')).toBe('未命名候选人')
    expect(buildUncheckedCandidate(CandidateEntryId('c-x'), { ...SAMPLE_RESUME, uncheckedReason: undefined, uncheckedDetail: undefined }).tier).toBe('unchecked')

    const sorted = sortCandidates([
      lowMismatch,
      { ...lowMismatch, candidateId: CandidateEntryId('cand-higher-mis'), totalScore: 42 },
      { ...lowMismatch, candidateId: CandidateEntryId('cand-aaa') },
      unchecked,
      potentialCandidate,
    ])
    expect(sorted.map(c => c.candidateId)).toEqual(['cand-pot', 'cand-unc', 'cand-higher-mis', 'cand-aaa', 'cand-low'])

    // Also evaluate a rubric with zero bonusItems and raw: {} (omitting criteria/knockouts arrays), plus bonus level 1
    const noBonusEval = computeCandidateAssessment({
      candidateId: CandidateEntryId('cand-nb'),
      resume: SAMPLE_RESUME,
      rubric: { ...SAMPLE_RUBRIC, bonusItems: [] },
      raw: {},
      thresholds: { strongMatchThreshold: 75, potentialMatchThreshold: 50 },
    })
    expect(noBonusEval.bonusScore).toBe(0)

    const bonusLevelOne = computeCandidateAssessment({
      candidateId: CandidateEntryId('cand-b1'),
      resume: SAMPLE_RESUME,
      rubric: SAMPLE_RUBRIC,
      raw: {
        criteria: [{ criterionId: 'open-source', status: 'partial', level: 1, quote: '向主流 RPC 框架合入 6 个性能优化 PR' }],
      },
      thresholds: { strongMatchThreshold: 75, potentialMatchThreshold: 50 },
    })
    expect(bonusLevelOne.bonusScore).toBeGreaterThan(0)

    const counts = summarizeBatchCounts(5, sorted, 1)
    expect(counts).toEqual({
      total: 5,
      processed: 5,
      strongMatch: 0,
      potential: 1,
      mismatch: 3,
      unchecked: 1,
      duplicatesSkipped: 1,
    })
  })
})
