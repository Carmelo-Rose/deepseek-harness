import { describe, expect, it } from 'vitest'
import type { RunningToolCall, ToolResultNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { luopanCardModel, parseLuopanList } from '../src/client/list-card-model.ts'

const IMAGE = {
  attachmentId: 'sha256:a',
  mediaType: 'image/jpeg',
  bytes: 12,
  width: 10,
  height: 10,
  name: 'p1.jpg',
  productId: 'p1',
}

const ROW = {
  productId: 'p1',
  title: '冰丝防晒面罩',
  shop: '型麦旗舰店',
  url: 'https://haohuo.example/p/1',
  scopeKey: 'video_acc_面罩',
  rankCurrent: 10,
  rankPrevious: 60,
  rankDelta: 50,
  change: 'up',
  eventType: 'RANK_UP_150',
  payAmount: '2500~5000',
  price: '¥99',
  category: '面罩',
}

function settled(over: Partial<ToolResultNode> = {}): ToolResultNode {
  const call = over.call === undefined ? { name: 'luopan_events', argsRaw: '{}' } : over.call
  return {
    kind: 'tool-result',
    seq: 3,
    time: 3_000,
    callId: 'call-luopan',
    name: call?.name ?? '',
    args: call === null ? PartialArguments.EMPTY : PartialArguments.fromText(call.argsRaw),
    call,
    callTime: 2_000,
    content: [{ type: 'text', text: '板' }],
    isError: false,
    subCalls: [],
    meta: {
      list: {
        kind: 'events',
        runId: 'run',
        label: '2026-07-08 16:17',
        scopePrefix: 'video',
        rows: [ROW],
      },
      images: [IMAGE],
    },
    ...over,
  }
}

function running(): RunningToolCall {
  return {
    callId: 'call-luopan', name: 'luopan_events', phase: 'start', args: PartialArguments.fromText('{}'), argsRaw: '{}', turn: 1, step: 1, time: 2_000, subCalls: [],
  }
}

describe('parseLuopanList', () => {
  it('rebuilds rows and pairs the first usable picture per product', () => {
    const unnamed = { ...IMAGE, name: undefined, productId: 'p2', attachmentId: 'sha256:b' }
    const list = parseLuopanList({
      list: {
        kind: 'board',
        runId: 'run',
        label: 'label',
        scopePrefix: 'video',
        rows: [
          ROW,
          { ...ROW, productId: 'p2', change: 'new', rankCurrent: 199, rankDelta: 0 },
        ],
      },
      images: [IMAGE, { ...IMAGE, productId: 'p1', attachmentId: 'sha256:dup' }, unnamed, { attachmentId: '' }],
    })
    expect(list?.kind).toBe('board')
    expect(list?.rows).toHaveLength(2)
    expect(list?.rows[0]?.image?.attachmentId).toBe('sha256:a')
    expect(list?.rows[1]?.image?.attachmentId).toBe('sha256:b')
    expect(list?.rows[1]?.image).not.toHaveProperty('name')
    expect(list?.rows[1]?.change).toBe('new')
    expect(list?.rows[1]?.rankDelta).toBe(0)
  })

  it('drops malformed rows and images instead of rejecting the list', () => {
    const list = parseLuopanList({
      list: {
        kind: 'events',
        runId: 'run',
        label: '',
        scopePrefix: '',
        rows: [
          ROW,
          null,
          [],
          { ...ROW, productId: '' },
          { ...ROW, title: 1 },
          { ...ROW, shop: 1 },
          { ...ROW, url: 1 },
          { ...ROW, scopeKey: 1 },
          { ...ROW, change: 'sideways' },
          { ...ROW, payAmount: 1 },
          { ...ROW, price: 1 },
          { ...ROW, category: 1 },
        ],
      },
      images: [
        'x',
        [],
        { attachmentId: 1, mediaType: 'image/jpeg', bytes: 1, width: 1, height: 1, productId: 'p' },
        { attachmentId: 'a', mediaType: 'image/tiff', bytes: 1, width: 1, height: 1, productId: 'p' },
        { attachmentId: 'a', mediaType: 1, bytes: 1, width: 1, height: 1, productId: 'p' },
        { attachmentId: 'a', mediaType: 'image/jpeg', bytes: 0, width: 1, height: 1, productId: 'p' },
        { attachmentId: 'a', mediaType: 'image/jpeg', bytes: 1, width: 1, height: 1, productId: '' },
        { attachmentId: 'a', mediaType: 'image/jpeg', bytes: 1, width: 1, height: 1, productId: 'p', name: 1 },
      ],
    })
    expect(list?.rows).toEqual([expect.objectContaining({ productId: 'p1' })])
  })

  it('omits optional fields that are not integers or strings', () => {
    const list = parseLuopanList({
      list: {
        kind: 'events',
        runId: 'run',
        label: 'l',
        scopePrefix: 'v',
        rows: [{ ...ROW, rankCurrent: 1.5, rankPrevious: '10', rankDelta: null, eventType: 1 }],
      },
    })
    expect(list?.rows[0]?.rankCurrent).toBeUndefined()
    expect(list?.rows[0]?.rankPrevious).toBeUndefined()
    expect(list?.rows[0]?.rankDelta).toBeUndefined()
    expect(list?.rows[0]?.eventType).toBeUndefined()
  })

  it('declines an envelope it cannot rebuild', () => {
    expect(parseLuopanList(null)).toBeNull()
    expect(parseLuopanList(1)).toBeNull()
    expect(parseLuopanList([])).toBeNull()
    expect(parseLuopanList({})).toBeNull()
    expect(parseLuopanList({ list: null })).toBeNull()
    expect(parseLuopanList({ list: [] })).toBeNull()
    expect(parseLuopanList({ list: 1 })).toBeNull()
    expect(parseLuopanList({ list: { kind: 'trend', runId: 'r', label: 'l', scopePrefix: 'v', rows: [] } })).toBeNull()
    expect(parseLuopanList({ list: { kind: 'events', runId: '', label: 'l', scopePrefix: 'v', rows: [] } })).toBeNull()
    expect(parseLuopanList({ list: { kind: 'events', runId: 'r', label: 1, scopePrefix: 'v', rows: [] } })).toBeNull()
    expect(parseLuopanList({ list: { kind: 'events', runId: 'r', label: 'l', scopePrefix: 1, rows: [] } })).toBeNull()
    expect(parseLuopanList({ list: { kind: 'events', runId: 'r', label: 'l', scopePrefix: 'v', rows: {} } })).toBeNull()
  })
})

describe('luopanCardModel', () => {
  it('parses a settled list and keeps the result text for a missing list', () => {
    const ok = luopanCardModel(settled())
    expect(ok.state).toBe('ok')
    expect(ok.list?.rows[0]?.change).toBe('up')
    expect(ok.fallbackText).toBe('板')

    const missing = luopanCardModel(settled({
      meta: { images: [] },
      content: [{ type: 'reasoning', text: 'note' }],
    }))
    expect(missing.list).toBeNull()
    expect(missing.fallbackText).toContain('"type": "reasoning"')
  })

  it('classifies running, failed, and interrupted calls', () => {
    expect(luopanCardModel(running())).toEqual({ state: 'running', list: null, fallbackText: null })
    expect(luopanCardModel(settled({ isError: true, content: [{ type: 'text', text: 'boom\nmore' }] })).state).toBe('error')
    expect(luopanCardModel(settled({
      error: { name: 'InterruptedError', code: 'interrupted' },
    })).state).toBe('stopped')
    expect(luopanCardModel(settled({
      content: [],
      isError: true,
      error: { name: 'Err', code: 'missing' },
    })).fallbackText).toBe('Err: missing')
  })
})
