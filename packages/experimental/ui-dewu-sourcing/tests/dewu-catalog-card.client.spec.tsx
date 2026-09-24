// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DewuCatalogCard, type DewuCatalogCardProps } from '../src/client/DewuCatalogCard.tsx'
import { zh } from '../src/client/locales.ts'

const URL = 'https://sale.1688.com/factory/card.html?memberId=b2b-card'

function t(key: keyof typeof zh, params?: Record<string, string | number>): string {
  return Object.entries(params ?? {}).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    zh[key],
  )
}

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
        url: URL,
        categories: [{ name: '帽子', count: 42 }, { name: '围巾', count: 18 }],
      },
    },
    ...over,
  } as unknown as DewuCatalogCardProps['block']
}

function running(): DewuCatalogCardProps['block'] {
  return {
    callId: 'catalog-card', name: 'alibaba_catalog', argsRaw: '{}', turn: 1, step: 1, time: 2_000, phase: 'start', subCalls: [],
  }
}

function props(
  block: DewuCatalogCardProps['block'],
  over: Partial<DewuCatalogCardProps> = {},
): DewuCatalogCardProps {
  return {
    callId: 'catalog-card',
    toolName: 'alibaba_catalog',
    block,
    openFile: vi.fn(),
    loadImage: Object.assign(vi.fn(async () => 'blob:image'), { peek: () => undefined }),
    inputActions: {
      setDraft: vi.fn(),
      addAttachments: () => false,
      removeAttachment: () => undefined,
      pruneAttachments: () => undefined,
      submit: vi.fn(),
    },
    clearSourcingFocus: vi.fn(),
    t,
    ...over,
  } as unknown as DewuCatalogCardProps
}

afterEach(cleanup)

describe('DewuCatalogCard', () => {
  it('turns a user-selected category and count into one ordinary sourcing message', () => {
    const clearSourcingFocus = vi.fn()
    const setDraft = vi.fn()
    const submit = vi.fn()
    render(<DewuCatalogCard {...props(settled(), {
      clearSourcingFocus,
      inputActions: {
        setDraft,
        addAttachments: () => false,
        removeAttachment: () => undefined,
        pruneAttachments: () => undefined,
        captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }),
        insertText: () => false,
        submit,
      },
    })} />)

    expect(screen.getByText('已读取 2 个可选品类')).toBeTruthy()
    expect(screen.getByRole('button', { name: '开始筛款' })).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByRole('button', { name: /帽子/ }))
    expect(screen.getByText('选择筛选数量')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '5 款' }))
    fireEvent.click(screen.getByRole('button', { name: '开始筛款' }))

    expect(clearSourcingFocus).toHaveBeenCalledTimes(1)
    expect(setDraft).toHaveBeenCalledWith([
      '开始 1688 店铺筛款。',
      `店铺链接：${URL}`,
      '筛选品类：帽子',
      '筛选数量：5 款',
      '请同时筛选上一条消息中的所有 1688 商品详情链接。',
    ].join('\n'))
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('shows the actual running, failed, and text-fallback states without an action', () => {
    const runningView = render(<DewuCatalogCard {...props(running())} />)
    expect(runningView.container.querySelector('[data-state="running"]')).not.toBeNull()
    expect(runningView.container.textContent).toContain('正在读取店铺品类')
    cleanup()

    const failed = render(<DewuCatalogCard {...props(settled({
      isError: true,
      content: [{ type: 'text', text: 'bridge failed' }],
    }))} />)
    expect(failed.container.querySelector('[data-state="error"]')).not.toBeNull()
    expect(failed.container.querySelector('pre')?.textContent).toBe('bridge failed')
    cleanup()

    const fallback = render(<DewuCatalogCard {...props(settled({
      meta: {},
      content: [{ type: 'text', text: 'offer list' }],
    }))} />)
    expect(fallback.container.querySelector('[data-state="fallback"]')).not.toBeNull()
    expect(fallback.container.querySelector('pre')?.textContent).toBe('offer list')
    expect(screen.queryByRole('button', { name: '开始筛款' })).toBeNull()
  })
})
