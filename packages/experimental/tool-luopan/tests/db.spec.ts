import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  countEvents,
  escapeLike,
  findProductTrends,
  latestRunId,
  listEvents,
  listRuns,
  openCompassDatabase,
  roundLabel,
} from '@deepseek-ai/dsh-experimental-tool-luopan/src/db.ts'
import {
  PRODUCT_CLIMBER,
  PRODUCT_NEWCOMER,
  RUN_CARD,
  RUN_LATEST,
  RUN_OLDEST,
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
