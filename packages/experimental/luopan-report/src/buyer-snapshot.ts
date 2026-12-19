/**
 * Read a local snapshot of buyer handoff selections (押注).
 *
 * The host does not call Notion. An operator exports the handoff CSV into a
 * directory, or points `buyerSnapshotPath` at one file. Filenames that are
 * not 押注 selections are ignored. Columns other than the selection itself
 * are not copied onto the row.
 * @module @deepseek-ai/dsh-experimental-luopan-report/buyer-snapshot
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { PickItemView } from './report-api.ts'
import { parseCsv, parsePickSheet, PickSheetError } from './picks-csv.ts'

/** First sequence number used for snapshot rows, above any sheet seq. */
const BUYER_SEQ = 20_001

const BET_NAME = /押注/
const REJECTED_NAME = /自由席|手记|对账|exam[-_]?key/i

const BET_HEADERS = {
  title: ['标题', '商品', '商品标题'],
  url: ['商品页', '链接'],
  stance: ['稳或冲'],
  confidence: ['把握%', '把握'],
  why: ['凭什么会爆'],
  date: ['日期'],
} as const

type BetField = keyof typeof BET_HEADERS

/**
 * Whether a snapshot filename is a buyer selection handed off for review.
 * @param name - file name, not a directory path.
 * @returns true for a 押注 CSV that is not an internal note.
 */
export function isBuyerSelectionFile(name: string): boolean {
  return name.endsWith('.csv') && BET_NAME.test(name) && !REJECTED_NAME.test(name) && !name.includes('合计')
}

/**
 * Category a handoff filename belongs to. An unnamed 押注 file is 围巾.
 * @param name - file name.
 * @returns 帽子 or 围巾.
 */
export function buyerCategoryOf(name: string): string {
  return name.includes('帽子') ? '帽子' : '围巾'
}

/**
 * Read buyer selections for one card's date and category.
 * @param root - a CSV file or a directory of exported handoff files.
 * @param date - card date `YYYY-MM-DD`.
 * @param category - card category, for example 围巾.
 * @returns recommendation rows. Empty when the snapshot has no matching selection.
 * @throws when `root` cannot be read.
 */
export function readBuyerSnapshot(root: string, date: string, category: string): PickItemView[] {
  const files = preferCorrections(listCsv(root).filter((path) => {
    const name = basename(path)
    return isBuyerSelectionFile(name) && buyerCategoryOf(name) === category && fileMatchesDate(name, date)
  }))
  const items: PickItemView[] = []
  for (const path of files) {
    const text = readFileSync(path, 'utf8')
    items.push(...rowsOf(text, date, basename(path)))
  }
  return items.map((item, index) => ({ ...item, seq: BUYER_SEQ + index }))
}

function listCsv(root: string): string[] {
  const stat = statSync(root)
  if (stat.isFile()) return [root]
  return readdirSync(root).map(name => join(root, name))
}

function preferCorrections(paths: string[]): string[] {
  const groups = new Map<string, string[]>()
  for (const path of paths) {
    const name = basename(path)
    const key = `${buyerCategoryOf(name)}\0${mmddOf(name) ?? ''}`
    const list = groups.get(key)
    if (list === undefined) groups.set(key, [path])
    else list.push(path)
  }
  const kept: string[] = []
  for (const list of groups.values()) {
    const corrections = list.filter(path => basename(path).includes('更正'))
    kept.push(...(corrections.length > 0 ? corrections : list))
  }
  return kept
}

function mmddOf(name: string): string | undefined {
  return /(\d{4})/.exec(name)?.[1]
}

function fileMatchesDate(name: string, date: string): boolean {
  const named = mmddOf(name)
  if (named === undefined) return true
  return named === date.slice(5, 7) + date.slice(8, 10)
}

/**
 * Parse an exported buyer handoff for the Notion row's business date.
 * @param text - buyer CSV text.
 * @param date - Beijing business date.
 * @param name - handoff filename.
 * @returns buyer rows with a sequence in the card's buyer range.
 */
