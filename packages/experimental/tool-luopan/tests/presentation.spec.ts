import { describe, expect, it } from 'vitest'
import type { LuopanBoardRow, LuopanEvent } from '@deepseek-ai/dsh-experimental-tool-luopan/src/db.ts'
import type { LuopanImageMeta } from '@deepseek-ai/dsh-experimental-tool-luopan/src/images.ts'
import {
  boardPresentationMeta,
  eventChange,
  eventsPresentationMeta,
} from '@deepseek-ai/dsh-experimental-tool-luopan/src/presentation.ts'

/** One stored picture, so a case names only the product it belongs to. */
const IMAGE: LuopanImageMeta = {
  attachmentId: 'att-1',
  mediaType: 'image/jpeg',
  bytes: 12,
  width: 10,
  height: 10,
  name: 'p1.jpg',
  productId: 'p1',
}

/** One ranking event carrying no ranks; every case adds the ranks it needs. */
function event(patch: Partial<LuopanEvent> = {}): LuopanEvent {
  return {
    scopeKey: 'video_acc_面罩',
    eventType: 'RANK_UP_150',
    productId: 'p1',
    title: '冰丝防晒面罩',
    shop: '型麦旗舰店',
    url: 'https://haohuo.example/p/1',
    payAmount: '2500~5000',
    price: '¥99',
    leafCategory: '面罩',
    categoryL3: '服装配饰',
    category: '服装',
    industry: '服饰内衣',
    image: '',
    ...patch,
  }
}

/** One board row carrying a new-entry movement; every case overrides the ranks. */
function boardRow(patch: Partial<LuopanBoardRow> = {}): LuopanBoardRow {
  return {
    scopeKey: 'video_acc_面罩',
    rank: 10,
    productId: 'p1',
    title: '冰丝防晒面罩',
    shop: '型麦旗舰店',
    url: 'https://haohuo.example/p/1',
    image: '',
    priceRange: '¥44.9-¥110',
    payAmount: '2500~5000',
    clicks: '',
    cardOrderCount: '',
    leafCategory: '面罩',
    categoryL3: '服装配饰',
    category: '服装',
    industry: '服饰内衣',
    change: 'new',
    ...patch,
  }
}

describe('eventChange', () => {
  it('labels a missing previous or current rank as a new entry', () => {
    expect(eventChange(event({ rankCurrent: 10 }))).toBe('new')
    expect(eventChange(event({ rankPrevious: 20 }))).toBe('new')
  })

  it('classifies a signed adjacent-round movement', () => {
    expect(eventChange(event({ rankCurrent: 10, rankPrevious: 60 }))).toBe('up')
    expect(eventChange(event({ rankCurrent: 70, rankPrevious: 20 }))).toBe('down')
    expect(eventChange(event({ rankCurrent: 80, rankPrevious: 80 }))).toBe('unchanged')
  })
})

describe('eventsPresentationMeta', () => {
  it('persists the row list beside the stored pictures', () => {
    const meta = eventsPresentationMeta('run', 'label', 'video', [
      event({ rankCurrent: 10, rankPrevious: 200, rankDelta: 190 }),
      event({ eventType: 'NEW_ENTRY', productId: 'p2', title: '披肩', leafCategory: '', rankCurrent: 199 }),
    ], [IMAGE])
    expect(meta.images).toEqual([IMAGE])
    expect(meta.list).toMatchObject({
      kind: 'events',
      runId: 'run',
      label: 'label',
      scopePrefix: 'video',
    })
    expect(meta.list.rows).toEqual([
      expect.objectContaining({
        productId: 'p1',
        change: 'up',
        rankCurrent: 10,
        rankPrevious: 200,
        rankDelta: 190,
        eventType: 'RANK_UP_150',
        category: '面罩',
      }),
      expect.objectContaining({
        productId: 'p2',
        change: 'new',
        rankCurrent: 199,
        eventType: 'NEW_ENTRY',
        category: '服装',
      }),
    ])
  })
})

describe('boardPresentationMeta', () => {
  it('flattens board rows and copies the adjacent-round movement', () => {
    const meta = boardPresentationMeta('run', 'label', 'video', [
      boardRow({ rank: 10, rankPrevious: 60, rankDelta: 50, change: 'up' }),
      boardRow({ rank: 55, productId: 'p2', leafCategory: '', change: 'new' }),
    ], [])
    expect(meta.images).toEqual([])
    expect(meta.list.kind).toBe('board')
    expect(meta.list.rows).toEqual([
      expect.objectContaining({
        productId: 'p1',
        rankCurrent: 10,
        rankPrevious: 60,
        rankDelta: 50,
        change: 'up',
        price: '¥44.9-¥110',
        category: '面罩',
      }),
      expect.objectContaining({
        productId: 'p2',
        rankCurrent: 55,
        change: 'new',
        category: '服装',
      }),
    ])
    expect(meta.list.rows[1]?.rankPrevious).toBeUndefined()
    expect(meta.list.rows[0]?.eventType).toBeUndefined()
  })
})
