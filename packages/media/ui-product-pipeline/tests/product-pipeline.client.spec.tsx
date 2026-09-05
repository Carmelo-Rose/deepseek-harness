// @vitest-environment jsdom
import { useState, useSyncExternalStore } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@deepseek-ai/dsh-product-pipeline/remote', () => ({ default: {} }))

import { ProductPipelineChip, type ProductPipelineChipProps } from '../src/client/ProductPipelineChip.tsx'
import { apply, inject } from '../src/client/index.ts'
import { zh } from '../src/client/locales.ts'
import { productSetUserMessage } from '../src/client/prompt.ts'
import { createProductPipelineStore } from '../src/client/store.ts'

/** Locale mock resolving the zh dictionary, with parameter interpolation. */
const t = (key: keyof typeof zh, params: Record<string, unknown> = {}): string => {
  let text = zh[key]
  for (const [name, value] of Object.entries(params)) {
    text = text.replace(`{${name}}`, String(value))
  }
  return text
}

const TOOLS = [{ id: 'product-pipeline', label: '商品套图' }] as const

let benchSeq = 0

const CANDIDATES = [
  { relativePath: '123', hasPublishedOutput: false },
  { relativePath: 'brand/456', hasPublishedOutput: true },
]

const INPUT_ACTIONS = {
  setDraft: vi.fn(),
  submit: vi.fn(),
  addImages: () => false,
  removeImage: () => undefined,
  pruneImages: () => undefined,
}

/**
 * Render the chip with the tool row's own focus behaviour: the owner holds
 * the focus, and the chip asks for it.
 */
function renderChip(over: Record<string, unknown> = {}) {
  // Each bench takes its own persistence scope: the store is persisted, so a
  // selection made here would otherwise reach the next test.
  const { scope = `bench-${benchSeq += 1}`, focusedId: initialFocus = null, roster = TOOLS, ...props } = over
  const store = createProductPipelineStore().create(String(scope))
  const setFocus = vi.fn<(id: string | null) => void>()
  function Harness() {
    const [focusedId, setFocusedId] = useState<string | null>(initialFocus as string | null)
    return (
      <ProductPipelineChip {...{
        useStore: <T,>(selector: (value: ReturnType<typeof store.getSnapshot>) => T): T =>
          useSyncExternalStore(fn => store.subscribe(fn), () => selector(store.getSnapshot())),
        actions: store.actions,
        inputActions: INPUT_ACTIONS,
        useToolFocus: (select: (id: string | null) => string | null): string | null => select(focusedId),
        useToolRoster: (select: (list: readonly { id: string; label: string }[]) => unknown): unknown =>
          select(roster as readonly { id: string; label: string }[]),
        focusedId,
        listCandidates: vi.fn(async () => CANDIDATES),
        getCachedCandidates: () => CANDIDATES,
        setFocus: (id: string | null) => {
          setFocus(id)
          setFocusedId(id)
        },
        t,
        ...props,
      } as unknown as ProductPipelineChipProps} />
    )
  }
  const view = render(<Harness />)
  return { view, store, setFocus }
}

