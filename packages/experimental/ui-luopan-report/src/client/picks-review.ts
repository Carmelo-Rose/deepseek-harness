/**
 * Screening for one AI picks card. The card and sidebar share the same saved
 * library, while skipped decisions and preferences live in this page.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type {
  PickItemView, PicksLibraryChange, PicksLibraryReply, PicksLibraryRequest, PicksTestEntry, PicksTestResult,
} from '@deepseek-ai/dsh-experimental-luopan-report/report-api'
import { verdictRank } from './picks-view.ts'

/** Where a row came from. Only algorithm rows carry board-climb fields. */
export type PickOrigin = 'import' | 'algorithm' | 'buyer'

/** The group displayed on the card and in product detail. */
export type ReviewLeg = { kind: 'builtin'; id: 'import' | 'algorithm' } | { kind: 'configured'; id: string; label: string }

/** One skip reason. */
export type SkipReason = 'direct' | 'supply' | 'selling' | 'brand' | 'style'

/** A filled test-library result. */
export type TestResult = PicksTestResult

/** Locale keys for a filled result. */
export const RESULT_KEY = { orders: 'picks.result.orders', clicks: 'picks.result.clicks', none: 'picks.result.none' } as const

/** Locale keys for the short review text. */
export const REVIEW_KEY = { orders: 'picks.review.orders', clicks: 'picks.review.clicks', none: 'picks.review.none' } as const

/** Locale keys for a climb signal name. */
export const SIGNAL_KEY = { steady: 'picks.signal.steady', surge: 'picks.signal.surge', new: 'picks.signal.new' } as const

/** Gray climb for one algorithm row. The detail shows the signal, the current place, and one trail. `rounds` below 2 omits 「连上 N 轮」. */
export interface ClimbInfo {
  /** Detail-only name: steady climb, sharp jump, or high new entry. */
  signal: 'steady' | 'surge' | 'new'
  /** How many rounds the product stayed on the board. */
  rounds: number
  /** Oldest rank first, current rank last. */
  ranks: readonly number[]
}

