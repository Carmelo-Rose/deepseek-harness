/** Pure helpers shared by the recommendation card and its sidebar detail. */
import { useSyncExternalStore } from 'react'
import type { PickItemView, PicksItemsRequest } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'

/** Verdict listed first. */
export const RECOMMENDED = '推荐'
/** Verdict groups in display order; anything else follows in sheet order. */
export const VERDICT_ORDER = [RECOMMENDED, '候补', '预备', '需要人看', '不跑']

/** Display rank of a verdict. */
export function verdictRank(verdict: string): number {
  const index = VERDICT_ORDER.indexOf(verdict)
  return index < 0 ? VERDICT_ORDER.length : index
}

/** Rows in display order: verdict groups first, sheet order inside a group. */
export function orderedItems(items: readonly PickItemView[]): PickItemView[] {
  return [...items].sort((a, b) => verdictRank(a.verdict) - verdictRank(b.verdict) || a.seq - b.seq)
}

/** Rows grouped by verdict, groups in display order. */
export function groupItems(items: readonly PickItemView[]): Array<{ verdict: string; items: PickItemView[] }> {
  const groups: Array<{ verdict: string; items: PickItemView[] }> = []
  for (const item of orderedItems(items)) {
    const last = groups.at(-1)
    if (last?.verdict === item.verdict) last.items.push(item)
    else groups.push({ verdict: item.verdict, items: [item] })
  }
  return groups
}

/** Verdict counts in display order, e.g. `[['推荐', 2], ['需要人看', 1]]`. */
export function orderedCounts(counts: Record<string, number>): Array<[string, number]> {
  return Object.entries(counts).sort((a, b) => verdictRank(a[0]) - verdictRank(b[0]))
}

/** The first clause of a free-text cell, without its parenthetical evidence. */
export function short(text: string): string {
  return text.split(/[（(]/)[0]?.trim() || text
}

/** The cheapest priced 1688 lead, else the first one. */
export function cheapestLead(item: PickItemView): PickItemView['sourceLinks'][number] | undefined {
  const priced = item.sourceLinks.filter(link => link.price !== undefined)
  if (priced.length === 0) return item.sourceLinks[0]
  return priced.reduce((best, link) => (link.price ?? Infinity) < (best.price ?? Infinity) ? link : best)
}

/** How a row's buying price reads: confirmed, a lead estimate, or none. */
export type Buying = { kind: 'confirmed' | 'lead'; price: string } | { kind: 'missing' | 'unconfirmed' }

/** Classify a row's buying price; only a whole-cell price counts as confirmed. */
export function buyingOf(item: PickItemView): Buying {
  if (item.sourcePrice !== '') return { kind: 'confirmed', price: item.sourcePrice }
  const lead = cheapestLead(item)
  if (lead?.price !== undefined) return { kind: 'lead', price: `¥${String(lead.price)}` }
  return { kind: item.sourceGrade === '未找到' ? 'missing' : 'unconfirmed' }
}

/** `2.5` → `2.5×`; text such as `未计算` → absence. */
export function multipleOf(item: PickItemView): string | undefined {
  return /^\d/.test(item.multiple) ? `${item.multiple}×` : undefined
}

/** A piece of free text: plain text, or a URL shown under a short name. */
export type TextSegment = { text: string } | { url: string; kind: 'offer' | 'search' | 'compass' | 'other' }

const URL_PATTERN = /https?:\/\/[^\s，。；;、（）()"“”<>]+/g

function linkKind(url: string): 'offer' | 'search' | 'compass' | 'other' {
  try {
    const parsed = new URL(url)
    if (parsed.hostname === 'detail.1688.com') return 'offer'
    if (parsed.hostname.endsWith('1688.com')) return 'search'
    if (parsed.searchParams.has('product_id')) return 'compass'
  } catch { /* An unparsable URL still shows as a generic link. */ }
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

const PICKS_ADDRESS = /^dsh-resource:\/\/luopan-picks\/(luopan-picks-\d{4}-\d{2}-\d{2})\/([1-9]\d{0,8})$/

/** Sidebar address of one recommendation card's detail view. */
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
  select: (address: string, seq: number) => void
  /** The selected row of one card, or absence before any choice. */
  useSelected: (address: string) => number | undefined
}

/** A browser-local selection store; it lives as long as the plugin. */
export function createPickSelection(): PickSelection {
  const values = new Map<string, number>()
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
  }
}
