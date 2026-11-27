/**
 * Browser-only screening for one AI picks card: add, skip, test-library
 * results, and shop or category preferences. Nothing here is written to the
 * Session log or to picks.db.
 * Algorithm climb is review sample data. Imported sheet rows never receive it.
 */
import { useSyncExternalStore } from 'react'
import type { PickItemView } from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import { verdictRank } from './picks-view.ts'

/** Where a row came from. Imported checks have no board-climb fields. */
export type PickOrigin = 'import' | 'algorithm'

/** Skip reasons, in the order the sheet offers them. */
export const SKIP_REASONS = ['brand', 'supply', 'style', 'selling', 'direct'] as const

/** One skip reason. */
export type SkipReason = typeof SKIP_REASONS[number]

/** A filled test-library result. */
export type TestResult = 'orders' | 'clicks' | 'none'

/** Locale keys for a filled result, the short review, and the detail-only climb name. */
export const RESULT_KEY = { orders: 'picks.result.orders', clicks: 'picks.result.clicks', none: 'picks.result.none' } as const
export const REVIEW_KEY = { orders: 'picks.review.orders', clicks: 'picks.review.clicks', none: 'picks.review.none' } as const
export const SIGNAL_KEY = { steady: 'picks.signal.steady', surge: 'picks.signal.surge', new: 'picks.signal.new' } as const

/** Gray climb copy for one algorithm sample. `rounds` below 2 hides 「连上 N 轮」. */
export interface ClimbInfo {
  /** Detail-only name: steady climb, sharp jump, or high new entry. */
  signal: 'steady' | 'surge' | 'new'
  /** How many rounds the product stayed on the board. */
  rounds: number
  /** Oldest rank first, current rank last. */
  ranks: readonly number[]
  /** Locale key of the official basis sentence. */
  basisKey: 'picks.sample.basis.steady4' | 'picks.sample.basis.steady3' | 'picks.sample.basis.surge' | 'picks.sample.basis.new'
}

/** A library row planted with the review samples, before the reader adds anything. */
export interface LibrarySeed {
  month: number
  day: number
  result: TestResult | null
  /** The filled sample keeps its short review sentence until the reader picks a result. */
  sampleReview: boolean
}

/** One row the card and the sidebar both render. */
export interface ReviewRow {
  item: PickItemView
  origin: PickOrigin
  /** True for layout samples, which say so in the detail. */
  sample: boolean
  climb?: ClimbInfo
  librarySeed?: LibrarySeed
}

/** The reader's choice for one product. */
export interface Decision {
  status: 'added' | 'skipped'
  reason?: SkipReason
  shop?: string
  category?: string
}

/** One-line confirm after a skip. */
export type SkipBanner =
  | { kind: 'blocked'; title: string; shop: string }
  | { kind: 'downweighted'; title: string; category: string }
  | { kind: 'plain'; title: string }

/** One product in the test library. */
export interface LibraryEntry {
  seq: number
  month: number
  day: number
  result: TestResult | null
  sampleReview: boolean
}

/** Which page of the card is showing. */
export type CardView = 'list' | 'library' | 'batch' | 'prefs'

/** Screening state of one card, shared by the chat card and its sidebar. */
export interface LineSnapshot {
  view: CardView
  decisions: Readonly<Record<string, Decision>>
  library: readonly LibraryEntry[]
  blockedShops: readonly string[]
  downweighted: readonly string[]
  banner: SkipBanner | null
  skip: { seq: number; reason: SkipReason } | null
  seeded: boolean
}

/** Product named by a confirmed skip. */
export interface SkipSubject {
  seq: number
  title: string
  shop: string
  reason: SkipReason
}

/** Calendar day the reader added a product, from the browser clock. */
export interface AddedOn {
  month: number
  day: number
}

const EMPTY: LineSnapshot = {
  view: 'list', decisions: {}, library: [], blockedShops: [], downweighted: [], banner: null, skip: null, seeded: false,
}

/**
 * Whether the gray 「连上 N 轮」 line is shown.
 * @param rounds - rounds the product stayed on the board.
 * @returns true when the product stayed on for at least two rounds.
 */
export function showClimbRounds(rounds: number): boolean {
  return rounds >= 2
}

/**
 * Rank trajectory, oldest first, for example `#28 → #21 → #9` or `#6`.
 * @param ranks - oldest rank first, current rank last.
 * @returns the trajectory text.
 */
export function climbTrajectory(ranks: readonly number[]): string {
  return ranks.map(rank => `#${String(rank)}`).join(' → ')
}

/**
 * Current rank, for example `#9`.
 * @param ranks - oldest rank first, current rank last.
 * @returns the current rank, or empty text when the trajectory is empty.
 */
export function climbCurrent(ranks: readonly number[]): string {
  const rank = ranks[ranks.length - 1]
  return rank === undefined ? '' : `#${String(rank)}`
}

/**
 * Classify a published sheet. Anything that is not an algorithm delivery is an imported check.
 * @param source - the card's `source` field, for example `grok`.
 * @returns `algorithm` only when the source name says so.
 */
