/** Official algorithm publication from an immutable copy of the collector reports. */
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { rankPicks } from '../src/pick-ranking.ts'
import type { PickProductView } from '../src/report-api.ts'
import { publishAlgorithmPicks, publishDailyPicks } from '../src/picks-algorithm.ts'
import { getPickBatch, listPickItems, openPicksDatabase, pickPublicationOrder } from '../src/picks-db.ts'

const DATE = '2026-11-27'
let root: string
let copyPath: string
let dbPath: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-picks-sources-'))
  copyPath = join(root, 'copy.db')
  dbPath = join(root, 'formal.db')
  writeClimbCopy(copyPath)
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('publishing an algorithm board', () => {
  it('discovers published boards and event-only categories, then personalizes without changing the batch', () => {
    const options = { recommendationDbPath: copyPath, dbPath, businessDate: DATE }
    const batches = publishDailyPicks(options)
    expect(batches.map(batch => batch.category).sort()).toEqual(['围巾', '帽子'])
    expect(publishDailyPicks(options).every(batch => batch.duplicate)).toBe(true)
    const db = openPicksDatabase(dbPath, 1000)
    try {
      const batch = batches.find(entry => entry.category === '围巾')
      if (!batch) throw new Error('missing category')
      const [item] = listPickItems(db, batch.batchId)
      if (!item?.climb) throw new Error('missing climb')
      expect(item.climb.baseScore).toEqual(expect.any(Number))
      const product: PickProductView = {
        key: 'original', firstPublishedAt: DATE, item: { ...item, climb: { ...item.climb, baseScore: 80 } },
        sources: [{ category: '围巾', origin: 'algorithm', sessionId: 'day', pickId: '1',
          item: { ...item, climb: { ...item.climb, baseScore: 80 } } }],
      }
      const saved = Array.from({ length: 5 }, (_, i) => ({ ...product, key: String(i), result: 'orders' as const }))
      expect(rankPicks([product], saved)[0]?.ranking?.score).toBe(84)
      expect(rankPicks([product], saved.slice(0, 1))[0]?.ranking?.score).toBe(80.8)
      expect(rankPicks([product], saved.map(p => ({ ...p, result: 'clicks' })))[0]?.ranking?.score).toBe(77)
      expect(rankPicks([product], saved.map(p => ({ ...p, result: 'none' })))[0]?.ranking?.score).toBe(64)
      expect(rankPicks([product], [product])[0]?.ranking?.score).toBe(80)
      const self = { ...product, result: 'orders' as const, resultAt: DATE }
      expect(rankPicks([product], [self], Date.parse(DATE))[0]).toMatchObject({ recentlyTested: true, ranking: { score: 80 } })
      expect(rankPicks([product], [self], Date.parse(DATE) + 7 * 86_400_000)[0]?.recentlyTested).toBeUndefined()
    } finally {
      db.close()
    }
  })

  it('publishes and replays an algorithm-only day through the same entry point as report import', () => {
    const script = fileURLToPath(new URL('../scripts/import-picks.ts', import.meta.url))
    const args = [fileURLToPath(import.meta.resolve('tsx/cli')), script, '--algorithm', '--category', '帽子', '--date', DATE,
      '--db', dbPath, '--copy', copyPath]
    const publish = () => execFileSync(process.execPath, args, { encoding: 'utf8' })
    expect(publish()).toMatch(/imported: picks-[0-9a-f]+ \(帽子, 1 rows\)/)
    expect(publish()).toContain('already imported:')
    const db = openPicksDatabase(dbPath, 1000)
    try {
      const batches = db.prepare('SELECT batch_id FROM pick_batch').all()
      expect(batches).toHaveLength(1)
      expect(listPickItems(db, String(batches[0]?.batch_id)).map(item => item.title)).toEqual(['测试帽子款'])
    } finally {
      db.close()
    }
  })

  it('freezes one category independently, with its business date, original report and rank trajectory', () => {
    const options = { recommendationDbPath: copyPath, dbPath, businessDate: DATE, category: '围巾', now: new Date('2026-11-30T00:00:00Z') }
    const first = publishAlgorithmPicks(options)
    expect(first).toMatchObject({ rowCount: 1, category: '围巾', duplicate: false })
    if (first === undefined) throw new Error('missing publication')
    expect(publishAlgorithmPicks(options)).toEqual({ ...first, duplicate: true })
    const hats = publishAlgorithmPicks({ ...options, category: '帽子' })
    if (hats === undefined) throw new Error('missing hat publication')
    expect(hats.batchId).not.toBe(first.batchId)
    const db = openPicksDatabase(dbPath, 1000)
    try {
      expect(getPickBatch(db, first.batchId)).toMatchObject({
        businessDate: DATE, beijingTime: '2026-11-30T08:00:00.000+08:00', source: 'algorithm', rowCount: 1,
      })
      expect(listPickItems(db, first.batchId)).toMatchObject([{
        seq: 1, verdict: '推荐', productId: 'p-climb', title: '轨迹围脖',
        climb: { signal: 'steady', rounds: 4, ranks: [28, 21, 15, 9] },
        dataDate: DATE,
      }])
      const [row] = listPickItems(db, first.batchId)
      expect(row?.reason).toContain('28 → 21 → 15 → 9')
      expect(row?.evidence).toContain('pub · video_acc_围巾')
      expect(listPickItems(db, hats.batchId).map(item => item.title)).toEqual(['测试帽子款'])
      const copy = new DatabaseSync(copyPath)
      copy.exec("UPDATE products_snapshot SET rank = 7 WHERE scope_key = 'video_acc_围巾' AND rank = 9")
      copy.close()
      expect(publishAlgorithmPicks(options)?.batchId).not.toBe(first.batchId)
      expect(listPickItems(db, first.batchId)[0]?.climb?.ranks).toEqual([28, 21, 15, 9])
    } finally {
      db.close()
    }
  })

  it('leaves no public batch when the day, category or publication status has no eligible candidates', () => {
    const options = { recommendationDbPath: copyPath, dbPath, businessDate: DATE, category: '手套' }
    expect(publishAlgorithmPicks(options)).toBeUndefined()
    expect(publishAlgorithmPicks({ ...options, category: '围巾', businessDate: '2026-11-26' })).toBeUndefined()
    const copy = new DatabaseSync(copyPath)
    copy.exec("UPDATE report_delivery SET dsh_status = 'pending'")
    copy.close()
    expect(publishAlgorithmPicks({ ...options, category: '围巾' })).toBeUndefined()
    expect(existsSync(dbPath)).toBe(false)
  })

  it('uses the Beijing business date when a published batch timestamp has a UTC offset', () => {
    const copy = new DatabaseSync(copyPath)
    copy.exec("UPDATE report_delivery SET beijing_time = '2026-11-26T16:00:00Z' WHERE batch_id = 'pub'")
    copy.close()
    const options = { recommendationDbPath: copyPath, dbPath, businessDate: DATE, category: '围巾' }
    expect(publishAlgorithmPicks(options)?.rowCount).toBe(1)
    expect(publishAlgorithmPicks({ ...options, businessDate: '2026-11-26' })).toBeUndefined()
  })

  it('recognizes the category after the industry in a main ranking board', () => {
    const copy = new DatabaseSync(copyPath)
    copy.prepare("UPDATE report_delivery SET lane = 'main', summary_json = ?").run(JSON.stringify({ scope_prefix: 'video_order' }))
    copy.exec("UPDATE ranking_event SET scope_key = replace(scope_key, 'video_acc_', 'video_order_服饰_')")
    copy.exec("UPDATE products_snapshot SET scope_key = replace(scope_key, 'video_acc_', 'video_order_服饰_')")
    copy.close()
    const options = { recommendationDbPath: copyPath, dbPath, businessDate: DATE, category: '围巾' }
    expect(publishAlgorithmPicks(options)?.rowCount).toBe(1)
    expect(publishAlgorithmPicks({ ...options, category: '巾' })).toBeUndefined()
  })

  it('records withdrawal and restoration as ordered revisions and replays retries at their original coordinates', () => {
    const options = { recommendationDbPath: copyPath, dbPath, businessDate: DATE, category: '围巾' }
    const correctTitle = (title: string) => {
      const db = new DatabaseSync(copyPath)
      for (const table of ['ranking_event', 'products_snapshot']) {
        db.prepare(`UPDATE ${table} SET product_title = ? WHERE scope_key = 'video_acc_围巾'`).run(title)
      }
      db.close()
    }
    correctTitle('补差价专拍')
    expect(publishAlgorithmPicks(options)).toBeUndefined()
    expect(existsSync(dbPath)).toBe(false)
    const ids: string[] = []
    for (const [title, count] of [['轨迹围脖', 1], ['补差价专拍', 0], ['轨迹围脖', 1], ['补差价专拍', 0]] as const) {
      correctTitle(title)
      const batch = publishAlgorithmPicks(options)
      if (!batch) throw new Error('expected a revision')
      ids.push(batch.batchId)
      expect(batch).toMatchObject({ duplicate: false, rowCount: count })
      expect(publishAlgorithmPicks(options)).toEqual({ ...batch, duplicate: true })
    }
    expect(new Set(ids).size).toBe(4)
    const db = openPicksDatabase(dbPath, 100)
    try {
      expect(ids.map(id => pickPublicationOrder(db, id))).toEqual([1, 2, 3, 4])
      expect(ids.map(id => listPickItems(db, id).length)).toEqual([1, 0, 1, 0])
    } finally {
      db.close()
    }
  })

  it('keeps a published selection when the copy no longer contains the observed board', () => {
    const options = { recommendationDbPath: copyPath, dbPath, businessDate: DATE, category: '围巾' }
    const first = publishAlgorithmPicks(options)
    const copy = new DatabaseSync(copyPath)
    copy.exec("DELETE FROM products_snapshot WHERE scope_key = 'video_acc_围巾'; DELETE FROM ranking_event WHERE scope_key = 'video_acc_围巾'")
    copy.close()
    expect(publishAlgorithmPicks(options)).toBeUndefined()
    const db = openPicksDatabase(dbPath, 100)
    try {
      expect(db.prepare('SELECT batch_id FROM pick_batch').all().map(row => row.batch_id)).toEqual([first?.batchId])
    } finally {
      db.close()
    }
  })

  it('keeps older eligible batches in the same day and recognizes a replay of an earlier source version', () => {
    const options = { recommendationDbPath: copyPath, dbPath, businessDate: DATE, category: '围巾' }
    const first = publishAlgorithmPicks(options)
    if (!first) throw new Error('expected first algorithm batch')
    const copy = new DatabaseSync(copyPath)
    copy.exec(`
      UPDATE report_delivery SET dsh_status = 'published', beijing_time = '2026-11-27T13:00:00+08:00' WHERE batch_id = 'hold';
      INSERT INTO report_delivery_run SELECT 'hold', run_id FROM report_delivery_run WHERE batch_id = 'pub';
      INSERT INTO ranking_event (run_id, scope_key, event_type, product_id, product_title, rank_current, rank_delta, created_at)
        SELECT run_id, scope_key, event_type, 'p-new', '新增款', 2, 90, created_at FROM ranking_event WHERE product_id = 'p-climb';
      INSERT INTO report_delivery_event (batch_id, event_id) SELECT 'hold', id FROM ranking_event WHERE product_id = 'p-new'
    `)
    copy.close()
    const second = publishAlgorithmPicks(options)
    if (!second) throw new Error('expected second algorithm batch')
    expect(second.rowCount).toBe(2)
    expect(second.batchId).not.toBe(first.batchId)
    const previous = new DatabaseSync(copyPath)
    previous.exec("UPDATE report_delivery SET dsh_status = 'pending' WHERE batch_id = 'hold'")
    previous.close()
    expect(publishAlgorithmPicks(options)).toEqual({ ...first, duplicate: true })
    const db = openPicksDatabase(dbPath, 100)
    try {
      expect(pickPublicationOrder(db, first.batchId)).toBeLessThan(pickPublicationOrder(db, second.batchId))
    } finally {
      db.close()
    }
  })

  it('refuses invalid input or an unreadable report copy without writing a public batch', async () => {
    const options = { recommendationDbPath: copyPath, dbPath, businessDate: DATE, category: '围巾' }
    expect(() => publishAlgorithmPicks({ ...options, category: ' ' })).toThrow('invalid category')
    expect(() => publishAlgorithmPicks({ ...options, businessDate: '2026-02-30' })).toThrow('business date')
    expect(() => publishAlgorithmPicks({ ...options, tunables: { historyRounds: 0 } })).toThrow()
    const bad = join(root, 'bad.db')
    await writeFile(bad, 'invalid sqlite')
    expect(() => publishAlgorithmPicks({ ...options, recommendationDbPath: bad })).toThrow()
    expect(existsSync(dbPath)).toBe(false)
  })
})

