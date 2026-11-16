/**
 * Model-facing selection tools over the data the report panel already serves:
 * `luopan_recommendations` reads a report's ranked picks, `luopan_candidates`
 * reads the lane's testing pool with live board status, and `luopan_feedback`
 * writes a pick, a skip, or a test outcome the user stated in conversation.
 *
 * Every call names a `reportId` and is authorized against the calling Session
 * through {@link authorizeReportAccess}, the same check the browser routes use.
 * Reads and writes go through {@link buildRecommendations} and the
 * {@link CandidatesStore} the routes run, so the conversation and the panel
 * answer from one set of rules. Product facts of a write are resolved from the
 * report batch or the stored record; the model supplies only the product id.
 * @module @deepseek-ai/dsh-experimental-luopan-report/selection-tools
 */

import type { DatabaseSync } from 'node:sqlite'
import type { Context } from '@deepseek-ai/cordis'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import {
  RECOMMENDATION_CAUTIONS,
  RECOMMENDATION_SIGNALS,
  findReportBoardRow,
  selectReportRecommendations,
} from '@deepseek-ai/dsh-experimental-tool-luopan/db'
import type {
  LuopanRecommendationCaution,
  LuopanRecommendationSignal,
  ReportBatch,
} from '@deepseek-ai/dsh-experimental-tool-luopan/db'
import type { CandidateWriteSource, CandidatesReaderSlot, CandidatesStore } from './candidates.ts'
import { DeliveryError } from './http-util.ts'
import {
  MAX_RECOMMENDATION_LIMIT,
  authorizeReportAccess,
  buildRecommendations,
  recommendationQueryOf,
} from './report-data.ts'
import type { RecommendationRouteConfig } from './report-data.ts'
import {
  CANDIDATE_LIVE_STATUSES,
  CANDIDATE_STATUSES,
  CANDIDATE_VIAS,
  DISMISS_REASONS,
  TEST_OUTCOMES,
} from './report-api.ts'
import type {
  LuopanCandidate,
  LuopanCandidateInput,
  LuopanCandidateLiveStatus,
  LuopanCandidateStatus,
  LuopanCandidateVia,
  LuopanCandidateView,
  LuopanDismissReason,
  LuopanPreferenceSummary,
  LuopanRecommendedItem,
  LuopanTestOutcome,
} from './report-api.ts'

/** Douyin product ids are decimal digit strings. */
const PRODUCT_ID = /^\d{1,32}$/
/** Longest note one write stores, matching the candidate record schema. */
const MAX_NOTE_CHARS = 500
const DAY_MS = 86_400_000

/** Actions `luopan_feedback` accepts. */
export const FEEDBACK_ACTIONS = ['pick', 'dismiss', 'outcome'] as const

/** Outcomes a conversation can report; `pending` is the state before any report. */
const REPORTED_OUTCOMES = ['hit', 'clicks_no_orders', 'no_traffic'] as const

const SIGNAL_LABELS: Readonly<Record<LuopanRecommendationSignal, string>> = {
  steady_climber: '稳步连涨',
  surging_dark_horse: '黑马急升',
  high_new_entry: '高开新进',
}

const CAUTION_LABELS: Readonly<Record<LuopanRecommendationCaution, string>> = {
  single_round_spike: '单轮冲榜跨度大，先看次轮留存',
  new_entry_unverified: '首轮新进，还没有多轮留存数据',
  flagship_shop: '原店是旗舰/官方店，先查商标、版权和专供限制',
  low_price_margin: '客单价偏低，毛利薄',
  high_price_ticket: '客单价偏高，注意退换货和资金占用',
}

const REASON_LABELS: Readonly<Record<LuopanDismissReason, string>> = {
  shop_unfollowable: '品牌/专供跟不了',
  no_supply_margin: '没货源/没利润',
  category_mismatch: '品类/风格不做',
  already_selling: '已经在售',
  other: '直接跳过',
}

const OUTCOME_LABELS: Readonly<Record<LuopanTestOutcome, string>> = {
  pending: '待回填',
  hit: '起量出单',
  clicks_no_orders: '有点击没转化',
  no_traffic: '没流量',
}

