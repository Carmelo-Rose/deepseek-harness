/**
 * Chinese text projections of the three luopan results.
 *
 * The event board keeps the wording and the group order of the luopan WeCom
 * push templates (`notify/templates.py`), so the same round reads the same way
 * in this conversation and in the group chat. Rank is a position, so a smaller
 * number is better and `rankDelta = rankPrevious - rankCurrent` is positive
 * when a product climbed.
 * @module @deepseek-ai/dsh-experimental-tool-luopan/format
 */

import type { LuopanEvent, LuopanProductTrend, LuopanRun } from './db.ts'

/** Push-template group headings in the luopan display order, highest jump first. */
export const EVENT_GROUPS: ReadonlyArray<{ eventType: string; heading: string }> = [
  { eventType: 'RANK_UP_150', heading: '🚀 升150+' },
  { eventType: 'RANK_UP_100', heading: '📈 升100+' },
  { eventType: 'RANK_UP_50', heading: '📈 升50+' },
  { eventType: 'NEW_ENTRY', heading: '🆕 新进 TOP200' },
]

/** Event-type labels shared with the luopan push templates. */
export const EVENT_LABELS: Readonly<Record<string, string>> = {
  RANK_UP_150: '升150+',
  RANK_UP_100: '升100+',
  RANK_UP_50: '升50+',
  NEW_ENTRY: '新进榜',
}

/** Board names listed in full before a round summary switches to a count. */
const SCOPE_PREVIEW = 5

/** One board's worth of `luopan_events` output plus what the round holds beyond it. */
export interface EventBoard {
  /** Round the events belong to. */
  runId: string
  /** `runId` rendered as Beijing-time `YYYY-MM-DD HH:MM`. */
  label: string
  /** `scope_key` prefix the caller asked for. */
  scopePrefix: string
  /** Category substring the caller filtered on, when any. */
  category?: string
  /** Event type the caller filtered on, when any. */
  eventType?: string
  /** Events returned, already ordered highest jump first. */
  events: LuopanEvent[]
  /** Events the round holds under the same filters, including the ones omitted. */
  total: number
  /** Product images stored for this result, in event order. */
  imageProductIds: string[]
  /** Whether the images also reach the model as image blocks. */
  imagesVisibleToModel: boolean
}

/** Join the detail fields of one event row, dropping the ones the row left empty. */
function joinFields(fields: readonly string[]): string {
  return fields.filter(field => field.length > 0).join('｜')
}

/** Render the rank clause of one event: a new entry, or a climb with its previous rank. */
function rankText(event: LuopanEvent): string {
  const current = event.rankCurrent === undefined ? '#—' : `#${event.rankCurrent}`
  const climb: string[] = []
  if (event.rankDelta !== undefined) climb.push(`↑${event.rankDelta}`)
  if (event.rankPrevious !== undefined) climb.push(`上轮#${event.rankPrevious}`)
  return climb.length === 0 ? `${current}（新进榜）` : `${current}（${climb.join('，')}）`
}

/**
 * Render one event as a numbered board row plus its product link.
 * @param event - the event to render.
 * @param index - zero-based position within its group.
 * @returns one or two output lines.
 */
export function formatEventRow(event: LuopanEvent, index: number): string {
  const category = event.leafCategory.length > 0 ? event.leafCategory : event.category
  const head = `${index + 1}. ${event.title} ${rankText(event)}`
  const detail = joinFields([
    category,
    event.shop,
    event.payAmount.length > 0 ? `支付 ${event.payAmount}` : '',
    event.price,
  ])
  const row = detail.length > 0 ? `${head}｜${detail}` : head
  return event.url.length > 0 ? `${row}\n   ${event.url}` : row
}

/**
 * Render the round list.
 * @param runs - round summaries, newest first.
 * @param scopePrefix - the `scope_key` prefix the caller asked for.
 * @returns the model-facing text block.
 */
