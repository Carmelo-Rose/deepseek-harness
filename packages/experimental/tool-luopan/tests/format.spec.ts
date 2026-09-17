import { describe, expect, it } from 'vitest'
import {
  formatBoard,
  formatEvents,
  formatProducts,
  formatRuns,
  rangeText,
} from '@deepseek-ai/dsh-experimental-tool-luopan/src/format.ts'
import type { BoardResult, EventBoard } from '@deepseek-ai/dsh-experimental-tool-luopan/src/format.ts'
import type {
  LuopanBoardRow,
  LuopanEvent,
  LuopanMetrics,
  LuopanProductTrend,
  LuopanRun,
} from '@deepseek-ai/dsh-experimental-tool-luopan/src/db.ts'

/** The business bands of one snapshot row, so a case adds them without naming each. */
const METRICS: LuopanMetrics = {
  priceRange: '¥44.9-¥110',
  payAmount: '2500~5000',
  clicks: '500~750',
  cardOrderCount: '75~100',
}

/** The same four bands, all left blank the way the collector sometimes writes them. */
const NO_METRICS: LuopanMetrics = { priceRange: '', payAmount: '', clicks: '', cardOrderCount: '' }

/** Rank fields of one climb, so a case adds them without naming the whole row. */
const CLIMB = { rankCurrent: 10, rankPrevious: 200, rankDelta: 190 }

/** One event carrying no rank at all; every case adds the ranks it needs. */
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

/** One board with no images and no filters, overridden per case. */
function board(patch: Partial<EventBoard> = {}): EventBoard {
  return {
    runId: '2026-07-08T08:17:41+00:00',
    label: '2026-07-08 16:17',
    scopePrefix: 'video_acc',
    events: [event(CLIMB)],
    total: 1,
    imageProductIds: [],
    imagesVisibleToModel: false,
    ...patch,
  }
}

function run(patch: Partial<LuopanRun> = {}): LuopanRun {
  return {
    runId: '2026-07-08T08:17:41+00:00',
    label: '2026-07-08 16:17',
    events: 6,
    scopeKeys: ['video_acc_帽子', 'video_acc_面罩'],
    ...patch,
  }
}

function trend(patch: Partial<LuopanProductTrend> = {}): LuopanProductTrend {
  return {
    productId: 'p1',
    title: '冰丝防晒面罩',
    points: [{
      runId: '2026-07-06T00:30:00+00:00',
      label: '2026-07-06 08:30',
      scopeKey: 'video_acc_面罩',
      rank: 120,
      ...METRICS,
    }],
    events: [],
    ...patch,
  }
}

/** One board row, overridden per case. */
function boardRow(patch: Partial<LuopanBoardRow> = {}): LuopanBoardRow {
  return {
    scopeKey: 'video_acc_面罩',
    rank: 199,
    productId: 'p2',
    title: '民族风流苏披肩',
    shop: '型麦旗舰店',
    url: 'https://haohuo.example/p/4',
    image: '',
    ...METRICS,
    leafCategory: '丝巾/披肩/头巾',
    categoryL3: '服装配饰',
    category: '服装',
    industry: '服饰内衣',
    change: 'new',
    ...patch,
  }
}

/** One board result holding a single board and no images, overridden per case. */
function boardResult(patch: Partial<BoardResult> = {}): BoardResult {
  return {
    runId: '2026-07-08T08:17:41+00:00',
    label: '2026-07-08 16:17',
    scopePrefix: 'video',
    range: { kind: 'tail', tail: 2 },
    boards: [{ scopeKey: 'video_acc_面罩', size: 3, maxRank: 199, rows: [boardRow()] }],
    total: 1,
    imageProductIds: [],
    imagesVisibleToModel: false,
    ...patch,
  }
}

describe('formatRuns', () => {
  it('lists each round with its label, event count, and boards', () => {
    const text = formatRuns([run()], 'video')
    expect(text).toContain('scope 前缀 video，最近 1 轮')
    expect(text).toContain('1. 2026-07-08 16:17 北京时间 · 6 条异动 · video_acc_帽子、video_acc_面罩')
    expect(text).toContain('run_id=2026-07-08T08:17:41+00:00')
  })

  it('truncates a wide round to a board count', () => {
    const wide = run({ scopeKeys: ['a', 'b', 'c', 'd', 'e', 'f'] })
    expect(formatRuns([wide], 'video')).toContain('a、b、c、d、e 等 6 个榜单')
  })

  it('says so when the prefix produced no round', () => {
    expect(formatRuns([], 'zzz')).toBe('罗盘采集轮次：scope 前缀 zzz 下没有任何采集轮次。')
  })
})