/** Open the focused chip's product-code picker. */
function openPicker(): void {
  fireEvent.click(screen.getByRole('button', { name: '选择待生成货号' }))
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('productSetUserMessage', () => {
  it('builds the stable chip prompt', () => {
    expect(productSetUserMessage('123')).toBe('请制作商品套图：123')
  })
})

describe('ProductPipelineChip', () => {
  it('asks for the composer tool focus, then exposes the picker segment', () => {
    const { setFocus } = renderChip()

    fireEvent.click(screen.getByRole('button', { name: '打开商品套图' }))

    expect(setFocus).toHaveBeenCalledWith('product-pipeline')
    expect(screen.getByRole('button', { name: '选择待生成货号' })).toBeTruthy()
  })

  it('releases the focus from the exit control', () => {
    const { setFocus } = renderChip({ focusedId: 'product-pipeline' })

    fireEvent.click(screen.getByRole('button', { name: '退出商品套图' }))

    expect(setFocus).toHaveBeenCalledWith(null)
    expect(screen.getByRole('button', { name: '打开商品套图' })).toBeTruthy()
  })

  it('switches straight to another tool from the back control', () => {
    const { setFocus } = renderChip({
      focusedId: 'product-pipeline',
      roster: [...TOOLS, { id: 'image2', label: '生成图片' }],
    })

    fireEvent.click(screen.getByRole('button', { name: '切换到其他工具' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '生成图片' }))

    expect(setFocus).toHaveBeenCalledWith('image2')
  })

  it('filters the candidate rows from the picker search field', () => {
    renderChip({ focusedId: 'product-pipeline' })
    openPicker()

    fireEvent.change(screen.getByRole('searchbox', { name: '筛选货号' }), { target: { value: 'brand' } })

    expect(screen.queryByRole('menuitem', { name: /^123/ })).toBeNull()
    expect(screen.getByRole('menuitem', { name: /brand\/456/ })).toBeTruthy()
  })

  it('fills the composer draft and keeps the code on the chip, without submitting', () => {
    const setDraft = vi.fn()
    const submit = vi.fn()
    const { store } = renderChip({
      focusedId: 'product-pipeline',
      inputActions: { ...INPUT_ACTIONS, setDraft, submit },
    })
    openPicker()

    fireEvent.click(screen.getByRole('menuitem', { name: /^123/ }))

    expect(setDraft).toHaveBeenCalledWith('请制作商品套图：123')
    expect(submit).not.toHaveBeenCalled()
    expect(store.getSnapshot().selectedPath).toBe('123')
    expect(screen.getByRole('button', { name: '选择待生成货号' }).textContent).toContain('123')
  })

  it('shows a cached listing immediately without refetching', () => {
    const listCandidates = vi.fn(async () => {
      throw new Error('should not fetch when cache hits')
    })
    renderChip({
      focusedId: 'product-pipeline',
      listCandidates,
      getCachedCandidates: () => [{ relativePath: 'cached-sku', hasPublishedOutput: false }],
    })
    openPicker()

    expect(screen.getByRole('menuitem', { name: /cached-sku/ })).toBeTruthy()
    expect(listCandidates).not.toHaveBeenCalled()
  })

  it('refetches when the refresh control is used', async () => {
    const listCandidates = vi.fn(async (force?: boolean) =>
      force === true
        ? [{ relativePath: 'fresh-sku', hasPublishedOutput: true }]
        : [{ relativePath: 'stale-sku', hasPublishedOutput: false }])
    renderChip({
      focusedId: 'product-pipeline',
      listCandidates,
      getCachedCandidates: () => [{ relativePath: 'stale-sku', hasPublishedOutput: false }],
    })
    openPicker()

    fireEvent.click(screen.getByRole('button', { name: '刷新列表' }))

    await waitFor(() => { expect(screen.getByRole('menuitem', { name: /fresh-sku/ })).toBeTruthy() })
    expect(listCandidates).toHaveBeenCalledWith(true)
  })

  it('fetches on first open and surfaces listCandidates failures in the menu', async () => {
    renderChip({
      focusedId: 'product-pipeline',
      getCachedCandidates: () => null,
      listCandidates: vi.fn(async () => {
        throw new Error('product-pipeline: sourceRoot is not configured')
      }),
    })
    openPicker()

    await waitFor(() => {
      expect(screen.getByRole('menuitem', { name: /sourceRoot is not configured/ })).toBeTruthy()
    })
  })

  it('reports an empty drive and a query that matched nothing', async () => {
    renderChip({
      focusedId: 'product-pipeline',
      getCachedCandidates: () => null,
      listCandidates: vi.fn(async () => []),
    })
    openPicker()

    await waitFor(() => { expect(screen.getByRole('menuitem', { name: zh['picker.empty'] })).toBeTruthy() })

    cleanup()
    renderChip({ focusedId: 'product-pipeline' })
    openPicker()
    fireEvent.change(screen.getByRole('searchbox', { name: '筛选货号' }), { target: { value: 'zzz' } })

    expect(screen.getByRole('menuitem', { name: '没有匹配「zzz」的货号。' })).toBeTruthy()
  })
})

describe('product-pipeline store', () => {
  it('persists only the selected product code', () => {
    const store = createProductPipelineStore()
    expect(store.spec.persist).toBe('dsh.product-pipeline.mode')
    const instance = store.create('untouched-session')
    expect(instance.getSnapshot()).toEqual({ selectedPath: null })
  })
})

describe('product-pipeline client entry', () => {
  it('declares the expected inject list', () => {
    expect(inject).toEqual(['slots', 'remote', 'sessions', 'locale', 'conversation'])
  })

  it('waits for the Remote mount before registering the composer tool chip', async () => {
    const registers: { name: string; id?: string }[] = []
    let resolveMount!: () => void
    const mount = new Promise<void>((resolve) => { resolveMount = resolve })
    const ctx = {
      remote: { $mount: vi.fn(() => mount) },
      get: vi.fn(),
      effect: vi.fn(),
      locale: { register: vi.fn(), bind: () => t },
      slots: {
        inject: (_name: string, factory: () => unknown) => {
          factory()
          return () => undefined
        },
        register: (spec: { name: string; id?: string }, _component: unknown) => {
          registers.push({
            name: spec.name,
            ...(spec.id === undefined ? {} : { id: spec.id }),
          })
          return () => undefined
        },
      },
      conversation: {
        toolFocus: { set: vi.fn() },
        composerToolRoster: () => ({ getSnapshot: () => [], subscribe: () => () => undefined }),
      },
      sessions: {},
    }
    const loading = apply(ctx as never)
    expect(ctx.remote.$mount).toHaveBeenCalled()
    expect(registers).toEqual([])

    resolveMount()
    await loading
    expect(registers).toEqual([
      { name: 'conversation.input.left', id: 'product-pipeline' },
    ])
  })

  it('caches listCandidates Remote results across calls and routes focus requests', async () => {
    let injected: {
      listCandidates?: (force?: boolean) => Promise<readonly { relativePath: string; hasPublishedOutput: boolean }[]>
      getCachedCandidates?: () => readonly { relativePath: string; hasPublishedOutput: boolean }[] | null
      setFocus?: (id: string | null) => void
    } | undefined
    const remoteList = vi.fn(async () => ({
      ok: true as const,
      value: {
        ok: true as const,
        value: { candidates: [{ relativePath: 'sku-1', hasPublishedOutput: false }] },
      },
    }))
    const setToolFocus = vi.fn()
    const ctx = {
      remote: { $mount: vi.fn() },
      get: vi.fn(() => ({ listCandidates: remoteList })),
      effect: vi.fn(),
      locale: { register: vi.fn(), bind: () => t },
      slots: {
        inject: (_name: string, factory: () => unknown) => {
          factory()
          return () => undefined
        },
        register: (spec: {
          name: string
          inject?: (sessionId: string) => typeof injected
        }, _component: unknown) => {
          if (spec.name === 'conversation.input.left') {
            injected = spec.inject?.('session-1')
          }
          return () => undefined
        },
      },
      conversation: {
        toolFocus: {
          set: setToolFocus,
          storeFor: () => ({ getSnapshot: () => null, subscribe: () => () => undefined }),
        },
        composerToolRoster: () => ({ getSnapshot: () => [], subscribe: () => () => undefined }),
      },
      sessions: {},
    }
    await apply(ctx as never)
    await expect(injected?.listCandidates?.()).resolves.toEqual([
      { relativePath: 'sku-1', hasPublishedOutput: false },
    ])
    await expect(injected?.listCandidates?.()).resolves.toEqual([
      { relativePath: 'sku-1', hasPublishedOutput: false },
    ])
    expect(remoteList).toHaveBeenCalledOnce()
    expect(injected?.getCachedCandidates?.()).toEqual([
      { relativePath: 'sku-1', hasPublishedOutput: false },
    ])
    expect(ctx.get).toHaveBeenCalledWith('remote.productPipeline')

    injected?.setFocus?.('product-pipeline')
    expect(setToolFocus).toHaveBeenCalledWith('session-1', 'product-pipeline')
  })
})