export function parseBuyerHandoff(text: string, date: string, name: string): PickItemView[] {
  return rowsOf(text, date, name).map((item, index) => ({ ...item, seq: BUYER_SEQ + index }))
}

function rowsOf(text: string, date: string, name: string): PickItemView[] {
  try {
    const sheet = parsePickSheet(text)
    if (!fileMatchesDate(name, date)) return []
    return sheet.items.map(item => ({ ...item, image: '', productUrl: '', origin: 'buyer' as const }))
  } catch (error) {
    if (!(error instanceof PickSheetError)) throw error
  }
  return betRows(text, date, mmddOf(name) !== undefined)
}

function betRows(text: string, date: string, filenameHasDate: boolean): PickItemView[] {
  const table = parseCsv(text)
  const header = table[0]
  if (header === undefined) return []
  const columns = new Map<BetField, number>()
  header.forEach((cell, index) => {
    const key = normalize(cell)
    for (const field of Object.keys(BET_HEADERS) as BetField[]) {
      if (BET_HEADERS[field].some(label => normalize(label) === key)) columns.set(field, index)
    }
  })
  if (!columns.has('title')) return []
  const items: PickItemView[] = []
  for (const row of table.slice(1)) {
    const title = cell(row, columns, 'title')
    if (title === '') continue
    const rowDate = cell(row, columns, 'date')
    if (!rowOnDate(rowDate, date, filenameHasDate)) continue
    const url = httpUrl(cell(row, columns, 'url'))
    const compass = url.includes('compass')
    items.push(blank({
      title,
      verdict: '推荐',
      productUrl: compass ? '' : url,
      compassUrl: compass ? url : '',
      reason: betReason(cell(row, columns, 'stance'), cell(row, columns, 'confidence'), cell(row, columns, 'why')),
      dataDate: rowDate,
      origin: 'buyer',
    }))
  }
  return items
}

function rowOnDate(rowDate: string, date: string, filenameHasDate: boolean): boolean {
  if (rowDate === '') return filenameHasDate
  const normalized = rowDate.replaceAll('/', '-').replaceAll('.', '-')
  if (normalized === date || normalized.endsWith(date.slice(4))) return true
  const short = /^(\d{1,2})-(\d{1,2})$/.exec(normalized)
  if (short === null) return false
  const month = short[1] ?? ''
  const day = short[2] ?? ''
  return month.padStart(2, '0') + day.padStart(2, '0') === date.slice(5, 7) + date.slice(8, 10)
}

function betReason(stance: string, confidence: string, why: string): string {
  let grasp = ''
  if (confidence !== '') {
    const percent = confidence.endsWith('%') ? confidence : `${confidence}%`
    grasp = `把握${percent}`
  }
  return [stance, grasp, why].filter(part => part !== '').join(' · ')
}

function httpUrl(value: string): string {
  return /^https?:\/\//i.test(value) ? value : ''
}

function cell(row: readonly string[], columns: ReadonlyMap<BetField, number>, field: BetField): string {
  const index = columns.get(field)
  return index === undefined ? '' : (row[index] ?? '').trim()
}

function normalize(header: string): string {
  return header.replace(/\s+/g, '').replaceAll('（', '(').replaceAll('）', ')').toLowerCase()
}

function blank(overrides: Pick<PickItemView, 'title' | 'verdict' | 'reason' | 'dataDate' | 'origin' | 'productUrl' | 'compassUrl'>): PickItemView {
  return {
    seq: 0, productId: '', image: '', shop: '', priceText: '', payBand: '', ordersBand: '', rankChange: '',
    filmable: '', sourceGrade: '', sourcePrice: '', sourceText: '', sourceLinks: [], multiple: '', peers: '',
    review: '', season: '', evidence: '',
    ...overrides,
  }
}
