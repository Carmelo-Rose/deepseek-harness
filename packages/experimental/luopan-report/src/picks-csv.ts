/**
 * Parse one agent-written recommendation sheet (CSV) into pick rows.
 *
 * Columns are matched by header name, never by position: the agent may
 * reorder or add columns without breaking an import. Only the product and verdict
 * columns are required; a sheet missing either is refused before anything is
 * written. Free-text cells are kept verbatim, and the few structured facts the
 * card needs (product id, compass link, 1688 links and their prices, the
 * ranking window) are extracted from them conservatively: a price stated next
 * to an unconfirmed 1688 lead is never promoted to a confirmed buying price.
 * @module @deepseek-ai/dsh-experimental-luopan-report/picks-csv
 */

/** One 1688 supplier lead extracted from the buying-price cell. */
export interface PickSourceLink {
  /** Offer URL without tracking parameters. */
  url: string
  /** Supplier label written right before the link, possibly empty. */
  label: string
  /** First `¥` price written after the link, when the cell states one. */
  price?: number
}

/** One parsed sheet row. Text fields are empty when the sheet lacks the column. */
export interface ParsedPick {
  /** One-based row order inside the sheet. */
  seq: number
  /** 结论, e.g. 推荐 / 候补 / 预备 / 不跑 / 需要人看. */
  verdict: string
  title: string
  /** Douyin product id from the compass link or an id column; empty when absent. */
  productId: string
  compassUrl: string
  /** Product detail URL supplied by the report, before collector enrichment. */
  productUrl: string
  shop: string
  priceText: string
  payBand: string
  ordersBand: string
  rankChange: string
  filmable: string
  /** 同款 / 疑似同款 / 未找到. */
  sourceGrade: string
  /** Confirmed buying price; empty unless the cell is a plain price. */
  sourcePrice: string
  /** The buying-price cell verbatim. */
  sourceText: string
  sourceLinks: PickSourceLink[]
  multiple: string
  peers: string
  review: string
  season: string
  reason: string
  dataDate: string
  evidence: string
}

/** A whole parsed sheet. */
export interface ParsedPickSheet {
  items: ParsedPick[]
  /** Ranking window shown on the card, e.g. `11/15~11/21（近 7 天）`; empty when no row states one. */
  dataWindow: string
}

/** Field → accepted header names, compared after {@link normalizeHeader}. */
const HEADERS = {
  title: ['商品', '商品标题', '标题'],
  verdict: ['结论'],
  productId: ['商品id', 'product_id', 'productid'],
  compassUrl: ['罗盘链接'],
  productUrl: ['商品页', '商品链接', '商品页链接', '抖音商品链接', '商品详情页', '抖音链接'],
  shop: ['店铺'],
  priceText: ['抖音售价(元)', '抖音售价', '售价'],
  payBand: ['支付金额'],
  ordersBand: ['成交件数'],
  rankChange: ['名次变化'],
  filmable: ['能不能拍', '能拍'],
  sourceText: ['1688拿货价(元)', '1688拿货价', '拿货价'],
  multiple: ['售价/拿货价', '倍数'],
  peers: ['同行家数'],
  review: ['好评率'],
  season: ['季节'],
  reason: ['理由'],
  dataDate: ['数据日期'],
  evidence: ['证据备注'],
} as const

type Field = keyof typeof HEADERS

/** Columns without which a sheet is not a recommendation sheet. */
const REQUIRED: readonly Field[] = ['title', 'verdict']

/** Refusal raised for a sheet that cannot be imported. */
export class PickSheetError extends /* plain-error: package-local error class; no coded public contract. */ Error {
  constructor(message: string) {
    super(message)
    this.name = 'PickSheetError'
  }
}

/**
 * Normalize one header: drop whitespace, fold full-width parentheses, lower-case.
 * @param header - raw header cell.
 * @returns the comparison key.
 */
export function normalizeHeader(header: string): string {
  return header.replace(/\s+/g, '').replaceAll('（', '(').replaceAll('）', ')').toLowerCase()
}

/**
 * RFC 4180 CSV parser: quoted fields, doubled quotes, CRLF or LF, leading BOM.
 * @param text - whole file text.
 * @returns rows of cells; blank lines are dropped.
 * @throws PickSheetError when quoting is malformed.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  let afterQuote = false
  const source = text.startsWith('﻿') ? text.slice(1) : text
  for (let index = 0; index < source.length; index++) {
    const char = source.charAt(index)
    if (quoted) {
      if (char !== '"') cell += char
      else if (source[index + 1] === '"') {
        cell += '"'
        index++
      } else {
        quoted = false
        afterQuote = true
      }
      continue
    }
    if (afterQuote && char !== ',' && char !== '\n' && char !== '\r') {
      throw new PickSheetError('unexpected character after closing quote')
    }
    if (char === '"') {
      if (cell !== '') throw new PickSheetError('unexpected quote in unquoted CSV field')
      quoted = true
    } else if (char === ',') {
      row.push(cell)
      cell = ''
      afterQuote = false
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
      afterQuote = false
    } else cell += char
  }
  if (quoted) throw new PickSheetError('unterminated quoted CSV field')
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter(cells => cells.some(value => value.trim() !== ''))
}

/** Map each known field to its column index. */
function columnsOf(header: readonly string[]): Partial<Record<Field, number>> {
  const keys = header.map(normalizeHeader)
  const columns: Partial<Record<Field, number>> = {}
  for (const field of Object.keys(HEADERS) as Field[]) {
    const index = keys.findIndex(key => (HEADERS[field] as readonly string[]).includes(key))
    if (index >= 0) columns[field] = index
  }
  return columns
}

