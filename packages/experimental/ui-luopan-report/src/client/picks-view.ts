/** Pure helpers shared by the recommendation card and its sidebar detail. */
import { useSyncExternalStore } from 'react'
import type { PickItemView, PicksItemsRequest } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'

/** Verdict listed first. */
export const RECOMMENDED = '推荐'
/** Verdict groups in display order; anything else follows in sheet order. */
export const VERDICT_ORDER = [RECOMMENDED, '候补', '预备', '需要人看', '不跑']

/**
 * Display rank of a verdict.
 * @param verdict - verdict text.
 * @returns its display rank, or VERDICT_ORDER.length when unknown.
 */
export function verdictRank(verdict: string): number {
  const index = VERDICT_ORDER.indexOf(verdict)
  return index < 0 ? VERDICT_ORDER.length : index
}

/**
 * Rows in display order.
 * @param items - sheet rows.
 * @returns a sorted copy, preserving sheet order within each verdict.
 */
export function orderedItems(items: readonly PickItemView[]): PickItemView[] {
  return [...items].sort((a, b) => verdictRank(a.verdict) - verdictRank(b.verdict) || a.seq - b.seq)
}

/**
 * Rows grouped once per verdict.
 * @param items - sheet rows.
 * @returns one group per verdict; unknown verdicts keep first sheet order.
 */
export function groupItems(items: readonly PickItemView[]): Array<{ verdict: string; items: PickItemView[] }> {
  const groups = new Map<string, PickItemView[]>()
  for (const item of orderedItems(items)) {
    const group = groups.get(item.verdict)
    if (group === undefined) groups.set(item.verdict, [item])
    else group.push(item)
  }
  return [...groups].map(([verdict, rows]) => ({ verdict, items: rows }))
    .sort((a, b) => verdictRank(a.verdict) - verdictRank(b.verdict))
}

/**
 * Verdict counts in display order.
 * @param counts - verdict counts.
 * @returns count entries in display order.
 */
export function orderedCounts(counts: Record<string, number>): Array<[string, number]> {
  return Object.entries(counts).sort((a, b) => verdictRank(a[0]) - verdictRank(b[0]))
}

/**
 * The first clause of a free-text cell.
 * @param text - free-text cell.
 * @returns the first clause, or the original text when empty.
 */
