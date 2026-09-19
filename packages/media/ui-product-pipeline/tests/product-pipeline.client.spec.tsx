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

const BRAND = { id: 'shomarne', zh: '型麦', en: 'SHOMARNE', order: 0 }
const CAP = { id: 'cap', zh: '棒球帽', en: 'Baseball cap', order: 0 }
const SCARF = { id: 'scarf', zh: '围巾', en: 'Scarf', order: 1 }
const EVERY_RANGE = ['main-sku', 'images', 'all'] as const

const TEMPLATES = [
  { workflowId: 'hat-closeup-v1', name: { zh: '商品近景', en: 'Close-up' }, description: { zh: '浅灰棚景', en: 'Grey studio' }, brand: BRAND, category: CAP, supportedRanges: EVERY_RANGE, preview: 'data:image/jpeg;base64,AA==', paidCount: 7, informationCount: 3 },
  { workflowId: 'hat-lookbook-v1', name: { zh: '极简品牌画册', en: 'Lookbook' }, description: { zh: '米白柔光', en: 'Ivory studio' }, brand: BRAND, category: CAP, supportedRanges: EVERY_RANGE, preview: 'data:image/jpeg;base64,AA==', paidCount: 7, informationCount: 3 },
  { workflowId: 'scarf-original-v1', name: { zh: '围巾·原模特', en: 'Scarf · Original model' }, description: { zh: '保留参考模特', en: 'Preserve the reference model' }, brand: BRAND, category: SCARF, supportedRanges: ['images'] as const, preview: 'data:image/jpeg;base64,AA==', paidCount: 12, informationCount: 1 },
  { workflowId: 'scarf-new-model-v1', name: { zh: '围巾·新模特', en: 'Scarf · New model' }, description: { zh: '生成新模特', en: 'Generate a new model' }, brand: BRAND, category: SCARF, supportedRanges: ['images'] as const, preview: 'data:image/jpeg;base64,AA==', paidCount: 12, informationCount: 1 },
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
        listTemplates: vi.fn(async () => TEMPLATES),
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
  it('selects images and a preview template without submitting or omitting its id', async () => {
    const setDraft = vi.fn()
    const submit = vi.fn()
    renderChip({ focusedId: 'product-pipeline', inputActions: { ...INPUT_ACTIONS, setDraft, submit } })
    openPicker()
    fireEvent.click(screen.getByRole('menuitem', { name: /^123/ }))
    fireEvent.click(screen.getByRole('button', { name: '选择生成范围' }))
    await waitFor(() => { expect(screen.getByRole('menuitem', { name: '仅 images' }).getAttribute('aria-disabled')).not.toBe('true') })
    fireEvent.click(screen.getByRole('menuitem', { name: '仅 images' }))
    expect(await screen.findByAltText('极简品牌画册')).toBeTruthy()
    fireEvent.click(screen.getByRole('menuitem', { name: /极简品牌画册/ }))
    expect(setDraft).toHaveBeenLastCalledWith('请制作商品套图：123\n生成范围：仅 images（range=images）\n详情模板：极简品牌画册（workflowId=hat-lookbook-v1）')
    expect(submit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '选择生成范围' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '主图＋SKU' }))
    expect(setDraft).toHaveBeenLastCalledWith('请制作商品套图：123\n生成范围：主图＋SKU（range=main-sku）')
  })

  it('groups the templates into brand and category shelves', async () => {
    renderChip({ focusedId: 'product-pipeline' })

    fireEvent.click(screen.getByRole('button', { name: '选择详情模板' }))

    expect(await screen.findByText('模板——型麦棒球帽')).toBeTruthy()
    expect(screen.getByText('模板——型麦围巾')).toBeTruthy()
  })

  it('carries the range of a template that only serves detail pages', async () => {
    const setDraft = vi.fn()
    renderChip({ focusedId: 'product-pipeline', inputActions: { ...INPUT_ACTIONS, setDraft } })
    openPicker()
    fireEvent.click(screen.getByRole('menuitem', { name: /^123/ }))
    fireEvent.click(screen.getByRole('button', { name: '选择详情模板' }))

    fireEvent.click(await screen.findByRole('menuitem', { name: /围巾·原模特/ }))

    expect(setDraft).toHaveBeenLastCalledWith(
      '请制作商品套图：123\n生成范围：仅 images（range=images）\n详情模板：围巾·原模特（workflowId=scarf-original-v1）',
    )
    fireEvent.click(screen.getByRole('button', { name: '选择生成范围' }))
    expect(screen.getByRole('menuitem', { name: '主图＋SKU（该模板不提供）' })).toHaveProperty('disabled', true)
  })

  it('selects the new-model scarf independently and keeps both unsupported ranges disabled', async () => {
    const setDraft = vi.fn()
    const submit = vi.fn()
    renderChip({ focusedId: 'product-pipeline', inputActions: { ...INPUT_ACTIONS, setDraft, submit } })
    openPicker()
    fireEvent.click(screen.getByRole('menuitem', { name: /^123/ }))
    fireEvent.click(screen.getByRole('button', { name: '选择详情模板' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /围巾·新模特/ }))
    expect(setDraft).toHaveBeenLastCalledWith('请制作商品套图：123\n生成范围：仅 images（range=images）\n详情模板：围巾·新模特（workflowId=scarf-new-model-v1）')
    expect(submit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '选择生成范围' }))
    expect(screen.getByRole('menuitem', { name: '主图＋SKU（该模板不提供）' })).toHaveProperty('disabled', true)
    expect(screen.getByRole('menuitem', { name: '整套（该模板不提供）' })).toHaveProperty('disabled', true)
  })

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

    expect(setDraft).toHaveBeenCalledWith('请制作商品套图：123\n生成范围：主图＋SKU（range=main-sku）')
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
  it('persists the selected product and generation choices', () => {
    const store = createProductPipelineStore()
    expect(store.spec.persist).toBe('dsh.product-pipeline.mode')
    const instance = store.create('untouched-session')
    expect(instance.getSnapshot()).toEqual({ selectedPath: null, range: 'main-sku', workflowId: null })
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