export function sheetOrigin(source: string): PickOrigin {
  return /algo|算法/i.test(source) ? 'algorithm' : 'import'
}

function blankItem(overrides: Pick<PickItemView, 'seq' | 'verdict' | 'title' | 'priceText' | 'sourcePrice' | 'multiple' | 'reason'>): PickItemView {
  return {
    productId: '', compassUrl: '', image: '', productUrl: '', shop: '', payBand: '', ordersBand: '', rankChange: '',
    filmable: '', sourceGrade: '', sourceText: '', sourceLinks: [], peers: '', review: '', season: '', dataDate: '', evidence: '',
    ...overrides,
  }
}

/** Four algorithm samples. Climb copy matches the reviewed 甲 layout; imported rows never use it. */
const ALGORITHM_SAMPLES: readonly ReviewRow[] = [
  {
    sample: true, origin: 'algorithm',
    item: blankItem({
      seq: 101, verdict: '推荐', title: '窄版羊绒围巾 浅灰', priceText: '¥99', sourcePrice: '¥24', multiple: '4.1',
      reason: '近期在同类里表现稳定，价格带与现有推荐接近。',
    }),
    climb: { signal: 'steady', rounds: 4, ranks: [28, 21, 15, 9], basisKey: 'picks.sample.basis.steady4' },
    librarySeed: { month: 11, day: 27, result: null, sampleReview: false },
  },
  {
    sample: true, origin: 'algorithm',
    item: blankItem({
      seq: 102, verdict: '推荐', title: '经典格纹羊绒', priceText: '¥139', sourcePrice: '¥35', multiple: '4.0',
      reason: '格纹完整，货源稳定。',
    }),
    climb: { signal: 'steady', rounds: 3, ranks: [18, 12, 7], basisKey: 'picks.sample.basis.steady3' },
    librarySeed: { month: 11, day: 27, result: 'orders', sampleReview: true },
  },
  {
    sample: true, origin: 'algorithm',
    item: blankItem({
      seq: 103, verdict: '推荐', title: '中长款羊绒围巾', priceText: '¥108', sourcePrice: '¥26', multiple: '4.2',
      reason: '排位靠前，价格带清楚，值得先看。',
    }),
    climb: { signal: 'new', rounds: 1, ranks: [6], basisKey: 'picks.sample.basis.new' },
  },
  {
    sample: true, origin: 'algorithm',
    item: blankItem({
      seq: 104, verdict: '候补', title: '加厚保暖围脖', priceText: '¥69', sourcePrice: '¥20', multiple: '3.5',
      reason: '款式常见，价格带偏低，先放在候补。',
    }),
    climb: { signal: 'surge', rounds: 1, ranks: [45, 11], basisKey: 'picks.sample.basis.surge' },
  },
]

/**
 * Published rows plus algorithm samples when the sheet is not already an algorithm delivery.
 * Samples carry climb. Published rows, including a future algorithm sheet, do not: the wire row has no climb fields.
 * @param items - rows read for this card.
 * @param source - the card's source name.
 * @returns rows in sheet order, samples last.
 */
export function assembleRows(items: readonly PickItemView[], source: string): ReviewRow[] {
  const origin = sheetOrigin(source)
  const published: ReviewRow[] = items.map(item => ({ item, origin, sample: false }))
  return published.some(row => row.origin === 'algorithm') ? published : [...published, ...ALGORITHM_SAMPLES]
}

/**
 * Rows in card order: imported checks, then algorithm picks, each by verdict.
 * @param rows - card rows.
 * @returns a sorted copy.
 */
export function orderedReview(rows: readonly ReviewRow[]): ReviewRow[] {
  return [...rows].sort((left, right) =>
    (left.origin === right.origin ? 0 : left.origin === 'import' ? -1 : 1)
    || verdictRank(left.item.verdict) - verdictRank(right.item.verdict)
    || left.item.seq - right.item.seq)
}

/**
 * One source's rows grouped by verdict.
 * @param rows - rows of a single source.
 * @returns one group per verdict in display order.
 */
export function groupReview(rows: readonly ReviewRow[]): Array<{ verdict: string; items: ReviewRow[] }> {
  const groups = new Map<string, ReviewRow[]>()
  for (const row of orderedReview(rows)) {
    const group = groups.get(row.item.verdict)
    if (group === undefined) groups.set(row.item.verdict, [row])
    else group.push(row)
  }
  return [...groups].map(([verdict, items]) => ({ verdict, items }))
}

/**
 * Shared key for the card and its sidebar tab.
 * @param sessionId - recommendation Session id.
 * @param pickId - card id.
 * @returns the screening-state key.
 */
export function reviewKey(sessionId: string, pickId: string): string {
  return `${sessionId}/${pickId}`
}

function appendUnique(list: readonly string[], value: string): readonly string[] {
  return list.includes(value) ? list : [...list, value]
}