export function formatRuns(runs: readonly LuopanRun[], scopePrefix: string): string {
  if (runs.length === 0) return `罗盘采集轮次：scope 前缀 ${scopePrefix} 下没有任何采集轮次。`
  const lines = [`罗盘采集轮次（scope 前缀 ${scopePrefix}，最近 ${runs.length} 轮，最新在前）：`]
  for (const [index, run] of runs.entries()) {
    const shown = run.scopeKeys.slice(0, SCOPE_PREVIEW).join('、')
    const rest = run.scopeKeys.length > SCOPE_PREVIEW ? ` 等 ${run.scopeKeys.length} 个榜单` : ''
    lines.push(`${index + 1}. ${run.label} 北京时间 · ${run.events} 条异动 · ${shown}${rest}`)
    lines.push(`   run_id=${run.runId}`)
  }
  return lines.join('\n')
}

/** Describe the filters one board was read under, for its heading line. */
function filterText(board: EventBoard): string {
  const parts = [`scope 前缀 ${board.scopePrefix}`]
  if (board.category !== undefined) parts.push(`类目含「${board.category}」`)
  if (board.eventType !== undefined) parts.push(`类型 ${EVENT_LABELS[board.eventType] ?? board.eventType}`)
  return parts.join('，')
}

/**
 * Render one round's board, grouped the way the luopan push templates group it.
 * @param board - the events plus the round, filter, and image context.
 * @returns the model-facing text block.
 */
export function formatEvents(board: EventBoard): string {
  if (board.events.length === 0) {
    return `📊 罗盘榜单异动 ${board.label}（${filterText(board)}）：本轮没有匹配的异动。\nrun_id=${board.runId}`
  }
  const omitted = board.total - board.events.length
  const lines = [
    `📊 罗盘榜单异动 ${board.label} 北京时间（${filterText(board)}）`
    + `：共 ${board.total} 条${omitted > 0 ? `，本次返回前 ${board.events.length} 条` : ''}`,
    `run_id=${board.runId}`,
  ]
  for (const group of EVENT_GROUPS) {
    const members = board.events.filter(event => event.eventType === group.eventType)
    if (members.length === 0) continue
    lines.push('', `${group.heading}（${members.length} 条）`)
    for (const [index, member] of members.entries()) lines.push(formatEventRow(member, index))
  }
  const grouped = new Set(EVENT_GROUPS.map(group => group.eventType))
  const others = board.events.filter(event => !grouped.has(event.eventType))
  if (others.length > 0) {
    lines.push('', `❓ 其他事件类型（${others.length} 条）`)
    for (const [index, other] of others.entries()) lines.push(`${formatEventRow(other, index)}（${other.eventType}）`)
  }
  if (board.imageProductIds.length > 0) {
    const where = board.imagesVisibleToModel ? '见随后的图片块' : '见工具卡片'
    lines.push('', `${board.imageProductIds.length} 张商品图${where}，依次对应商品 ${board.imageProductIds.join('、')}。`)
  }
  return lines.join('\n')
}

/** Render one product's rank observations and the events it triggered. */
function formatTrend(trend: LuopanProductTrend): string[] {
  const lines = [`商品 ${trend.productId}${trend.title.length > 0 ? ` ${trend.title}` : ''}`]
  if (trend.points.length === 0) lines.push('  快照里没有这个商品的排名记录。')
  else {
    lines.push(`  排名走势（${trend.points.length} 条观测，旧→新）：`)
    for (const point of trend.points) lines.push(`    ${point.label} ${point.scopeKey} #${point.rank}`)
  }
  if (trend.events.length > 0) {
    lines.push(`  异动事件（${trend.events.length} 条）：`)
    for (const event of trend.events) {
      const label = EVENT_LABELS[event.eventType] ?? event.eventType
      lines.push(`    ${event.scopeKey} ${label} ${rankText(event)}`)
    }
  }
  return lines
}

/**
 * Render the product trends.
 * @param trends - one entry per resolved product.
 * @param selector - how the caller named the products, echoed when nothing matched.
 * @returns the model-facing text block.
 */
export function formatProducts(trends: readonly LuopanProductTrend[], selector: string): string {
  if (trends.length === 0) return `罗盘商品走势：${selector} 没有匹配到任何商品。`
  const lines = [`罗盘商品走势（${selector}，${trends.length} 个商品）：`]
  for (const trend of trends) lines.push(...formatTrend(trend))
  return lines.join('\n')
}
