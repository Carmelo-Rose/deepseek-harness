/** Recommendation sheet parsing and the idempotent import into picks.db. */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import {
  PickSheetError, confirmedPriceOf, dataWindowOf, parseCsv, parsePickSheet, sourceGradeOf, sourceLinksOf, splitTitleCell,
} from '../src/picks-csv.ts'
import { getPickBatch, listPickItems, openPicksDatabase, pickPublicationOrder } from '../src/picks-db.ts'
import { beijingIso, importPicks } from '../src/picks-import.ts'
import { PICK_HEADER, PICK_ROWS, pickCsv } from './fixtures/picks.ts'

let root: string | undefined

afterEach(async () => {
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

describe('recommendation sheet parsing', () => {
  it('maps columns by header name and extracts the card facts', () => {
    const sheet = parsePickSheet(pickCsv())
    expect(sheet.dataWindow).toBe('11/15~11/21（近 7 天）')
    expect(sheet.items).toHaveLength(3)
    expect(sheet.items[0]).toMatchObject({
      seq: 1, verdict: '推荐', title: '刺绣围巾礼盒四件套', productId: '3851330819125805497', shop: '熹萦礼品',
      priceText: '¥129', filmable: '容易（口播+开箱）', sourcePrice: '¥52', sourceGrade: '同款', sourceLinks: [], multiple: '2.5',
    })
    expect(sheet.items[1]).toMatchObject({
      verdict: '推荐', productId: '3583464131224860917', sourcePrice: '', sourceGrade: '疑似同款',
      sourceLinks: [
        { url: 'https://detail.1688.com/offer/836730852365.html', label: '万佳', price: 21 },
        { url: 'https://detail.1688.com/offer/836750606036.html', label: '之序', price: 18 },
      ],
    })
    expect(sheet.items[2]).toMatchObject({ verdict: '需要人看', productId: '', compassUrl: '', sourceGrade: '未找到' })
  })

  it('ignores column order and extra columns', () => {
    const order = [...PICK_HEADER.keys()].reverse()
    const sheet = parsePickSheet(pickCsv(
      PICK_ROWS.map(row => [...order.map(index => row[index] ?? ''), 'extra']),
      [...order.map(index => PICK_HEADER[index] ?? ''), '新列'],
    ))
    expect(sheet.items.map(item => [item.verdict, item.shop])).toEqual([['推荐', '熹萦礼品'], ['推荐', '楠楠潮品'], ['需要人看', '九弘']])
  })

  it('refuses a sheet without the product or verdict column, or without rows', () => {
    expect(() => parsePickSheet(pickCsv(PICK_ROWS.map(row => row.slice(0, 12)), PICK_HEADER.slice(0, 12)))).toThrow(PickSheetError)
    expect(() => parsePickSheet(pickCsv([], PICK_HEADER))).toThrow('no product rows')
    expect(() => parsePickSheet('')).toThrow('CSV is empty')
    expect(() => parsePickSheet(pickCsv([['', ...new Array<string>(14).fill('x')]]))).toThrow('no product rows')
  })

  it('takes a product id from an id column or the evidence note when no link carries one', () => {
    const sheet = parsePickSheet(pickCsv([['A', '推荐', '123456789', ''], ['B', '推荐', '', '榜单位次第1；商品ID 3720023195542225123；']], ['商品', '结论', '商品ID', '证据备注']))
    expect(sheet.items.map(item => item.productId)).toEqual(['123456789', '3720023195542225123'])
  })

  it('keeps trusted product detail links and extracts their identifiers without matching shop or unrelated links', () => {
    const detail = 'https://haohuo.jinritemai.com/ecommerce/trade/detail/index.html?id=3851068531839992168'
    const path = 'https://www.douyin.com/goods/3851068531839992168/'
    const rows = parsePickSheet(pickCsv([
      ['围巾', '推荐', detail], [`围巾 ${path}`, '推荐', ''], ['同标题', '推荐', 'https://example.org/goods/3851068531839992168'],
      ['店铺', '推荐', 'https://www.douyin.com/shop?id=3851068531839992168'],
    ], ['商品', '结论', '商品链接'])).items
    expect(rows.map(row => row.productId)).toEqual(['3851068531839992168', '3851068531839992168', '', ''])
    expect(rows[0]?.productUrl).toBe(detail)
    expect(rows[1]?.productUrl).toBe(path)
  })

  it('parses quoted CSV cells with commas, quotes, and newlines', () => {
    expect(parseCsv('a,"b,""c""\nd"\r\n\r\nx,y')).toEqual([['a', 'b,"c"\nd'], ['x', 'y']])
    expect(parseCsv('a,b\n')).toEqual([['a', 'b']])
  })

  it('refuses quotes that would swallow later rows', () => {
    expect(() => parseCsv('a,b\nc,d"e\nf,g')).toThrow(PickSheetError)
    expect(() => parseCsv('a,"b\nc,d')).toThrow('unterminated quoted CSV field')
    expect(() => parseCsv('a,"b"x,c')).toThrow('after closing quote')
  })

  it('keeps unconfirmed prices out of the confirmed buying price', () => {
    expect(confirmedPriceOf('¥13.90')).toBe('¥13.90')
    expect(confirmedPriceOf('32 元')).toBe('¥32')
    expect(confirmedPriceOf('未获取（同款待确认；卡片价¥32）')).toBe('')
    expect(sourceGradeOf('有限核查3家，均未确认同款', [])).toBe('未找到')
    expect(sourceGradeOf('未获取（未核查）', [])).toBe('未找到')
    // A remark about one configuration does not overrule the opening statement.
    const twoPack = '疑似同款（未确认完全同款）；①康旺 https://detail.1688.com/offer/1.html ¥2.16/条；本轮未找到明确2个装SKU。'
    expect(sourceGradeOf(twoPack, sourceLinksOf(twoPack))).toBe('疑似同款')
    expect(sourceGradeOf('未找到同款，近似款 https://detail.1688.com/offer/1.html', sourceLinksOf('https://detail.1688.com/offer/1.html'))).toBe('未找到')
    // In a numbered list the whole entry belongs to its link, and the marker is not part of the name.
    expect(sourceLinksOf(
      '①康旺供应链 https://detail.1688.com/offer/1.html 灰色条纹；单条¥2.16；②乐铅商行 https://detail.1688.com/offer/2.html 灰色；加厚，单条SKU¥2.99/条；',
    )).toEqual([
      { url: 'https://detail.1688.com/offer/1.html', label: '康旺供应链', price: 2.16 },
      { url: 'https://detail.1688.com/offer/2.html', label: '乐铅商行', price: 2.99 },
    ])
    expect(sourceGradeOf('见 https://detail.1688.com/offer/1.html', sourceLinksOf('见 https://detail.1688.com/offer/1.html'))).toBe('同款')
    expect(sourceLinksOf('A https://detail.1688.com/offer/1.html ¥5；A 又见 https://detail.1688.com/offer/1.html ¥6')).toEqual([
      { url: 'https://detail.1688.com/offer/1.html', label: 'A', price: 5 },
    ])
    // The agent writes the clause right after the link, with no space before CJK punctuation.
    expect(sourceLinksOf(
      '线索（不可作确认价）：杨小佳 https://detail.1688.com/offer/11.html，选中四件套后页面显示¥52/盒；'
      + '晴初 https://detail.1688.com/offer/22.html?spm=a.b，选中同款后¥56/盒、1盒起批；'
      + '灿嘟 https://detail.1688.com/offer/33.html 缺帽子，已排除，不计价。',
    )).toEqual([
      { url: 'https://detail.1688.com/offer/11.html', label: '杨小佳', price: 52 },
      { url: 'https://detail.1688.com/offer/22.html', label: '晴初', price: 56 },
    ])
  })

  it('reads titles, compass ids, and ranking windows defensively', () => {
    expect(splitTitleCell('只有标题')).toEqual({ title: '只有标题', url: '' })
    const compass = 'https://compass.jinritemai.com/detail?product_id=3851068531839992168&date_type=21'
    for (const separator of [' | ', '｜', ' ', '\n']) {
      expect(splitTitleCell(`AP｜公主款围巾${separator}${compass}`)).toEqual({ title: 'AP｜公主款围巾', url: compass })
    }
    expect(splitTitleCell(`围巾 https://a.example/ ${compass}`)).toEqual({ title: '围巾', url: compass })
    expect(parsePickSheet(pickCsv([[`公主款 ${compass}`, '候补']], ['商品', '结论'])).items[0])
      .toMatchObject({ title: '公主款', productId: '3851068531839992168', compassUrl: compass })
    expect(dataWindowOf('无日期')).toBe('')
    expect(dataWindowOf('2026-11-15~2026-11-21')).toBe('11/15~11/21')
    expect(parsePickSheet(pickCsv([['T | https://compass.example/detail?product_id=abc', '推荐']], ['商品', '结论'])).items[0]?.productId).toBe('')
    expect(parsePickSheet(pickCsv([['T | not a url', '推荐']], ['商品', '结论'])).items[0]?.title).toBe('T | not a url')
  })
})

describe('picks.db import', () => {
  async function sheet(text = pickCsv()): Promise<{ csvPath: string; dbPath: string }> {
    root ??= await mkdtemp(join(tmpdir(), 'dsh-luopan-picks-'))
    const csvPath = join(root, `sheet-${String(Math.random()).slice(2)}.csv`)
    await writeFile(csvPath, text)
    return { csvPath, dbPath: join(root, 'store', 'picks.db') }
  }

  it('writes one frozen batch and reuses it when the same file is imported again', async () => {
    const paths = await sheet()
    const now = new Date('2026-11-23T17:30:00Z')
    const first = importPicks({ ...paths, category: '围巾', now })
    expect(first).toMatchObject({ duplicate: false, rowCount: 3, category: '围巾' })
    expect(first.batchId).toMatch(/^picks-[0-9a-f]{32}$/)
    expect(importPicks({ ...paths, category: '围巾' })).toEqual({ ...first, duplicate: true })

    const db = openPicksDatabase(paths.dbPath, 1000)
    try {
      expect(getPickBatch(db, first.batchId)).toMatchObject({
        category: '围巾', source: 'grok', rowCount: 3, dataWindow: '11/15~11/21（近 7 天）',
        beijingTime: '2026-11-24T01:30:00.000+08:00', importedAt: '2026-11-23T17:30:00.000Z',
      })
      const items = listPickItems(db, first.batchId)
      expect(items.map(item => item.verdict)).toEqual(['推荐', '推荐', '需要人看'])
      expect(items[1]?.sourceLinks).toHaveLength(2)
      expect(getPickBatch(db, 'picks-missing')).toBeUndefined()
    } finally {
      db.close()
    }
  })

  it('copies collector images and links, survives an unreadable collector, and fills gaps on re-import', async () => {
    const paths = await sheet()
    const compassPath = join(root!, 'compass.db')
    const missing = importPicks({ ...paths, category: '围巾', compassPath })
    expect(missing).toMatchObject({ duplicate: false, imageCount: 0 })
    expect(missing.collectorError).toBeTruthy()

    const compass = new DatabaseSync(compassPath)
    for (const table of ['products_snapshot', 'ranking_event']) {
      compass.exec(`CREATE TABLE ${table} (run_id TEXT, product_id TEXT, image TEXT, product_url TEXT)`)
    }
    const snapshot = compass.prepare('INSERT INTO products_snapshot VALUES (?, ?, ?, ?)')
    snapshot.run('r1', '3851330819125805497', 'https://img.test/old.jpg', 'https://shop.test/1')
    snapshot.run('r2', '3851330819125805497', 'https://img.test/new.jpg', null)
    compass.prepare('INSERT INTO ranking_event VALUES (?, ?, ?, ?)')
      .run('r1', '3583464131224860917', 'https://img.test/event.jpg', 'https://shop.test/2')
    compass.close()
    const filled = importPicks({ ...paths, category: '围巾', compassPath })
    expect(filled).toEqual({ batchId: missing.batchId, duplicate: true, rowCount: 3, category: '围巾', imageCount: 2 })

    const db = openPicksDatabase(paths.dbPath, 1000)
    try {
      expect(listPickItems(db, filled.batchId).map(item => [item.image, item.productUrl])).toEqual([
        ['https://img.test/new.jpg', 'https://shop.test/1'], ['https://img.test/event.jpg', 'https://shop.test/2'], ['', ''],
      ])
    } finally {
      db.close()
    }
  })

  it('makes an edited sheet or another category a new batch', async () => {
    const original = await sheet()
    const edited = await sheet(pickCsv(PICK_ROWS.slice(0, 2)))
    const first = importPicks({ ...original, category: '围巾' })
    const second = importPicks({ ...edited, dbPath: original.dbPath, category: '围巾' })
    const other = importPicks({ ...original, category: '帽子' })
    expect(new Set([first.batchId, second.batchId, other.batchId]).size).toBe(3)
    expect(second).toMatchObject({ duplicate: false, rowCount: 2 })
  })

  it('keeps the explicit Beijing business day when the report arrives late and reuses an older same-day import', async () => {
    const paths = await sheet()
    const now = new Date('2026-11-29T01:00:00Z')
    const today = importPicks({ ...paths, category: '围巾', now })
    const dated = importPicks({ ...paths, category: '围巾', businessDate: '2026-11-29', now })
    expect(dated).toEqual({ ...today, duplicate: true })
    const late = importPicks({ ...paths, category: '围巾', businessDate: '2026-11-24', now })
    expect(late.batchId).not.toBe(today.batchId)
    expect(importPicks({ ...paths, category: '围巾', businessDate: '2026-11-24' })).toEqual({ ...late, duplicate: true })
    const db = openPicksDatabase(paths.dbPath, 1000)
    try {
      expect(getPickBatch(db, late.batchId)).toMatchObject({ businessDate: '2026-11-24', importedAt: now.toISOString() })
      expect(listPickItems(db, late.batchId).map(item => item.verdict)).toEqual(['推荐', '推荐', '需要人看'])
    } finally {
      db.close()
    }
  })

  it('reads a legacy store before migration and refuses a private database or nonpublic source', async () => {
    const paths = await sheet()
    for (const source of ['buyer', 'trial', 'algorithm']) expect(() => importPicks({ ...paths, category: '围巾', source })).toThrow('invalid source')
    const other = join(root!, 'trial.db')
    const internal = new DatabaseSync(other)
    internal.exec('CREATE TABLE trial_bet (id TEXT PRIMARY KEY)')
    internal.close()
    expect(() => importPicks({ ...paths, dbPath: other, category: '围巾' })).toThrow('existing public picks')
    const batch = importPicks({ ...paths, category: '围巾' })
    const legacy = new DatabaseSync(paths.dbPath)
    const url = 'https://haohuo.jinritemai.com/ecommerce/trade/detail/index.html?id=3851068531839992168'
    legacy.prepare("UPDATE pick_item SET compass_url = ?, product_url = '', product_id = '' WHERE seq = 1").run(url)
    const position = pickPublicationOrder(legacy, batch.batchId)
    legacy.exec('DROP TRIGGER remember_pick_publication_order; DROP TABLE pick_publication_order; DROP TABLE pick_business_day; DROP TABLE pick_climb; PRAGMA user_version = 0')
    legacy.close()
    const reader = openPicksDatabase(paths.dbPath, 1000)
    try {
      expect(getPickBatch(reader, batch.batchId)?.category).toBe('围巾')
      expect(listPickItems(reader, batch.batchId)).toHaveLength(3)
      expect(listPickItems(reader, batch.batchId)[0]).toMatchObject({ productUrl: url, productId: '3851068531839992168' })
      expect(pickPublicationOrder(reader, batch.batchId)).toBe(position)
    } finally {
      reader.close()
    }
    expect(importPicks({ ...paths, category: '围巾' })).toEqual({ ...batch, duplicate: true })
    const revised = importPicks({ ...paths, category: '帽子' })
    const upgraded = openPicksDatabase(paths.dbPath, 1000)
    try {
      expect(pickPublicationOrder(upgraded, batch.batchId)).toBe(position)
      expect(pickPublicationOrder(upgraded, revised.batchId)).toBeGreaterThan(position)
    } finally {
      upgraded.close()
    }
  })

  it('writes nothing for a refused sheet, category, or source', async () => {
    const paths = await sheet(pickCsv(PICK_ROWS, PICK_HEADER.map(name => name === '结论' ? '判断' : name)))
    expect(() => importPicks({ ...paths, category: '围巾' })).toThrow('结论')
    expect(existsSync(paths.dbPath)).toBe(false)
    const valid = await sheet()
    expect(() => importPicks({ ...valid, category: ' ' })).toThrow('invalid category')
    expect(() => importPicks({ ...valid, category: '围巾', source: 'Grok AI' })).toThrow('invalid source')
    expect(existsSync(valid.dbPath)).toBe(false)
  })

  it('formats Beijing instants with their offset', () => {
    expect(beijingIso(new Date('2026-11-23T16:00:00Z'))).toBe('2026-11-24T00:00:00.000+08:00')
  })
})
