/** Product rows, local screening choices and notification of tenant library changes. */
import { useSyncExternalStore } from 'react'
import type { PickClimbView, PickItemView, PickOrigin, PickProductView, PicksItemsReply } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import { RECOMMENDED } from './picks-view.ts'

/** The skip reasons offered by the screening sheet. */
export const SKIP_REASONS = ['brand', 'supply', 'style', 'selling', 'direct'] as const
/** The operator's reason for skipping a recommendation during this visit. */
export type SkipReason = typeof SKIP_REASONS[number]
/** A test outcome stored in the tenant's watchlist. */
export type TestResult = NonNullable<PickProductView['result']>
/** Frozen rank history carried by an algorithm recommendation. */
export type ClimbInfo = PickClimbView
/** Outcome labels shown in the list and result form. */
export const RESULT_KEY = { orders: 'picks.result.orders', clicks: 'picks.result.clicks', none: 'picks.result.none' } as const
/** Short interpretation of each recorded outcome. */
export const REVIEW_KEY = { orders: 'picks.review.orders', clicks: 'picks.review.clicks', none: 'picks.review.none' } as const
/** Labels for the algorithm's rank signals. */
export const SIGNAL_KEY = { steady: 'picks.signal.steady', surge: 'picks.signal.surge', new: 'picks.signal.new' } as const
/** Localized names of formal recommendation sources. */
export const ORIGIN_KEY = { import: 'picks.origin.import', algorithm: 'picks.origin.algorithm', buyer: 'picks.origin.buyer' } as const

/** Original rows keep their numeric sheet sequence; products use their durable server key. */
export type RowKey = string | number
/** A selectable product or a row in an original report. */
export interface ReviewRow {
  key: RowKey
  item: PickItemView
  origin: PickOrigin
  product?: PickProductView
}

/** The skip and optional preference chosen on this card. */
export interface Decision {
  reason: SkipReason
  shop?: string
  category?: string
}
/** Feedback after applying a skip reason. */
export type SkipBanner =
  | { kind: 'blocked'; title: string; shop: string }
  | { kind: 'downweighted'; title: string; category: string }
  | { kind: 'plain'; title: string }

/** Available views within a published card. */
export type CardView = 'list' | 'report' | 'library' | 'batch' | 'prefs'
/** Local navigation, filters and skip state shared by the card and its detail. */
export interface LineSnapshot {
  view: CardView
  originFilter: PickOrigin | ''
  categoryFilter: string
  decisions: Readonly<Record<string, Decision>>
  blockedShops: readonly string[]
  downweighted: readonly string[]
  banner: SkipBanner | null
  skip: { key: RowKey; reason: SkipReason } | null
}

const EMPTY: LineSnapshot = {
  view: 'list', originFilter: '', categoryFilter: '', decisions: {}, blockedShops: [], downweighted: [], banner: null, skip: null,
}

/**
 * Decide whether a rank history has a meaningful consecutive run.
 * @param rounds - consecutive board observations.
 * @returns whether the detail should show the run length.
 */
export function showClimbRounds(rounds: number): boolean {
  return rounds >= 2
}

/**
 * Format a chronological rank history.
 * @param ranks - observations in chronological order.
 * @returns the rank trail displayed in the detail.
 */
export function climbTrajectory(ranks: readonly number[]): string {
  return ranks.map(rank => `#${String(rank)}`).join(' → ')
}

/**
 * Format the most recent rank.
 * @param ranks - observations in chronological order.
 * @returns the final rank, or an empty label if none was observed.
 */
export function climbCurrent(ranks: readonly number[]): string {
  const rank = ranks.at(-1)
  return rank === undefined ? '' : `#${String(rank)}`
}

function sheetOrigin(source: string): PickOrigin {
  if (/buyer|买手/i.test(source)) return 'buyer'
  return /algo|算法/i.test(source) ? 'algorithm' : 'import'
}

/**
 * Prepare original sheet rows for selection.
 * @param items - original sheet rows in publication order.
 * @param source - batch source used by historical rows without an origin.
 * @returns published rows with their sheet sequence as the selection key.
 */
export function assembleRows(items: readonly PickItemView[], source: string): ReviewRow[] {
  const fallback = sheetOrigin(source)
  return items.map(item => ({ key: item.seq, item, origin: item.origin ?? fallback }))
}

function productRow(product: PickProductView): ReviewRow {
  const suggestion = product.sources.find(source => source.item.verdict === RECOMMENDED)
  return { key: product.key, item: product.item, origin: suggestion?.origin ?? product.item.origin ?? 'import', product }
}

/**
 * Select rows for the active recommendation view.
 * @param view - the active list, original report or tenant watchlist.
 * @param reply - published rows and saved products available to this tenant.
 * @param filters - source and category applied to daily recommendations.
 * @returns visible rows in their server-supplied order.
 */
export function rowsFor(view: CardView, reply: PicksItemsReply, filters: Pick<LineSnapshot, 'originFilter' | 'categoryFilter'>): ReviewRow[] {
  if (view === 'report') {
    const original = assembleRows(reply.items, reply.card.source)
    // Older hosts appended live rows to their sheet response. Only that sheet's own rows belong in an original report.
    return reply.recommendations === undefined ? original.filter(row => row.origin === sheetOrigin(reply.card.source)) : original
  }
  if (view === 'library') return (reply.saved ?? []).map(productRow)
  return (reply.recommendations ?? []).filter(product => product.sources.some(source =>
    source.item.verdict === RECOMMENDED && (filters.originFilter === '' || source.origin === filters.originFilter)
    && (filters.categoryFilter === '' || source.category === filters.categoryFilter))).map(productRow)
}

