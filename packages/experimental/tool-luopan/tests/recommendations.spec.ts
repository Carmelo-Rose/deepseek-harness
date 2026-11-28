/** Published-batch scoring: rank trajectory in, unpublished and junk titles out. */

import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import {
  listPublishedReportBatches,
  selectReportRecommendations,
} from '@deepseek-ai/dsh-experimental-tool-luopan/src/db.ts'

const SCOPE = 'video_acc_围巾'
const TRAJECTORY = [
  ['2026-11-24T01:00:00.000Z', 28],
  ['2026-11-25T01:00:00.000Z', 21],
  ['2026-11-26T01:00:00.000Z', 15],
  ['2026-11-27T01:00:00.000Z', 9],
] as const
const LATEST = TRAJECTORY[3][0]

function open(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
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
  return db
}

function publish(db: DatabaseSync, batchId: string, status: string, runId: string, beijingTime: string): void {
  db.prepare(`
    INSERT INTO report_delivery VALUES (?, 'acc', ?, ?, 1, ?, ?, '', '', '', 'pending')
  `).run(batchId, runId, beijingTime, JSON.stringify({ scope_prefix: 'video_acc', event_count: 1 }), status)
  db.prepare('INSERT INTO report_delivery_run VALUES (?, ?)').run(batchId, runId)
}

function event(
  db: DatabaseSync, batchId: string, runId: string, productId: string, title: string,
  rank: number, previous: number,
): void {
  const inserted = db.prepare(`
    INSERT INTO ranking_event (
      run_id, scope_key, event_type, product_id, product_title, shop_info, product_url,
      rank_current, rank_previous, rank_delta, pay_amount, price, created_at, leaf_category_name
    ) VALUES (?, ?, 'RANK_UP_50', ?, ?, '普通店', ?, ?, ?, ?, '2500~5000', '¥89', ?, '围脖')
  `).run(runId, SCOPE, productId, title, `https://haohuo.example/p/${productId}`, rank, previous, previous - rank, runId)
  const id = Number(inserted.lastInsertRowid)
  db.prepare('INSERT INTO report_delivery_event VALUES (?, ?)').run(batchId, id)
}

function snapshots(db: DatabaseSync, productId: string, title: string): void {
  const insert = db.prepare(`
    INSERT INTO products_snapshot (
      run_id, scope_key, rank, product_id, product_title, shop_info, product_url,
      price_range, pay_amount, clicks, card_order_count, captured_at, leaf_category_name
    ) VALUES (?, ?, ?, ?, ?, '普通店', ?, '¥89', '2500~5000', '', '', ?, '围脖')
  `)
  for (const [runId, rank] of TRAJECTORY) {
    insert.run(runId, SCOPE, rank, productId, title, `https://haohuo.example/p/${productId}`, runId)
  }
}

const QUERY = {
  runIds: [LATEST],
  scopePrefix: 'video_acc',
  historyRounds: 5,
  surgeDeltaThreshold: 50,
  lowPriceCeiling: 15,
  highPriceFloor: 199,
  ultraLowPriceMax: 9.9,
} as const

describe('selectReportRecommendations', () => {
  it('returns nothing when the ledger tables are absent', () => {
    const db = new DatabaseSync(':memory:')
    expect(listPublishedReportBatches(db)).toEqual([])
    expect(selectReportRecommendations(db, { ...QUERY, batchId: 'missing' })).toEqual([])
    db.close()
  })

  it('scores a published trajectory and leaves unpublished and junk titles out of the published list', () => {
    const db = open()
    const latest = LATEST
    publish(db, 'pub', 'published', latest, '2026-11-27T09:00:00+08:00')
    publish(db, 'hold', 'pending', latest, '2026-11-27T09:00:00+08:00')
    event(db, 'pub', latest, 'p-climb', '轨迹围脖', 9, 15)
    event(db, 'pub', latest, 'p-junk', '专拍链接', 5, 40)
    event(db, 'hold', latest, 'p-hold', '未发布围脖', 8, 40)
    snapshots(db, 'p-climb', '轨迹围脖')
    snapshots(db, 'p-hold', '未发布围脖')

    expect(listPublishedReportBatches(db).map(batch => batch.batchId)).toEqual(['pub'])
    const scored = selectReportRecommendations(db, { ...QUERY, batchId: 'pub' })
    expect(scored.map(row => row.title)).toEqual(['轨迹围脖'])
    expect(scored[0]).toMatchObject({
      productId: 'p-climb',
      signal: 'steady_climber',
      consecutiveRounds: 4,
      rankCurrent: 9,
    })
    expect(scored[0]?.recentRanks.map(point => point.rank)).toEqual([28, 21, 15, 9])
    const held = selectReportRecommendations(db, { ...QUERY, batchId: 'hold' })
    expect(held.map(row => row.title)).toEqual(['未发布围脖'])
    db.close()
  })
})
