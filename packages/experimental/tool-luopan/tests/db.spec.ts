import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  countBoardRows,
  countEvents,
  countReportBatchEvents,
  countReportBatchEventsByScope,
  countReportBoardRows,
  escapeLike,
  findProductTrends,
  findReportBoardRow,
  getReportBatch,
  getReportBatchEventIds,
  getReportBatchRunIds,
  latestRunId,
  latestSnapshotRunId,
  listEvents,
  listReportBatchEvents,
  listReportBoardRows,
  listReportBoardScopes,
  listRuns,
  lookupProductBoardStatuses,
  openCompassDatabase,
  rankChange,
  readBoards,
  roundLabel,
  selectReportRecommendations,
} from '@deepseek-ai/dsh-experimental-tool-luopan/src/db.ts'
import type { BoardQuery, ReportRecommendationQuery } from '@deepseek-ai/dsh-experimental-tool-luopan/src/db.ts'
import {
  IMAGE_SMALL,
  PRODUCT_CLIMBER,
  PRODUCT_DROPPER,
  PRODUCT_NEWCOMER,
  PRODUCT_STAYER,
  RUN_CARD,
  RUN_LATEST,
  RUN_OLDEST,
  RUN_SNAPSHOT_ONLY,
  RUN_WIDE,
  seedCompassDatabase,
} from './fixture.ts'

let dir: string
let db: DatabaseSync

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tool-luopan-db-'))
  const path = join(dir, 'compass.db')
  seedCompassDatabase(path)
  db = openCompassDatabase(path, 5_000)
})

afterAll(async () => {
  db.close()
  await rm(dir, { recursive: true, force: true })
})

describe('roundLabel', () => {
  it('renders a zoned collector timestamp in Beijing time', () => {
    expect(roundLabel(RUN_LATEST)).toBe('2026-07-08 16:17')
  })

  it('reads a timestamp without a zone as UTC', () => {
    expect(roundLabel('2026-07-08T08:17:41')).toBe('2026-07-08 16:17')
  })

  it('falls back to the raw prefix for an unparseable run id', () => {
    expect(roundLabel('not-a-timestamp')).toBe('not-a-timestamp')
  })
})

describe('escapeLike', () => {
  it('escapes the wildcards a model argument may contain', () => {
    expect(escapeLike('50%_a\\b')).toBe('50\\%\\_a\\\\b')
  })
})

describe('openCompassDatabase', () => {
  it('refuses writes through the read-only connection', () => {
    expect(() => { db.exec('CREATE TABLE probe (x)') }).toThrow()
  })
})

describe('listRuns', () => {
  it('returns the newest rounds under a scope prefix with their boards', () => {
    const runs = listRuns(db, { scopePrefix: 'video', limit: 10 })
    expect(runs.map(run => run.runId)).toEqual([RUN_LATEST, RUN_WIDE, RUN_OLDEST])
    expect(runs[0]).toMatchObject({ label: '2026-07-08 16:17', events: 6 })
    expect(runs[0]?.scopeKeys).toEqual(['video_acc_帽子', 'video_acc_面罩'])
    expect(runs[1]?.scopeKeys).toHaveLength(6)
  })

  it('honors the round limit', () => {
    expect(listRuns(db, { scopePrefix: 'video', limit: 1 }).map(run => run.runId)).toEqual([RUN_LATEST])
  })

  it('reads the retired card_order boards only when asked for them', () => {
    expect(listRuns(db, { scopePrefix: 'card_order', limit: 10 }).map(run => run.runId)).toEqual([RUN_CARD])
  })

  it('returns nothing for a prefix no board matches', () => {
    expect(listRuns(db, { scopePrefix: 'zzz', limit: 10 })).toEqual([])
  })
})

describe('latestRunId', () => {
  it('resolves the newest round under a prefix', () => {
    expect(latestRunId(db, 'video')).toBe(RUN_LATEST)
  })

  it('resolves nothing when the prefix matches no board', () => {
    expect(latestRunId(db, 'zzz')).toBeUndefined()
  })
})

describe('latestSnapshotRunId', () => {
  it('resolves a round that captured a board but moved nothing', () => {
    expect(latestSnapshotRunId(db, 'video')).toBe(RUN_SNAPSHOT_ONLY)
    expect(latestRunId(db, 'video')).toBe(RUN_LATEST)
  })

  it('resolves nothing when the prefix matches no board', () => {
    expect(latestSnapshotRunId(db, 'zzz')).toBeUndefined()
  })
})

/** One board query with the latest round and no slice, overridden per case. */
function boardQuery(patch: Partial<BoardQuery> = {}): BoardQuery {
  return { runId: RUN_LATEST, scopePrefix: 'video', range: { kind: 'range' }, limit: 50, ...patch }
}

/** The `#rank` of every row one board read returned, board by board. */
function ranks(slices: ReturnType<typeof readBoards>): Array<[string, number[]]> {
  return slices.map((slice): [string, number[]] => [slice.scopeKey, slice.rows.map(row => row.rank)])
}