const LIVE_LABELS: Readonly<Record<LuopanCandidateLiveStatus, string>> = {
  still_climbing: '仍在爬升',
  holding: '稳住',
  slipping: '下滑',
  dropped: '最新一轮已掉榜',
  awaiting_next_round: '等待下一轮快照',
}

const VIA_LABELS: Readonly<Record<LuopanCandidateVia, string>> = {
  panel: '面板写入',
  chat: '对话写入',
}

const STATUS_LABELS: Readonly<Record<LuopanCandidateStatus, string>> = {
  picked: '在测款库',
  dismissed: '已跳过，近期不再推荐',
}

const ACTION_LABELS: Readonly<Record<typeof FEEDBACK_ACTIONS[number], string>> = {
  pick: '已选入测款库',
  dismiss: '已跳过',
  outcome: '已回填测款结果',
}

const ADJUSTMENT_LABELS: Readonly<Record<'boosted' | 'downweighted', string>> = {
  boosted: '，类目加权',
  downweighted: '，类目降权',
}

/** Renders a rank change with its sign, e.g. `+112` or `-5`. */
const SIGNED = new Intl.NumberFormat('en-US', { signDisplay: 'always', useGrouping: false })

/* v8 ignore next 3 -- closed-union backstop; argument validation admits only FEEDBACK_ACTIONS */
function assertNever(value: never): never {
  throw new Error(`Unexpected discriminant: ${String(value)}`)
}

const PREFERENCES_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: true,
  properties: {
    mutedShops: { type: 'array', items: { type: 'string' }, required: true },
    downweightedCategories: { type: 'array', items: { type: 'string' }, required: true },
    boostedCategories: { type: 'array', items: { type: 'string' }, required: true },
    spikePenalty: { type: 'number', required: true },
    dismissedCount: { type: 'integer', required: true },
  },
} as const

const RECOMMENDATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    productId: { type: 'string', required: true },
    scopeKey: { type: 'string', required: true },
    runId: { type: 'string', required: true },
    title: { type: 'string', required: true },
    shop: { type: 'string', required: true },
    url: { type: 'string', required: true },
    price: { type: 'string', required: true },
    payAmount: { type: 'string', required: true },
    clicks: { type: 'string', required: true },
    cardOrderCount: { type: 'string', required: true },
    category: { type: 'string', required: true },
    rankCurrent: { type: 'integer', required: true },
    rankDelta: { type: 'integer' },
    trajectory: { type: 'string', required: true },
    consecutiveRounds: { type: 'integer', required: true },
    signal: { type: 'string', enum: [...RECOMMENDATION_SIGNALS], required: true },
    cautions: { type: 'array', items: { type: 'string', enum: [...RECOMMENDATION_CAUTIONS] }, required: true },
    baseScore: { type: 'number', required: true },
    adjustedScore: { type: 'number', required: true },
    categoryAdjustment: { type: 'string', enum: ['boosted', 'downweighted'] },
  },
} as const

const PICKED_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    productId: { type: 'string', required: true },
    scopeKey: { type: 'string', required: true },
    title: { type: 'string', required: true },
    shop: { type: 'string', required: true },
    category: { type: 'string', required: true },
    price: { type: 'string', required: true },
    payAmount: { type: 'string', required: true },
    pickRank: { type: 'integer' },
    pickDate: { type: 'string', required: true },
    daysSincePick: { type: 'integer', required: true },
    outcome: { type: 'string', enum: [...TEST_OUTCOMES], required: true },
    followUpDue: { type: 'boolean', required: true },
    liveStatus: { type: 'string', enum: [...CANDIDATE_LIVE_STATUSES], required: true },
    latestRank: { type: 'integer' },
    rankDeltaFromPick: { type: 'integer' },
    note: { type: 'string' },
    via: { type: 'string', enum: [...CANDIDATE_VIAS], required: true },
  },
} as const

