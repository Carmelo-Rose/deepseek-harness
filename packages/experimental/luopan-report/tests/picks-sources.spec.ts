/** Algorithm copy and buyer-snapshot rows for one recommendation card. */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readBuyerSnapshot } from '../src/buyer-snapshot.ts'
import {
  algorithmItems,
  buyerSnapshotPath,
  createPicksSupplement,
  recommendationCopyPath,
} from '../src/picks-sources.ts'

const DATE = '2026-11-27'
const TUNABLES = {
  limit: 8,
  historyRounds: 5,
  surgeDeltaThreshold: 50,
  lowPriceCeiling: 15,
  highPriceFloor: 199,
  ultraLowPriceMax: 9.9,
}

let root: string | undefined
const opened: DatabaseSync[] = []

afterEach(async () => {
  vi.unstubAllEnvs()
  for (const db of opened) db.close()
  opened.length = 0
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

function supplement(recommendationDbPath: string, buyerPath: string, warn = vi.fn()) {
  return createPicksSupplement({
    recommendationDbPath,
    buyerSnapshotPath: buyerPath,
    tunables: TUNABLES,
    openDatabase: (path) => {
      const db = new DatabaseSync(path)
      opened.push(db)
      return db
    },
    warn,
  })
}

describe('recommendation and buyer paths', () => {
  it('never resolves an empty path to the collector database', () => {
    expect(recommendationCopyPath('', undefined)).toEqual({ path: '', explicit: false })
    expect(recommendationCopyPath('', '/var/dsh')).toEqual({ path: join('/var/dsh', 'compass.db'), explicit: false })
    expect(recommendationCopyPath('/copies/compass.db', '/var/dsh')).toEqual({ path: '/copies/compass.db', explicit: true })
    expect(buyerSnapshotPath('', undefined)).toEqual({ path: '', explicit: false })
    expect(buyerSnapshotPath('', '/var/dsh')).toEqual({ path: join('/var/dsh', 'buyer-picks'), explicit: false })
  })

  it('reports unconfigured when neither path nor DSH_HOME is set', () => {
    vi.stubEnv('DSH_HOME', '')
    const read = supplement('', '').read(DATE, '围巾', 'grok')
    expect(read).toEqual({
      sources: { algorithm: 'unconfigured', buyer: 'unconfigured' },
      items: [],
    })
  })

  it('reports unavailable for an explicit path that is not there, and does not invent rows', () => {
    const read = supplement('/no/such/compass.db', '/no/such/buyer-picks').read(DATE, '围巾', 'grok')
    expect(read.sources).toEqual({ algorithm: 'unavailable', buyer: 'unavailable' })
    expect(read.items).toEqual([])
  })

  it('scores a published copy and reads only the matching 押注 selection', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-picks-sources-'))
    const dbPath = join(root, 'compass.db')
    const buyer = join(root, 'buyer-picks')
    await mkdir(buyer)
    writeClimbCopy(dbPath)
    await writeFile(join(buyer, '押注_1127.csv'), [
      '日期,标题,商品页,稳或冲,把握%,凭什么会爆,最可能死在哪',
      '2026-11-27,旧款围脖,https://haohuo.example/old,稳,40,旧理由,内部句子不该出现',
    ].join('\n'))
    await writeFile(join(buyer, '押注_1127_更正.csv'), [
      '日期,标题,商品页,稳或冲,把握%,凭什么会爆,我亲眼看到的',
      '2026-11-27,买手押注围脖,https://haohuo.example/p/1,冲,70,用途清楚,不进页面的句子',
      '2026-11-26,另一天的围脖,https://haohuo.example/p/2,稳,50,日期不对,也不进页面',
    ].join('\n'))
    await writeFile(join(buyer, '押注_帽子_1127.csv'), [
      '日期,标题,商品页,稳或冲,把握%,凭什么会爆',
      '2026-11-27,帽子押注,https://haohuo.example/hat,冲,60,不是围巾',
    ].join('\n'))
    await writeFile(join(buyer, '自由席_1127.csv'), '日期,标题\n2026-11-27,自由席不进列表\n')
    await writeFile(join(buyer, '手记_1127.csv'), '日期,标题\n2026-11-27,手记不进列表\n')
    await writeFile(join(buyer, '押注_1127_对账.csv'), '日期,标题\n2026-11-27,对账不进列表\n')

    const db = new DatabaseSync(dbPath, { readOnly: true })
    expect(algorithmItems(db, DATE, TUNABLES).map(item => item.title)).toEqual(['轨迹围脖'])
    expect(algorithmItems(db, '2026-11-26', TUNABLES)).toEqual([])
    db.close()

    const scarf = readBuyerSnapshot(buyer, DATE, '围巾')
    expect(scarf).toHaveLength(1)
    expect(scarf[0]).toMatchObject({
      seq: 20001, origin: 'buyer', verdict: '推荐', title: '买手押注围脖',
      productUrl: 'https://haohuo.example/p/1', compassUrl: '',
      reason: '冲 · 把握70% · 用途清楚',
    })
    expect(JSON.stringify(scarf)).not.toContain('内部句子不该出现')
    expect(JSON.stringify(scarf)).not.toContain('不进页面的句子')
    expect(JSON.stringify(scarf)).not.toContain('旧款围脖')
    expect(readBuyerSnapshot(buyer, DATE, '帽子').map(item => item.title)).toEqual(['帽子押注'])

    const read = supplement(dbPath, buyer).read(DATE, '围巾', 'grok')
    expect(read.sources).toEqual({ algorithm: 'ready', buyer: 'ready' })
    expect(read.items.map(item => item.origin)).toEqual(['algorithm', 'buyer'])
    expect(read.items[0]).toMatchObject({
      seq: 10001, title: '轨迹围脖', verdict: '推荐', origin: 'algorithm',
      climb: { signal: 'steady', rounds: 4, ranks: [28, 21, 15, 9] },
    })
    expect(read.items[1]?.title).toBe('买手押注围脖')

    const owned = supplement(dbPath, buyer).read(DATE, '围巾', 'buyer')
    expect(owned.sources.buyer).toBe('ready')
    expect(owned.items.map(item => item.origin)).toEqual(['algorithm'])
  })

  it('is empty when the copy has tables but no published batch', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-picks-sources-'))
    const dbPath = join(root, 'compass.db')
    const db = new DatabaseSync(dbPath)
    db.exec(`CREATE TABLE report_delivery (
      batch_id TEXT PRIMARY KEY, lane TEXT, run_id TEXT, beijing_time TEXT,
      event_count INTEGER, summary_json TEXT, dsh_status TEXT, dsh_report_id TEXT,
      dsh_session_id TEXT, dsh_url TEXT, wecom_status TEXT
    )`)
    db.prepare('INSERT INTO report_delivery VALUES (\'hold\', \'acc\', \'2026-11-27T01:00:00.000Z\', \'2026-11-27T09:00:00+08:00\', 0, \'{}\', \'pending\', \'\', \'\', \'\', \'pending\')').run()
    db.close()
    const buyer = join(root, 'empty-buyer')
    await mkdir(buyer)
    await writeFile(join(buyer, '押注_1127.csv'), '日期,标题,商品页,稳或冲,把握%,凭什么会爆\n')
    const read = supplement(dbPath, buyer).read(DATE, '围巾', 'grok')
    expect(read).toEqual({ sources: { algorithm: 'empty', buyer: 'empty' }, items: [] })
  })

  it('fills a buyer thumbnail by Douyin product link when the card date has no algorithm batch', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-picks-sources-'))
    const dbPath = join(root, 'compass.db')
    writeClimbCopy(dbPath)
    const db = new DatabaseSync(dbPath)
    db.exec(`
      UPDATE products_snapshot SET product_id = '3852098767859875919',
        image = 'https://image.example/scarf.jpg' WHERE rank = 9;
    `)
    db.close()
    const buyerPath = join(root, '押注_1129.csv')
    const productUrl = 'https://haohuo.jinritemai.com/ecommerce/trade/detail/index.html?id=3852098767859875919'
    await writeFile(buyerPath, '日期,标题,商品页\n2026-11-29,买手围巾,' + productUrl + '\n')
    const source = supplement(dbPath, buyerPath)
    const { sources, items } = source.read('2026-11-29', '围巾', 'notion')
    expect(sources.algorithm).toBe('empty')
    expect(source.withProductImages(items)).toEqual([{
      ...items[0], image: 'https://image.example/scarf.jpg',
    }])
  })

  it('reports an unreadable copy as unavailable', async () => {
    vi.stubEnv('DSH_HOME', '')
    root = await mkdtemp(join(tmpdir(), 'dsh-picks-sources-'))
    const dbPath = join(root, 'not-a-database')
    await writeFile(dbPath, 'not sqlite')
    const warn = vi.fn()
    const read = supplement(dbPath, '', warn).read(DATE, '围巾', 'grok')
    expect(read.sources.algorithm).toBe('unavailable')
    expect(read.items).toEqual([])
    expect(warn).toHaveBeenCalled()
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
  db.close()
}
