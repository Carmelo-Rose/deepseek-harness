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

/** How many characters of an unnamed prompt are used as an image's alt text. */
export const IMAGE2_ALT_PROMPT_LENGTH = 20

/** Default history line, and whether the full prompt starts collapsed. */
export interface Image2HistoryPromptView {
  /** Template name plus the reader's own sentence, or the prompt itself. */
  readonly lead: string
  /** The prompt as it was stored. */
  readonly full: string
  /** True when `full` is longer than the default line and starts hidden. */
  readonly folded: boolean
}

/**
 * The history line for one run. A named template shows its name and, when it
 * can be separated, the sentence the reader added. The stored prompt stays
 * behind "查看完整提示词" unless that line already is the whole prompt.
 * @param item - the history row.
 * @param templatePrompt - the built-in template body, when this row used one.
 * @returns the default line and whether the full prompt is collapsed.
 */
export function image2HistoryPromptView(
  item: Pick<Image2HistoryItem, 'prompt' | 'inspiration'>,
  templatePrompt?: string,
): Image2HistoryPromptView {
  const name = item.inspiration?.name?.trim()
  const full = item.prompt
  if (name === undefined || name === '') return { lead: full, full, folded: false }
  const extra = supplementOf(full, name, templatePrompt)
  const lead = extra === '' ? name : `${name} ${extra}`
  return { lead, full, folded: full.trim() !== lead.trim() }
}

/**
 * Alt text for one generated image: template name, or the first 20 characters
 * of the prompt, then the 1-based index. A hash filename is not used.
 * @param input - the prompt, an optional template name, and the 0-based index.
 * @returns the alt text. An empty prompt still carries the index.
 */
export function image2ImageAlt(input: { prompt: string; templateName?: string; index: number }): string {
  const name = input.templateName?.trim()
  const base = name !== undefined && name !== ''
    ? name
    : input.prompt.trim().slice(0, IMAGE2_ALT_PROMPT_LENGTH)
  const index = String(input.index + 1)
  return base === '' ? index : `${base} ${index}`
}

/** The reader's own sentence, after the template body is removed. */
function supplementOf(prompt: string, name: string, templatePrompt: string | undefined): string {
  const text = prompt.trim()
  if (templatePrompt === undefined) {
    if (text === name || text.length > 40) return ''
    return text
  }
  const body = templatePrompt.trim()
  if (text === body) return ''
  if (body.length > 0 && text.startsWith(body)) return text.slice(body.length).trim()
  if (body.length > 0 && text.endsWith(body)) return text.slice(0, text.length - body.length).trim()
  if (text.length <= 40 && text !== name) return text
  return ''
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
    groups.push({
      date,
      day: date === today ? 'today' : date === yesterday ? 'yesterday' : 'older',
      items: created,
    })
  }
  return Object.freeze(groups)
}
