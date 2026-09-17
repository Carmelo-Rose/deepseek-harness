import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  countBoardRows,
  countEvents,
  escapeLike,
  findProductTrends,
  latestRunId,
  latestSnapshotRunId,
  listEvents,
  listRuns,
  openCompassDatabase,
  rankChange,
  readBoards,
  roundLabel,
} from '@deepseek-ai/dsh-experimental-tool-luopan/src/db.ts'
import type { BoardQuery } from '@deepseek-ai/dsh-experimental-tool-luopan/src/db.ts'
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
})