describe('readBoards', () => {
  it('reports how large each board is beside the rows it returned', () => {
    const slices = readBoards(db, boardQuery())
    expect(slices.map(slice => [slice.scopeKey, slice.size, slice.maxRank])).toEqual([
      ['video_acc_帽子', 1, 88],
      ['video_acc_面罩', 5, 199],
    ])
    expect(ranks(slices)).toEqual([['video_acc_帽子', [88]], ['video_acc_面罩', [10, 55, 70, 80, 199]]])
  })

  it('takes the tail of each board by row order, not by subtracting from the highest rank', () => {
    expect(ranks(readBoards(db, boardQuery({ range: { kind: 'tail', tail: 2 } })))).toEqual([
      ['video_acc_帽子', [88]],
      ['video_acc_面罩', [80, 199]],
    ])
  })

  it('reads one board when a category names it, matching the scope key itself', () => {
    const slices = readBoards(db, boardQuery({ category: '面罩', range: { kind: 'tail', tail: 2 } }))
    expect(ranks(slices)).toEqual([['video_acc_面罩', [80, 199]]])
    expect(slices[0]?.rows.map(row => row.leafCategory)).toEqual(['面罩', '丝巾/披肩/头巾'])
  })

  it('honors an open-ended rank window and drops a board it emptied', () => {
    expect(ranks(readBoards(db, boardQuery({ range: { kind: 'range', rankFrom: 100 } }))))
      .toEqual([['video_acc_面罩', [199]]])
    expect(ranks(readBoards(db, boardQuery({ range: { kind: 'range', rankTo: 20 } }))))
      .toEqual([['video_acc_面罩', [10]]])
    expect(ranks(readBoards(db, boardQuery({ range: { kind: 'range', rankFrom: 50, rankTo: 100 } }))))
      .toEqual([['video_acc_帽子', [88]], ['video_acc_面罩', [55, 70, 80]]])
  })

  it('projects a full board row', () => {
    const [slice] = readBoards(db, boardQuery({ range: { kind: 'range', rankFrom: 10, rankTo: 10 } }))
    expect(slice?.rows[0]).toEqual({
      scopeKey: 'video_acc_面罩',
      rank: 10,
      productId: PRODUCT_CLIMBER,
      title: '冰丝防晒面罩',
      shop: '型麦旗舰店',
      url: 'https://haohuo.example/p/1',
      image: IMAGE_SMALL,
      priceRange: '¥44.9-¥110',
      payAmount: '2500~5000',
      clicks: '500~750',
      cardOrderCount: '75~100',
      leafCategory: '面罩',
      categoryL3: '服装配饰',
      category: '服装',
      industry: '服饰内衣',
      rankPrevious: 60,
      rankDelta: 50,
      change: 'up',
    })
  })

  it('maps every NULL column of a board row to an empty string', () => {
    const [slice] = readBoards(db, boardQuery({ category: '帽子' }))
    expect(slice?.rows[0]).toMatchObject({
      rank: 88, title: '', shop: '', url: '', image: '',
      priceRange: '', payAmount: '', clicks: '', cardOrderCount: '',
      change: 'new',
    })
  })

  it('excludes a row whose rank is not a number, and the board it was alone on', () => {
    expect(ranks(readBoards(db, boardQuery({ runId: RUN_WIDE })))).toEqual([['video_acc_面罩', [20, 60, 80]]])
  })

  it('truncates to the row limit across boards', () => {
    expect(ranks(readBoards(db, boardQuery({ limit: 2 }))))
      .toEqual([['video_acc_帽子', [88]], ['video_acc_面罩', [10]]])
  })

  it('escapes the LIKE wildcards a category argument may contain', () => {
    expect(readBoards(db, boardQuery({ category: '面_罩' }))).toEqual([])
  })

  it('returns nothing for a round it does not hold', () => {
    expect(readBoards(db, boardQuery({ runId: 'absent' }))).toEqual([])
  })

  it('fills previous rank, signed delta, and movement from the newest earlier snapshot', () => {
    const [slice] = readBoards(db, boardQuery({ category: '面罩' }))
    expect(slice?.rows.map(row => [row.productId, row.rank, row.rankPrevious, row.rankDelta, row.change])).toEqual([
      [PRODUCT_CLIMBER, 10, 60, 50, 'up'],
      ['3822222222222222222', 55, undefined, undefined, 'new'],
      [PRODUCT_DROPPER, 70, 20, -50, 'down'],
      [PRODUCT_STAYER, 80, 80, 0, 'unchanged'],
      [PRODUCT_NEWCOMER, 199, undefined, undefined, 'new'],
    ])
  })
})

describe('rankChange', () => {
  it('treats a smaller current number as a climb', () => {
    expect(rankChange(10, 60)).toBe('up')
    expect(rankChange(70, 20)).toBe('down')
    expect(rankChange(80, 80)).toBe('unchanged')
  })
})

describe('countBoardRows', () => {
  it('counts every row the slice holds, past the row limit', () => {
    expect(countBoardRows(db, boardQuery({ limit: 2 }))).toBe(6)
    expect(countBoardRows(db, boardQuery({ range: { kind: 'tail', tail: 1 }, limit: 1 }))).toBe(2)
    expect(countBoardRows(db, boardQuery({ category: '面罩' }))).toBe(5)
  })
})

describe('listEvents', () => {
  it('orders the board by push-template group, then by jump size', () => {
    const events = listEvents(db, { runId: RUN_LATEST, scopePrefix: 'video', limit: 50 })
    expect(events.map(event => event.eventType)).toEqual([
      'RANK_UP_150', 'RANK_UP_100', 'RANK_UP_50', 'NEW_ENTRY', 'NEW_ENTRY', 'RANK_DOWN_50',
    ])
    expect(events[3]?.rankCurrent).toBe(150)
    expect(events[4]?.rankCurrent).toBe(199)
  })

  it('projects a full event row', () => {
    const [event] = listEvents(db, { runId: RUN_LATEST, scopePrefix: 'video', eventType: 'RANK_UP_150', limit: 5 })
    expect(event).toMatchObject({
      scopeKey: 'video_acc_面罩',
      productId: PRODUCT_CLIMBER,
      title: '冰丝防晒面罩',
      shop: '型麦旗舰店',
      rankCurrent: 10,
      rankPrevious: 200,
      rankDelta: 190,
      payAmount: '2500~5000',
      price: '¥99',
      leafCategory: '面罩',
      categoryL3: '服装配饰',
      category: '服装',
      industry: '服饰内衣',
    })
  })

  it('maps a NULL text column to an empty string and a NULL rank to an absent field', () => {
    const [event] = listEvents(db, { runId: RUN_LATEST, scopePrefix: 'video', eventType: 'RANK_DOWN_50', limit: 5 })
    expect(event).toMatchObject({ title: '', url: '', price: '' })
    expect(event?.rankCurrent).toBeUndefined()
    expect(event?.rankPrevious).toBeUndefined()
    expect(event?.rankDelta).toBeUndefined()
  })

  it('matches a category substring against every category level', () => {
    const leaf = listEvents(db, { runId: RUN_LATEST, scopePrefix: 'video', category: '面罩', limit: 50 })
    expect(leaf.map(event => event.productId)).toEqual([PRODUCT_CLIMBER, '3822222222222222222'])
    const industry = listEvents(db, { runId: RUN_LATEST, scopePrefix: 'video', category: '服饰内衣', limit: 50 })
    expect(industry).toHaveLength(5)
  })

  it('truncates to the row limit', () => {
    expect(listEvents(db, { runId: RUN_LATEST, scopePrefix: 'video', limit: 2 })).toHaveLength(2)
  })
})