describe('formatEvents', () => {
  it('groups the board the way the luopan push templates group it', () => {
    const text = formatEvents(board({
      events: [
        event(CLIMB),
        event({ eventType: 'NEW_ENTRY', productId: 'p2', title: '民族风流苏披肩', rankCurrent: 199 }),
      ],
      total: 2,
    }))
    expect(text).toContain('🚀 升150+（1 条）')
    expect(text).toContain('1. 冰丝防晒面罩 #10 ← #200 ↑190｜面罩｜型麦旗舰店｜支付 2500~5000｜¥99')
    expect(text).toContain('   https://haohuo.example/p/1')
    expect(text).toContain('🆕 新进 TOP200（1 条）')
    expect(text).toContain('1. 民族风流苏披肩 #199 ← — 新进')
  })

  it('reports how many events the page left out', () => {
    expect(formatEvents(board({ total: 78 }))).toContain('共 78 条，本次返回前 1 条')
  })

  it('echoes the filters the board was read under', () => {
    const text = formatEvents(board({ category: '面罩', eventType: 'NEW_ENTRY' }))
    expect(text).toContain('类目含「面罩」，类型 新进榜')
  })

  it('echoes an event type no push group covers', () => {
    expect(formatEvents(board({ eventType: 'RANK_DOWN_50' }))).toContain('类型 RANK_DOWN_50')
  })

  it('drops the fields a row left empty and keeps its unknown type', () => {
    const bare = event({
      eventType: 'RANK_DOWN_50',
      title: '无名商品',
      shop: '',
      url: '',
      leafCategory: '',
      category: '',
      payAmount: '',
      price: '',
    })
    const text = formatEvents(board({ events: [bare] }))
    expect(text).toContain('❓ 其他事件类型（1 条）')
    expect(text).toContain('1. 无名商品 #— ← — 新进（RANK_DOWN_50）')
    expect(text).not.toContain('https://')
  })

  it('falls back to the second-level category when the row has no leaf', () => {
    expect(formatEvents(board({ events: [event({ ...CLIMB, leafCategory: '' })] }))).toContain('｜服装｜')
  })

  it('says the round holds nothing under the filters', () => {
    expect(formatEvents(board({ events: [], total: 0 }))).toContain('本轮没有匹配的异动')
  })

  it('points at the image blocks the model can see', () => {
    const text = formatEvents(board({ imageProductIds: ['p1'], imagesVisibleToModel: true }))
    expect(text).toContain('1 张商品图见随后的图片块，依次对应商品 p1。')
  })

  it('points at the tool card when the route takes no images', () => {
    const text = formatEvents(board({ imageProductIds: ['p1'], imagesVisibleToModel: false }))
    expect(text).toContain('1 张商品图见工具卡片')
  })
})

describe('rangeText', () => {
  it('names each slice a board call can ask for', () => {
    expect(rangeText({ kind: 'tail', tail: 2 })).toBe('榜尾 2 名')
    expect(rangeText({ kind: 'range' })).toBe('从榜首起')
    expect(rangeText({ kind: 'range', rankFrom: 50, rankTo: 100 })).toBe('第 50-100 名')
    expect(rangeText({ kind: 'range', rankFrom: 100 })).toBe('第 100-末 名')
    expect(rangeText({ kind: 'range', rankTo: 20 })).toBe('第 1-20 名')
  })
})