const DISMISSED_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    productId: { type: 'string', required: true },
    title: { type: 'string', required: true },
    shop: { type: 'string', required: true },
    category: { type: 'string', required: true },
    dismissReason: { type: 'string', enum: [...DISMISS_REASONS], required: true },
    via: { type: 'string', enum: [...CANDIDATE_VIAS], required: true },
  },
} as const

/** One recommended product as `luopan_recommendations` returns it. */
interface RecommendationRow {
  productId: string
  scopeKey: string
  runId: string
  title: string
  shop: string
  url: string
  price: string
  payAmount: string
  clicks: string
  cardOrderCount: string
  category: string
  rankCurrent: number
  rankDelta?: number
  trajectory: string
  consecutiveRounds: number
  signal: LuopanRecommendationSignal
  cautions: LuopanRecommendationCaution[]
  baseScore: number
  adjustedScore: number
  categoryAdjustment?: 'boosted' | 'downweighted'
}

/** One product in testing as `luopan_candidates` returns it. */
interface PickedRow {
  productId: string
  scopeKey: string
  title: string
  shop: string
  category: string
  price: string
  payAmount: string
  pickRank?: number
  pickDate: string
  daysSincePick: number
  outcome: LuopanTestOutcome
  followUpDue: boolean
  liveStatus: LuopanCandidateLiveStatus
  latestRank?: number
  rankDeltaFromPick?: number
  note?: string
  via: 'panel' | 'chat'
}

/** One skipped product as `luopan_candidates` returns it. */
interface DismissedRow {
  productId: string
  title: string
  shop: string
  category: string
  dismissReason: LuopanDismissReason
  via: 'panel' | 'chat'
}

/** What the selection tools need from the report plugin. */
export interface SelectionToolsOptions {
  /** Lazy read-only compass.db connection. */
  database: () => DatabaseSync
  /** Resolved recommendation and reminder tunables. */
  config: RecommendationRouteConfig
  /** Slot holding the lane feedback reader when `storageDomain` is mounted. */
  candidatesSlot: CandidatesReaderSlot
}

/** One report authorized for the calling Session. */
interface ToolReport {
  batch: ReportBatch
  runIds: string[]
  source: CandidateWriteSource
}

function textBlocks(text: string): ContentBlock[] {
  return [{ type: 'text', text }]
}

/** A category label: the leaf name when the board carried one, else the second-level name. */
function categoryOf(leafCategory: string, category: string): string {
  return leafCategory !== '' ? leafCategory : category
}

/**
 * Authorize one report for the Session making the call.
 * @param ctx - context carrying the Session services.
 * @param database - lazy read-only compass.db connection.
 * @param tool - tool name used in the failure message.
 * @param reportId - published report number from the call.
 * @param exec - the call's execution context.
 * @returns the report batch, its rounds, and the write-origin coordinates.
 */
async function reportOf(
  ctx: Context,
  database: () => DatabaseSync,
  tool: string,
  reportId: string,
  exec: ToolRunContext,
): Promise<ToolReport> {
  const missing = new Error(`${tool}: 当前任务里没有报告 #${reportId}；请使用用户请求中给出的报告编号`)
  if (exec.agent === undefined) throw missing
  const sessionId = exec.agent.session.id
  let access: Awaited<ReturnType<typeof authorizeReportAccess>>
  try {
    access = await authorizeReportAccess(ctx, database, sessionId, reportId)
  } catch (error) {
    /* v8 ignore next -- anything but an authorization refusal is a host fault that surfaces unchanged */
    if (!(error instanceof DeliveryError)) throw error
    throw missing
  }
  const { batch, runIds } = access
  return {
    batch,
    runIds,
    source: { sessionId, reportId, date: sessionId.slice(`luopan-${batch.lane}-`.length) },
  }
}