function writeClimbCopy(path: string): void {
  const db = new DatabaseSync(path)
  db.exec(`
    CREATE TABLE report_delivery (
      batch_id TEXT PRIMARY KEY, lane TEXT, run_id TEXT, beijing_time TEXT,
      event_count INTEGER, summary_json TEXT, dsh_status TEXT, dsh_report_id TEXT,
      dsh_session_id TEXT, dsh_url TEXT, wecom_status TEXT
    );
    CREATE TABLE report_delivery_run (batch_id TEXT, run_id TEXT);
    CREATE TABLE report_delivery_event (batch_id TEXT, event_id INTEGER);
    CREATE TABLE ranking_event (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL, scope_key TEXT NOT NULL, event_type TEXT NOT NULL,
      product_id TEXT NOT NULL, product_title TEXT, shop_info TEXT DEFAULT '',
      product_url TEXT, rank_current INTEGER, rank_previous INTEGER, rank_delta INTEGER,
      image TEXT DEFAULT '', pay_amount TEXT DEFAULT '', price TEXT DEFAULT '',
      created_at TEXT NOT NULL, industry_name TEXT DEFAULT '', category_name TEXT DEFAULT '',
      category_l3_name TEXT DEFAULT '', leaf_category_name TEXT DEFAULT ''
    );
    CREATE TABLE products_snapshot (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL, scope_key TEXT NOT NULL, rank INTEGER NOT NULL,
      product_id TEXT NOT NULL, product_title TEXT, shop_info TEXT DEFAULT '',
      product_url TEXT, image TEXT DEFAULT '', price_range TEXT, pay_amount TEXT,
      clicks TEXT, card_order_count TEXT, captured_at TEXT NOT NULL,
      industry_name TEXT DEFAULT '', category_name TEXT DEFAULT '',
      category_l3_name TEXT DEFAULT '', leaf_category_name TEXT DEFAULT ''
    );
  `)
  const trajectory = [
    ['2026-11-24T01:00:00.000Z', 28],
    ['2026-11-25T01:00:00.000Z', 21],
    ['2026-11-26T01:00:00.000Z', 15],
    ['2026-11-27T01:00:00.000Z', 9],
  ] as const
  const latest = trajectory[3][0]
  db.prepare('INSERT INTO report_delivery VALUES (\'pub\', \'acc\', ?, \'2026-11-27T09:00:00+08:00\', 1, ?, \'published\', \'\', \'\', \'\', \'pending\')')
    .run(latest, JSON.stringify({ scope_prefix: 'video_acc' }))
  db.prepare('INSERT INTO report_delivery VALUES (\'hold\', \'acc\', ?, \'2026-11-27T09:00:00+08:00\', 1, ?, \'pending\', \'\', \'\', \'\', \'pending\')')
    .run(latest, JSON.stringify({ scope_prefix: 'video_acc' }))
  db.prepare('INSERT INTO report_delivery_run VALUES (?, ?)').run('pub', latest)
  const inserted = db.prepare(`
    INSERT INTO ranking_event (
      run_id, scope_key, event_type, product_id, product_title, product_url,
      rank_current, rank_previous, rank_delta, pay_amount, price, created_at, leaf_category_name
    ) VALUES (?, 'video_acc_围巾', 'RANK_UP_50', 'p-climb', '轨迹围脖', 'https://haohuo.example/p/climb', 9, 15, 6, '2500~5000', '¥89', ?, '围脖')
  `).run(latest, latest)
  db.prepare('INSERT INTO report_delivery_event VALUES (?, ?)').run('pub', Number(inserted.lastInsertRowid))
  const snap = db.prepare(`
    INSERT INTO products_snapshot (
      run_id, scope_key, rank, product_id, product_title, product_url, price_range,
      pay_amount, clicks, card_order_count, captured_at, leaf_category_name
    ) VALUES (?, 'video_acc_围巾', ?, 'p-climb', '轨迹围脖', 'https://haohuo.example/p/climb', '¥89', '2500~5000', '', '', ?, '围脖')
  `)
  for (const [runId, rank] of trajectory) snap.run(runId, rank, runId)
  db.exec(`
    INSERT INTO ranking_event (run_id, scope_key, event_type, product_id, product_title, rank_current, rank_previous, rank_delta, created_at)
    SELECT run_id, 'video_acc_帽子', event_type, 'p-hat', '测试帽子款', 1, 150, 149, created_at FROM ranking_event WHERE product_id = 'p-climb';
    INSERT INTO report_delivery_event (batch_id, event_id) SELECT 'pub', id FROM ranking_event WHERE product_id = 'p-hat'
  `)
  db.close()
}