/** A URL inside free text; it stops at whitespace, quotes, or CJK punctuation. */
const CELL_URL = /https?:\/\/[^\s，。；;、（）()"“”<>]+/g

/**
 * Split a product cell that carries its link, whatever separates the two
 * (`title | https://…`, `title https://…`, or a line break).
 * @param cell - the product cell.
 * @returns the title without URLs, and the link naming a product id (else the first link), if any.
 */
export function splitTitleCell(cell: string): { title: string; url: string } {
  const urls = cell.match(CELL_URL) ?? []
  const title = cell.replace(CELL_URL, ' ').replace(/^[\s|｜]+|[\s|｜]+$/g, '')
  return {
    title: title === '' ? cell.trim() : title,
    url: urls.find(url => productIdOf(url) !== '') ?? urls[0] ?? '',
  }
}

/**
 * Read the listing id from an HTTP(S) Douyin or Compass product detail link.
 * @param url - product or compass URL.
 * @returns the decimal id, or empty.
 */
export function productIdOf(url: string): string {
  return listingLink(url)?.id ?? ''
}

/**
 * Identify a supported listing link and the type of detail page it opens.
 * @param raw - original URL from a review or frozen row.
 * @returns the page kind and platform id, when the URL identifies a product.
 */
export function listingLink(raw: string): { kind: 'compass' | 'product'; id: string } | undefined {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return undefined
  }
  if (!['http:', 'https:'].includes(url.protocol) || !/(?:^|\.)(?:douyin\.com|jinritemai\.com)$/.test(url.hostname)) return undefined
  const kind = url.hostname.startsWith('compass.') ? 'compass' : 'product'
  const pathId = /\/(?:product|goods|item)\/(\d{1,32})(?:\/|$)/i.exec(url.pathname)?.[1]
  const detail = /(?:^|\/)(?:detail|item|goods|product)(?:[/.]|$)/i.test(url.pathname)
  const id = url.searchParams.get('product_id') || url.searchParams.get('productId') || (detail && url.searchParams.get('id')) || pathId
  return typeof id === 'string' && /^\d{1,32}$/.test(id) ? { kind, id } : undefined
}

/**
 * Offer links as the agent writes them; tracking query strings are dropped. The
 * query stops at whitespace or CJK punctuation, because the agent writes the
 * clause right after a link with no space (`….html，选中…¥52/盒`).
 */
const OFFER = /https?:\/\/detail\.1688\.com\/offer\/(\d+)\.html(?:\?[^\s，。；;、（）()]*)?/g
/** A list marker such as ①. */
const NUMBERED = /[\u2460-\u2473]/
/** A stated price such as `¥52` or `¥13.90`. */
const PRICE = /¥\s*(\d+(?:\.\d+)?)/

/**
 * Extract every 1688 offer lead with its label and the first price stated after it.
 * The price normally belongs to the clause right after the link; in a list
 * numbered ①②③ the whole numbered entry belongs to its link.
 * A lead whose own segment says it was excluded (排除 / 不计) is dropped.
 * @param text - buying-price cell.
 * @returns unique leads in order of appearance.
 */
export function sourceLinksOf(text: string): PickSourceLink[] {
  const matches = [...text.matchAll(OFFER)]
  const links: PickSourceLink[] = []
  const seen = new Set<string>()
  matches.forEach((match, index) => {
    const start = match.index
    const end = matches[index + 1]?.index ?? text.length
    const url = `https://detail.1688.com/offer/${match[1] ?? ''}.html`
    const after = text.slice(start + match[0].length, end)
    // The segment after this link runs to the next one; only its own clause counts.
    const clause = after.split(/[；;。]/)[0] ?? ''
    if (/排除|不计/.test(clause) || seen.has(url)) return
    seen.add(url)
    const before = text.slice(index === 0 ? 0 : (matches[index - 1]?.index ?? 0) + (matches[index - 1]?.[0].length ?? 0), start)
    const label = (before.split(/[；;。：:，,）)]/).at(-1) ?? '').replace(/^[\s\d\u2460-\u2473）)、.]+/, '').replace(/线索|另核/g, '').trim()
    const numbered = NUMBERED.test(text.slice(0, start))
    const price = PRICE.exec(numbered ? after.split(NUMBERED)[0] ?? '' : clause)
    links.push({ url, label, ...price === null ? {} : { price: Number(price[1]) } })
  })
  return links
}