function toRecommendationRow(item: LuopanRecommendedItem): RecommendationRow {
  return {
    productId: item.productId,
    scopeKey: item.scopeKey,
    runId: item.runId,
    title: item.title,
    shop: item.shop,
    url: item.url,
    price: item.price,
    payAmount: item.payAmount,
    clicks: item.clicks,
    cardOrderCount: item.cardOrderCount,
    category: categoryOf(item.leafCategory, item.category),
    rankCurrent: item.rankCurrent,
    ...item.rankDelta === undefined ? {} : { rankDelta: item.rankDelta },
    trajectory: item.recentRanks.map(point => `${point.label} #${String(point.rank)}`).join(' → '),
    consecutiveRounds: item.consecutiveRounds,
    signal: item.signal,
    cautions: [...item.cautions],
    baseScore: item.baseScore,
    adjustedScore: item.adjustedScore,
    ...item.categoryAdjustment === undefined ? {} : { categoryAdjustment: item.categoryAdjustment },
  }
}

function toPickedRow(record: LuopanCandidateView, now: number): PickedRow {
  /* v8 ignore next -- the store attaches liveCheck to every picked record it lists */
  const live = record.liveCheck ?? { status: 'awaiting_next_round' as const }
  return {
    productId: record.productId,
    scopeKey: record.scopeKey,
    title: record.title,
    shop: record.shop,
    category: record.category,
    price: record.price,
    payAmount: record.payAmount,
    ...record.rank === undefined ? {} : { pickRank: record.rank },
    pickDate: record.source.date,
    daysSincePick: Math.max(0, Math.floor((now - record.addedAt) / DAY_MS)),
    outcome: record.outcome,
    followUpDue: record.followUpDue === true,
    liveStatus: live.status,
    ...live.latestRank === undefined ? {} : { latestRank: live.latestRank },
    ...live.rankDeltaFromPick === undefined ? {} : { rankDeltaFromPick: live.rankDeltaFromPick },
    ...record.note === undefined ? {} : { note: record.note },
    via: record.via ?? 'panel',
  }
}

function toDismissedRow(record: LuopanCandidate): DismissedRow {
  return {
    productId: record.productId,
    title: record.title,
    shop: record.shop,
    category: record.category,
    dismissReason: record.dismissReason ?? 'other',
    via: record.via ?? 'panel',
  }
}

function formatPreferences(preferences: LuopanPreferenceSummary): string {
  const parts: string[] = []
  if (preferences.mutedShops.length > 0) parts.push(`屏蔽店铺 ${preferences.mutedShops.join('、')}`)
  if (preferences.downweightedCategories.length > 0) parts.push(`降权类目 ${preferences.downweightedCategories.join('、')}`)
  if (preferences.boostedCategories.length > 0) parts.push(`加权类目 ${preferences.boostedCategories.join('、')}`)
  if (preferences.spikePenalty > 0) parts.push(`单轮冲榜款扣 ${String(preferences.spikePenalty)} 分`)
  return parts.length === 0 ? '当前偏好：无' : `当前偏好：${parts.join('；')}`
}

/** Label and value pairs joined into one line, leaving out the values the board did not carry. */
function factLine(facts: ReadonlyArray<readonly [label: string, value: string]>): string {
  return facts.filter(([, value]) => value !== '').map(([label, value]) => `${label} ${value}`).join(' · ')
}

function formatRecommendation(row: RecommendationRow, index: number): string {
  // A positive change is a climb: the rank number got smaller.
  const delta = row.rankDelta === undefined ? '' : `（较上轮 ${SIGNED.format(row.rankDelta)}）`
  const adjustment = row.categoryAdjustment === undefined ? '' : ADJUSTMENT_LABELS[row.categoryAdjustment]
  return [
    `${String(index + 1)}. ${row.title} [productId=${row.productId}]`,
    `   ${row.scopeKey} · 现 #${String(row.rankCurrent)}${delta} · 连续 ${String(row.consecutiveRounds)} 轮 · ${SIGNAL_LABELS[row.signal]}`
    + ` · ${String(row.adjustedScore)} 分（基础 ${String(row.baseScore)}${adjustment}）`,
    `   ${factLine([['价格', row.price], ['支付金额', row.payAmount], ['店铺', row.shop], ['类目', row.category]])}`,
    `   走势 ${row.trajectory}`,
    ...row.cautions.map(caution => `   核实：${CAUTION_LABELS[caution]}`),
  ].join('\n')
}

