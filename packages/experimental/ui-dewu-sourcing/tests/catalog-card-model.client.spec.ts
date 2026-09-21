import { describe, expect, it } from 'vitest'
import type { DewuCatalogCardProps } from '../src/client/DewuCatalogCard.tsx'
import { dewuCatalogCardModel, parseDewuCatalogSelection } from '../src/client/catalog-card-model.ts'

const URL = 'https://sale.1688.com/factory/card.html?memberId=b2b-card'

function settled(over: Record<string, unknown> = {}): DewuCatalogCardProps['block'] {
  return {
    kind: 'tool-result',
    seq: 3,
    time: 3_000,
    callId: 'catalog-card',
    call: { name: 'alibaba_catalog', argsRaw: '{}' },
    callTime: 2_000,
    content: [{ type: 'text', text: '品类结果' }],
    isError: false,
    subCalls: [],
    meta: {
      dewuSourcing: {
        kind: 'categories',
        url: `${URL}#top`,
        categories: [{ name: '帽子', count: 42 }],
      },
    },
    ...over,
  } as unknown as DewuCatalogCardProps['block']
}

function running(): DewuCatalogCardProps['block'] {
  return {
    callId: 'catalog-card', name: 'alibaba_catalog', argsRaw: '{}', turn: 1, step: 1, time: 2_000, subCalls: [],
  } as unknown as DewuCatalogCardProps['block']
}

describe('parseDewuCatalogSelection', () => {
  it('keeps valid choices, canonicalizes the source, and omits unusable counts', () => {
    expect(parseDewuCatalogSelection({
      dewuSourcing: {
        kind: 'categories',
        url: `${URL}#top`,
        categories: [
          { name: ' 帽子 ', count: 42 },
          { name: '帽子', count: 99 },
          { name: '围巾', count: 'many' },
          { name: '   ' },
          null,
        ],
      },
    })).toEqual({
      url: URL,
      categories: [{ name: '帽子', count: 42 }, { name: '围巾' }],
    })
  })

  it('declines an envelope that cannot safely become a sourcing message', () => {
    expect(parseDewuCatalogSelection(null)).toBeNull()
    expect(parseDewuCatalogSelection({})).toBeNull()
    expect(parseDewuCatalogSelection({ dewuSourcing: { kind: 'offers' } })).toBeNull()
    expect(parseDewuCatalogSelection({ dewuSourcing: { kind: 'categories', url: 'https://example.com', categories: [] } })).toBeNull()
    expect(parseDewuCatalogSelection({ dewuSourcing: { kind: 'categories', url: URL, categories: {} } })).toBeNull()
  })
})

describe('dewuCatalogCardModel', () => {
  it('derives running, ready, error, and raw-text fallback states', () => {
    expect(dewuCatalogCardModel(running())).toEqual({ state: 'running', selection: null, fallbackText: null })

    const ready = dewuCatalogCardModel(settled())
    expect(ready.state).toBe('ready')
    expect(ready.selection?.categories).toEqual([{ name: '帽子', count: 42 }])
    expect(ready.fallbackText).toBeNull()

    expect(dewuCatalogCardModel(settled({
      isError: true,
      content: [{ type: 'text', text: 'bridge failed' }],
    }))).toEqual({ state: 'error', selection: null, fallbackText: 'bridge failed' })

    expect(dewuCatalogCardModel(settled({
      meta: {},
      content: [{ type: 'reasoning', text: 'offer list' }],
    }))).toEqual({
      state: 'fallback',
      selection: null,
      fallbackText: expect.stringContaining('offer list'),
    })
  })
})