/**
 * Keep the same product selected when switching between a report and a product list.
 * @param rows - visible rows in the destination view.
 * @param selected - product key or original report sequence.
 * @param reply - authorized products and their report references.
 * @param sessionId - session owning the current report.
 * @returns the visible index, falling back to the first row when there is no match.
 */
export function selectedRowIndex(
  rows: readonly ReviewRow[], selected: RowKey | undefined, reply: PicksItemsReply, sessionId: string,
): number {
  const direct = rows.findIndex(row => row.key === selected)
  if (direct >= 0) return direct
  const sourceSeq = (product: PickProductView | undefined): number | undefined =>
    product?.sources.find(source => source.sessionId === sessionId && source.pickId === reply.card.pickId)?.item.seq
  if (typeof selected === 'number') return Math.max(0, rows.findIndex(row => sourceSeq(row.product) === selected))
  if (selected === undefined || rows[0]?.product !== undefined) return 0
  const product = reply.recommendations?.find(entry => entry.key === selected) ?? reply.saved?.find(entry => entry.key === selected)
  const seq = sourceSeq(product)
  return Math.max(0, rows.findIndex(row => row.key === seq))
}

/**
 * Collect the origins that recommended a product.
 * @param product - a product and its published evidence.
 * @returns distinct sources that explicitly recommended it.
 */
export function recommendingOrigins(product: PickProductView): PickOrigin[] {
  return [...new Set(product.sources.filter(source => source.item.verdict === RECOMMENDED).map(source => source.origin))]
}

/**
 * Identify the local screening state for one card.
 * @param sessionId - daily recommendation session.
 * @param pickId - published card sequence.
 * @returns the card's local screening-state key.
 */
export function reviewKey(sessionId: string, pickId: string): string {
  return `${sessionId}/${pickId}`
}

/** Card navigation and skip choices; successful server writes invalidate mounted tenant views. */
export interface PickReviewStore {
  useLine: (key: string) => LineSnapshot
  useRevision: () => number
  invalidate: () => number
  observePublication: (date: string, pickId: string) => void
  filter: (key: string, filters: Partial<Pick<LineSnapshot, 'originFilter' | 'categoryFilter'>>) => void
  setView: (key: string, view: CardView) => void
  openSkip: (key: string, productKey: RowKey) => void
  chooseSkipReason: (key: string, reason: SkipReason) => void
  cancelSkip: (key: string) => void
  confirmSkip: (key: string, row: ReviewRow, reason: SkipReason) => void
  unblockShop: (key: string, shop: string) => void
  restoreCategory: (key: string, category: string) => void
  resetPreferences: (key: string) => void
}

/**
 * Create browser screening state for this connection's mounted picks cards.
 * @returns navigation and invalidation subscriptions scoped to the connection.
 */
export function createPickReview(): PickReviewStore {
  const lines = new Map<string, LineSnapshot>()
  const latest = new Map<string, number>()
  const listeners = new Set<() => void>()
  let revision = 0
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  const current = (key: string): LineSnapshot => lines.get(key) ?? EMPTY
  const notify = (): void => { for (const listener of listeners) listener() }
  const patch = (key: string, change: Partial<LineSnapshot>): void => {
    lines.set(key, { ...current(key), ...change })
    notify()
  }
  return {
    useLine: key => useSyncExternalStore(subscribe, () => current(key)),
    useRevision: () => useSyncExternalStore(subscribe, () => revision),
    invalidate: () => { const next = ++revision; notify(); return next },
    observePublication: (date, pickId) => {
      const previous = latest.get(date)
      const next = Number(pickId)
      if (previous !== undefined && previous >= next) return
      latest.set(date, next)
      if (previous !== undefined) { revision++; notify() }
    },
    filter: (key, filters) => { patch(key, filters) },
    setView: (key, view) => { patch(key, { view, skip: null, banner: null }) },
    openSkip: (key, productKey) => { patch(key, { skip: { key: productKey, reason: 'brand' } }) },
    chooseSkipReason: (key, reason) => {
      const skip = current(key).skip
      if (skip !== null) patch(key, { skip: { ...skip, reason } })
    },
    cancelSkip: (key) => { patch(key, { skip: null }) },
    confirmSkip: (key, row, reason) => {
      const line = current(key)
      const { shop, title } = row.item
      let blockedShops = line.blockedShops
      let downweighted = line.downweighted
      let banner: SkipBanner = { kind: 'plain', title }
      const decision: Decision = { reason }
      if (reason === 'brand' && shop !== '') {
        blockedShops = [...new Set([...blockedShops, shop])]
        decision.shop = shop
        banner = { kind: 'blocked', title, shop }
      } else if (reason === 'style') {
        downweighted = [...new Set([...downweighted, title])]
        decision.category = title
        banner = { kind: 'downweighted', title, category: title }
      }
      patch(key, { banner, blockedShops, downweighted, skip: null, decisions: { ...line.decisions, [row.key]: decision } })
    },
    unblockShop: (key, shop) => { patch(key, { blockedShops: current(key).blockedShops.filter(name => name !== shop) }) },
    restoreCategory: (key, category) => { patch(key, { downweighted: current(key).downweighted.filter(name => name !== category) }) },
    resetPreferences: (key) => { patch(key, { blockedShops: [], downweighted: [], banner: null }) },
  }
}