describe('countEvents', () => {
  it('counts every event the filters match, past the row limit', () => {
    expect(countEvents(db, { runId: RUN_LATEST, scopePrefix: 'video' })).toBe(6)
    expect(countEvents(db, { runId: RUN_LATEST, scopePrefix: 'video_acc_帽子' })).toBe(2)
    expect(countEvents(db, { runId: RUN_LATEST, scopePrefix: 'video', eventType: 'NEW_ENTRY' })).toBe(2)
  })
})

describe('findProductTrends', () => {
  it('follows one product by id across rounds and reports its events', () => {
    const [trend] = findProductTrends(db, {
      selector: { kind: 'id', productId: PRODUCT_CLIMBER },
      limit: 5,
      maxPoints: 60,
    })
    expect(trend?.title).toBe('冰丝防晒面罩')
    expect(trend?.points.map(point => point.rank)).toEqual([120, 60, 88, 10])
    expect(trend?.points[0]).toMatchObject({ runId: RUN_OLDEST, label: '2026-07-06 08:30', scopeKey: 'video_acc_面罩' })
    expect(trend?.events.map(event => event.eventType)).toEqual(['RANK_UP_50', 'RANK_UP_150'])
  })

  it('carries the business bands of every observation', () => {
    const [trend] = findProductTrends(db, {
      selector: { kind: 'id', productId: PRODUCT_CLIMBER },
      limit: 5,
      maxPoints: 60,
    })
    expect(trend?.points[3]).toMatchObject({
      rank: 10, priceRange: '¥44.9-¥110', payAmount: '2500~5000', clicks: '500~750', cardOrderCount: '75~100',
    })
    expect(trend?.points[2]).toMatchObject({
      rank: 88, priceRange: '', payAmount: '', clicks: '', cardOrderCount: '',
    })
  })

  it('drops a snapshot row whose rank is not a number', () => {
    const [trend] = findProductTrends(db, {
      selector: { kind: 'id', productId: PRODUCT_NEWCOMER },
      limit: 5,
      maxPoints: 60,
    })
    expect(trend?.points.map(point => point.runId)).toEqual([RUN_LATEST])
  })

  it('keeps only the newest observations past maxPoints', () => {
    const [trend] = findProductTrends(db, {
      selector: { kind: 'id', productId: PRODUCT_CLIMBER },
      limit: 5,
      maxPoints: 2,
    })
    expect(trend?.points.map(point => point.rank)).toEqual([88, 10])
  })

  it('resolves a title substring to the most-observed products', () => {
    const trends = findProductTrends(db, { selector: { kind: 'title', title: '面罩' }, limit: 5, maxPoints: 60 })
    expect(trends.map(trend => trend.productId)).toEqual([PRODUCT_CLIMBER])
  })

  it('returns an empty trend for an id the database does not hold', () => {
    const [trend] = findProductTrends(db, { selector: { kind: 'id', productId: 'absent' }, limit: 5, maxPoints: 60 })
    expect(trend).toEqual({ productId: 'absent', title: '', points: [], events: [] })
  })

  it('returns nothing when a title matches no product', () => {
    expect(findProductTrends(db, { selector: { kind: 'title', title: '不存在' }, limit: 5, maxPoints: 60 })).toEqual([])
  })

  it('constrains product trends by scopePrefixes and throughRunId', () => {
    expect(findProductTrends(db, {
      selector: { kind: 'id', productId: PRODUCT_CLIMBER },
      scopePrefixes: [],
      limit: 5,
      maxPoints: 60,
    })[0]?.points).toEqual([])
    const bounded = findProductTrends(db, {
      selector: { kind: 'id', productId: PRODUCT_CLIMBER },
      scopePrefixes: ['video_acc'],
      throughRunId: RUN_WIDE,
      limit: 5,
      maxPoints: 60,
    })
    expect(bounded[0]?.points.map(point => point.runId)).toEqual([RUN_OLDEST, RUN_WIDE])
  })
})

function defaultRecQuery(overrides: Partial<ReportRecommendationQuery> = {}): ReportRecommendationQuery {
  return {
    batchId: 'batch-1',
    runIds: [RUN_LATEST],
    scopePrefix: 'video_acc',
    historyRounds: 5,
    surgeDeltaThreshold: 50,
    lowPriceCeiling: 15,
    highPriceFloor: 199,
    ultraLowPriceMax: 9.9,
    ...overrides,
  }
}