/** Screening actions and the React subscription shared by one card and its sidebar. */
export interface PickReviewStore {
  /** The card's screening snapshot. */
  useLine: (key: string) => LineSnapshot
  /** Switch the card page. Opening preferences clears the skip sheet and the confirm line. */
  setView: (key: string, view: CardView) => void
  /** Open the one-layer skip sheet on this product. */
  openSkip: (key: string, seq: number) => void
  /** Choose a reason without leaving the sheet. */
  chooseSkipReason: (key: string, reason: SkipReason) => void
  /** Close the skip sheet without a decision. */
  cancelSkip: (key: string) => void
  /** Record the skip, and block a shop or downrank a title when the reason says so. */
  confirmSkip: (key: string, subject: SkipSubject) => void
  /** Mark the product added and keep it in the test library. */
  add: (key: string, seq: number, added: AddedOn) => void
  /** Record a test result. Replaces the sample review sentence. */
  setResult: (key: string, seq: number, result: TestResult) => void
  /** Drop one blocked shop. */
  unblockShop: (key: string, shop: string) => void
  /** Drop one downranked title. */
  restoreCategory: (key: string, category: string) => void
  /** Clear blocked shops, downranked titles, and the confirm line. Decisions stay. */
  resetPreferences: (key: string) => void
  /** Plant sample library rows once. Later calls do nothing. */
  seed: (key: string, rows: readonly ReviewRow[]) => void
}

/**
 * Create the browser-local screening store for every picks card in this page.
 * @returns a card-keyed store with a React subscription.
 */
export function createPickReview(): PickReviewStore {
  const lines = new Map<string, LineSnapshot>()
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  const current = (key: string): LineSnapshot => lines.get(key) ?? EMPTY
  const write = (key: string, next: LineSnapshot): void => {
    lines.set(key, next)
    for (const listener of listeners) listener()
  }
  return {
    useLine: key => useSyncExternalStore(subscribe, () => lines.get(key) ?? EMPTY),
    setView: (key, view) => {
      const line = current(key)
      write(key, { ...line, view, skip: null, banner: view === 'prefs' ? null : line.banner })
    },
    openSkip: (key, seq) => {
      write(key, { ...current(key), skip: { seq, reason: 'brand' } })
    },
    chooseSkipReason: (key, reason) => {
      const line = current(key)
      if (line.skip === null) return
      write(key, { ...line, skip: { seq: line.skip.seq, reason } })
    },
    cancelSkip: key => { write(key, { ...current(key), skip: null }) },
    confirmSkip: (key, subject) => {
      const line = current(key)
      let blockedShops = line.blockedShops
      let downweighted = line.downweighted
      let banner: SkipBanner
      const decision: Decision = { status: 'skipped', reason: subject.reason }
      if (subject.reason === 'brand' && subject.shop !== '') {
        blockedShops = appendUnique(blockedShops, subject.shop)
        decision.shop = subject.shop
        banner = { kind: 'blocked', title: subject.title, shop: subject.shop }
      } else if (subject.reason === 'style') {
        downweighted = appendUnique(downweighted, subject.title)
        decision.category = subject.title
        banner = { kind: 'downweighted', title: subject.title, category: subject.title }
      } else banner = { kind: 'plain', title: subject.title }
      write(key, {
        ...line,
        blockedShops, downweighted, banner, skip: null,
        decisions: { ...line.decisions, [String(subject.seq)]: decision },
        library: line.library.filter(entry => entry.seq !== subject.seq),
      })
    },
    add: (key, seq, added) => {
      const line = current(key)
      const library = line.library.some(entry => entry.seq === seq)
        ? line.library
        : [...line.library, { seq, month: added.month, day: added.day, result: null, sampleReview: false }]
      write(key, { ...line, library, decisions: { ...line.decisions, [String(seq)]: { status: 'added' } } })
    },
    setResult: (key, seq, result) => {
      const line = current(key)
      write(key, {
        ...line,
        library: line.library.map(entry => entry.seq === seq ? { ...entry, result, sampleReview: false } : entry),
      })
    },
    unblockShop: (key, shop) => {
      const line = current(key)
      write(key, { ...line, blockedShops: line.blockedShops.filter(name => name !== shop) })
    },
    restoreCategory: (key, category) => {
      const line = current(key)
      write(key, { ...line, downweighted: line.downweighted.filter(name => name !== category) })
    },
    resetPreferences: key => {
      const line = current(key)
      write(key, { ...line, blockedShops: [], downweighted: [], banner: null })
    },
    seed: (key, rows) => {
      const line = current(key)
      if (line.seeded) return
      const library = [...line.library]
      for (const row of orderedReview(rows)) {
        const seed = row.librarySeed
        if (seed === undefined || library.some(entry => entry.seq === row.item.seq)) continue
        library.push({ seq: row.item.seq, month: seed.month, day: seed.day, result: seed.result, sampleReview: seed.sampleReview })
      }
      write(key, { ...line, library, seeded: true })
    },
  }
}