function formatPicked(row: PickedRow, index: number): string {
  const baseline = row.pickRank === undefined ? `选入 ${row.pickDate}` : `选入 #${String(row.pickRank)} · ${row.pickDate}`
  const latest = row.latestRank === undefined ? '' : `现 #${String(row.latestRank)} `
  const due = row.followUpDue ? '，已到回填时间' : ''
  return [
    `${String(index + 1)}. ${row.title} [productId=${row.productId}]`,
    `   ${row.scopeKey} · ${baseline} → ${latest}${LIVE_LABELS[row.liveStatus]}`,
    `   测款结果：${OUTCOME_LABELS[row.outcome]}（选入 ${String(row.daysSincePick)} 天${due}） · ${VIA_LABELS[row.via]}`,
    ...row.note === undefined ? [] : [`   备注：${row.note}`],
  ].join('\n')
}

/**
 * Register `luopan_recommendations` into `ctx.tools`.
 * @param ctx - context carrying the tool registry and the Session services.
 * @param options - database, tunables, and the lane feedback slot.
 */
export function registerRecommendationTool(ctx: Context, options: SelectionToolsOptions): void {
  const { database, config, candidatesSlot } = options
  ctx.tools.register(defineTool({
    name: 'luopan_recommendations',
    description: '读取一份罗盘报告的推荐选品清单：按名次、连续在榜、升幅和支付金额打分，'
      + '再按用户以往的跳过原因和测款结果调整后的主推款与备选款，带分数、走势和上架前要核实的风险。'
      + '用户问「今天推荐什么」「先测哪几个」「为什么推荐这款」时调用。'
      + '已在测款库或近期跳过的商品不会出现在清单里。点击、订单、支付金额都是区间，只比较档位高低。',
    parameters: {
      reportId: { type: 'string', required: true, description: 'Published report number in the current task; use the number quoted in the user request.' },
      limit: { type: 'integer', description: `Optional number of primary picks, 1 to ${String(MAX_RECOMMENDATION_LIMIT)}.` },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          reportId: { type: 'string', required: true },
          items: { type: 'array', items: RECOMMENDATION_SCHEMA, required: true },
          backups: { type: 'array', items: RECOMMENDATION_SCHEMA, required: true },
          totalEligible: { type: 'integer', required: true },
          candidatesEnabled: { type: 'boolean', required: true },
          pickedCount: { type: 'integer', required: true },
          pendingFollowUpCount: { type: 'integer', required: true },
          dueFollowUpCount: { type: 'integer', required: true },
          preferences: PREFERENCES_SCHEMA,
        },
      },
      render: (_args, value) => {
        const lines = [
          `罗盘推荐选品 · 报告 #${value.reportId} · 主推 ${String(value.items.length)} 款 · 可选共 ${String(value.totalEligible)} 款`,
        ]
        if (value.candidatesEnabled) {
          lines.push(
            `测款库：在测 ${String(value.pickedCount)} 款，待回填 ${String(value.pendingFollowUpCount)} 款`
            + `（其中 ${String(value.dueFollowUpCount)} 款已到回填时间）`,
            formatPreferences(value.preferences),
          )
        }
        if (value.items.length === 0) lines.push('这份报告没有可推荐的商品。')
        lines.push(...value.items.map(formatRecommendation))
        if (value.backups.length > 0) {
          lines.push('备选：', ...value.backups.map(formatRecommendation))
        }
        return textBlocks(lines.join('\n'))
      },
    },
    isConcurrencySafe: () => true,
    presentCall: args => ({ card: 'generic', title: '罗盘推荐选品', kind: 'other', rawInput: `报告 #${args.reportId}` }),
    presentResult: () => ({ card: 'generic', title: '罗盘推荐选品' }),
    async execute(args, exec: ToolRunContext) {
      const report = await reportOf(ctx, database, 'luopan_recommendations', args.reportId, exec)
      const limit = args.limit ?? Math.min(config.recommendationLimit, MAX_RECOMMENDATION_LIMIT)
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_RECOMMENDATION_LIMIT) {
        throw new Error(`luopan_recommendations: limit must be an integer between 1 and ${String(MAX_RECOMMENDATION_LIMIT)}, got ${JSON.stringify(limit)}`)
      }
      const reply = await buildRecommendations(database(), config, candidatesSlot, report.batch, report.runIds, limit)
      return {
        reportId: args.reportId,
        items: reply.items.map(toRecommendationRow),
        backups: reply.backups.map(toRecommendationRow),
        totalEligible: reply.totalEligible,
        candidatesEnabled: reply.candidatesEnabled,
        pickedCount: reply.pickedCount,
        pendingFollowUpCount: reply.pendingFollowUpCount,
        dueFollowUpCount: reply.dueFollowUpCount,
        preferences: reply.preferences,
      }
    },
  }))
}