describe('report batch ledger, recommendations, and live board statuses', () => {
  it('treats a database without report_delivery tables as having no batches or recommendations', () => {
    expect(getReportBatch(db, 'batch-1')).toBeUndefined()
    expect(getReportBatchRunIds(db, 'batch-1')).toEqual([])
    expect(getReportBatchEventIds(db, 'batch-1')).toEqual([])
    expect(listReportBatchEvents(db, { batchId: 'batch-1', sort: 'delta', offset: 0, limit: 10 })).toEqual([])
    expect(countReportBatchEvents(db, { batchId: 'batch-1', sort: 'delta', offset: 0, limit: 10 })).toBe(0)
    expect(countReportBatchEventsByScope(db, { batchId: 'batch-1', scopePrefix: 'video_acc' })).toEqual({})
    expect(selectReportRecommendations(db, defaultRecQuery())).toEqual([])
  })

  it('reads report batches, filters frozen events and flat boards, and tolerates malformed summary_json', async () => {
    const batchDir = await mkdtemp(join(tmpdir(), 'tool-luopan-batch-'))
    const batchPath = join(batchDir, 'compass.db')
    seedCompassDatabase(batchPath)
    const writeDb = new DatabaseSync(batchPath)
    writeDb.exec(`
      CREATE TABLE report_delivery (
        batch_id TEXT PRIMARY KEY, lane TEXT, run_id TEXT, beijing_time TEXT,
        event_count INTEGER, summary_json TEXT, dsh_status TEXT, dsh_report_id TEXT,
        dsh_session_id TEXT, dsh_url TEXT, wecom_status TEXT
      );
      CREATE TABLE report_delivery_run (batch_id TEXT, run_id TEXT);
      CREATE TABLE report_delivery_event (batch_id TEXT, event_id INTEGER);
    `)
    writeDb.prepare("INSERT INTO report_delivery VALUES (?, 'acc', ?, ?, '4', ?, 'published', '1', 's1', '/?s=1', 'sent')")
      .run('batch-1', RUN_LATEST, RUN_LATEST, JSON.stringify({
        event_count: '4',
        l1_counts: { 服饰内衣: 3, 异常负值: -2 },
        categories_collected: 2,
        failed_count: 1,
        baseline_count: 0,
        no_event_count: 1,
        includes_backlog: true,
        scope_prefix: 'video_acc',
      }))
    writeDb.prepare("INSERT INTO report_delivery VALUES ('batch-empty-summary', 'acc', ?, ?, 0, '', 'pending', '', '', '', 'pending')")
      .run(RUN_LATEST, RUN_LATEST)
    writeDb.prepare("INSERT INTO report_delivery VALUES ('batch-bad-json', 'acc', ?, ?, 0, '{bad', 'pending', '', '', '', 'pending')")
      .run(RUN_LATEST, RUN_LATEST)
    writeDb.prepare("INSERT INTO report_delivery VALUES ('batch-array-json', 'acc', ?, ?, 0, '[]', 'pending', '', '', '', 'pending')")
      .run(RUN_LATEST, RUN_LATEST)
    writeDb.prepare('INSERT INTO report_delivery VALUES (\'batch-nol1-json\', \'acc\', ?, ?, 0, \'{"l1_counts":[]}\', \'pending\', \'\', \'\', \'\', \'pending\')')
      .run(RUN_LATEST, RUN_LATEST)
    writeDb.prepare('INSERT INTO report_delivery_run VALUES (?, ?)').run('batch-1', RUN_WIDE)
    writeDb.prepare('INSERT INTO report_delivery_run VALUES (?, ?)').run('batch-1', RUN_LATEST)
    for (const id of [1, 2, 3, 4, 5, 6]) {
      writeDb.prepare('INSERT INTO report_delivery_event VALUES (?, ?)').run('batch-1', id)
    }
    // Add junk-titled event, duplicate-product events, steady non-event climber, low-price item, and dropped backlog event
    writeDb.prepare(`
      INSERT INTO ranking_event (id, run_id, scope_key, event_type, product_id, product_title, shop_info, product_url,
        rank_current, rank_previous, rank_delta, image, pay_amount, price, created_at, industry_name, category_name, category_l3_name, leaf_category_name)
      VALUES
        (100, ?, 'video_acc_面罩', 'NEW_ENTRY', '90001', 'VIP专拍补差价链接勿拍', '', '', 5, NULL, NULL, '', '500~750', '¥1', ?, '服饰内衣', '服装', '', '面罩'),
        (101, ?, 'video_acc_面罩', 'NEW_ENTRY', '90002', '早轮掉榜款', '', '', 18, NULL, NULL, '', '500~750', '¥39', ?, '服饰内衣', '服装', '', '面罩'),
        (102, ?, 'video_acc_面罩', 'RANK_UP_50', '90003', '低价引流款丝巾', '工厂直营', '', 15, 75, 60, '', '5000~7500', '¥9.9', ?, '服饰内衣', '服装', '', '丝巾'),
        (103, ?, 'video_acc_帽子', 'RANK_UP_50', '90003', '低价引流款丝巾', '工厂直营', '', 40, 95, 55, '', '5000~7500', '¥9.9', ?, '服饰内衣', '服装', '', '丝巾'),
        (104, ?, 'video_acc_面罩', 'NEW_ENTRY', '90004', '中段新进款耳罩', '', '', 55, NULL, NULL, '', '1000~2500', '¥49', ?, '服饰内衣', '服装', '', '耳罩'),
        (105, ?, 'video_acc_面罩', 'NEW_ENTRY', '90005', '前排新进款手套', '官方自营店', '', 12, NULL, NULL, '', '100~250', '暂无报价', ?, '服饰内衣', '服装', '', '手套')
    `).run(
      RUN_LATEST, RUN_LATEST,
      RUN_WIDE, RUN_WIDE,
      RUN_LATEST, RUN_LATEST,
      RUN_LATEST, RUN_LATEST,
      RUN_LATEST, RUN_LATEST,
      RUN_LATEST, RUN_LATEST,
    )
    for (const id of [100, 101, 102, 103, 104, 105]) {
      writeDb.prepare('INSERT INTO report_delivery_event VALUES (?, ?)').run('batch-1', id)
    }
    // Steady snapshot-only climber across 3 rounds (#48 -> #32 -> #18, each step < 50 so no ranking_event)
    // plus an oscillating snapshot product (#30 -> #50 -> #25) and an empty product_id row
    writeDb.prepare(`
      INSERT INTO products_snapshot (run_id, scope_key, rank, product_id, product_title, shop_info, product_url, image,
        price_range, pay_amount, clicks, card_order_count, captured_at, industry_name, category_name, category_l3_name, leaf_category_name)
      VALUES
        (?, 'video_acc_面罩', 48, '90010', '三轮稳升防晒披肩', '源头服饰店', 'https://haohuo.example/p/10', ?, '¥59-¥69', '2500~5000', '500~750', '50~75', ?, '服饰内衣', '服装', '配饰', '披肩'),
        (?, 'video_acc_面罩', 32, '90010', '三轮稳升防晒披肩', '源头服饰店', 'https://haohuo.example/p/10', ?, '¥59-¥69', '2500~5000', '500~750', '50~75', ?, '服饰内衣', '服装', '配饰', '披肩'),
        (?, 'video_acc_面罩', 18, '90010', '三轮稳升防晒披肩', '源头服饰店', 'https://haohuo.example/p/10', ?, '¥59-¥69', '2500~5000', '500~750', '50~75', ?, '服饰内衣', '服装', '配饰', '披肩'),
        (?, 'video_acc_面罩', 30, '90011', '波动回升防晒帽', '', '', '', '¥39', '500~750', '', '', ?, '服饰内衣', '服装', '配饰', '帽子'),
        (?, 'video_acc_面罩', 50, '90011', '波动回升防晒帽', '', '', '', '¥39', '500~750', '', '', ?, '服饰内衣', '服装', '配饰', '帽子'),
        (?, 'video_acc_面罩', 16, '90011', '波动回升防晒帽', '', '', '', '¥39', '500~750', '', '', ?, '服饰内衣', '服装', '配饰', '帽子'),
        (?, 'video_acc_帽子', 150, '', '空ID行', '', '', '', '', '', '', '', ?, '服饰内衣', '服装', '', '帽子'),
        (?, 'video_acc_面罩', 50, '90012', '仅早轮快照款', '', '', '', '¥29', '500~750', '', '', ?, '服饰内衣', '服装', '', '面罩'),
        (?, 'video_acc_面罩', 55, '90004', '中段新进款耳罩', '', '', '', '¥49', '1000~2500', '', '', ?, '服饰内衣', '服装', '', '耳罩'),
        (?, 'video_acc_帽子', 43, '3811111111111111111', '渔夫帽防晒', '海风帽业', 'https://haohuo.example/p/2', ?, '¥39-¥49', '750~1000', '250~500', '25~50', ?, '服饰内衣', '服装', '服装配饰', '帽子'),
        (?, 'video_acc_帽子', 191, '3811111111111111111', '渔夫帽防晒', '海风帽业', 'https://haohuo.example/p/2', ?, '¥39-¥49', '750~1000', '250~500', '25~50', ?, '服饰内衣', '服装', '服装配饰', '帽子'),
        (?, 'video_acc_帽子', 150, '3833333333333333333', '空顶遮阳帽', '清凉帽店', 'https://haohuo.example/p/5', ?, '¥25', '500~750', '100~250', '10~25', ?, '服饰内衣', '服装', '服装配饰', '帽子')
    `).run(
      RUN_OLDEST, IMAGE_SMALL, RUN_OLDEST,
      RUN_WIDE, IMAGE_SMALL, RUN_WIDE,
      RUN_LATEST, IMAGE_SMALL, RUN_LATEST,
      RUN_OLDEST, RUN_OLDEST,
      RUN_WIDE, RUN_WIDE,
      RUN_LATEST, RUN_LATEST,
      RUN_LATEST, RUN_LATEST,
      RUN_OLDEST, RUN_OLDEST,
      RUN_LATEST, RUN_LATEST,
      RUN_LATEST, IMAGE_SMALL, RUN_LATEST,
      RUN_WIDE, IMAGE_SMALL, RUN_WIDE,
      RUN_LATEST, IMAGE_SMALL, RUN_LATEST,
    )
    // Also keep PRODUCT_CLIMBER climbing in RUN_SNAPSHOT_ONLY so live board check sees it climb further
    writeDb.prepare(`
      INSERT INTO products_snapshot (run_id, scope_key, rank, product_id, product_title, shop_info, product_url, image,
        price_range, pay_amount, clicks, card_order_count, captured_at, industry_name, category_name, category_l3_name, leaf_category_name)
      VALUES (?, 'video_acc_面罩', 4, ?, '冰丝防晒面罩', '型麦旗舰店', 'https://haohuo.example/p/1', ?, '¥44.9-¥110', '2500~5000', '500~750', '75~100', ?, '服饰内衣', '服装', '服装配饰', '面罩')
    `).run(RUN_SNAPSHOT_ONLY, PRODUCT_CLIMBER, IMAGE_SMALL, RUN_SNAPSHOT_ONLY)
    writeDb.close()

    const rdb = openCompassDatabase(batchPath, 5_000)
    try {
      expect(getReportBatch(rdb, 'missing')).toBeUndefined()
      const batch = getReportBatch(rdb, 'batch-1')
      expect(batch).toMatchObject({
        batchId: 'batch-1',
        lane: 'acc',
        eventCount: 4,
        summary: { eventCount: 4, l1Counts: { 服饰内衣: 3, 异常负值: 0 }, includesBacklog: true, scopePrefix: 'video_acc' },
      })
      expect(getReportBatch(rdb, 'batch-empty-summary')?.summary.scopePrefix).toBe('')
      expect(getReportBatch(rdb, 'batch-bad-json')?.summary.eventCount).toBe(0)
      expect(getReportBatch(rdb, 'batch-array-json')?.summary.eventCount).toBe(0)
      expect(getReportBatch(rdb, 'batch-nol1-json')?.summary.l1Counts).toEqual({})
      expect(getReportBatchRunIds(rdb, 'batch-1')).toEqual([RUN_WIDE, RUN_LATEST])
      expect(getReportBatchEventIds(rdb, 'batch-1')).toContain(1)

      expect(countReportBatchEvents(rdb, {
        batchId: 'batch-1', scopePrefix: 'video_acc', runId: RUN_LATEST, scopeKey: 'video_acc_面罩',
        eventType: 'RANK_UP_150', category: '面罩', search: '冰丝', sort: 'rank', offset: 0, limit: 10,
      })).toBe(1)
      expect(listReportBatchEvents(rdb, {
        batchId: 'batch-1', scopePrefix: 'video_acc', sort: 'rank', offset: 0, limit: 3,
      }).length).toBe(3)
      expect(listReportBatchEvents(rdb, {
        batchId: 'batch-1', sort: 'delta', offset: 0, limit: 2,
      }).length).toBe(2)
      // Report rows carry the round each event was frozen in (picks keep their own baseline round)
      expect(listReportBatchEvents(rdb, {
        batchId: 'batch-1', runId: RUN_LATEST, sort: 'delta', offset: 0, limit: 1,
      })[0]?.runId).toBe(RUN_LATEST)
      expect(countReportBatchEventsByScope(rdb, { batchId: 'batch-1', scopePrefix: 'video_acc' })).toMatchObject({
        video_acc_帽子: 3,
      })

      expect(countReportBoardRows(rdb, {
        runId: RUN_LATEST, scopePrefix: 'video_acc', category: '面罩', search: '冰丝', offset: 0, limit: 10,
      })).toBe(2)
      expect(listReportBoardRows(rdb, {
        runId: RUN_LATEST, scopePrefix: 'video_acc', scopeKey: 'video_acc_面罩', offset: 0, limit: 10,
      }).length).toBeGreaterThan(0)
      // A product is located in the newest batch round that ranked it, at its best rank there
      expect(findReportBoardRow(rdb, {
        runIds: [RUN_OLDEST, RUN_WIDE, RUN_LATEST], scopePrefix: 'video_acc', productId: PRODUCT_CLIMBER,
      })).toMatchObject({ runId: RUN_LATEST, scopeKey: 'video_acc_面罩', rank: 10, title: '冰丝防晒面罩' })
      expect(findReportBoardRow(rdb, {
        runIds: [RUN_WIDE], scopePrefix: 'video_acc', productId: PRODUCT_CLIMBER,
      })).toMatchObject({ runId: RUN_WIDE, rank: 60 })
      expect(findReportBoardRow(rdb, { runIds: [], scopePrefix: 'video_acc', productId: PRODUCT_CLIMBER })).toBeUndefined()
      expect(findReportBoardRow(rdb, { runIds: [RUN_LATEST], scopePrefix: 'video_acc', productId: '1' })).toBeUndefined()
      expect(listReportBoardScopes(rdb, [], ['video_acc'])).toEqual([])
      expect(listReportBoardScopes(rdb, [RUN_LATEST], ['video_acc'])).toEqual(['video_acc_帽子', 'video_acc_面罩'])

      // Recommendations:
      expect(selectReportRecommendations(rdb, defaultRecQuery({ scopePrefix: '' }))).toEqual([])
      expect(selectReportRecommendations(rdb, defaultRecQuery({ scopePrefix: 'video_empty' }))).toEqual([])
      expect(selectReportRecommendations(rdb, defaultRecQuery({ batchId: 'unknown', runIds: [] }))).toEqual([])
      const recs = selectReportRecommendations(rdb, defaultRecQuery({ runIds: [] }))
      const ids = recs.map(item => item.productId)
      // Junk title ('90001') and dropped backlog item ('90002') and RANK_DOWN ('3844444444444444444') are excluded
      expect(ids).not.toContain('90001')
      expect(ids).not.toContain('90002')
      expect(ids).not.toContain('3844444444444444444')
      // Multi-round steady climber from events (PRODUCT_CLIMBER: #120 -> #60 -> #10)
      const climber = recs.find(item => item.productId === PRODUCT_CLIMBER)
      expect(climber).toMatchObject({
        signal: 'steady_climber',
        consecutiveRounds: 3,
        rankCurrent: 10,
        cautions: ['flagship_shop'],
      })
      expect(climber?.recentRanks.map(point => point.rank)).toEqual([120, 60, 10])
      // Snapshot-discovered 3-round steady climber ('90010': #48 -> #32 -> #18)
      const steady = recs.find(item => item.productId === '90010')
      expect(steady).toMatchObject({ signal: 'steady_climber', consecutiveRounds: 3, rankCurrent: 18, cautions: [] })
      // Surging dark horse ('3811111111111111111': #191 -> #43, delta 148)
      const darkHorse = recs.find(item => item.productId === '3811111111111111111')
      expect(darkHorse).toMatchObject({
        signal: 'surging_dark_horse',
        cautions: ['single_round_spike'],
      })
      // Low price margin ('90003': ¥9.9, kept best rank 15 over 40) plus ultra-low score penalty
      const lowPrice = recs.find(item => item.productId === '90003')
      expect(lowPrice).toMatchObject({ rankCurrent: 15, cautions: ['low_price_margin'] })
      const unpenalizedLow = selectReportRecommendations(rdb, defaultRecQuery({ ultraLowPriceMax: 0 }))
        .find(item => item.productId === '90003')
      expect(lowPrice?.baseScore).toBeLessThan(unpenalizedLow?.baseScore ?? 0)
      // High price ticket (PRODUCT_NEWCOMER: ¥298, new entry)
      const highPrice = recs.find(item => item.productId === PRODUCT_NEWCOMER)
      expect(highPrice).toMatchObject({ signal: 'high_new_entry', cautions: ['new_entry_unverified', 'high_price_ticket'] })
      // Unpriced flagship new entry ('90005')
      const flagshipNew = recs.find(item => item.productId === '90005')
      expect(flagshipNew).toMatchObject({ signal: 'high_new_entry', cautions: ['new_entry_unverified', 'flagship_shop'] })
      // Filled price from snapshot when event price was blank ('3833333333333333333')
      const cap = recs.find(item => item.productId === '3833333333333333333')
      expect(cap?.price).toBe('¥25')
      // Oscillating 3-round climber ('90011': #30 -> #50 -> #16)
      expect(recs.find(item => item.productId === '90011')?.signal).toBe('steady_climber')

      // Live board statuses against newest snapshot (RUN_SNAPSHOT_ONLY on 面罩, RUN_LATEST on 帽子):
      expect(lookupProductBoardStatuses(rdb, [], 'video_acc').size).toBe(0)
      const statuses = lookupProductBoardStatuses(rdb, [
        { productId: '', scopeKey: 'video_acc_面罩' },
        { productId: 'x', scopeKey: 'card_order_other' },
        { productId: PRODUCT_CLIMBER, scopeKey: 'video_acc_面罩', pickRunId: RUN_LATEST, pickRank: 10 },
        { productId: '90010', scopeKey: 'video_acc_面罩', pickRunId: RUN_LATEST, pickRank: 18 },
        { productId: '3811111111111111111', scopeKey: 'video_acc_帽子', pickRunId: RUN_LATEST, pickRank: 43 },
        { productId: '3833333333333333333', scopeKey: 'video_acc_帽子', pickDate: '2026-07-07' },
        { productId: 'absent-same', scopeKey: 'video_acc_帽子', pickDate: '2026-07-08' },
        // Legacy picks without runId: the pick moment decides, so a later round the same day counts as newer
        { productId: 'absent-picked-morning', scopeKey: 'video_acc_帽子', pickedAt: Date.parse('2026-07-08T09:00:00+08:00'), pickDate: '2026-07-08' },
        { productId: 'absent-picked-evening', scopeKey: 'video_acc_帽子', pickedAt: Date.parse('2026-07-08T20:00:00+08:00'), pickDate: '2026-07-08' },
        { productId: 'no-baseline', scopeKey: 'video_acc_帽子' },
        { productId: 'unseen-board', scopeKey: 'video_acc_不存在' },
      ], 'video_acc')
      expect(statuses.has('x')).toBe(false)
      expect(statuses.get(PRODUCT_CLIMBER)).toMatchObject({
        state: 'on_board', latestRunId: RUN_SNAPSHOT_ONLY, latestRank: 4, rankDeltaFromPick: 6,
      })
      expect(statuses.get('90010')).toMatchObject({
        state: 'dropped', latestRunId: RUN_SNAPSHOT_ONLY,
      })
      expect(statuses.get('3811111111111111111')).toMatchObject({
        state: 'same_round', latestRunId: RUN_LATEST, latestRank: 43, rankDeltaFromPick: 0,
      })
      expect(statuses.get('3833333333333333333')).toMatchObject({
        state: 'on_board', latestRunId: RUN_LATEST, latestRank: 150,
      })
      expect(statuses.get('absent-same')).toMatchObject({ state: 'same_round' })
      expect(statuses.get('absent-picked-morning')).toMatchObject({ state: 'dropped', latestRunId: RUN_LATEST })
      expect(statuses.get('absent-picked-evening')).toMatchObject({ state: 'same_round' })
      expect(statuses.get('no-baseline')).toMatchObject({ state: 'same_round' })
      expect(statuses.get('unseen-board')).toEqual({
        productId: 'unseen-board', scopeKey: 'video_acc_不存在', state: 'same_round',
      })
    } finally {
      rdb.close()
      await rm(batchDir, { recursive: true, force: true })
    }
  })

  it('handles minimal databases where products_snapshot has no product_id or ranking_event is absent', async () => {
    const minDir = await mkdtemp(join(tmpdir(), 'tool-luopan-min-'))
    const minPath = join(minDir, 'compass.db')
    const writeDb = new DatabaseSync(minPath)
    writeDb.exec(`
      CREATE TABLE report_delivery (
        batch_id TEXT PRIMARY KEY, lane TEXT, run_id TEXT, beijing_time TEXT,
        event_count INTEGER, summary_json TEXT, dsh_status TEXT, dsh_report_id TEXT,
        dsh_session_id TEXT, dsh_url TEXT, wecom_status TEXT
      );
      CREATE TABLE report_delivery_run (batch_id TEXT, run_id TEXT);
      CREATE TABLE report_delivery_event (batch_id TEXT, event_id INTEGER);
      CREATE TABLE products_snapshot (run_id TEXT, scope_key TEXT, rank INTEGER);
    `)
    writeDb.prepare('INSERT INTO report_delivery VALUES (\'b1\', \'main\', ?, ?, 2, \'{"scope_prefix":"video_order_"}\', \'pending\', \'\', \'\', \'\', \'pending\')')
      .run(RUN_LATEST, RUN_LATEST)
    writeDb.close()

    const rdb1 = openCompassDatabase(minPath, 5_000)
    expect(selectReportRecommendations(rdb1, defaultRecQuery({ batchId: 'b1', scopePrefix: 'video_order_' }))).toEqual([])
    expect(lookupProductBoardStatuses(rdb1, [{ productId: '1', scopeKey: 'video_order_配饰' }], 'video_order_').size).toBe(0)
    rdb1.close()

    const writeDb2 = new DatabaseSync(minPath)
    writeDb2.exec(`
      CREATE TABLE ranking_event (
        id INTEGER PRIMARY KEY, run_id TEXT, scope_key TEXT, event_type TEXT, product_id TEXT,
        product_title TEXT, shop_info TEXT, product_url TEXT, rank_current INTEGER,
        rank_previous INTEGER, rank_delta INTEGER, image TEXT, pay_amount TEXT, price TEXT,
        leaf_category_name, category_l3_name TEXT, category_name TEXT, industry_name TEXT
      );
    `)
    writeDb2.prepare("INSERT INTO ranking_event VALUES (1, ?, 'video_order_配饰', 'RANK_UP_50', '101', '示例款A', '好店', '', 20, 75, 55, '', '500~750', '¥39', '配饰', '配饰', '配饰', '服饰')")
      .run(RUN_LATEST)
    writeDb2.prepare("INSERT INTO ranking_event VALUES (2, ?, 'video_order_帽子', 'NEW_ENTRY', '103', '示例款C', '', '', 90, NULL, NULL, '', '', '¥39', '帽子', '帽子', '帽子', '服饰')")
      .run(RUN_LATEST)
    writeDb2.prepare("INSERT INTO ranking_event VALUES (3, ?, 'video_order_帽子', 'NEW_ENTRY', '102', '示例款B', '', '', 90, NULL, NULL, '', '', '¥39', '帽子', '帽子', '帽子', '服饰')")
      .run(RUN_LATEST)
    // Equal baseScore (58.5) at ranks 21 and 101 verifies rank tie-breaking; 102/103 verify id tie-breaking.
    writeDb2.prepare("INSERT INTO ranking_event VALUES (4, ?, 'video_order_配饰', 'NEW_ENTRY', '104', '同分前排款', '', '', 21, NULL, NULL, '', '100~250', '¥39', '配饰', '配饰', '配饰', '服饰')")
      .run(RUN_LATEST)
    writeDb2.prepare("INSERT INTO ranking_event VALUES (5, ?, 'video_order_配饰', 'RANK_UP_150', '105', '同分后排款', '', '', 101, 251, 150, '', '2500~5000', '¥39', '配饰', '配饰', '配饰', '服饰')")
      .run(RUN_LATEST)
    writeDb2.prepare("INSERT INTO report_delivery_event VALUES ('b1', 1), ('b1', 2), ('b1', 3), ('b1', 4), ('b1', 5)").run()
    writeDb2.close()

    const rdb2 = openCompassDatabase(minPath, 5_000)
    try {
      const recs = selectReportRecommendations(rdb2, defaultRecQuery({
        batchId: 'b1', runIds: [RUN_LATEST], scopePrefix: 'video_order_', surgeDeltaThreshold: 200,
      }))
      expect(recs.map(item => [item.productId, item.signal, item.consecutiveRounds])).toEqual([
        ['101', 'steady_climber', 2],
        ['104', 'high_new_entry', 1],
        ['105', 'steady_climber', 2],
        ['102', 'high_new_entry', 1],
        ['103', 'high_new_entry', 1],
      ])
    } finally {
      rdb2.close()
      await rm(minDir, { recursive: true, force: true })
    }
  })

  it('keeps a per-board history window for boards captured in staggered rounds and reads 万 pay bands', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tool-luopan-stagger-'))
    const path = join(dir, 'compass.db')
    const rounds = ['2026-07-01T00:00:00+00:00', '2026-07-01T04:00:00+00:00', '2026-07-01T08:00:00+00:00',
      '2026-07-01T12:00:00+00:00', '2026-07-01T16:00:00+00:00', '2026-07-01T20:00:00+00:00']
    const writeDb = new DatabaseSync(path)
    writeDb.exec(`
      CREATE TABLE report_delivery (
        batch_id TEXT PRIMARY KEY, lane TEXT, run_id TEXT, beijing_time TEXT,
        event_count INTEGER, summary_json TEXT, dsh_status TEXT, dsh_report_id TEXT,
        dsh_session_id TEXT, dsh_url TEXT, wecom_status TEXT
      );
      CREATE TABLE report_delivery_run (batch_id TEXT, run_id TEXT);
      CREATE TABLE report_delivery_event (batch_id TEXT, event_id INTEGER);
      CREATE TABLE ranking_event (
        id INTEGER PRIMARY KEY, run_id TEXT, scope_key TEXT, event_type TEXT, product_id TEXT,
        product_title TEXT, shop_info TEXT, product_url TEXT, rank_current INTEGER,
        rank_previous INTEGER, rank_delta INTEGER, image TEXT, pay_amount TEXT, price TEXT,
        leaf_category_name TEXT, category_l3_name TEXT, category_name TEXT, industry_name TEXT
      );
      CREATE TABLE products_snapshot (
        run_id TEXT, scope_key TEXT, rank INTEGER, product_id TEXT, product_title TEXT,
        shop_info TEXT, product_url TEXT, image TEXT, price_range TEXT, pay_amount TEXT,
        clicks TEXT, card_order_count TEXT, leaf_category_name TEXT, category_l3_name TEXT,
        category_name TEXT, industry_name TEXT
      );
    `)
    writeDb.prepare('INSERT INTO report_delivery VALUES (\'b-stagger\', \'main\', ?, ?, 0, \'{"scope_prefix":"video_order_"}\', \'pending\', \'\', \'\', \'\', \'pending\')')
      .run(rounds[5]!, rounds[5]!)
    const snap = writeDb.prepare("INSERT INTO products_snapshot VALUES (?, ?, ?, ?, ?, '', '', '', '¥39', ?, '', '', ?, ?, ?, '服饰')")
    // 帽子 is captured in rounds 0/2/4, 配饰 in 1/3/5: a lane-wide window of 3 would leave 帽子 one round.
    const climb = [60, 40, 20]
    climb.forEach((rank, step) => {
      snap.run(rounds[step * 2]!, 'video_order_帽子', rank, '201', '万档帽子', '1万~2.5万', '帽子', '帽子', '帽子')
      snap.run(rounds[step * 2 + 1]!, 'video_order_配饰', rank, '202', '千档配饰', '2500~5000', '配饰', '配饰', '配饰')
    })
    writeDb.close()

    const rdb = openCompassDatabase(path, 5_000)
    try {
      const recs = selectReportRecommendations(rdb, defaultRecQuery({
        batchId: 'b-stagger', runIds: [rounds[5]!], scopePrefix: 'video_order_', historyRounds: 3,
      }))
      const hat = recs.find(item => item.productId === '201')
      const acc = recs.find(item => item.productId === '202')
      expect(hat).toMatchObject({ signal: 'steady_climber', consecutiveRounds: 3 })
      expect(hat?.recentRanks.map(point => point.rank)).toEqual([60, 40, 20])
      expect(acc).toMatchObject({ signal: 'steady_climber', consecutiveRounds: 3 })
      // Identical trajectories; only the pay band differs (1万 → 10 points vs 2500 → 8 points).
      expect((hat?.baseScore ?? 0) - (acc?.baseScore ?? 0)).toBeCloseTo(2, 5)
    } finally {
      rdb.close()
      await rm(dir, { recursive: true, force: true })
    }
  })
})
