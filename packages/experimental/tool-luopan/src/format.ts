/**
 * Chinese text projections of the four luopan results.
 *
 * The event board keeps the wording and the group order of the luopan WeCom
 * push templates (`notify/templates.py`), so the same round reads the same way
 * in this conversation and in the group chat. Rank is a position, so a smaller
 * number is better and `rankDelta = rankPrevious - rankCurrent` is positive
 * when a product climbed.
 * @module @deepseek-ai/dsh-experimental-tool-luopan/format
 */

import type {
  BoardRange,
  LuopanBoardRow,
  LuopanBoardSlice,
  LuopanEvent,
  LuopanMetrics,
  LuopanProductTrend,
  LuopanRun,
} from './db.ts'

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

/** One `luopan_board` result, with the round and filter context its heading names. */
export interface BoardResult {
  /** Round the boards belong to. */
  runId: string
  /** `runId` rendered as Beijing-time `YYYY-MM-DD HH:MM`. */
  label: string
  /** `scope_key` prefix the caller asked for. */
  scopePrefix: string
  /** Category substring the caller filtered on, when any. */
  category?: string
  /** The rank slice the caller asked for. */
  range: BoardRange
  /** One entry per board that contributed a row, in `scope_key` order. */
  boards: LuopanBoardSlice[]
  /** Rows the slice holds across every board, including the ones omitted. */
  total: number
  /** Product images stored for this result, in row order. */
  imageProductIds: string[]
  /** Whether the images also reach the model as image blocks. */
  imagesVisibleToModel: boolean
}

/** Join the detail fields of one event row, dropping the ones the row left empty. */
function joinFields(fields: readonly string[]): string {
  return fields.filter(field => field.length > 0).join('｜')
}

/** Render the footnote pairing the stored images with the rows they came from. */
function imageFootnote(productIds: readonly string[], visibleToModel: boolean): string[] {
  if (productIds.length === 0) return []
  const where = visibleToModel ? '见随后的图片块' : '见工具卡片'
  return ['', `${productIds.length} 张商品图${where}，依次对应商品 ${productIds.join('、')}。`]
}

/** Render the business bands a snapshot row carries, in board-reading order. */
function metricFields(metrics: LuopanMetrics): string[] {
  return [
    metrics.priceRange,
    metrics.payAmount.length > 0 ? `支付 ${metrics.payAmount}` : '',
    metrics.clicks.length > 0 ? `点击 ${metrics.clicks}` : '',
    metrics.cardOrderCount.length > 0 ? `商品卡 ${metrics.cardOrderCount}` : '',
  ]
}

/** Render the rank clause of one event or board row: current, previous, and signed delta. */
function rankText(row: { rankCurrent?: number; rankPrevious?: number; rankDelta?: number }): string {
  const current = row.rankCurrent === undefined ? '#—' : `#${row.rankCurrent}`
  if (row.rankPrevious === undefined) return `${current} ← — 新进`
  const previous = `#${row.rankPrevious}`
  if (row.rankDelta === undefined || row.rankDelta === 0) return `${current} ← ${previous} —`
  if (row.rankDelta > 0) return `${current} ← ${previous} ↑${row.rankDelta}`
  return `${current} ← ${previous} ↓${-row.rankDelta}`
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
  lines.push(...imageFootnote(board.imageProductIds, board.imagesVisibleToModel))
  return lines.join('\n')
}

/**
 * Describe the rank slice one board call asked for, for its heading line.
 * @param range - the slice the caller named.
 * @returns the Chinese phrase naming that slice.
 */
export function rangeText(range: BoardRange): string {
  if (range.kind === 'tail') return `榜尾 ${range.tail} 名`
  if (range.rankFrom === undefined && range.rankTo === undefined) return '从榜首起'
  return `第 ${range.rankFrom ?? 1}-${range.rankTo ?? '末'} 名`
}

/** Describe the filters and slice one board result was read under, for its heading line. */
function boardFilterText(result: BoardResult): string {
  const parts = [`scope 前缀 ${result.scopePrefix}`]
  if (result.category !== undefined) parts.push(`类目含「${result.category}」`)
  parts.push(rangeText(result.range))
  return parts.join('，')
}

/**
 * Render one board row: its rank, what it is, and the business bands behind it.
 * @param row - the ranked row to render.
 * @returns one or two output lines.
 */
export function formatBoardRow(row: LuopanBoardRow): string {
  const category = row.leafCategory.length > 0 ? row.leafCategory : row.category
  const head = `${rankText({
    rankCurrent: row.rank,
    ...row.rankPrevious === undefined ? {} : { rankPrevious: row.rankPrevious },
    ...row.rankDelta === undefined ? {} : { rankDelta: row.rankDelta },
  })} ${row.title.length > 0 ? row.title : `（无标题）${row.productId}`}`
  const detail = joinFields([category, row.shop, ...metricFields(row)])
  const line = detail.length > 0 ? `${head}｜${detail}` : head
  return row.url.length > 0 ? `${line}\n   ${row.url}` : line
}

/**
 * Render one round's boards, each headed by how large it actually is.
 *
 * The size and highest rank lead every board, because a caller that asked for
 * the tail cannot otherwise tell what it is the tail of: the production boards
 * hold anywhere from 130 to 200 ranks, and a board's row count and its highest
 * rank do not always agree.
 * @param result - the board slices plus the round, filter, and image context.
 * @returns the model-facing text block.
 */
export function formatBoard(result: BoardResult): string {
  if (result.boards.length === 0) {
    return `📋 罗盘榜单 ${result.label}（${boardFilterText(result)}）：没有匹配的榜单或名次段。\nrun_id=${result.runId}`
  }
  const shown = result.boards.reduce((sum, slice) => sum + slice.rows.length, 0)
  const omitted = result.total - shown
  const lines = [
    `📋 罗盘榜单 ${result.label} 北京时间（${boardFilterText(result)}）`
    + `：${result.boards.length} 个榜单，共 ${result.total} 行${omitted > 0 ? `，本次返回前 ${shown} 行` : ''}`,
    `run_id=${result.runId}`,
  ]
  for (const slice of result.boards) {
    lines.push('', `${slice.scopeKey}（本轮 ${slice.size} 个名次，最高 #${slice.maxRank}）`)
    for (const row of slice.rows) lines.push(formatBoardRow(row))
  }
  lines.push(...imageFootnote(result.imageProductIds, result.imagesVisibleToModel))
  return lines.join('\n')
}

/** Render one product's rank observations and the events it triggered. */
function formatTrend(trend: LuopanProductTrend): string[] {
  const lines = [`商品 ${trend.productId}${trend.title.length > 0 ? ` ${trend.title}` : ''}`]
  if (trend.points.length === 0) lines.push('  快照里没有这个商品的排名记录。')
  else {
    lines.push(`  排名走势（${trend.points.length} 条观测，旧→新）：`)
    for (const point of trend.points) {
      const detail = joinFields(metricFields(point))
      lines.push(`    ${point.label} ${point.scopeKey} #${point.rank}${detail.length > 0 ? `｜${detail}` : ''}`)
    }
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
