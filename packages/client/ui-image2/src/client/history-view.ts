import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { Image2HistoryItem } from '@deepseek-ai/dsh-image2-mode/types'

/** History rows one page of the dialog shows before the reader asks for more. */
export const IMAGE2_HISTORY_PAGE = 12

/** How a day's rows are labeled; `older` rows carry their own date instead. */
export type Image2HistoryDay = 'today' | 'yesterday' | 'older'

/** One day of history rows, newest day first. */
export interface Image2HistoryGroup {
  /** Local calendar day as `YYYY-MM-DD`, and the group's React key. */
  readonly date: string
  /** Which heading this day takes. */
  readonly day: Image2HistoryDay
  /** The day's rows, in the order the Host listed them (newest first). */
  readonly items: readonly Image2HistoryItem[]
}

/**
 * The images one history row actually produced, in slot order. A slot whose run
 * failed carries no image and contributes nothing.
 * @param item - one row as the Host listed it.
 * @returns the row's images, in slot order.
 */
export function image2HistoryImages(item: Image2HistoryItem): readonly ImageAttachmentRef[] {
  return item.snapshot.slots.flatMap(slot => slot.image === undefined ? [] : [slot.image])
}

/**
 * Rows matching the reader's filters. The query is matched against the prompt
 * the reader wrote — never the compiled one, which carries reference numbering
 * the reader never typed.
 * @param items - every row the Host listed.
 * @param filter - the trimmed query text and the favorites toggle.
 * @returns the rows to show, in the input's order.
 */
export function filterImage2History(
  items: readonly Image2HistoryItem[],
  filter: { query: string; favoritesOnly: boolean },
): readonly Image2HistoryItem[] {
  const needle = filter.query.trim().toLowerCase()
  return items.filter(item => (!filter.favoritesOnly || item.favorite)
    && (needle === '' || item.prompt.toLowerCase().includes(needle)))
}

/** Local calendar day of one timestamp, as `YYYY-MM-DD`. */
function localDay(at: number): string {
  const date = new Date(at)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${String(date.getFullYear())}-${month}-${day}`
}

/**
 * Rows grouped by the local calendar day they were created on, newest first.
 * Today and yesterday are named as such; every older day keeps its date, so a
 * long history reads as a diary rather than one unbroken list.
 * @param items - rows in newest-first order.
 * @param now - the clock reading that decides what "today" means.
 * @returns one group per day, in the input's order.
 */
export function groupImage2History(
  items: readonly Image2HistoryItem[],
  now: number,
): readonly Image2HistoryGroup[] {
  const today = localDay(now)
  const yesterday = localDay(now - 24 * 60 * 60 * 1000)
  const groups: Image2HistoryGroup[] = []
  const byDate = new Map<string, Image2HistoryItem[]>()
  for (const item of items) {
    const date = localDay(item.createdAt)
    const bucket = byDate.get(date)
    if (bucket !== undefined) {
      bucket.push(item)
      continue
    }
    const created: Image2HistoryItem[] = [item]
    byDate.set(date, created)
    let day: Image2HistoryDay
    if (date === today) day = 'today'
    else if (date === yesterday) day = 'yesterday'
    else day = 'older'
    groups.push({
      date,
      day,
      items: created,
    })
  }
  return Object.freeze(groups)
}