/** Product facts of a stored record, reused when the product is absent from the report batch. */
function inputFromStored(record: LuopanCandidate): LuopanCandidateInput {
  return {
    productId: record.productId,
    scopeKey: record.scopeKey,
    title: record.title,
    shop: record.shop,
    category: record.category,
    url: record.url,
    image: record.image,
    ...record.rank === undefined ? {} : { rank: record.rank },
    ...record.runId === undefined ? {} : { runId: record.runId },
    payAmount: record.payAmount,
    price: record.price,
    ...record.signal === undefined ? {} : { signal: record.signal },
    ...record.cautions === undefined ? {} : { cautions: record.cautions },
  }
}

/**
 * Resolve a product's facts from the report batch: its scored recommendation
 * candidate when it has one, else its row on the batch's board snapshots.
 * @param db - open read-only compass.db connection.
 * @param config - resolved recommendation tunables.
 * @param report - the authorized report.
 * @param productId - exact Douyin product id.
 * @returns the facts, or undefined when the batch never ranked the product.
 */
function resolveProductFacts(
  db: DatabaseSync,
  config: RecommendationRouteConfig,
  report: ToolReport,
  productId: string,
): LuopanCandidateInput | undefined {
  const scored = selectReportRecommendations(db, recommendationQueryOf(config, report.batch, report.runIds))
    .find(item => item.productId === productId)
  if (scored !== undefined) {
    return {
      productId,
      scopeKey: scored.scopeKey,
      title: scored.title,
      shop: scored.shop,
      category: categoryOf(scored.leafCategory, scored.category),
      url: scored.url,
      image: scored.image,
      rank: scored.rankCurrent,
      runId: scored.runId,
      payAmount: scored.payAmount,
      price: scored.price,
      signal: scored.signal,
      cautions: scored.cautions,
    }
  }
  const row = findReportBoardRow(db, {
    runIds: report.runIds,
    scopePrefix: report.batch.summary.scopePrefix,
    productId,
  })
  if (row === undefined) return undefined
  return {
    productId,
    scopeKey: row.scopeKey,
    title: row.title === '' ? productId : row.title,
    shop: row.shop,
    category: categoryOf(row.leafCategory, row.category),
    url: row.url,
    image: row.image,
    rank: row.rank,
    runId: row.runId,
    payAmount: row.payAmount,
    price: row.priceRange,
  }
}

/**
 * Register `luopan_candidates` and `luopan_feedback` into `ctx.tools`.
 * @param ctx - context carrying the tool registry and the Session services.
 * @param options - database, tunables, and the lane feedback slot.
 * @param store - lane operations shared with the browser routes.
 */
