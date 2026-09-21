// @vitest-environment jsdom
import { useMemo, useState, useSyncExternalStore } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@deepseek-ai/dsh-product-pipeline/remote', () => ({ default: {} }))

import type {
  ProductPipelineCandidate, ProductPipelineRange, ProductPipelineResolveCategoryValue,
  ProductTemplateChoice,
} from '@deepseek-ai/dsh-product-pipeline/types'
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

const CANDIDATES: readonly ProductPipelineCandidate[] = [
  { relativePath: '123', hasPublishedOutput: false },
  { relativePath: 'brand/456', hasPublishedOutput: true },
]

const BRAND = { id: 'shomarne', zh: '型麦', en: 'SHOMARNE', order: 0 }
const CAP = { id: 'cap', zh: '棒球帽', en: 'Baseball cap', order: 0 }
const SCARF = { id: 'scarf', zh: '围巾', en: 'Scarf', order: 1 }
const EVERY_RANGE = ['main-sku', 'images', 'all'] as const

const TEMPLATES: readonly ProductTemplateChoice[] = [
  { workflowId: 'hat-closeup-v1', name: { zh: '商品近景', en: 'Close-up' }, description: { zh: '浅灰棚景', en: 'Grey studio' }, brand: BRAND, category: CAP, supportedRanges: EVERY_RANGE, preview: 'data:image/jpeg;base64,AA==', paidCount: 7, informationCount: 3 },
  { workflowId: 'hat-lookbook-v1', name: { zh: '极简品牌画册', en: 'Lookbook' }, description: { zh: '米白柔光', en: 'Ivory studio' }, brand: BRAND, category: CAP, supportedRanges: EVERY_RANGE, preview: 'data:image/jpeg;base64,AA==', paidCount: 7, informationCount: 3 },
  { workflowId: 'scarf-original-v1', name: { zh: '围巾·原模特', en: 'Scarf · Original model' }, description: { zh: '保留参考模特', en: 'Preserve the reference model' }, brand: BRAND, category: SCARF, supportedRanges: ['images'] as const, preview: 'data:image/jpeg;base64,AA==', paidCount: 12, informationCount: 1 },
  { workflowId: 'scarf-new-model-v1', name: { zh: '围巾·新模特', en: 'Scarf · New model' }, description: { zh: '生成新模特', en: 'Generate a new model' }, brand: BRAND, category: SCARF, supportedRanges: ['images'] as const, preview: 'data:image/jpeg;base64,AA==', paidCount: 12, informationCount: 1 },
  { workflowId: 'scarf-sweet-model-v1', name: { zh: '围巾·甜美同模特（实验）', en: 'Scarf · Sweet consistent model (experimental)' }, description: { zh: '首张定人，后续沿用人物', en: 'Reuse the cover model' }, brand: BRAND, category: SCARF, supportedRanges: ['images'] as const, preview: 'data:image/jpeg;base64,AA==', paidCount: 12, informationCount: 1 },
]

/** Everything one bench may override; the rest comes from the fixtures above. */
interface ChipOverrides {
  scope?: string
  focusedId?: string | null
  roster?: readonly { id: string; label: string }[]
  draft?: string
  /** Confirmed selection to start from, as a previous session would have left it. */
  seed?: { relativePath?: string; range?: ProductPipelineRange; workflowId?: string | null }
  listCandidates?: (force?: boolean) => Promise<readonly ProductPipelineCandidate[]>
  listTemplates?: () => Promise<readonly ProductTemplateChoice[]>
  getCachedCandidates?: () => readonly ProductPipelineCandidate[] | null
  resolveCategory?: (relativePath: string) => Promise<ProductPipelineResolveCategoryValue>
}

/** The verdict a bench uses when it does not care about the category. */
const NO_CATEGORY = async (relativePath: string): Promise<ProductPipelineResolveCategoryValue> => ({
  relativePath,
  confidence: 0,
  source: 'unavailable',
  reason: 'no classifier in this bench',
})

/** A verdict naming one taxonomy id, as a classified folder returns it. */
function categoryIs(id: string, confidence = 0.93) {
  return async (relativePath: string): Promise<ProductPipelineResolveCategoryValue> => ({
    relativePath, category: id, confidence, source: 'vision',
  })
}