export function short(text: string): string {
  return text.split(/[（(；;。]/)[0]?.trim() || text
}

/** A Douyin price cell reduced to its price or price band; `stated` is false when it had to be read out of a remark. */
export interface SellingPrice {
  text: string
  stated: boolean
}

/**
 * Read the price out of a Douyin price cell.
 * @param text - cell such as `¥129`, `¥59–¥129（…）`, or `对应SKU售价未获取（页面价格带¥59-¥99…）`.
 * @returns the first price or band, or absence when the cell names none.
 */
export function sellingPriceOf(text: string): SellingPrice | undefined {
  const bare = /^\s*(\d+(?:\.\d+)?)(?:\s*[-–—~～至]\s*(\d+(?:\.\d+)?))?\s*元?\s*$/.exec(text)
  const match = bare ?? /[¥￥]\s*(\d+(?:\.\d+)?)(?:\s*[-–—~～至]\s*[¥￥]?\s*(\d+(?:\.\d+)?))?/.exec(text)
  if (match === null) return undefined
  const [, low = '', high] = match
  return { text: high === undefined ? `¥${low}` : `¥${low}-${high}`, stated: text.slice(0, match.index).trim() === '' }
}

/**
 * The cheapest priced 1688 lead, else the first one.
 * @param item - recommendation row.
 * @returns the selected lead, or absence when the row has none.
 */
export function cheapestLead(item: PickItemView): PickItemView['sourceLinks'][number] | undefined {
  const priced = item.sourceLinks.filter(link => link.price !== undefined)
  if (priced.length === 0) return item.sourceLinks[0]
  return priced.reduce((best, link) => (link.price ?? Infinity) < (best.price ?? Infinity) ? link : best)
}

/** How a row's buying price reads: confirmed, a lead estimate, or none. */
export type Buying = { kind: 'confirmed' | 'lead'; price: string } | { kind: 'missing' | 'unconfirmed' }

/**
 * Classify a row's buying price; only a whole-cell price counts as confirmed.
 * @param item - recommendation row.
 * @returns the confirmed price, lead estimate, or missing state.
 */
export function buyingOf(item: PickItemView): Buying {
  if (item.sourcePrice !== '') return { kind: 'confirmed', price: item.sourcePrice }
  const lead = cheapestLead(item)
  if (lead?.price !== undefined) return { kind: 'lead', price: `¥${String(lead.price)}` }
  return { kind: item.sourceGrade === '未找到' ? 'missing' : 'unconfirmed' }
}

/** One decimal, rounded down so 1.96 never reads as the 2× a buyer looks for. */
function oneDecimal(value: string): string {
  return String(Math.floor(Number(value) * 10 + 1e-9) / 10)
}

/**
 * Format a row's price-to-buying-price multiple.
 * @param item - recommendation row.
 * @returns the formatted multiple, or absence when none is numeric.
 */
export function multipleOf(item: PickItemView): string | undefined {
  const match = /^\s*(?:约|≈)?\s*(\d+(?:\.\d+)?)(?:…|\.{3})?(?:\s*[-–—~～至]\s*(\d+(?:\.\d+)?))?/.exec(item.multiple)
  if (match === null) return undefined
  const low = oneDecimal(match[1] ?? '')
  const high = match[2] === undefined ? low : oneDecimal(match[2])
  return low === high ? `${low}×` : `${low}~${high}×`
}

/** A piece of free text: plain text, or a URL shown under a short name. */
export type TextSegment = { text: string } | { url: string; kind: 'offer' | 'search' | 'compass' | 'other' }

const URL_PATTERN = /https?:\/\/[^\s，。；;、（）()"“”<>]+/g

function linkKind(url: string): 'offer' | 'search' | 'compass' | 'other' {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch (_invalidUrl) {
    /* An unparsable URL still shows as a generic link. */
    return 'other'
  }
  if (parsed.hostname === 'detail.1688.com') return 'offer'
  if (parsed.hostname.endsWith('1688.com')) return 'search'
  if (parsed.searchParams.has('product_id')) return 'compass'
  return 'other'
}

/**
 * Split free text so long URLs render as short link names instead of raw addresses.
 * @param text - sheet cell text.
 * @returns text and URL segments in order.
 */
export function textSegments(text: string): TextSegment[] {
  const segments: TextSegment[] = []
  let last = 0
  for (const match of text.matchAll(URL_PATTERN)) {
    const index = match.index
    if (index > last) segments.push({ text: text.slice(last, index) })
    segments.push({ url: match[0], kind: linkKind(match[0]) })
    last = index + match[0].length
  }
  if (last < text.length) segments.push({ text: text.slice(last) })
  return segments
}

const PICKS_ADDRESS = /^dsh-resource:\/\/luopan-picks\/(luopan-picks-(?:(?:main|acc)-)?\d{4}-\d{2}-\d{2})\/([1-9]\d{0,8})$/

/**
 * Sidebar address of one recommendation card's detail view.
 * @param sessionId - recommendation Session id.
 * @param pickId - card id.
 * @returns its sidebar resource address.
 */
export function picksAddress(sessionId: string, pickId: string): string {
  return `dsh-resource://luopan-picks/${sessionId}/${pickId}`
}

/**
 * Decode only recommendation detail addresses.
 * @param address - persisted sidebar address.
 * @returns card coordinates, or absence for malformed addresses.
 */
export function parsePicksAddress(address: string): PicksItemsRequest | undefined {
  const match = PICKS_ADDRESS.exec(address)
  const sessionId = match?.[1]
  const pickId = match?.[2]
  return sessionId === undefined || pickId === undefined ? undefined : { sessionId, pickId }
}

/** Which product each card's detail view shows, shared by the card and the sidebar. */
export interface PickSelection {
  /** Show this row in the card's detail view. */
  select: (address: string, seq: string | number) => void
  /** The selected row of one card, or absence before any choice. */
  useSelected: (address: string) => string | number | undefined
  /** Read the current row before moving selection after an asynchronous action. */
  selected: (address: string) => string | number | undefined
}

/**
 * Create the browser-local selection store shared by one card and its sidebar.
 * @returns a card-keyed selection store with a React subscription.
 */
export function createPickSelection(): PickSelection {
  const values = new Map<string, string | number>()
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  return {
    select: (address, seq) => {
      values.set(address, seq)
      for (const listener of listeners) listener()
    },
    useSelected: address => useSyncExternalStore(subscribe, () => values.get(address)),
    selected: address => values.get(address),
  }
}