export function registerCandidateTools(ctx: Context, options: SelectionToolsOptions, store: CandidatesStore): void {
  const { database, config } = options

  ctx.tools.register(defineTool({
    name: 'luopan_candidates',
    description: '读取用户的测款库：已选入测款的商品，各自选入时的名次、最新一轮的在榜状态、'
      + '测款结果和是否到了回填时间，以及当前生效的推荐偏好。'
      + '用户问「我在测哪些」「那款现在还在榜吗」「哪些该回填结果了」时调用。'
      + 'includeDismissed=true 时同时列出已跳过的商品和跳过原因。',
    parameters: {
      reportId: { type: 'string', required: true, description: 'Published report number in the current task; use the number quoted in the user request.' },
      includeDismissed: { type: 'boolean', description: 'Also list skipped products with their skip reasons. Off by default.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          reportId: { type: 'string', required: true },
          feedbackReminderDays: { type: 'number', required: true },
          picked: { type: 'array', items: PICKED_SCHEMA, required: true },
          dismissed: { type: 'array', items: DISMISSED_SCHEMA, required: true },
          preferences: PREFERENCES_SCHEMA,
        },
      },
      render: (args, value) => {
        const due = value.picked.filter(row => row.followUpDue).length
        const lines = [
          `测款库 · 报告 #${value.reportId} 所在线路 · 在测 ${String(value.picked.length)} 款 · 已到回填时间 ${String(due)} 款`
          + `（选入满 ${String(value.feedbackReminderDays)} 天未回填即到期）`,
          formatPreferences(value.preferences),
        ]
        if (value.picked.length === 0) lines.push('测款库里还没有商品。')
        lines.push(...value.picked.map(formatPicked))
        if (args.includeDismissed === true) {
          lines.push(`已跳过 ${String(value.dismissed.length)} 款：`, ...value.dismissed.map(row =>
            `- ${row.title} [productId=${row.productId}] · ${REASON_LABELS[row.dismissReason]}`))
        } else {
          lines.push(`已跳过 ${String(value.preferences.dismissedCount)} 款（未列出）。`)
        }
        return textBlocks(lines.join('\n'))
      },
    },
    isConcurrencySafe: () => true,
    presentCall: args => ({ card: 'generic', title: '罗盘测款库', kind: 'other', rawInput: `报告 #${args.reportId}` }),
    presentResult: () => ({ card: 'generic', title: '罗盘测款库' }),
    async execute(args, exec: ToolRunContext) {
      const report = await reportOf(ctx, database, 'luopan_candidates', args.reportId, exec)
      const reply = await store.list(report.batch.lane, report.batch.summary.scopePrefix)
      const now = Date.now()
      return {
        reportId: args.reportId,
        feedbackReminderDays: reply.feedbackReminderDays,
        picked: reply.candidates.filter(record => record.status === 'picked').map(record => toPickedRow(record, now)),
        dismissed: args.includeDismissed === true
          ? reply.candidates.filter(record => record.status === 'dismissed').map(toDismissedRow)
          : [],
        preferences: reply.preferences,
      }
    },
  }))

  ctx.tools.register(defineTool({
    name: 'luopan_feedback',
    description: '把用户在对话里明确说出的选品决定写回测款库：action=pick 选入测款；'
      + 'action=dismiss 跳过（必须带 dismissReason）；action=outcome 回填已选入商品的测款结果（必须带 outcome）。'
      + '只有用户本人明确说了才调用；不要根据自己的分析替用户选入、跳过或回填。'
      + '跳过原因和测款结果会改变之后的推荐：shop_unfollowable 会屏蔽该店铺，category_mismatch 会给该类目降权，'
      + 'hit 会给该类目加权。写入后用一句话告诉用户改了什么，并说明可以在报告的「测款库」里撤销。',
    parameters: {
      reportId: { type: 'string', required: true, description: 'Published report number in the current task; use the number quoted in the user request.' },
      productId: { type: 'string', required: true, description: 'Exact Douyin product id, as listed by luopan_recommendations, luopan_candidates, or the board tools.' },
      action: { type: 'string', required: true, enum: [...FEEDBACK_ACTIONS], description: 'pick: add to the testing pool. dismiss: skip. outcome: record the test result of a picked product.' },
      dismissReason: { type: 'string', enum: [...DISMISS_REASONS], description: 'Required when action is dismiss. Use other when the user gave no reason.' },
      outcome: { type: 'string', enum: [...REPORTED_OUTCOMES], description: 'Required when action is outcome: hit (orders came), clicks_no_orders, or no_traffic.' },
      note: { type: 'string', description: `Optional short note in the user's words, at most ${String(MAX_NOTE_CHARS)} characters.` },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          reportId: { type: 'string', required: true },
          action: { type: 'string', enum: [...FEEDBACK_ACTIONS], required: true },
          productId: { type: 'string', required: true },
          title: { type: 'string', required: true },
          status: { type: 'string', enum: [...CANDIDATE_STATUSES], required: true },
          outcome: { type: 'string', enum: [...TEST_OUTCOMES], required: true },
          dismissReason: { type: 'string', enum: [...DISMISS_REASONS] },
          preferences: PREFERENCES_SCHEMA,
        },
      },
      render: (_args, value) => textBlocks([
        `${ACTION_LABELS[value.action]}：「${value.title}」[productId=${value.productId}]`,
        `现在的状态：${STATUS_LABELS[value.status]} · 测款结果：${OUTCOME_LABELS[value.outcome]}`,
        ...value.dismissReason === undefined ? [] : [`跳过原因：${REASON_LABELS[value.dismissReason]}`],
        formatPreferences(value.preferences),
        '用户可以在报告的「测款库」里撤销这次写入。',
      ].join('\n')),
    },
    presentCall: args => ({ card: 'generic', title: '写回测款库', kind: 'other', rawInput: `${args.action} ${args.productId}` }),
    presentResult: () => ({ card: 'generic', title: '写回测款库' }),
    async execute(args, exec: ToolRunContext) {
      const { productId, action, note } = args
      if (!PRODUCT_ID.test(productId)) throw new Error('luopan_feedback: productId 必须是纯数字的商品 ID')
      if (note !== undefined && note.length > MAX_NOTE_CHARS) {
        throw new Error(`luopan_feedback: note 最多 ${String(MAX_NOTE_CHARS)} 个字符`)
      }
      const report = await reportOf(ctx, database, 'luopan_feedback', args.reportId, exec)
      const { lane } = report.batch
      const { scopePrefix } = report.batch.summary
      const noteField = note === undefined ? {} : { note }

      const screen = async (screening: Pick<LuopanCandidateInput, 'status' | 'dismissReason'>) => {
        const facts = resolveProductFacts(database(), config, report, productId)
          ?? await store.get(lane, productId).then(record => record === undefined ? undefined : inputFromStored(record))
        if (facts === undefined) {
          throw new Error(`luopan_feedback: 商品 ${productId} 不在报告 #${args.reportId} 的榜单里，也不在测款库里；先用 luopan_recommendations 或 luopan_board 确认商品 ID`)
        }
        return store.put(lane, scopePrefix, report.source, { ...facts, ...screening, ...noteField }, 'chat')
      }

      let write: ReturnType<CandidatesStore['put']>
      switch (action) {
        case 'pick':
          write = screen({ status: 'picked' })
          break
        case 'dismiss':
          if (args.dismissReason === undefined) throw new Error('luopan_feedback: action=dismiss 必须提供 dismissReason')
          write = screen({ status: 'dismissed', dismissReason: args.dismissReason })
          break
        case 'outcome':
          if (args.outcome === undefined) throw new Error('luopan_feedback: action=outcome 必须提供 outcome')
          write = store.recordOutcome(lane, scopePrefix, { productId, outcome: args.outcome, ...noteField }, 'chat')
          break
        /* v8 ignore next 2 -- closed-union backstop; argument validation admits only FEEDBACK_ACTIONS */
        default:
          return assertNever(action)
      }
      let reply: Awaited<typeof write>
      try {
        reply = await write
      } catch (error) {
        if (!(error instanceof DeliveryError)) throw error
        throw new Error(`luopan_feedback: 写入被拒绝（${error.message}）。回填结果前商品必须已用 action=pick 选入测款库；测款库已满时请用户先在报告的「测款库」里清理`)
      }
      const { candidate } = reply
      return {
        reportId: args.reportId,
        action,
        productId,
        title: candidate.title,
        status: candidate.status,
        outcome: candidate.outcome,
        ...candidate.dismissReason === undefined ? {} : { dismissReason: candidate.dismissReason },
        preferences: reply.preferences,
      }
    },
  }))
}
