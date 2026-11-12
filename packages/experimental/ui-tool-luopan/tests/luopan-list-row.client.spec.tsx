// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RunningToolCall, ToolResultNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { LuopanListRow } from '../src/client/LuopanListRow.tsx'
import { zh } from '../src/client/locales.ts'

type LuopanListRowProps = Parameters<typeof LuopanListRow>[0]

const t: LuopanListRowProps['t'] = makeTranslate(zh, commonZh)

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

afterEach(cleanup)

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

function loadImage(url = 'blob:thumb'): LuopanListRowProps['loadImage'] {
  return Object.assign(vi.fn(async () => url), { peek: () => undefined })
}

function props(
  block: LuopanListRowProps['block'],
  over: Partial<LuopanListRowProps> = {},
): LuopanListRowProps {
  return {
    callId: block.callId,
    toolName: 'luopan_events',
    block,
    openFile: vi.fn(),
    loadImage: loadImage(),
    t,
    ...over,
  } as LuopanListRowProps
}

describe('LuopanListRow', () => {
  it('renders a climb with a thumbnail, shop line, and prominent delta', async () => {
    const inspect = vi.fn()
    const view = render(<LuopanListRow {...props(settled(), { inspect })} />)
    expect(view.container.querySelector('[data-tool="luopan_events"]')?.getAttribute('data-state')).toBe('ok')
    expect(screen.getByText('罗盘异动')).toBeTruthy()
    expect(screen.getByText('2026-07-08 16:17')).toBeTruthy()
    expect(screen.getByText('本轮')).toBeTruthy()
    expect(screen.getByText('上轮')).toBeTruthy()
    expect(screen.getByText('升幅')).toBeTruthy()
    expect(screen.getByRole('link', { name: '冰丝防晒面罩' }).getAttribute('href')).toBe('https://haohuo.example/p/1')
    expect(screen.getByText('型麦旗舰店 · 面罩')).toBeTruthy()
    expect(screen.getByText('#10')).toBeTruthy()
    expect(screen.getByText('#60')).toBeTruthy()
    expect(screen.getByText('↑50')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '查看' }))
    expect(inspect).toHaveBeenCalledTimes(1)
    await waitFor(() => {
      expect(screen.getByRole('img', { name: '冰丝防晒面罩 主图' }).getAttribute('src')).toBe('blob:thumb')
    })
  })

  it('opens the original in a lightbox and walks neighboring product pictures', async () => {
    const loader = Object.assign(
      vi.fn(async (_ref: unknown, variant: string) => variant === 'original' ? 'blob:original' : 'blob:thumb'),
      { peek: (_ref: unknown, variant: string) => variant === 'display' ? 'blob:thumb' : undefined },
    )
    render(<LuopanListRow {...props(settled({
      meta: {
        list: {
          kind: 'events',
          runId: 'run',
          label: '2026-07-08 16:17',
          scopePrefix: 'video',
          rows: [
            ROW,
            { ...ROW, productId: 'p2', title: '护颈防晒面罩', rankCurrent: 80, rankPrevious: 140, rankDelta: 60 },
          ],
        },
        images: [IMAGE, { ...IMAGE, attachmentId: 'sha256:b', productId: 'p2', name: 'p2.jpg' }],
      },
    }), { loadImage: loader })} />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '放大查看 冰丝防晒面罩 主图' })).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: '放大查看 冰丝防晒面罩 主图' }))
    // The dialog must open on the tile URL immediately — do not wait for original.
    expect(screen.getByRole('dialog', { name: '商品主图预览' }).querySelector('img')?.getAttribute('src')).toBe('blob:thumb')
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: '商品主图预览' }).querySelector('img')?.getAttribute('src')).toBe('blob:original')
    })
    expect(loader).toHaveBeenCalledWith(expect.objectContaining({ attachmentId: 'sha256:a' }), 'original')
    fireEvent.click(screen.getByRole('button', { name: '下一张商品主图' }))
    await waitFor(() => {
      const dialog = screen.getByRole('dialog', { name: '商品主图预览' })
      expect(dialog.querySelector('img')?.getAttribute('alt')).toBe('护颈防晒面罩 主图')
      expect(dialog.querySelector('img')?.getAttribute('src')).toBe('blob:original')
    })
    fireEvent.click(screen.getByRole('button', { name: '关闭主图预览' }))
    expect(screen.queryByRole('dialog', { name: '商品主图预览' })).toBeNull()
  })

  it('keeps the display URL when the original read rejects', async () => {
    const loader = Object.assign(
      vi.fn(async (_ref: unknown, variant: string) => {
        if (variant === 'original') throw new Error('original denied')
        return 'blob:thumb'
      }),
      { peek: () => 'blob:thumb' },
    )
    render(<LuopanListRow {...props(settled(), { loadImage: loader })} />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '放大查看 冰丝防晒面罩 主图' })).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: '放大查看 冰丝防晒面罩 主图' }))
    expect(screen.getByRole('dialog', { name: '商品主图预览' }).querySelector('img')?.getAttribute('src')).toBe('blob:thumb')
    await waitFor(() => {
      expect(loader).toHaveBeenCalledWith(expect.objectContaining({ attachmentId: 'sha256:a' }), 'original')
    })
    expect(screen.getByRole('dialog', { name: '商品主图预览' }).querySelector('img')?.getAttribute('src')).toBe('blob:thumb')
  })

  it('uses a peeked URL immediately and still refreshes after the loader settles', async () => {
    const loader = Object.assign(vi.fn(async () => 'blob:fetched'), { peek: () => 'blob:peek' })
    render(<LuopanListRow {...props(settled(), { loadImage: loader })} />)
    expect(screen.getByRole('img', { name: '冰丝防晒面罩 主图' }).getAttribute('src')).toBe('blob:peek')
    await waitFor(() => {
      expect(screen.getByRole('img', { name: '冰丝防晒面罩 主图' }).getAttribute('src')).toBe('blob:fetched')
    })
  })

  it('drops a thumbnail that arrives after the row unmounts', async () => {
    let finish: (url: string) => void = () => {}
    const loader = Object.assign(
      vi.fn(() => new Promise<string>((resolve) => { finish = resolve })),
      { peek: () => undefined },
    )
    const view = render(<LuopanListRow {...props(settled(), { loadImage: loader })} />)
    expect(view.container.textContent).toContain('无图')
    view.unmount()
    finish('blob:late')
    await Promise.resolve()
  })

  it('covers down, new, unchanged, missing picture, and title fallbacks', () => {
    const view = render(<LuopanListRow {...props(settled({
      meta: {
        list: {
          kind: 'board',
          runId: 'run',
          label: 'label',
          scopePrefix: 'video',
          rows: [
            { ...ROW, change: 'down', rankCurrent: 70, rankPrevious: 20, rankDelta: -50 },
            {
              ...ROW,
              productId: 'p2',
              title: '',
              shop: '',
              url: '',
              category: '',
              change: 'new',
              rankCurrent: 199,
              rankPrevious: undefined,
              rankDelta: undefined,
            },
            {
              ...ROW,
              productId: 'p3',
              title: '护颈',
              change: 'unchanged',
              rankCurrent: 80,
              rankPrevious: 80,
              rankDelta: 0,
            },
            { ...ROW, productId: 'p4', title: '无升幅上升', change: 'up', rankDelta: undefined },
            { ...ROW, productId: 'p5', title: '无升幅下降', change: 'down', rankDelta: undefined },
          ],
        },
      },
      call: { name: 'luopan_board', argsRaw: '{}' },
    }), { toolName: 'luopan_board' })} />)
    expect(view.container.querySelector('[data-tool="luopan_board"]')).not.toBeNull()
    expect(screen.getByText('罗盘榜单')).toBeTruthy()
    expect(screen.getByText('↓50')).toBeTruthy()
    expect(screen.getByText('新进')).toBeTruthy()
    expect(screen.getAllByText('—').length).toBeGreaterThan(0)
    expect(screen.getByText('p2')).toBeTruthy()
    expect(screen.getByText('无升幅上升')).toBeTruthy()
    expect(screen.getByText('↑0')).toBeTruthy()
    expect(screen.getByText('↓0')).toBeTruthy()
    expect(view.container.querySelectorAll('[class*="thumbMissing"]').length).toBeGreaterThan(0)
    expect(screen.queryByRole('link', { name: 'p2' })).toBeNull()
  })

  it('announces running, failed, and stopped calls', () => {
    const runningView = render(<LuopanListRow {...props(running())} />)
    expect(runningView.container.querySelector('[data-state="running"]')).not.toBeNull()
    expect(runningView.container.textContent).toContain('正在读取罗盘榜单')
    expect(runningView.container.querySelector('pre')).toBeNull()
    cleanup()

    const failed = render(<LuopanListRow {...props(settled({
      meta: undefined,
      isError: true,
      content: [{ type: 'text', text: 'boom\nmore' }],
    }))} />)
    expect(failed.container.querySelector('[data-state="error"]')).not.toBeNull()
    expect(failed.container.textContent).toContain('罗盘读取失败')
    expect(failed.container.querySelector('[data-error="true"]')?.textContent).toBe('boom')
    expect(failed.container.querySelector('pre')?.textContent).toBe('boom\nmore')
    cleanup()

    const singleLine = render(<LuopanListRow {...props(settled({
      meta: undefined,
      isError: true,
      content: [{ type: 'text', text: 'single-line failure' }],
    }))} />)
    expect(singleLine.container.querySelector('[data-error="true"]')?.textContent).toBe('single-line failure')
    expect(singleLine.container.querySelector('pre')?.textContent).toBe('single-line failure')
    cleanup()

    const stopped = render(<LuopanListRow {...props(settled({
      error: { name: 'InterruptedError', code: 'interrupted' },
    }))} />)
    expect(stopped.container.querySelector('[data-state="stopped"]')).not.toBeNull()
    expect(stopped.container.textContent).toContain('罗盘读取已中止')
    expect(stopped.container.textContent).toContain('冰丝防晒面罩')
  })

  it('falls back to result text when the list is missing and names an empty round', () => {
    const missing = render(<LuopanListRow {...props(settled({
      meta: { images: [] },
      content: [{ type: 'reasoning', text: 'note' }],
    }), { toolName: 'luopan_board' })} />)
    expect(missing.container.textContent).toContain('罗盘榜单')
    expect(missing.container.querySelector('pre')?.textContent).toContain('"type": "reasoning"')
    cleanup()

    const empty = render(<LuopanListRow {...props(settled({
      meta: {
        list: { kind: 'events', runId: 'run', label: 'empty-round', scopePrefix: 'video', rows: [] },
        images: [],
      },
    }))} />)
    expect(empty.container.textContent).toContain('这一轮没有可展示的行')
    expect(empty.container.textContent).toContain('empty-round')
    cleanup()

    const bareError = render(<LuopanListRow {...props(settled({
      meta: undefined,
      content: [],
      isError: true,
    }))} />)
    expect(bareError.container.querySelector('[data-state="error"]')).not.toBeNull()
    expect(bareError.container.querySelector('pre')).toBeNull()
  })
})