/** One row the card and the sidebar both render. */
export interface ReviewRow {
  item: PickItemView
  productKey: string
  origin: PickOrigin
  leg: ReviewLeg
  /** True only when a row should say it is a sample. Live rows leave this false. */
  sample: boolean
  climb?: ClimbInfo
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
export type LibraryEntry = Omit<PicksTestEntry, 'active'>

/**
 * Group visible library products in the order used by the list and detail navigation.
 * @param library - entries in the order they were added.
 * @param rows - current card products.
 * @returns pending and filled groups, each in library order.
 */
export function groupLibrary(
  library: readonly LibraryEntry[],
  rows: readonly ReviewRow[],
): { pending: Array<{ entry: LibraryEntry; row: ReviewRow }>; filled: Array<{ entry: LibraryEntry; row: ReviewRow }> } {
  const paired = library.flatMap((entry) => {
    const row = rows.find(candidate => candidate.productKey === entry.productKey)
    return row === undefined ? [] : [{ entry, row }]
  })
  return {
    pending: paired.filter(({ entry }) => entry.result === null),
    filled: paired.filter(({ entry }) => entry.result !== null),
  }
}

/** Which page of the card is showing. */
export type CardView = 'list' | 'library' | 'batch' | 'prefs'

/** Screening state of one card, shared by the chat card and its sidebar. */
export interface LineSnapshot {
  view: CardView
  decisions: Readonly<Record<string, Decision>>
  library: readonly LibraryEntry[]
  libraryState: 'idle' | 'loading' | 'ready' | 'loadFailed'
  libraryBusy: boolean
  librarySaveFailed: boolean
  blockedShops: readonly string[]
  downweighted: readonly string[]
  banner: SkipBanner | null
  skip: { seq: number; reason: SkipReason } | null
}

/** Product named by a confirmed skip. */
export interface SkipSubject {
  productKey: string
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
  view: 'list', decisions: {}, library: [], libraryState: 'idle', libraryBusy: false, librarySaveFailed: false,
  blockedShops: [], downweighted: [], banner: null, skip: null,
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
 * Classify a published sheet when a row does not name its own source.
 * @param source - the card's `source` field, for example `grok`.
 * @returns the group that source belongs to.
 */
export function sheetOrigin(source: string): PickOrigin {
  if (/buyer|买手/i.test(source)) return 'buyer'
  return /algo|算法/i.test(source) ? 'algorithm' : 'import'
}

function productIdentity(item: PickItemView): string {
  if (item.productId !== '') return item.productId
  const link = URL.parse(item.productUrl || item.compassUrl)
  if (link?.protocol === 'https:' || link?.protocol === 'http:') {
    const id = link.searchParams.get('product_id') ?? link.searchParams.get('id')
    if (id !== null) return JSON.stringify([link.hostname, id])
    return JSON.stringify([link.hostname, link.pathname, link.search])
  }
  return JSON.stringify([item.shop, item.title])
}

const ORIGIN_ORDER: Record<PickOrigin, number> = { import: 0, algorithm: 1, buyer: 2 }

/**
 * Resolve the display group for a row or a delivery with no items.
 * @param origin - legacy source group used when the delivery has no leg.
 * @param leg - operator-configured display group from the card reply.
 * @returns a localized built-in group or a configured label.
 */
export function reviewLegOf(origin: PickOrigin, leg?: PickItemView['leg']): ReviewLeg {
  if (leg === undefined) return { kind: 'builtin', id: origin === 'import' ? 'import' : 'algorithm' }
  if (leg.id === 'import' || leg.id === 'algorithm') return { kind: 'builtin', id: leg.id }
  return { kind: 'configured', id: leg.id, label: leg.label }
}

function legRank(leg: ReviewLeg): number {
  if (leg.kind === 'configured') return 2
  return leg.id === 'import' ? 0 : 1
}

/**
 * Compare groups in card and sidebar navigation order.
 * @param left - first group.
 * @param right - second group.
 * @returns negative when the left group comes first, positive when it follows, or zero.
 */
export function compareReviewLegs(left: ReviewLeg, right: ReviewLeg): number {
  return legRank(left) - legRank(right) || left.id.localeCompare(right.id)
}

/**
 * Rows from the card reply. Algorithm climb is taken from the row; nothing is invented when it is absent.
 * @param items - rows read for this card.
 * @param source - the card's source name, used when a row omits `origin`.
 * @returns one review row per item.
 */
export function assembleRows(items: readonly PickItemView[], source: string): ReviewRow[] {
  const fallback = sheetOrigin(source)
  return items.map((item) => {
    const origin = item.origin ?? fallback
    return {
      item, origin, leg: reviewLegOf(origin, item.leg), productKey: JSON.stringify([origin, productIdentity(item)]), sample: false,
      ...item.climb === undefined ? {} : { climb: item.climb },
    }
  })
}

/**
 * Rows in card order, preserving verdict and sheet order within each source.
 * @param rows - card rows.
 * @returns a sorted copy.
 */
export function orderedReview(rows: readonly ReviewRow[]): ReviewRow[] {
  return [...rows].sort((left, right) =>
    compareReviewLegs(left.leg, right.leg)
    || ORIGIN_ORDER[left.origin] - ORIGIN_ORDER[right.origin]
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
  /** Retry reading the saved library after a failed read. */
  loadLibrary: (key: string) => Promise<void>
  /** Switch the card page. Opening preferences clears the skip sheet and the confirm line. */
  setView: (key: string, view: CardView) => void
  /** Open the one-layer skip sheet on this product. */
  openSkip: (key: string, seq: number) => void
  /** Choose a reason without leaving the sheet. */
  chooseSkipReason: (key: string, reason: SkipReason) => void
  /** Close the skip sheet without a decision. */
  cancelSkip: (key: string) => void
  /** Record the skip, and block a shop or downrank a title when the reason says so. */
  confirmSkip: (key: string, subject: SkipSubject) => Promise<boolean>
  /** Mark the product added and keep it in the test library. */
  add: (key: string, productKey: string, added: AddedOn) => Promise<boolean>
  /** Hide an added product while keeping its result for a later re-add. */
  remove: (key: string, productKey: string) => Promise<boolean>
  /** Save or clear one product’s result, keeping the product in the library. */
  setResult: (key: string, productKey: string, result: TestResult | null) => Promise<boolean>
  /** Drop one blocked shop. */
  unblockShop: (key: string, shop: string) => void
  /** Drop one downranked title. */
  restoreCategory: (key: string, category: string) => void
  /** Clear blocked shops, downranked titles, and the confirm line. Decisions stay. */
  resetPreferences: (key: string) => void
}

/**
 * Create the screening store for every picks card in this page.
 * @param requestLibrary - host read or mutation. The visible library updates on acknowledgement.
 * @returns a card-keyed store with a React subscription.
 */
export function createPickReview(requestLibrary: (request: PicksLibraryRequest) => Promise<PicksLibraryReply>): PickReviewStore {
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
  const request = (key: string, action: PicksLibraryRequest['action']): Promise<PicksLibraryReply> => {
    const slash = key.lastIndexOf('/')
    return requestLibrary({ sessionId: key.slice(0, slash), pickId: key.slice(slash + 1), action })
  }
  const showLibrary = (key: string, { entries }: PicksLibraryReply): void => {
    const line = current(key)
    const library = entries.filter(entry => entry.active)
    const decisions = Object.fromEntries(Object.entries(line.decisions).filter(([, decision]) => decision.status === 'skipped'))
    for (const entry of library) decisions[entry.productKey] = { status: 'added' }
    write(key, { ...line, library, decisions, libraryState: 'ready', libraryBusy: false, librarySaveFailed: false })
  }
  const loadLibrary = async (key: string): Promise<void> => {
    const line = current(key)
    if (line.libraryState === 'loading' || line.libraryState === 'ready') return
    write(key, { ...line, libraryState: 'loading' })
    try {
      showLibrary(key, await request(key, { kind: 'read' }))
    } catch {
      write(key, { ...current(key), libraryState: 'loadFailed' })
    }
  }
  const updateLibrary = async (key: string, action: PicksLibraryChange): Promise<boolean> => {
    const line = current(key)
    if (line.libraryState !== 'ready' || line.libraryBusy) return false
    write(key, { ...line, libraryBusy: true, librarySaveFailed: false })
    try {
      showLibrary(key, await request(key, action))
      return true
    } catch {
      write(key, { ...current(key), libraryBusy: false, librarySaveFailed: true })
      return false
    }
  }
  return {
    useLine: (key) => {
      const line = useSyncExternalStore(subscribe, () => current(key))
      useEffect(() => { void loadLibrary(key) }, [key])
      return line
    },
    loadLibrary,
    setView: (key, view) => {
      const line = current(key)
      write(key, { ...line, view, skip: null, banner: view === 'prefs' ? null : line.banner })
    },
    openSkip: (key, seq) => {
      write(key, { ...current(key), skip: { seq, reason: 'direct' }, librarySaveFailed: false })
    },
    chooseSkipReason: (key, reason) => {
      const line = current(key)
      if (line.skip === null) return
      write(key, { ...line, skip: { seq: line.skip.seq, reason } })
    },
    cancelSkip: (key) => { write(key, { ...current(key), skip: null, librarySaveFailed: false }) },
    confirmSkip: async (key, subject) => {
      const previous = current(key)
      if (previous.libraryState !== 'ready' || previous.libraryBusy) return false
      if (previous.library.some(entry => entry.productKey === subject.productKey)
        && !await updateLibrary(key, { kind: 'remove', productKey: subject.productKey })) return false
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
        ...line, blockedShops, downweighted, banner, skip: null,
        decisions: { ...line.decisions, [subject.productKey]: decision },
      })
      return true
    },
    add: (key, productKey, added) => updateLibrary(key, { kind: 'add', productKey, ...added }),
    remove: (key, productKey) => updateLibrary(key, { kind: 'remove', productKey }),
    setResult: (key, productKey, result) => updateLibrary(key, { kind: 'result', productKey, result }),
    unblockShop: (key, shop) => {
      const line = current(key)
      write(key, { ...line, blockedShops: line.blockedShops.filter(name => name !== shop) })
    },
    restoreCategory: (key, category) => {
      const line = current(key)
      write(key, { ...line, downweighted: line.downweighted.filter(name => name !== category) })
    },
    resetPreferences: (key) => {
      const line = current(key)
      write(key, { ...line, blockedShops: [], downweighted: [], banner: null })
    },
  }
}
