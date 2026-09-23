// @vitest-environment jsdom
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DewuSourcingChip, type DewuSourcingChipProps } from '../src/client/DewuSourcingChip.tsx'
import { zh } from '../src/client/locales.ts'
import { parseDewuSourcingSources } from '../src/client/sources.ts'

function t(key: keyof typeof zh, params?: Record<string, string | number>): string {
  return Object.entries(params ?? {}).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    zh[key],
  )
}

afterEach(() => { cleanup() })

describe('parseDewuSourcingSources', () => {
  it('classifies, canonicalizes, and deduplicates mixed 1688 URLs', () => {
    const result = parseDewuSourcingSources([
      'https://sale.1688.com/factory/card.html?memberId=1#top',
      'https://detail.1688.com/offer/123.html?spm=x',
      'https://m.1688.com/offer/123.html',
      'https://example.com/item',
    ].join('\n'))

    expect(result.catalogs.map(source => source.url)).toEqual([
      'https://sale.1688.com/factory/card.html?memberId=1',
    ])
    expect(result.products).toEqual([{
      kind: 'product', offerId: '123', url: 'https://detail.1688.com/offer/123.html',
    }])
    expect(result.invalidUrls).toEqual(['https://example.com/item'])
    expect(result.duplicateCount).toBe(1)
  })
})

describe('DewuSourcingChip', () => {
  it('focuses, supplies a placeholder, summarizes sources, and writes an editable instruction', async () => {
    const setDraft = vi.fn()
    const setPlaceholder = vi.fn()
    const setFocus = vi.fn()

    function Harness() {
      const [focusedId, setFocusedId] = useState<string | null>(null)
      const [draft, setDraftState] = useState('')
      setDraft.mockImplementation(setDraftState)
      return <DewuSourcingChip {...{
        inputActions: {
          setDraft,
          addAttachments: () => false,
          removeAttachment: () => undefined,
          pruneAttachments: () => undefined,
          submit: () => undefined,
        },
        useInput: (select: (state: { draft: string }) => unknown): unknown => select({ draft }),
        useToolFocus: (select: (id: string | null) => string | null): string | null => select(focusedId),
        setFocus: (id: string | null) => { setFocus(id); setFocusedId(id) },
        setPlaceholder,
        registerSubmitInterceptor: () => () => undefined,
        t,
      } as unknown as DewuSourcingChipProps} />
    }

    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: '打开 1688 筛款' }))
    expect(setFocus).toHaveBeenCalledWith('dewu-sourcing')
    expect(setPlaceholder).toHaveBeenCalledWith('粘贴 1688 店铺、目录或商品链接，每行一条')

    setDraft.mock.calls.length = 0
    setDraft('https://sale.1688.com/factory/card.html\nhttps://detail.1688.com/offer/123.html')

    await waitFor(() => {
      expect(setDraft).toHaveBeenLastCalledWith(expect.stringContaining(zh['prompt.mixed']))
    })
    expect(await screen.findByText('已识别 1 个店铺 · 1 个商品')).toBeTruthy()
  })

  it('keeps a shop-link entry focused on the next step instead of empty product and limit internals', async () => {
    const setDraft = vi.fn()

    function Harness() {
      const [focusedId, setFocusedId] = useState<string | null>(null)
      const [draft, setDraftState] = useState('')
      setDraft.mockImplementation(setDraftState)
      return <DewuSourcingChip {...{
        inputActions: {
          setDraft,
          addAttachments: () => false,
          removeAttachment: () => undefined,
          pruneAttachments: () => undefined,
          submit: () => undefined,
        },
        useInput: (select: (state: { draft: string }) => unknown): unknown => select({ draft }),
        useToolFocus: (select: (id: string | null) => string | null): string | null => select(focusedId),
        setFocus: setFocusedId,
        setPlaceholder: () => undefined,
        registerSubmitInterceptor: () => () => undefined,
        t,
      } as unknown as DewuSourcingChipProps} />
    }

    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: '打开 1688 筛款' }))
    setDraft('https://sale.1688.com/factory/card.html?memberId=1')

    expect(await screen.findByText('已识别 1 个店铺')).toBeTruthy()
    expect(screen.queryByText('0 个商品')).toBeNull()
    expect(screen.queryByText('目录默认')).toBeNull()
  })
})