/**
 * Grade the 1688 match the cell reports. The opening statement decides when it
 * names a grade; a later remark such as `本轮未找到明确2个装SKU` concerns one
 * configuration and must not overrule it.
 * @param text - buying-price cell.
 * @param links - leads already extracted from it.
 * @returns 同款, 疑似同款, or 未找到.
 */
export function sourceGradeOf(text: string, links: readonly PickSourceLink[]): string {
  const opening = text.split(/[（(；;。：:]/)[0] ?? ''
  if (/均未确认|未找到/.test(opening)) return '未找到'
  if (/未确认|待确认|疑似|近似/.test(opening)) return '疑似同款'
  if (links.length === 0 && /均未确认|未找到/.test(text)) return '未找到'
  if (/未确认|待确认|疑似|近似/.test(text)) return '疑似同款'
  if (confirmedPriceOf(text) !== '' || links.length > 0) return '同款'
  return '未找到'
}

/**
 * The confirmed buying price: only a cell that is itself a price counts.
 * @param text - buying-price cell.
 * @returns the price text, e.g. `¥52`, or empty.
 */
export function confirmedPriceOf(text: string): string {
  const match = /^\s*¥?\s*(\d+(?:\.\d+)?)\s*(?:元)?\s*$/.exec(text)
  return match === null ? '' : `¥${match[1] ?? ''}`
}

/**
 * The ranking window a data-date cell names.
 * @param text - 数据日期 cell, e.g. `榜单2026/11/15～2026/11/21近7天；…`.
 * @returns `11/15~11/21（近 7 天）`, `11/15~11/21`, or empty.
 */
export function dataWindowOf(text: string): string {
  const range = /(\d{4})[/-](\d{1,2})[/-](\d{1,2})\s*[～~至-]\s*(\d{4})[/-](\d{1,2})[/-](\d{1,2})/.exec(text)
  if (range === null) return ''
  const window = `${Number(range[2])}/${Number(range[3])}~${Number(range[5])}/${Number(range[6])}`
  const days = /近\s*(\d+)\s*天/.exec(text)
  return days === null ? window : `${window}（近 ${days[1] ?? ''} 天）`
}

/**
 * Parse a whole recommendation sheet.
 * @param text - CSV text.
 * @returns parsed rows and the ranking window.
 * @throws PickSheetError when the header lacks a required column or no row remains.
 */
export function parsePickSheet(text: string): ParsedPickSheet {
  const [header, ...body] = parseCsv(text)
  if (header === undefined) throw new PickSheetError('CSV is empty')
  const columns = columnsOf(header)
  const missing = REQUIRED.filter(field => columns[field] === undefined)
  if (missing.length > 0) {
    throw new PickSheetError(`CSV is missing required column(s): ${missing.map(field => HEADERS[field][0]).join(', ')}`)
  }
  const cell = (row: readonly string[], field: Field): string => {
    const index = columns[field]
    return index === undefined ? '' : (row[index] ?? '').trim()
  }
  const items: ParsedPick[] = []
  for (const row of body) {
    const titleCell = cell(row, 'title')
    const { title, url } = splitTitleCell(titleCell)
    if (title === '') continue
    const links = [cell(row, 'compassUrl'), cell(row, 'productUrl'), ...(titleCell.match(CELL_URL) ?? [])].filter(Boolean)
    const productUrl = links.find(link => listingLink(link)?.kind === 'product') || cell(row, 'productUrl')
    const compassUrl = links.find(link => listingLink(link)?.kind === 'compass') || (productUrl ? '' : cell(row, 'compassUrl') || url)
    const evidence = cell(row, 'evidence')
    const idColumn = cell(row, 'productId')
    const productId = productIdOf(compassUrl) || productIdOf(productUrl)
      || (/^\d{1,32}$/.test(idColumn) ? idColumn : '')
      || (/商品ID\s*(\d{6,32})/i.exec(evidence)?.[1] ?? '')
    const sourceText = cell(row, 'sourceText')
    const sourceLinks = sourceLinksOf(sourceText)
    items.push({
      seq: items.length + 1,
      verdict: cell(row, 'verdict'),
      title,
      productId,
      compassUrl,
      productUrl,
      shop: cell(row, 'shop'),
      priceText: cell(row, 'priceText'),
      payBand: cell(row, 'payBand'),
      ordersBand: cell(row, 'ordersBand'),
      rankChange: cell(row, 'rankChange'),
      filmable: cell(row, 'filmable'),
      sourceGrade: sourceGradeOf(sourceText, sourceLinks),
      sourcePrice: confirmedPriceOf(sourceText),
      sourceText,
      sourceLinks,
      multiple: cell(row, 'multiple'),
      peers: cell(row, 'peers'),
      review: cell(row, 'review'),
      season: cell(row, 'season'),
      reason: cell(row, 'reason'),
      dataDate: cell(row, 'dataDate'),
      evidence,
    })
  }
  if (items.length === 0) throw new PickSheetError('CSV has no product rows')
  const dataWindow = items.map(item => dataWindowOf(item.dataDate)).find(value => value !== '') ?? ''
  return { items, dataWindow }
}