/**
 * Render the chip with the composer's own wiring: the tool row owns the focus,
 * `useInput` reads a draft the harness can also type into, and the two listing
 * calls are spies so a test can assert what was fetched.
 */
function renderChip(over: ChipOverrides = {}) {
  // Each bench takes its own persistence scope: the store is persisted, so a
  // selection made here would otherwise reach the next test.
  const {
    scope = `bench-${benchSeq += 1}`,
    focusedId: initialFocus = null,
    roster = TOOLS,
    draft: initialDraft = '',
    seed,
    listCandidates = vi.fn(async () => CANDIDATES),
    listTemplates = vi.fn(async () => TEMPLATES),
    getCachedCandidates = () => CANDIDATES,
    resolveCategory = vi.fn(NO_CATEGORY),
  } = over
  const store = createProductPipelineStore().create(scope)
  if (seed?.relativePath !== undefined) store.actions.select(seed.relativePath)
  if (seed?.range !== undefined) store.actions.setRange(seed.range)
  if (seed?.workflowId !== undefined) store.actions.setTemplate(seed.workflowId)
  const setFocus = vi.fn<(id: string | null) => void>()
  const setDraft = vi.fn<(text: string) => void>()
  const submit = vi.fn<() => void>()
  // Typing into the composer the way the real input machine reports it, so a
  // programmatic fill comes back out of `useInput` exactly as the panel reads it.
  const composer: { type: (text: string) => void } = { type: () => undefined }

  function Harness() {
    const [focusedId, setFocusedId] = useState<string | null>(initialFocus)
    const [draft, setDraftText] = useState(initialDraft)
    composer.type = setDraftText
    const inputActions = useMemo(() => ({
      setDraft: (text: string) => { setDraft(text); setDraftText(text) },
      submit,
      addImages: () => false,
      removeImage: () => undefined,
      pruneImages: () => undefined,
    }), [])
    return (
      <ProductPipelineChip {...{
        useStore: <T,>(selector: (value: ReturnType<typeof store.getSnapshot>) => T): T =>
          useSyncExternalStore(fn => store.subscribe(fn), () => selector(store.getSnapshot())),
        actions: store.actions,
        inputActions,
        useInput: <T,>(select: (state: { draft: string }) => T): T => select({ draft }),
        useToolFocus: (select: (id: string | null) => string | null): string | null => select(focusedId),
        useToolRoster: (select: (list: readonly { id: string; label: string }[]) => unknown): unknown =>
          select(roster as readonly { id: string; label: string }[]),
        listCandidates,
        listTemplates,
        getCachedCandidates,
        resolveCategory,
        setFocus: (id: string | null) => {
          setFocus(id)
          setFocusedId(id)
        },
        t,
      } as unknown as ProductPipelineChipProps} />
    )
  }
  const view = render(<Harness />)
  return { view, store, setFocus, setDraft, submit, composer, listCandidates, listTemplates, resolveCategory }
}

/** Open the panel from the idle chip's entry. */
function openPanel(): void {
  fireEvent.click(screen.getByRole('button', { name: '打开商品套图设置' }))
}

/** The panel, as the dialog it declares itself to be. */
function panel(): HTMLElement {
  return screen.getByRole('dialog', { name: '商品套图设置' })
}

/** The one primary action of the panel. */
function fill(): HTMLElement {
  return screen.getByRole('button', { name: '填入输入框' })
}