describe('formatBoard', () => {
  it('heads each board with its real size before listing the rows', () => {
    const text = formatBoard(boardResult())
    expect(text).toContain('📋 罗盘榜单 2026-07-08 16:17 北京时间（scope 前缀 video，榜尾 2 名）：1 个榜单，共 1 行')
    expect(text).toContain('run_id=2026-07-08T08:17:41+00:00')
    expect(text).toContain('video_acc_面罩（本轮 3 个名次，最高 #199）')
    expect(text).toContain(
      '#199 ← — 新进 民族风流苏披肩｜丝巾/披肩/头巾｜型麦旗舰店｜¥44.9-¥110｜支付 2500~5000｜点击 500~750｜商品卡 75~100',
    )
    expect(text).toContain('   https://haohuo.example/p/4')
  })

  it('echoes the category a call filtered on', () => {
    expect(formatBoard(boardResult({ category: '防晒口罩' }))).toContain('类目含「防晒口罩」')
  })

  it('reports how many rows the page left out', () => {
    expect(formatBoard(boardResult({ total: 78 }))).toContain('共 78 行，本次返回前 1 行')
  })

  it('drops the fields a row left empty', () => {
    const bare = boardRow({ shop: '', url: '', leafCategory: '', ...NO_METRICS })
    const text = formatBoard(boardResult({
      boards: [{ scopeKey: 'video_acc_面罩', size: 3, maxRank: 199, rows: [bare] }],
    }))
    expect(text).toContain('#199 ← — 新进 民族风流苏披肩｜服装')
    expect(text).not.toContain('https://')
  })

  it('renders a row that carried nothing but a rank and a title', () => {
    const bare = boardRow({ shop: '', url: '', leafCategory: '', category: '', ...NO_METRICS })
    const text = formatBoard(boardResult({
      boards: [{ scopeKey: 'video_acc_面罩', size: 3, maxRank: 199, rows: [bare] }],
    }))
    expect(text).toContain('#199 ← — 新进 民族风流苏披肩')
    expect(text).not.toContain('｜')
  })

  it('renders a climb, a drop, a hold, and a first-round row as adjacent-rank columns', () => {
    const text = formatBoard(boardResult({
      boards: [{
        scopeKey: 'video_acc_面罩',
        size: 4,
        maxRank: 80,
        rows: [
          boardRow({ rank: 10, rankPrevious: 200, rankDelta: 190, change: 'up', title: '升' }),
          boardRow({ rank: 70, rankPrevious: 20, rankDelta: -50, change: 'down', title: '降' }),
          boardRow({ rank: 80, rankPrevious: 80, rankDelta: 0, change: 'unchanged', title: '平' }),
          boardRow({ rank: 55, change: 'new', title: '新' }),
        ],
      }],
      total: 4,
    }))
    expect(text).toContain('#10 ← #200 ↑190 升')
    expect(text).toContain('#70 ← #20 ↓50 降')
    expect(text).toContain('#80 ← #80 — 平')
    expect(text).toContain('#55 ← — 新进 新')
  })

  it('names a row the collector captured without a title', () => {
    const text = formatBoard(boardResult({
      boards: [{ scopeKey: 'video_acc_帽子', size: 1, maxRank: 88, rows: [boardRow({ title: '', rank: 88 })] }],
    }))
    expect(text).toContain('#88 ← — 新进 （无标题）p2｜')
  })

  it('lists several boards in one result', () => {
    const text = formatBoard(boardResult({
      range: { kind: 'range' },
      boards: [
        { scopeKey: 'video_acc_帽子', size: 1, maxRank: 88, rows: [boardRow({ rank: 88 })] },
        { scopeKey: 'video_acc_面罩', size: 3, maxRank: 199, rows: [boardRow()] },
      ],
      total: 2,
    }))
    expect(text).toContain('2 个榜单，共 2 行')
    expect(text).toContain('video_acc_帽子（本轮 1 个名次，最高 #88）')
    expect(text).toContain('video_acc_面罩（本轮 3 个名次，最高 #199）')
  })

  it('says so when nothing matched the round and slice', () => {
    const text = formatBoard(boardResult({ boards: [], total: 0, category: '不存在' }))
    expect(text).toContain('没有匹配的榜单或名次段')
    expect(text).toContain('类目含「不存在」')
  })

  it('points at the image blocks the model can see', () => {
    expect(formatBoard(boardResult({ imageProductIds: ['p2'], imagesVisibleToModel: true })))
      .toContain('1 张商品图见随后的图片块，依次对应商品 p2。')
  })

  it('points at the tool card when the route takes no images', () => {
    expect(formatBoard(boardResult({ imageProductIds: ['p2'], imagesVisibleToModel: false })))
      .toContain('1 张商品图见工具卡片')
  })
})

describe('formatProducts', () => {
  it('renders the rank trend and the events it triggered', () => {
    const text = formatProducts([trend({
      events: [event(CLIMB), event({ ...CLIMB, eventType: 'RANK_DOWN_50' })],
    })], 'productId=p1')
    expect(text).toContain('商品 p1 冰丝防晒面罩')
    expect(text).toContain(
      '    2026-07-06 08:30 video_acc_面罩 #120｜¥44.9-¥110｜支付 2500~5000｜点击 500~750｜商品卡 75~100',
    )
    expect(text).toContain('    video_acc_面罩 升150+ #10 ← #200 ↑190')
    expect(text).toContain('    video_acc_面罩 RANK_DOWN_50 #10 ← #200 ↑190')
  })

  it('drops the bands an observation left blank', () => {
    const bare = trend({
      points: [{
        runId: '2026-07-06T00:30:00+00:00',
        label: '2026-07-06 08:30',
        scopeKey: 'video_acc_帽子',
        rank: 88,
        ...NO_METRICS,
      }],
    })
    const text = formatProducts([bare], 'productId=p1')
    expect(text).toContain('    2026-07-06 08:30 video_acc_帽子 #88')
    expect(text.endsWith('#88')).toBe(true)
  })

  it('says so when a product has no snapshot rows', () => {
    const text = formatProducts([trend({ title: '', points: [] })], 'productId=p1')
    expect(text).toContain('商品 p1\n')
    expect(text).toContain('快照里没有这个商品的排名记录。')
  })

  it('says so when nothing matched', () => {
    expect(formatProducts([], 'title 含「不存在」')).toBe('罗盘商品走势：title 含「不存在」 没有匹配到任何商品。')
  })
})
