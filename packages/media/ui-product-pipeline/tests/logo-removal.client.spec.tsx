// @vitest-environment jsdom
/** Logo-removal result cards stay readable after the composer chip is removed. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import {
  ConversationNodeAssembler, type ConversationViewDefinition, type ConversationViewNode,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session/types'
import type { LogoRemovalPublication } from '@deepseek-ai/dsh-product-pipeline/types'
import { LogoResultCard } from '../src/client/LogoResultCard.tsx'
import { logoResultDefinition } from '../src/client/logo-result-definition.ts'
import { fetchLogoRemovalStatus, readLogoRemovalStatus } from '../src/client/logo-status.ts'
import { startLogoRemoval } from '../src/client/logo-entry.ts'
import { zh } from '../src/client/locales.ts'

const templates: Readonly<Record<string, string>> = zh
const t: TranslateNS<'productPipeline'> = (key, params) => {
  const template = templates[key] ?? key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (whole, name: string) => {
    const value = params[name]
    return typeof value === 'string' || typeof value === 'number' ? `${value}` : whole
  })
}

function calledUrl(input: Parameters<typeof fetch>[0] | undefined): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  if (input instanceof Request) return input.url
  throw new Error('expected a fetch url')
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function snapshot(over: Partial<LogoRemovalPublication> = {}): LogoRemovalPublication {
  return {
    id: 'batch-1', phase: 'running', outputDir: '/store/batch-1', processCount: 2, estimateMinutes: 1,
    completedCount: 0, totalCount: 3, remainingMinutes: 1, concurrency: 1, secondsPerImage: 60,
    items: [
      { id: 'has', name: 'folder-a/photo.png', verdict: 'has-logo', status: 'queued', ignored: false },
      { id: 'confirm', name: 'folder-b/photo.png', verdict: 'needs-confirm', status: 'pending', ignored: false },
      { id: 'none', name: 'folder-a/plain.png', verdict: 'no-logo', status: 'skipped', ignored: false },
    ],
    ...over,
  }
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('logo removal status', () => {
  it('reads a card snapshot and rejects a body that is not one', () => {
    const value = snapshot()
    expect(readLogoRemovalStatus({ ok: true, value })).toEqual(value)
    expect(readLogoRemovalStatus(null)).toBeUndefined()
    expect(readLogoRemovalStatus({ ok: true })).toBeUndefined()
    expect(readLogoRemovalStatus({ ok: true, value: { ...value, id: '' } })).toBeUndefined()
    expect(readLogoRemovalStatus({ ok: true, value: { ...value, phase: 'later' } })).toBeUndefined()
    expect(readLogoRemovalStatus({ ok: true, value: { ...value, outputDir: '' } })).toBeUndefined()
    expect(readLogoRemovalStatus({ ok: true, value: { ...value, processCount: '1' } })).toBeUndefined()
    expect(readLogoRemovalStatus({ ok: true, value: { ...value, items: 'nope' } })).toBeUndefined()
    expect(readLogoRemovalStatus({ ok: true, value: { ...value, items: [{ id: 1 }] } })).toBeUndefined()
    expect(readLogoRemovalStatus({ ok: true, value: { ...value, items: [{ ...value.items[0], verdict: 'maybe' }] } })).toBeUndefined()
    expect(readLogoRemovalStatus({ ok: true, value: { ...value, items: [{ ...value.items[0], error: 1 }] } })).toBeUndefined()
    const withError = readLogoRemovalStatus({ ok: true, value: { ...value, items: [{ ...value.items[0], error: 'gpu' }] } })
    expect(withError?.items[0]?.error).toBe('gpu')
  })

  it('keeps the last card when status is not a snapshot', async () => {
    const signal = new AbortController().signal
    const fetchImpl = vi.fn<typeof fetch>()
    fetchImpl.mockResolvedValueOnce(jsonResponse({ ok: true, value: snapshot() }))
    expect((await fetchLogoRemovalStatus(fetchImpl, 'batch-1', signal))?.id).toBe('batch-1')
    const statusUrl = calledUrl(fetchImpl.mock.calls[0]?.[0])
    expect(statusUrl).toContain('op=status')
    expect(statusUrl).toContain('batch=batch-1')
    fetchImpl.mockResolvedValueOnce(new Response(null, { status: 404 }))
    expect(await fetchLogoRemovalStatus(fetchImpl, 'batch-1', signal)).toBeUndefined()
    fetchImpl.mockRejectedValueOnce(new Error('closed'))
    expect(await fetchLogoRemovalStatus(fetchImpl, 'batch-1', signal)).toBeUndefined()
    fetchImpl.mockResolvedValueOnce(jsonResponse({ ok: true }))
    expect(await fetchLogoRemovalStatus(fetchImpl, 'batch-1', signal)).toBeUndefined()
  })
})

describe('logo result card', () => {
  function node(data: LogoRemovalPublication): Parameters<typeof LogoResultCard>[0]['node'] {
    return {
      key: 'logo-card', id: data.id, kind: 'logo-removal-result', target: 'chat', anchorSeq: 3,
      location: { kind: 'session' }, visibility: 'visible', data,
    }
  }

  function expectCompactCard(): void {
    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.queryByText(/框选|并发|估算|剩余|image2/iu)).toBeNull()
    expect(screen.queryByText(/folder-a\/|folder-b\/|甲\/|gpu/u)).toBeNull()
  }

  it('shows only simple progress while running, without claiming saved output', async () => {
    const running = snapshot({ completedCount: 1 })
    const readStatus = vi.fn(async () => running)
    const view = render(<LogoResultCard node={node(running)} readStatus={readStatus} t={t} />)
    await act(async () => { await readStatus.mock.results[0]?.value })
    expect(screen.getByRole('heading').textContent).toBe('正在去除 logo')
    expect(screen.getByText('已处理 1/3 张')).toBeTruthy()
    const progress = screen.getByRole('progressbar', { name: '批量去 logo' })
    expect(progress.getAttribute('aria-valuenow')).toBe('1')
    expect(progress.getAttribute('aria-valuemax')).toBe('3')
    expect(screen.queryByText(/未完成|无法确认|保存位置/u)).toBeNull()
    expect(view.container.textContent).toBe('正在去除 logo已处理 1/3 张')
    expectCompactCard()
    expect(readStatus).toHaveBeenCalledWith('batch-1', expect.any(AbortSignal))
  })

  it.each(['repaired', 'no-logo', 'mixed'] as const)('treats a completed %s batch as success', async (kind) => {
    const items: LogoRemovalPublication['items'] = [
      ...kind === 'no-logo' ? [] : [{ id: 'has', name: '甲/photo.png', verdict: 'has-logo' as const, status: 'done' as const, ignored: false }],
      ...kind === 'repaired' ? [] : [{ id: 'none', name: '甲/plain.png', verdict: 'no-logo' as const, status: 'skipped' as const, ignored: false }],
    ]
    const done = snapshot({ phase: 'done', completedCount: items.length, totalCount: items.length, remainingMinutes: 0, items })
    const readStatus = vi.fn(async () => done)
    render(<LogoResultCard node={node(done)} readStatus={readStatus} t={t} />)
    await act(async () => { await readStatus.mock.results[0]?.value })
    expect(screen.getByRole('heading').textContent).toBe('去 logo 完成')
    expect(screen.getByText(`已处理 ${String(items.length)}/${String(items.length)} 张`)).toBeTruthy()
    expect(screen.getByText('保存位置')).toBeTruthy()
    expect(screen.getByText('/store/batch-1')).toBeTruthy()
    const download = screen.getByRole('link', { name: '下载本批去 logo 成品压缩包' })
    expect(download.getAttribute('href')).toContain('op=zip')
    expect(download.className).toContain('downloadPrimary')
    expect(screen.queryByText(/未完成|无法确认/u)).toBeNull()
    expectCompactCard()
  })

  it.each([false, true])('reports incomplete counts and shows a path only with saved images: %s', async (saved) => {
    const done = snapshot({
      phase: 'done', completedCount: saved ? 1 : 0, totalCount: saved ? 3 : 2,
      items: [
        { id: 'has', name: '甲/photo.png', verdict: 'has-logo', status: 'failed', ignored: false, error: 'gpu' },
        { id: 'confirm', name: '甲/uncertain.png', verdict: 'needs-confirm', status: 'pending', ignored: false },
        { id: 'note', name: '甲/notes.txt', verdict: 'ignored', status: 'skipped', ignored: true },
        ...saved ? [{ id: 'done', name: '甲/done.png', verdict: 'has-logo' as const, status: 'done' as const, ignored: false }] : [],
      ],
    })
    const readStatus = vi.fn(async () => done)
    render(<LogoResultCard node={node(done)} readStatus={readStatus} t={t} />)
    await act(async () => { await readStatus.mock.results[0]?.value })
    expect(screen.getByRole('heading').textContent).toBe('处理结束，有图片未完成')
    expect(screen.queryByRole('heading', { name: '去 logo 完成' })).toBeNull()
    expect(screen.getByText('2 张未完成，原图已保留')).toBeTruthy()
    expect(screen.getByText('1 张无法确认 logo，未修改')).toBeTruthy()
    expect(screen.queryByText('保存位置') !== null).toBe(saved)
    expectCompactCard()
  })

  it('copies the export directory from the saved card', async () => {
    const writeText = vi.fn(async () => {})
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    onTestFinished(() => {
      if (original === undefined) Reflect.deleteProperty(navigator, 'clipboard')
      else Object.defineProperty(navigator, 'clipboard', original)
    })
    const done = snapshot({
      phase: 'done', completedCount: 1, totalCount: 1, remainingMinutes: 0,
      items: [{ id: 'done', name: '甲/done.png', verdict: 'has-logo', status: 'done', ignored: false }],
    })
    const readStatus = vi.fn(async () => done)
    render(<LogoResultCard node={node(done)} readStatus={readStatus} t={t} />)
    await act(async () => { await readStatus.mock.results[0]?.value })
    fireEvent.click(screen.getByText('复制路径'))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(writeText).toHaveBeenCalledWith('/store/batch-1')
    expect(screen.getByText('已复制')).toBeTruthy()
  })

  it.each(['rejected', 'undefined'] as const)('continues polling after one %s read and clears the reconnect notice on recovery', async (failure) => {
    vi.useFakeTimers()
    const initial = snapshot()
    const later = snapshot({ completedCount: 1 })
    const done = snapshot({ phase: 'done', completedCount: 3 })
    const readStatus = vi.fn<Parameters<typeof LogoResultCard>[0]['readStatus']>()
      .mockResolvedValueOnce(later)
    if (failure === 'rejected') readStatus.mockRejectedValueOnce(new Error('offline'))
    else readStatus.mockResolvedValueOnce(undefined)
    readStatus.mockResolvedValueOnce(done)
    const view = render(<LogoResultCard node={node(initial)} readStatus={readStatus} t={t} />)
    try {
      await act(async () => { await readStatus.mock.results[0]?.value })
      expect(screen.getByText('已处理 1/3 张')).toBeTruthy()
      expect(screen.queryByRole('status')).toBeNull()
      await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
      expect(readStatus).toHaveBeenCalledTimes(2)
      expect(screen.getByText('已处理 1/3 张')).toBeTruthy()
      expect(screen.getByRole('status').textContent).toBe('进度暂时无法更新，正在重新连接')
      await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
      expect(readStatus).toHaveBeenCalledTimes(3)
      expect(screen.getByText('已处理 3/3 张')).toBeTruthy()
      expect(screen.queryByRole('status')).toBeNull()
      await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
      expect(readStatus).toHaveBeenCalledTimes(3)
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it('cancels a scheduled poll on unmount', async () => {
    vi.useFakeTimers()
    const initial = snapshot()
    const readStatus = vi.fn<Parameters<typeof LogoResultCard>[0]['readStatus']>(async () => initial)
    const view = render(<LogoResultCard node={node(initial)} readStatus={readStatus} t={t} />)
    try {
      await act(async () => { await readStatus.mock.results[0]?.value })
      const signal = readStatus.mock.calls[0]?.[1]
      expect(signal?.aborted).toBe(false)
      expect(vi.getTimerCount()).toBe(1)
      view.unmount()
      expect(signal?.aborted).toBe(true)
      expect(vi.getTimerCount()).toBe(0)
      await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
      expect(readStatus).toHaveBeenCalledOnce()
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it.each(['resolve', 'reject'] as const)('ignores an in-flight read that %ss after unmount', async (settlement) => {
    vi.useFakeTimers()
    const pending = Promise.withResolvers<LogoRemovalPublication | undefined>()
    const readStatus = vi.fn<Parameters<typeof LogoResultCard>[0]['readStatus']>(() => pending.promise)
    const view = render(<LogoResultCard node={node(snapshot())} readStatus={readStatus} t={t} />)
    try {
      const signal = readStatus.mock.calls[0]?.[1]
      expect(signal?.aborted).toBe(false)
      view.unmount()
      expect(signal?.aborted).toBe(true)
      await act(async () => {
        if (settlement === 'resolve') pending.resolve(snapshot({ completedCount: 2 }))
        else pending.reject(new Error('closed'))
        await pending.promise.catch(() => undefined)
      })
      expect(vi.getTimerCount()).toBe(0)
      await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
      expect(readStatus).toHaveBeenCalledOnce()
      expect(view.container.textContent).toBe('')
    } finally {
      view.unmount()
      pending.resolve(undefined)
      await act(async () => { await pending.promise.catch(() => undefined) })
      vi.useRealTimers()
    }
  })
})

describe('logo result replay', () => {
  it('builds one card from the auto-submit event without a model message', () => {
    const data = snapshot({ phase: 'done' })
    const view: ConversationViewDefinition<ConversationViewNode, readonly ConversationViewNode[]> = {
      target: 'chat', create: () => {
        let current: readonly ConversationViewNode[] = []
        return {
          empty: current,
          replace: ({ nodes }) => { current = nodes; return current },
          apply: ({ upserts }) => {
            const nodes = new Map(current.map(node => [node.key, node]))
            for (const node of upserts) nodes.set(node.key, node)
            current = [...nodes.values()]
            return current
          },
        }
      },
    }
    const assembler = new ConversationNodeAssembler(
      { entries: () => [logoResultDefinition], fallbackEntry: () => undefined }, { entries: () => [view] },
    )
    assembler.activateTarget('chat')
    const event: SessionEvent<'productPipeline/logo-removal'> = {
      type: 'productPipeline/logo-removal', seq: SessionSeq(4), time: 4, data,
    }
    assembler.replaceWindow([{ type: 'event', event }], false)
    assembler.flush()
    expect(assembler.snapshot('chat')).toMatchObject([{
      kind: 'logo-removal-result', id: data.id, anchorSeq: 4, groupTree: 'turn', data,
    }])
  })
})

describe('logo removal registration', () => {
  it('registers the result card and no composer chip', async () => {
    const ctx = new Context()
    onTestFinished(async () => { await ctx.fiber.dispose() })
    await ctx.plugin(SlotRegistry).await()
    const registered: string[] = []
    ctx.provide('uiConversation', { events: { register: (definition: { kind: string }) => {
      registered.push(definition.kind)
      return () => undefined
    } } })
    ctx.slots.register({
      name: 'root',
      children: {
        'conversation.input.left': { kind: 'list', scope: 'session' },
        'conversation.chat.node': { kind: 'keyed', scope: 'session' },
      },
    } as never, (() => null) as never)
    startLogoRemoval(ctx)
    expect(registered).toEqual(['logo-removal-result'])
    expect(ctx.slots.entries('conversation.input.left')).toHaveLength(0)
    expect(ctx.slots.entries('conversation.chat.node').some(entry => entry.options.key === 'logo-removal-result')).toBe(true)
  })
})
