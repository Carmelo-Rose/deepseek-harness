import { describe, expect, it } from 'vitest'
import type { ToolResultNode } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import type { DewuCatalogCardProps } from '../src/client/DewuCatalogCard.tsx'
import { dewuCatalogCardModel, parseDewuCatalogSelection } from '../src/client/catalog-card-model.ts'

const URL = 'https://sale.1688.com/factory/card.html?memberId=b2b-card'

function settled(over: Partial<ToolResultNode> = {}): ToolResultNode {
  const call = over.call === undefined ? { name: 'alibaba_catalog', argsRaw: '{}' } : over.call
  return {
    kind: 'tool-result',
    seq: 3,
    time: 3_000,
    callId: 'catalog-card',
    name: call?.name ?? '',
    args: call === null ? PartialArguments.EMPTY : PartialArguments.fromText(call.argsRaw),
    call,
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
  }
}

function running(): DewuCatalogCardProps['block'] {
  return {
    callId: 'catalog-card', name: 'alibaba_catalog', args: PartialArguments.fromText('{}'), argsRaw: '{}', turn: 1, step: 1, time: 2_000, phase: 'start', subCalls: [],
  }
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

    const fallback = dewuCatalogCardModel(settled({
      meta: {},
      content: [{ type: 'reasoning', text: 'offer list' }],
    }))
    expect(fallback).toMatchObject({ state: 'fallback', selection: null })
    expect(fallback.fallbackText).toContain('offer list')
  })
})