/** The radio whose accessible name starts with `prefix`; labels append status and hints. */
function radio(prefix: string): HTMLElement {
  return screen.getByRole('radio', { name: new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) })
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
  it('opens the panel straight from the entry, writing nothing yet', () => {
    const { setFocus, setDraft, submit } = renderChip()
    expect(screen.queryByRole('dialog', { name: '商品套图设置' })).toBeNull()

    openPanel()

    expect(setFocus).toHaveBeenCalledWith('product-pipeline')
    expect(panel()).toBeTruthy()
    expect(radio('123')).toBeTruthy()
    expect(screen.getByText('请选择货号')).toBeTruthy()
    expect(fill()).toHaveProperty('disabled', true)
    expect(setDraft).not.toHaveBeenCalled()
    expect(submit).not.toHaveBeenCalled()
  })

  it('takes the keyboard into the panel and gives it back to the entry on Escape', () => {
    renderChip()

    openPanel()
    expect(document.activeElement).toBe(panel())

    fireEvent.keyDown(window, { key: 'Escape' })

    expect(screen.queryByRole('dialog', { name: '商品套图设置' })).toBeNull()
    expect(document.activeElement?.getAttribute('aria-label')).toBe('编辑商品套图设置')
  })

  it('closes from its own control and stays in the mode', () => {
    renderChip()

    openPanel()
    fireEvent.click(screen.getByRole('button', { name: '关闭设置面板' }))

    expect(screen.queryByRole('dialog', { name: '商品套图设置' })).toBeNull()
    expect(screen.getByRole('button', { name: '编辑商品套图设置' })).toBeTruthy()
  })

  it('dismisses on an outside press and drops the pending edits', () => {
    const { store } = renderChip()

    openPanel()
    fireEvent.click(radio('brand/456'))
    act(() => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })) })

    expect(screen.queryByRole('dialog', { name: '商品套图设置' })).toBeNull()
    expect(store.getSnapshot().selectedPath).toBeNull()
  })

  it('filters the product-code list from the panel search field', () => {
    renderChip()
    openPanel()

    fireEvent.change(screen.getByRole('searchbox', { name: '筛选货号' }), { target: { value: 'brand' } })

    expect(screen.queryByRole('radio', { name: /^123/ })).toBeNull()
    expect(radio('brand/456')).toBeTruthy()
  })

  it('paints the cached listing without waiting for the fetch', () => {
    const listCandidates = vi.fn(() => new Promise<readonly ProductPipelineCandidate[]>(() => undefined))
    renderChip({ listCandidates })

    openPanel()

    expect(radio('123')).toBeTruthy()
    expect(radio('brand/456')).toBeTruthy()
  })

  it('refetches the product-code list from the panel refresh control', async () => {
    const listCandidates = vi.fn(async (force?: boolean) =>
      force === true ? [{ relativePath: 'fresh-sku', hasPublishedOutput: true }] : CANDIDATES)
    renderChip({ listCandidates })
    openPanel()
    await waitFor(() => { expect(screen.getByRole('button', { name: '刷新货号列表' })).toHaveProperty('disabled', false) })

    fireEvent.click(screen.getByRole('button', { name: '刷新货号列表' }))

    await waitFor(() => { expect(radio('fresh-sku')).toBeTruthy() })
    expect(listCandidates).toHaveBeenCalledWith(true)
  })

  it('retries a failed product-code listing from inside the panel', async () => {
    const listCandidates = vi.fn()
      .mockRejectedValueOnce(new Error('sourceRoot is not configured'))
      .mockResolvedValue([{ relativePath: 'fresh-sku', hasPublishedOutput: true }])
    renderChip({ getCachedCandidates: () => null, listCandidates })
    openPanel()

    expect(await screen.findByText('加载货号列表失败：sourceRoot is not configured')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))

    expect(await screen.findByRole('radio', { name: /^fresh-sku/ })).toBeTruthy()
  })

  it('reports an empty drive and a query that matched nothing', async () => {
    renderChip({ getCachedCandidates: () => null, listCandidates: vi.fn(async () => []) })
    openPanel()

    expect(await screen.findByText(zh['picker.empty'])).toBeTruthy()

    cleanup()
    renderChip()
    openPanel()
    fireEvent.change(screen.getByRole('searchbox', { name: '筛选货号' }), { target: { value: 'zzz' } })

    expect(screen.getByText('没有匹配「zzz」的货号。')).toBeTruthy()
  })

  it('writes the confirmed selection into the draft and never sends it', async () => {
    const { setDraft, submit, store } = renderChip()
    openPanel()

    fireEvent.click(radio('123'))
    fireEvent.click(radio('详情图'))
    fireEvent.click(await screen.findByRole('radio', { name: /^极简品牌画册/ }))
    fireEvent.click(fill())

    expect(setDraft).toHaveBeenCalledWith(
      '请制作商品套图：123\n生成范围：详情图（range=images）\n详情模板：极简品牌画册（workflowId=hat-lookbook-v1）',
    )
    expect(submit).not.toHaveBeenCalled()
    expect(store.getSnapshot()).toMatchObject({
      selectedPath: '123', range: 'images', workflowId: 'hat-lookbook-v1',
    })
    // The panel is done; the chip now carries the confirmed summary.
    expect(screen.queryByRole('dialog', { name: '商品套图设置' })).toBeNull()
    expect(screen.getByRole('button', { name: '当前选择：123 · 详情图' })).toBeTruthy()
  })

  it('keeps 主图＋SKU template-free and never asks for the catalog', () => {
    const { setDraft, listTemplates } = renderChip()
    openPanel()

    fireEvent.click(radio('123'))
    expect(screen.queryByRole('radio', { name: /^极简品牌画册/ })).toBeNull()
    // The section holds its place with a guide rather than unmounting.
    expect(screen.getByText('无需选择模板')).toBeTruthy()
    fireEvent.click(fill())

    expect(setDraft).toHaveBeenCalledWith('请制作商品套图：123\n生成范围：主图＋SKU（range=main-sku）')
    expect(listTemplates).not.toHaveBeenCalled()
  })

  it('picks a template without moving the range', async () => {
    const { setDraft } = renderChip()
    openPanel()

    fireEvent.click(radio('123'))
    fireEvent.click(radio('整套'))
    fireEvent.click(await screen.findByRole('radio', { name: /^极简品牌画册/ }))

    expect(radio('整套')).toHaveProperty('checked', true)
    fireEvent.click(fill())
    expect(setDraft).toHaveBeenLastCalledWith(
      '请制作商品套图：123\n生成范围：整套（range=all）\n详情模板：极简品牌画册（workflowId=hat-lookbook-v1）',
    )
  })

  it('offers the scarf templates for 详情图 only, and says why elsewhere', async () => {
    renderChip()
    openPanel()

    fireEvent.click(radio('123'))
    fireEvent.click(radio('整套'))
    await waitFor(() => { expect(radio('围巾·原模特')).toHaveProperty('disabled', true) })
    expect(radio('围巾·新模特')).toHaveProperty('disabled', true)
    expect(radio('围巾·甜美同模特（实验）')).toHaveProperty('disabled', true)
    expect(screen.getAllByText('不适用于「整套」')).toHaveLength(3)
    expect(radio('极简品牌画册')).toHaveProperty('disabled', false)

    fireEvent.click(radio('详情图'))

    expect(radio('围巾·原模特')).toHaveProperty('disabled', false)
    expect(radio('围巾·新模特')).toHaveProperty('disabled', false)
    fireEvent.click(radio('围巾·甜美同模特（实验）'))
    expect(radio('围巾·甜美同模特（实验）')).toHaveProperty('checked', true)
  })

  it('narrows the shelves to the product code\'s own category', async () => {
    const { resolveCategory } = renderChip({ resolveCategory: vi.fn(categoryIs('scarf')) })
    openPanel()

    fireEvent.click(radio('123'))
    fireEvent.click(radio('详情图'))

    await waitFor(() => { expect(screen.getByText('已按品类「围巾」筛选模板。')).toBeTruthy() })
    expect(resolveCategory).toHaveBeenCalledWith('123')
    expect(radio('围巾·原模特')).toBeTruthy()
    expect(screen.queryByRole('radio', { name: /^极简品牌画册/ })).toBeNull()
    expect(screen.queryByRole('radio', { name: /^商品近景/ })).toBeNull()
  })

  it('keeps every template one press away from a narrowed shelf', async () => {
    renderChip({ resolveCategory: vi.fn(categoryIs('scarf')) })
    openPanel()

    fireEvent.click(radio('123'))
    fireEvent.click(radio('详情图'))
    fireEvent.click(await screen.findByRole('button', { name: '显示全部模板' }))

    expect(screen.getByText('当前显示全部模板，该货号识别为「围巾」。')).toBeTruthy()
    expect(radio('极简品牌画册')).toBeTruthy()
    expect(radio('围巾·原模特')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '只看「围巾」' }))
    expect(screen.queryByRole('radio', { name: /^极简品牌画册/ })).toBeNull()
  })

  it('offers every template when no category could be identified', async () => {
    renderChip()
    openPanel()

    fireEvent.click(radio('123'))
    fireEvent.click(radio('详情图'))

    await waitFor(() => {
      expect(screen.getByText('未识别到该货号的品类，已显示全部模板。')).toBeTruthy()
    })
    expect(radio('极简品牌画册')).toBeTruthy()
    expect(radio('围巾·原模特')).toBeTruthy()
  })

  it('asks once per product code, and re-narrows on the way back for free', async () => {
    const resolveCategory = vi.fn(async (relativePath: string) => ({
      relativePath,
      category: relativePath === '123' ? 'cap' : 'scarf',
      confidence: 0.9,
      source: 'vision' as const,
    }))
    renderChip({ resolveCategory })
    openPanel()

    fireEvent.click(radio('详情图'))
    fireEvent.click(radio('123'))
    await waitFor(() => { expect(screen.getByText('已按品类「棒球帽」筛选模板。')).toBeTruthy() })

    fireEvent.click(radio('brand/456'))
    await waitFor(() => { expect(screen.getByText('已按品类「围巾」筛选模板。')).toBeTruthy() })

    fireEvent.click(radio('123'))
    await waitFor(() => { expect(screen.getByText('已按品类「棒球帽」筛选模板。')).toBeTruthy() })
    expect(resolveCategory).toHaveBeenCalledTimes(2)
  })

  it('widens rather than hiding a stored template the category excludes', async () => {
    renderChip({
      seed: { relativePath: '123', range: 'images', workflowId: 'scarf-original-v1' },
      resolveCategory: vi.fn(categoryIs('cap')),
    })
    openPanel()

    // The stored scarf template belongs to another shelf, so the panel shows
    // everything and says so rather than dropping the operator's pick.
    await waitFor(() => {
      expect(screen.getByText('当前显示全部模板，该货号识别为「棒球帽」。')).toBeTruthy()
    })
    expect(radio('围巾·原模特')).toHaveProperty('checked', true)
    expect(fill()).toHaveProperty('disabled', false)
  })

  it('narrows with no round trip when the listing already knew the category', async () => {
    const seeded = [
      { relativePath: '123', hasPublishedOutput: false, category: 'scarf' },
      { relativePath: 'brand/456', hasPublishedOutput: true },
    ] as const
    // The listing answers instantly; the classification never settles, so only
    // the seeded verdict can be what narrowed the shelves.
    renderChip({
      listCandidates: vi.fn(async () => seeded),
      getCachedCandidates: () => seeded,
      resolveCategory: vi.fn(() => new Promise<ProductPipelineResolveCategoryValue>(() => undefined)),
    })
    openPanel()

    fireEvent.click(radio('123'))
    fireEvent.click(radio('详情图'))

    await waitFor(() => { expect(screen.getByText('已按品类「围巾」筛选模板。')).toBeTruthy() })
    expect(screen.queryByRole('radio', { name: /^极简品牌画册/ })).toBeNull()
  })

  it('leaves the shelves alone for 主图＋SKU, which reads no template', async () => {
    const { resolveCategory } = renderChip({ resolveCategory: vi.fn(categoryIs('scarf')) })
    openPanel()

    fireEvent.click(radio('123'))

    expect(screen.queryByText('已按品类「围巾」筛选模板。')).toBeNull()
    expect(resolveCategory).not.toHaveBeenCalled()
  })

  it('clears a template the new range cannot use and asks for another', async () => {
    renderChip()
    openPanel()

    fireEvent.click(radio('123'))
    fireEvent.click(radio('详情图'))
    fireEvent.click(await screen.findByRole('radio', { name: /^围巾·原模特/ }))
    fireEvent.click(radio('整套'))

    expect(screen.getByText('当前模板不适用于「整套」，已清空模板，请重新选择。')).toBeTruthy()
    expect(radio('围巾·原模特')).toHaveProperty('checked', false)
    expect(screen.getByText('请选择详情模板')).toBeTruthy()
    expect(fill()).toHaveProperty('disabled', true)
  })

  it('never substitutes a template the catalog no longer offers', async () => {
    // The stored bundle is gone from the catalog: the panel opens with nothing
    // selected rather than quietly falling back to the first row.
    const { setDraft } = renderChip({
      seed: { relativePath: '123', range: 'all', workflowId: 'retired-v1' },
    })
    openPanel()

    expect(await screen.findByText('当前模板不适用于「整套」，已清空模板，请重新选择。')).toBeTruthy()
    expect(fill()).toHaveProperty('disabled', true)
    fireEvent.click(fill())
    expect(setDraft).not.toHaveBeenCalled()
  })

  it('names the missing choices instead of only disabling the action', async () => {
    renderChip()
    openPanel()

    fireEvent.click(radio('整套'))
    expect(screen.getByText('请选择货号和详情模板')).toBeTruthy()

    fireEvent.click(radio('123'))
    await waitFor(() => { expect(screen.getByText('请选择详情模板')).toBeTruthy() })
    expect(fill()).toHaveProperty('disabled', true)

    fireEvent.click(await screen.findByRole('radio', { name: /^极简品牌画册/ }))
    expect(screen.queryByText('请选择详情模板')).toBeNull()
    // With nothing missing, the footer reads the pending selection back.
    expect(screen.getByText('123 · 整套 · 极简品牌画册')).toBeTruthy()
    expect(fill()).toHaveProperty('disabled', false)
  })

  it('keeps 主图＋SKU available when the template catalog fails', async () => {
    const { setDraft } = renderChip({ listTemplates: vi.fn(async () => { throw new Error('templatesDir missing') }) })
    openPanel()

    fireEvent.click(radio('123'))
    fireEvent.click(radio('整套'))
    expect(await screen.findByText('模板加载失败：templatesDir missing')).toBeTruthy()
    expect(fill()).toHaveProperty('disabled', true)

    fireEvent.click(radio('主图＋SKU'))

    expect(fill()).toHaveProperty('disabled', false)
    fireEvent.click(fill())
    expect(setDraft).toHaveBeenCalledWith('请制作商品套图：123\n生成范围：主图＋SKU（range=main-sku）')
  })

  it('blocks a template range until a failed catalog is retried', async () => {
    const listTemplates = vi.fn()
      .mockRejectedValueOnce(new Error('templatesDir missing'))
      .mockResolvedValue(TEMPLATES)
    renderChip({ listTemplates })
    openPanel()

    fireEvent.click(radio('123'))
    fireEvent.click(radio('详情图'))

    expect(await screen.findByText('模板加载失败：templatesDir missing')).toBeTruthy()
    expect(fill()).toHaveProperty('disabled', true)

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    fireEvent.click(await screen.findByRole('radio', { name: /^极简品牌画册/ }))

    expect(fill()).toHaveProperty('disabled', false)
  })

  it('enlarges a template preview without closing the panel behind it', async () => {
    renderChip()
    openPanel()

    fireEvent.click(radio('123'))
    fireEvent.click(radio('整套'))
    fireEvent.click(await screen.findByRole('button', { name: '放大预览：极简品牌画册' }))

    expect(screen.getByRole('dialog', { name: '模板预览' })).toBeTruthy()
    expect(panel()).toBeTruthy()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '模板预览' })).toBeNull()
    expect(panel()).toBeTruthy()
  })

  it('discards pending edits on cancel and reopens on the confirmed selection', async () => {
    const { store, setDraft } = renderChip()
    openPanel()
    fireEvent.click(radio('123'))
    fireEvent.click(fill())
    expect(setDraft).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '编辑商品套图设置' }))
    fireEvent.click(radio('brand/456'))
    fireEvent.click(radio('整套'))
    expect(store.getSnapshot()).toMatchObject({ selectedPath: '123', range: 'main-sku' })

    fireEvent.click(screen.getByRole('button', { name: '取消' }))

    expect(screen.queryByRole('dialog', { name: '商品套图设置' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '编辑商品套图设置' }))
    expect(radio('123')).toHaveProperty('checked', true)
    expect(radio('brand/456')).toHaveProperty('checked', false)
    expect(radio('主图＋SKU')).toHaveProperty('checked', true)
    expect(setDraft).toHaveBeenCalledTimes(1)
  })

  it('asks before replacing a draft the operator typed', () => {
    const { setDraft, composer } = renderChip()
    openPanel()
    fireEvent.click(radio('123'))
    act(() => { composer.type('我自己写的需求') })

    fireEvent.click(fill())

    expect(setDraft).not.toHaveBeenCalled()
    expect(screen.getByText('输入框已有内容，继续会替换现有草稿。')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '替换草稿' }))

    expect(setDraft).toHaveBeenCalledWith('请制作商品套图：123\n生成范围：主图＋SKU（range=main-sku）')
  })

  it('revokes draft replacement when the configuration or draft changes', async () => {
    const { setDraft, composer } = renderChip({ draft: '保留我的要求' })
    openPanel()
    fireEvent.click(radio('123'))
    fireEvent.click(fill())
    expect(screen.getByRole('button', { name: '替换草稿' })).toBeTruthy()

    fireEvent.click(radio('详情图'))
    expect(screen.queryByRole('button', { name: '替换草稿' })).toBeNull()
    expect(fill()).toHaveProperty('disabled', true)
    fireEvent.click(fill())
    expect(setDraft).not.toHaveBeenCalled()

    fireEvent.click(await screen.findByRole('radio', { name: /^围巾·原模特/ }))
    fireEvent.click(fill())
    act(() => { composer.type('更新后的要求') })
    expect(screen.queryByRole('button', { name: '替换草稿' })).toBeNull()
    fireEvent.click(fill())
    fireEvent.click(screen.getByRole('button', { name: '替换草稿' }))
    expect(setDraft).toHaveBeenCalledTimes(1)
    expect(setDraft).toHaveBeenCalledWith(expect.stringContaining('workflowId=scarf-original-v1'))
  })

  it('blocks confirmation while refreshing a selected template catalog', async () => {
    let finish!: (value: readonly ProductTemplateChoice[]) => void
    const listTemplates = vi.fn().mockResolvedValueOnce(TEMPLATES)
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    const { setDraft } = renderChip({ listTemplates, draft: '保留我的要求' })
    openPanel()
    fireEvent.click(radio('123'))
    fireEvent.click(radio('详情图'))
    fireEvent.click(await screen.findByRole('radio', { name: /^围巾·原模特/ }))
    fireEvent.click(fill())
    fireEvent.click(screen.getByRole('button', { name: '刷新模板' }))
    expect(screen.queryByRole('button', { name: '替换草稿' })).toBeNull()
    expect(fill()).toHaveProperty('disabled', true)
    await act(async () => { finish([]) })
    expect(fill()).toHaveProperty('disabled', true)
    expect(setDraft).not.toHaveBeenCalled()
  })

  it('keeps a foreign draft when the replacement is declined', () => {
    const { setDraft, composer } = renderChip()
    openPanel()
    fireEvent.click(radio('123'))
    act(() => { composer.type('我自己写的需求') })
    fireEvent.click(fill())

    fireEvent.click(screen.getByRole('button', { name: '取消' }))

    expect(setDraft).not.toHaveBeenCalled()
    expect(panel()).toBeTruthy()
    expect(fill()).toBeTruthy()
  })

  it('fills again without asking while the draft is still the one it wrote', () => {
    const { setDraft } = renderChip()
    openPanel()
    fireEvent.click(radio('123'))
    fireEvent.click(fill())
    expect(setDraft).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '编辑商品套图设置' }))
    fireEvent.click(fill())

    expect(setDraft).toHaveBeenCalledTimes(2)
    expect(screen.queryByText('输入框已有内容，继续会替换现有草稿。')).toBeNull()
  })

  it('keeps the confirmed selection and the draft after leaving the mode', () => {
    const { setFocus, setDraft } = renderChip()
    openPanel()
    fireEvent.click(radio('123'))
    fireEvent.click(fill())

    fireEvent.click(screen.getByRole('button', { name: '退出商品套图' }))

    expect(setFocus).toHaveBeenCalledWith(null)
    expect(screen.getByRole('button', { name: '打开商品套图设置' }).textContent)
      .toContain('商品套图')
    expect(setDraft).toHaveBeenCalledTimes(1)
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
