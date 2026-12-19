// @vitest-environment jsdom
import { useMemo, useState, useSyncExternalStore } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OriginalWarmup } from '../src/client/ProductOriginals.tsx'
import { contextMenuHook, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import type {
  ComposerTool, InputActions, InputState,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  ProductPipelineBrowseEntry, ProductPipelineCandidate, ProductPipelineListCandidatesValue, ProductPipelineRange, ProductTemplateChoice,
  ProductParameters, ProductParameterVersionId, ProductParameterHistoryRequest, ProductMainBackend,
} from '@deepseek-ai/dsh-product-pipeline/types'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { ProductPipelineChip, type ProductPipelineChipProps } from '../src/client/ProductPipelineChip.tsx'
import { inject, mountProductPipeline } from '../src/client/mount.ts'
import { en, zh } from '../src/client/locales.ts'
import { productSetUserMessage } from '../src/client/prompt.ts'
import { createProductPipelineStore } from '../src/client/store.ts'

const CONTRIBUTION: TypertRemoteContribution = { package: '@deepseek-ai/dsh-ui-product-pipeline', descriptors: [] }

// Any translate key resolves here, so a shared common-vocabulary key falls
// through to its echo the way the locale service's lookup chain does.
const templates: Readonly<Record<string, string>> = zh

/**
 * Locale mock resolving one dictionary, with parameter interpolation.
 * @param dictionary - strings to resolve against.
 * @returns the translate function a bench binds.
 */
function translator(dictionary: Readonly<Record<string, string>>): TranslateNS<'productPipeline'> {
  return (key, params = {}) => {
    let text = dictionary[key] ?? key
    for (const [name, value] of Object.entries(params)) {
      text = text.replace(`{${name}}`, String(value))
    }
    return text
  }
}

const t = translator(templates)

const TOOLS: readonly ComposerTool[] = [{ id: 'product-pipeline', label: '商品套图' }]

let benchSeq = 0

const CANDIDATES: readonly ProductPipelineCandidate[] = [
  { relativePath: '123', hasPublishedOutput: false },
  { relativePath: 'brand/456', hasPublishedOutput: true },
]
const CATALOG: ProductPipelineListCandidatesValue = { browseFolders: [], candidates: CANDIDATES }

const BRAND = { id: 'shomarne', zh: '型麦', en: 'SHOMARNE', order: 0 }
const CAP = { id: 'cap', zh: '棒球帽', en: 'Baseball cap', order: 0 }
const SCARF = { id: 'scarf', zh: '围巾', en: 'Scarf', order: 1 }
const EVERY_RANGE = ['main-sku', 'images', 'all'] as const

const TEMPLATES: readonly ProductTemplateChoice[] = [
  { workflowId: 'hat-closeup-ulzzang-v1', name: { zh: '年轻人群25-40', en: 'Young Adults 25–40' }, description: { zh: '白色影棚', en: 'White studio' }, provider: '周强', release: 'stable', brand: BRAND, category: { id: 'it-cap', zh: 'IT棒球帽', en: 'IT baseball cap', order: 0 }, supportedRanges: ['images', 'all'], preview: 'data:image/jpeg;base64,AA==', previews: ['data:image/jpeg;base64,AA=='], paidCount: 4, informationCount: 3 },
  { workflowId: 'hat-it-street-style-v1', name: { zh: '男女街头穿搭', en: 'Street Style · Women & Men' }, description: { zh: '白色棚景', en: 'White studio' }, release: 'beta', brand: BRAND, category: CAP, supportedRanges: EVERY_RANGE, preview: 'data:image/jpeg;base64,AA==', previews: ['data:image/jpeg;base64,QQ==', 'data:image/jpeg;base64,Qg==', 'data:image/jpeg;base64,Qc=='], paidCount: 7, informationCount: 3 },
  { workflowId: 'scarf-universal-v1', name: { zh: '围巾·通用', en: 'Scarf · Universal' }, description: { zh: '保留参考模特', en: 'Preserve the reference model' }, brand: BRAND, category: SCARF, supportedRanges: ['images'] as const, preview: 'data:image/jpeg;base64,AA==', previews: ['data:image/jpeg;base64,AA=='], paidCount: 12, informationCount: 1 },
  { workflowId: 'scarf-pierre-cardin-v1', name: { zh: '皮卡·围巾', en: 'Pierre Cardin · Scarf' }, description: { zh: '生成新模特', en: 'Generate a new model' }, brand: BRAND, category: SCARF, supportedRanges: ['images'] as const, preview: 'data:image/jpeg;base64,AA==', previews: ['data:image/jpeg;base64,AA=='], paidCount: 12, informationCount: 1 },
  { workflowId: 'scarf-fairwhale-v2', name: { zh: '马克华菲·围巾', en: 'Mark Fairwhale · Scarf' }, description: { zh: '首张定人，后续沿用人物', en: 'Reuse the cover model' }, brand: BRAND, category: SCARF, supportedRanges: ['images'] as const, preview: 'data:image/jpeg;base64,AA==', previews: ['data:image/jpeg;base64,AA=='], paidCount: 12, informationCount: 1 },
]

/** Framework seats this chip never reads; a surface that starts reading one fails loudly. */
function unused(): never {
  throw new Error('framework seat unused by this chip')
}

/** A complete `InputActions`; only the draft write and submit carry the caller's implementation. */
function makeInputActions(onDraft: (text: string) => void, onSubmit: () => void): InputActions {
  return {
    captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }),
    insertText: () => false,
    insertQuote: () => false,
    setDraft: onDraft,
    persistDraft: () => undefined,
    addAttachments: () => false,
    removeAttachment: () => undefined,
    pruneAttachments: () => undefined,
    submit: onSubmit,
  }
}

/** The composer state the chip reads: its draft over an otherwise empty input machine. */
function makeInputState(draft: string): InputState {
  return { draft, attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [] }
}

/** Framework seats of a session-scope slot component, every merge the checked programs know. */
const standard = {
  sessionId: SessionId('product-pipeline-chip'),
  ...responsiveHooks(), ...themeHooks(), useContextMenu: contextMenuHook(),
  useSession: unused,
  useProjection: unused,
  useConversation: unused,
  useChat: unused,
  useTrajectory: unused,
  inputActions: makeInputActions(() => undefined, () => undefined),
  useSessions: unused,
  useSessionStatus: unused,
  useSessionRetainInfo: unused,
  usePanelInfo: unused,
  useWorkspaces: unused,
  useResource: unused,
  useRemoteAccess: () => true,
  useAccess: () => true,
  useSessionAccess: () => true,
  useWorkspaceAccess: () => true,
}

/** Everything one bench may override; the rest comes from the fixtures above. */
interface ChipOverrides {
  readColors?: ProductPipelineChipProps['readColors']
  scope?: string
  focusedId?: string | null
  roster?: readonly ComposerTool[]
  draft?: string
  /** Confirmed selection to start from, as a previous session would have left it. */
  seed?: { relativePath?: string; range?: ProductPipelineRange; workflowId?: string | null; mainBackend?: ProductMainBackend | null }
  listCandidates?: (force?: boolean, browseFolder?: string) => Promise<ProductPipelineListCandidatesValue>
  listBrowseRoot?: (label: string, relativePath: string, force?: boolean) => Promise<readonly ProductPipelineBrowseEntry[]>
  parameterHistory?: ProductPipelineChipProps['parameterHistory']
  saveParameters?: ProductPipelineChipProps['saveParameters']
  listTemplates?: () => Promise<readonly ProductTemplateChoice[]>
  listTemplateUsage?: ProductPipelineChipProps['listTemplateUsage']
  /** Dictionary the bench resolves strings against; defaults to zh. */
  dictionary?: Readonly<Record<string, string>>
  getCachedCandidates?: (browseFolder?: string) => ProductPipelineListCandidatesValue | null
  /** Defaults to a Host that never answers, which keeps the drive-only panel. */
  capabilities?: ProductPipelineChipProps['capabilities']
  uploadOriginals?: ProductPipelineChipProps['uploadOriginals']
  registerReleaseHandler?: ProductPipelineChipProps['registerReleaseHandler']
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
    listCandidates = vi.fn(async () => CATALOG),
    listBrowseRoot = vi.fn(async () => []),
    listTemplates = vi.fn(async () => TEMPLATES),
    listTemplateUsage = vi.fn(async () => ({ counts: new Map<string, number>(), aggregated: false })),
    dictionary,
    getCachedCandidates = () => CATALOG,
    parameterHistory = vi.fn(async () => []),
    saveParameters = vi.fn(),
    capabilities = vi.fn(() => new Promise<never>(() => undefined)),
    uploadOriginals = vi.fn(async () => { throw new Error('uploads are not enabled') }),
    registerReleaseHandler = () => () => undefined,
  } = over
  const store = createProductPipelineStore().create(scope)
  if (seed?.relativePath !== undefined) store.actions.select(seed.relativePath)
  if (seed?.range !== undefined) store.actions.setRange(seed.range)
  if (seed?.workflowId !== undefined) store.actions.setTemplate(seed.workflowId)
  if (seed?.mainBackend !== undefined) store.actions.setMainBackend(seed.mainBackend)
  const setFocus = vi.fn<(id: string | null) => void>()
  const setDraft = vi.fn<(text: string) => void>()
  const submit = vi.fn<() => void>()
  const pickAttachments = vi.fn<() => void>()
  // Typing into the composer the way the real input machine reports it, so a
  // programmatic fill comes back out of `useInput` exactly as the panel reads it.
  const composer: { type: (text: string) => void } = { type: () => undefined }

  function Harness() {
    const [focusedId, setFocusedId] = useState<string | null>(initialFocus)
    const [draft, setDraftText] = useState(initialDraft)
    composer.type = setDraftText
    const inputActions = useMemo(() => makeInputActions((text: string) => {
      setDraft(text)
      setDraftText(text)
    }, submit), [])
    const props = {
      ...standard,
      ...(over.readColors ? { readColors: over.readColors } : {}),
      useStore: <T,>(selector: (value: ReturnType<typeof store.getSnapshot>) => T): T =>
        useSyncExternalStore(fn => store.subscribe(fn), () => selector(store.getSnapshot())),
      actions: store.actions,
      inputActions,
      pickAttachments,
      useInput: <S,>(select: (state: InputState) => S): S => select(makeInputState(draft)),
      useToolFocus: <S,>(select: (id: string | null) => S): S => select(focusedId),
      useToolRoster: <S,>(select: (tools: readonly ComposerTool[]) => S): S => select(roster),
      listCandidates,
      listBrowseRoot,
      listTemplates,
      listTemplateUsage,
      getCachedCandidates,
      parameterHistory,
      saveParameters,
      capabilities,
      uploadOriginals,
      setFocus: (id: string | null) => {
        setFocus(id)
        setFocusedId(id)
      },
      registerActivation: () => () => undefined,
      registerReleaseHandler,
      t: dictionary === undefined ? t : translator(dictionary),
    } satisfies ProductPipelineChipProps
    return <ProductPipelineChip {...props} />
  }
  const view = render(<Harness />)
  return { view, store, setFocus, setDraft, submit, composer, listCandidates, listTemplates }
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
    expect(screen.queryByRole('button', { name: '创建模板' })).toBeNull()
    expect(radio('123')).toBeTruthy()
    expect(screen.getByText('请选择货号')).toBeTruthy()
    expect(fill()).toHaveProperty('disabled', true)
    expect(setDraft).not.toHaveBeenCalled()
    expect(submit).not.toHaveBeenCalled()
  })

  it('opens a release example with its template pending and keeps the composer untouched', async () => {
    let launch: Parameters<ProductPipelineChipProps['registerReleaseHandler']>[0] | undefined
    const registerReleaseHandler: ProductPipelineChipProps['registerReleaseHandler'] = (handler) => {
      launch = handler
      return () => { launch = undefined }
    }
    const { setDraft, submit } = renderChip({ registerReleaseHandler })
    if (launch === undefined) throw new Error('release action handler was not registered')

    act(() => {
      launch?.({
        kind: 'example', templateId: 'hat-closeup-ulzzang-v1', range: 'images',
        parameters: { code: 'DEMO-1', brand: 'Demo', name: 'Hat', material: 'Cotton', size: 'Free' },
      })
    })

    expect(panel()).toBeTruthy()
    expect(await screen.findByRole('radio', { name: /年轻人群25-40/u })).toHaveProperty('checked', true)
    expect(screen.getByText('示例图片和参数已放入输入框。生成前请选择货号目录，替换示例草稿前会再次确认。')).toBeTruthy()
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

    fireEvent.change(screen.getByRole('searchbox', { name: '筛选文件夹或货号' }), { target: { value: 'brand' } })

    expect(screen.queryByRole('radio', { name: /^123/ })).toBeNull()
    expect(radio('brand/456')).toBeTruthy()
  })

  it('opens configured brand and business folders before selecting a product code', () => {
    const catalog: ProductPipelineListCandidatesValue = {
      browseFolders: ['IT-GZO-品牌/【IT-帽子】', '型麦-得物-品牌/【详情页】-待审', '型麦-得物-品牌/【原图】-待制作'],
      candidates: [
        { relativePath: 'IT-GZO-品牌/【IT-帽子】/N4K0019', hasPublishedOutput: false },
        { relativePath: '型麦-得物-品牌/【原图】-待制作/123', hasPublishedOutput: true },
      ],
    }
    const { setDraft, store } = renderChip({
      getCachedCandidates: () => catalog,
      listCandidates: vi.fn(async () => catalog),
    })
    openPanel()

    expect(screen.getByRole('navigation', { name: '选择目录' })).toBeTruthy()
    expect(screen.queryByRole('radio', { name: /^N4K0019/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'IT-GZO-品牌' }))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '【IT-帽子】' }))
    fireEvent.click(screen.getByRole('button', { name: '【IT-帽子】' }))
    expect(radio('N4K0019')).toBeTruthy()
    expect(document.activeElement).toBe(radio('N4K0019'))
    expect(screen.queryByRole('radio', { name: /^123/ })).toBeNull()

    fireEvent.click(radio('N4K0019'))
    fireEvent.click(fill())
    expect(setDraft).toHaveBeenCalledWith(
      '请制作商品套图：IT-GZO-品牌/【IT-帽子】/N4K0019\n生成范围：主图＋SKU（range=main-sku）',
    )
    expect(store.getSnapshot().selectedPath).toBe('IT-GZO-品牌/【IT-帽子】/N4K0019')
  })

  it('selects an operations product code without opening that folder', async () => {
    const browseFolders = [
      'IT-GZO-品牌/【IT-挂件】',
      '马克华菲-品牌/【原片-待制作】',
      '名创优品-待审/【原图】',
      '皮尔卡丹-品牌/【原片-待制作】',
      '型麦-得物-品牌/【详情页】-待审',
    ]
    const catalog: ProductPipelineListCandidatesValue = {
      browseFolders,
      browseRootLabels: ['【商品套图-原图-运营】'],
      candidates: [],
    }
    const listBrowseRoot = vi.fn(async (_label: string, relativePath: string): Promise<readonly ProductPipelineBrowseEntry[]> => {
      if (relativePath === '') return [
        { name: 'PD62610294', kind: 'directory' },
        { name: 'readme.txt', kind: 'file' },
      ]
      return [{ name: 'front.jpg', kind: 'file' }]
    })
    const listCandidates = vi.fn(async () => catalog)
    const { setDraft, store } = renderChip({ getCachedCandidates: () => catalog, listCandidates, listBrowseRoot })
    openPanel()

    const nav = screen.getByRole('navigation', { name: '选择目录' })
    const rows = [...nav.querySelectorAll('button')].map(row => row.textContent?.replaceAll(/\s+/g, ''))
    expect(rows).toEqual([
      'IT-GZO-品牌',
      '马克华菲-品牌',
      '名创优品-待审',
      '皮尔卡丹-品牌',
      '型麦-得物-品牌',
      '商品套图-原图-运营',
    ])
    fireEvent.click(screen.getByRole('button', { name: 'IT-GZO-品牌' }))
    expect(screen.getByRole('button', { name: '【IT-挂件】' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '返回上一级' }))
    fireEvent.click(screen.getByRole('button', { name: '商品套图-原图-运营' }))
    expect(await screen.findByRole('radio', { name: 'PD62610294' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'PD62610294' })).toBeNull()
    expect(screen.getByText('readme.txt')).toBeTruthy()
    expect(screen.queryByRole('radio', { name: 'readme.txt' })).toBeNull()
    expect(listBrowseRoot).toHaveBeenCalledWith('【商品套图-原图-运营】', '', false)
    expect(screen.queryByRole('button', { name: '【IT-挂件】' })).toBeNull()
    fireEvent.click(radio('PD62610294'))
    expect(listBrowseRoot).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('front.jpg')).toBeNull()
    fireEvent.click(fill())
    expect(setDraft).toHaveBeenCalledWith(
      '请制作商品套图：【商品套图-原图-运营】/PD62610294\n生成范围：主图＋SKU（range=main-sku）',
    )
    expect(store.getSnapshot().selectedPath).toBe('【商品套图-原图-运营】/PD62610294')
  })

  it('shows an operations product code with the same row as a brand product code', async () => {
    const originalPreviewRoute = 'api/product-pipeline/original-preview'
    const browseFolders = [
      'IT-GZO-品牌/【IT-帽子】',
      '马克华菲-品牌/【原片-待制作】',
      '名创优品-待审/【原图】',
      '皮尔卡丹-品牌/【原片-待制作】',
      '型麦-得物-品牌/【详情页】-待审',
    ]
    const catalog: ProductPipelineListCandidatesValue = {
      browseFolders,
      browseRootLabels: ['【商品套图-原图-运营】', '其他目录'],
      candidates: [{ relativePath: 'IT-GZO-品牌/【IT-帽子】/N4K0019', hasPublishedOutput: false }],
    }
    const listBrowseRoot = vi.fn(async (label: string, relativePath: string): Promise<readonly ProductPipelineBrowseEntry[]> => {
      if (label === '其他目录') return [{ name: '子目录', kind: 'directory' }]
      if (relativePath !== '') return [{ name: 'front.jpg', kind: 'file' }]
      return [
        { name: 'PD62610294', kind: 'directory', hasPublishedOutput: true },
        { name: 'EMPTY1', kind: 'directory', hasPublishedOutput: false },
        { name: 'readme.txt', kind: 'file' },
      ]
    })
    const files: Readonly<Record<string, readonly string[]>> = {
      '【商品套图-原图-运营】/PD62610294': ['front.jpg', 'side.png'],
      '【商品套图-原图-运营】/EMPTY1': [],
      'IT-GZO-品牌/【IT-帽子】/N4K0019': [],
    }
    const requested: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input), document.baseURI)
      const relativePath = url.searchParams.get('relativePath') ?? ''
      if (url.pathname !== `/${originalPreviewRoute}` || url.searchParams.has('file')) {
        return new Response(null, { status: 404 })
      }
      requested.push(relativePath)
      return Response.json({ files: files[relativePath] ?? [] })
    })
    const { setDraft, store } = renderChip({
      getCachedCandidates: () => catalog,
      listCandidates: vi.fn(async () => catalog),
      listBrowseRoot,
      capabilities: async () => ({
        mainBackend: 'cloud',
        cloudMainModel: 'gpt-image-2.5',
        upload: null,
        downloadRoute: 'api/product-pipeline/download',
        originalPreviewRoute,
      }),
    })
    openPanel()
    const nav = screen.getByRole('navigation', { name: '选择目录' })
    expect([...nav.querySelectorAll('button')].map(row => row.textContent?.replaceAll(/\s+/g, ''))).toEqual([
      'IT-GZO-品牌', '马克华菲-品牌', '名创优品-待审', '皮尔卡丹-品牌', '型麦-得物-品牌', '商品套图-原图-运营', '其他目录',
    ])
    expect(screen.getByRole('searchbox', { name: '筛选文件夹或货号' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'IT-GZO-品牌' }))
    fireEvent.click(screen.getByRole('button', { name: '【IT-帽子】' }))
    expect(await screen.findByText('无原图')).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'N4K0019', description: '待生成' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: '下载 N4K0019 的成品压缩包' })).toBeNull()
    expect(requested).toEqual(['IT-GZO-品牌/【IT-帽子】/N4K0019'])
    fireEvent.click(screen.getByRole('button', { name: '返回上一级' }))
    fireEvent.click(screen.getByRole('button', { name: '返回上一级' }))

    fireEvent.click(screen.getByRole('button', { name: '其他目录' }))
    expect(await screen.findByRole('button', { name: '子目录' })).toBeTruthy()
    expect(screen.queryByRole('radio', { name: /^子目录/ })).toBeNull()
    expect(requested).toEqual(['IT-GZO-品牌/【IT-帽子】/N4K0019'])
    fireEvent.click(screen.getByRole('button', { name: '返回上一级' }))

    fireEvent.click(screen.getByRole('button', { name: '商品套图-原图-运营' }))
    const published = await screen.findByRole('radio', { name: 'PD62610294', description: '已有输出' })
    expect(document.activeElement).toBe(published)
    const loading = screen.getByRole('button', { name: '正在加载原图：PD62610294' })
    const thumbnail = await within(loading).findByRole('presentation')
    const thumbUrl = new URL(thumbnail.getAttribute('src') ?? '', 'http://localhost')
    expect(thumbUrl.searchParams.get('relativePath')).toBe('【商品套图-原图-运营】/PD62610294')
    expect(thumbUrl.searchParams.get('file')).toBe('front.jpg')
    expect(thumbUrl.searchParams.get('thumb')).toBe('1')
    fireEvent.load(thumbnail)
    const opener = screen.getByRole('button', { name: '查看原图：PD62610294' })
    expect(opener.getAttribute('aria-description')).toBe('共 2 张原图')
    expect(within(opener).getByText('2')).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'EMPTY1', description: '待生成' })).toBeTruthy()
    expect(screen.getByText('无原图')).toBeTruthy()
    expect(screen.queryByRole('link', { name: '下载 EMPTY1 的成品压缩包' })).toBeNull()
    const link = screen.getByRole('link', { name: '下载 PD62610294 的成品压缩包' })
    const downloadPath = '【商品套图-原图-运营】/PD62610294'
    expect(link.getAttribute('href')).toBe(`api/product-pipeline/download?${new URLSearchParams({ relativePath: downloadPath }).toString()}`)
    expect(within(link).getByText('下载成品')).toBeTruthy()
    expect(screen.getByText('readme.txt')).toBeTruthy()
    expect(screen.queryByRole('radio', { name: /^readme/ })).toBeNull()
    expect(requested).toEqual([
      'IT-GZO-品牌/【IT-帽子】/N4K0019',
      '【商品套图-原图-运营】/PD62610294',
      '【商品套图-原图-运营】/EMPTY1',
    ])
    fireEvent.click(opener)
    expect(published).toHaveProperty('checked', false)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(panel()).toBeTruthy()
    const callsBeforeSelect = listBrowseRoot.mock.calls.length
    fireEvent.click(published)
    expect(listBrowseRoot).toHaveBeenCalledTimes(callsBeforeSelect)
    expect(listBrowseRoot.mock.calls.some(call => call[1] === 'PD62610294')).toBe(false)
    expect(screen.queryByText('front.jpg')).toBeNull()
    fireEvent.click(fill())
    expect(setDraft).toHaveBeenCalledWith(
      '请制作商品套图：【商品套图-原图-运营】/PD62610294\n生成范围：主图＋SKU（range=main-sku）',
    )
    expect(store.getSnapshot().selectedPath).toBe('【商品套图-原图-运营】/PD62610294')
  })

  it('reopens inside the confirmed product\'s business folder so it can be confirmed again', () => {
    const catalog: ProductPipelineListCandidatesValue = {
      browseFolders: ['IT-GZO-品牌/【IT-帽子】', '型麦-得物-品牌/【原图】-待制作'],
      candidates: [{ relativePath: 'IT-GZO-品牌/【IT-帽子】/N4K0019', hasPublishedOutput: false }],
    }
    const { setDraft } = renderChip({ getCachedCandidates: () => catalog, listCandidates: vi.fn(async () => catalog) })
    openPanel()
    fireEvent.click(screen.getByRole('button', { name: 'IT-GZO-品牌' }))
    fireEvent.click(screen.getByRole('button', { name: '【IT-帽子】' }))
    fireEvent.click(radio('N4K0019'))
    fireEvent.click(fill())
    expect(setDraft).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '编辑商品套图设置' }))
    expect(radio('N4K0019')).toHaveProperty('checked', true)
    expect(document.activeElement).toBe(panel())
    expect(fill()).toHaveProperty('disabled', false)
  })

  it('keeps configured folders visible when their product-code list is empty', () => {
    const catalog: ProductPipelineListCandidatesValue = {
      browseFolders: ['型麦-得物-品牌/【详情页】-待审', '型麦-得物-品牌/【原图】-待制作'],
      candidates: [{ relativePath: '型麦-得物-品牌/【原图】-待制作/123', hasPublishedOutput: false }],
    }
    renderChip({ getCachedCandidates: () => catalog, listCandidates: vi.fn(async () => catalog) })
    openPanel()

    fireEvent.click(screen.getByRole('button', { name: '型麦-得物-品牌' }))
    fireEvent.click(screen.getByRole('button', { name: '【详情页】-待审' }))
    expect(screen.getByText(zh['picker.empty'])).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '返回上一级' }))
    fireEvent.click(screen.getByRole('button', { name: '【原图】-待制作' }))
    expect(radio('123')).toBeTruthy()
  })

  it('keeps navigation usable during scans and ignores a late result from a previous folder', async () => {
    const browseFolders = ['brand/A', 'brand/B']
    const root: ProductPipelineListCandidatesValue = { browseFolders, candidates: [] }
    let finishA: (value: ProductPipelineListCandidatesValue) => void = () => undefined
    let finishB: (value: ProductPipelineListCandidatesValue) => void = () => undefined
    const a = new Promise<ProductPipelineListCandidatesValue>((resolve) => { finishA = resolve })
    const b = new Promise<ProductPipelineListCandidatesValue>((resolve) => { finishB = resolve })
    const listCandidates = vi.fn(async (_force?: boolean, folder?: string) => {
      if (folder === 'brand/A') return a
      if (folder === 'brand/B') return b
      return root
    })
    renderChip({ getCachedCandidates: folder => folder === undefined ? root : null, listCandidates })
    openPanel()
    fireEvent.click(screen.getByRole('button', { name: 'brand' }))
    fireEvent.click(screen.getByRole('button', { name: 'A' }))
    expect(screen.getByText(zh['picker.loading'])).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '返回上一级' }))
    fireEvent.click(screen.getByRole('button', { name: 'B' }))
    await act(async () => { finishB({ browseFolders, candidates: [{ relativePath: 'brand/B/sku-b', hasPublishedOutput: false }] }) })
    expect(radio('sku-b')).toBeTruthy()
    await act(async () => { finishA({ browseFolders, candidates: [{ relativePath: 'brand/A/sku-a', hasPublishedOutput: false }] }) })
    expect(radio('sku-b')).toBeTruthy()
    expect(screen.queryByRole('radio', { name: /^sku-a/ })).toBeNull()
    expect(listCandidates).toHaveBeenCalledWith(false, 'brand/A')
    expect(listCandidates).toHaveBeenCalledWith(false, 'brand/B')
  })

  it('finds a product code in any business folder from a search typed in the folder tree', async () => {
    const browseFolders = ['IT-GZO-品牌/【IT-帽子】', '名创优品-待审/【原图】']
    const nav: ProductPipelineListCandidatesValue = { browseFolders, candidates: [] }
    const byFolder: Record<string, ProductPipelineListCandidatesValue> = {
      [browseFolders[0] ?? '']: { browseFolders, candidates: [{ relativePath: 'IT-GZO-品牌/【IT-帽子】/N4K0019', hasPublishedOutput: false }] },
      [browseFolders[1] ?? '']: { browseFolders, candidates: [{ relativePath: '名创优品-待审/【原图】/62511107', hasPublishedOutput: false }] },
    }
    const listCandidates = vi.fn(async (_force?: boolean, folder?: string) => folder === undefined ? nav : byFolder[folder] ?? nav)
    const { setDraft, store } = renderChip({ getCachedCandidates: folder => folder === undefined ? nav : null, listCandidates })
    openPanel()

    fireEvent.change(screen.getByRole('searchbox', { name: '筛选文件夹或货号' }), { target: { value: '62511107' } })

    const hit = await screen.findByRole('radio', { name: /62511107/ })
    expect(listCandidates).toHaveBeenCalledWith(false, browseFolders[0])
    expect(listCandidates).toHaveBeenCalledWith(false, browseFolders[1])
    expect(screen.queryByRole('radio', { name: /N4K0019/ })).toBeNull()
    fireEvent.click(hit)
    fireEvent.click(fill())
    expect(setDraft).toHaveBeenCalledWith(
      '请制作商品套图：名创优品-待审/【原图】/62511107\n生成范围：主图＋SKU（range=main-sku）',
    )
    expect(store.getSnapshot().selectedPath).toBe('名创优品-待审/【原图】/62511107')
  })

  it('offers a search across all folders when a code is missing from the open folder', async () => {
    const browseFolders = ['brand/A', 'brand/B']
    const nav: ProductPipelineListCandidatesValue = { browseFolders, candidates: [] }
    const listCandidates = vi.fn(async (_force?: boolean, folder?: string): Promise<ProductPipelineListCandidatesValue> => {
      if (folder === 'brand/B') return { browseFolders, candidates: [{ relativePath: 'brand/B/sku-b', hasPublishedOutput: false }] }
      if (folder === 'brand/A') return { browseFolders, candidates: [{ relativePath: 'brand/A/sku-a', hasPublishedOutput: false }] }
      return { browseFolders, candidates: [] }
    })
    renderChip({ getCachedCandidates: folder => folder === undefined ? nav : null, listCandidates })
    openPanel()
    fireEvent.click(screen.getByRole('button', { name: 'brand' }))
    fireEvent.click(screen.getByRole('button', { name: 'A' }))
    expect(await screen.findByRole('radio', { name: /^sku-a/ })).toBeTruthy()

    fireEvent.change(screen.getByRole('searchbox', { name: '筛选文件夹或货号' }), { target: { value: 'sku-b' } })
    fireEvent.click(screen.getByRole('button', { name: zh['picker.searchAll.action'] }))

    expect(await screen.findByRole('radio', { name: /brand\/B\/sku-b/ })).toBeTruthy()
    expect(screen.queryByRole('radio', { name: /sku-a/ })).toBeNull()
  })

  it('reports a failed all-folder search and retries it', async () => {
    const browseFolders = ['brand/A', 'brand/B']
    const nav: ProductPipelineListCandidatesValue = { browseFolders, candidates: [] }
    let down = true
    const listCandidates = vi.fn(async (_force?: boolean, folder?: string): Promise<ProductPipelineListCandidatesValue> => {
      if (folder === 'brand/B' && down) throw new Error('drive down')
      return folder === undefined ? nav
        : { browseFolders, candidates: [{ relativePath: `${folder}/sku-1`, hasPublishedOutput: false }] }
    })
    renderChip({ getCachedCandidates: folder => folder === undefined ? nav : null, listCandidates })
    openPanel()

    fireEvent.change(screen.getByRole('searchbox', { name: '筛选文件夹或货号' }), { target: { value: 'sku' } })
    expect(await screen.findByText('加载货号列表失败：drive down')).toBeTruthy()

    down = false
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByRole('radio', { name: /brand\/B\/sku-1/ })).toBeTruthy()
    expect(listCandidates).toHaveBeenCalledWith(true, 'brand/B')
  })

  it('forces a rescan of every business folder from the header refresh control during a global search', async () => {
    const browseFolders = ['brand/A', 'brand/B']
    const nav: ProductPipelineListCandidatesValue = { browseFolders, candidates: [] }
    const listCandidates = vi.fn(async (force?: boolean, folder?: string): Promise<ProductPipelineListCandidatesValue> => {
      if (folder === undefined) return nav
      const code = force === true ? 'sku-fresh' : 'sku-cached'
      return { browseFolders, candidates: [{ relativePath: `${folder}/${code}`, hasPublishedOutput: false }] }
    })
    renderChip({ getCachedCandidates: () => nav, listCandidates })
    openPanel()

    fireEvent.change(screen.getByRole('searchbox', { name: '筛选文件夹或货号' }), { target: { value: 'sku' } })
    expect(await screen.findByRole('radio', { name: /brand\/A\/sku-cached/ })).toBeTruthy()
    expect(await screen.findByRole('radio', { name: /brand\/B\/sku-cached/ })).toBeTruthy()
    await waitFor(() => { expect(screen.getByRole('button', { name: '刷新货号列表' })).toHaveProperty('disabled', false) })

    fireEvent.click(screen.getByRole('button', { name: '刷新货号列表' }))

    expect(await screen.findByRole('radio', { name: /brand\/A\/sku-fresh/ })).toBeTruthy()
    expect(await screen.findByRole('radio', { name: /brand\/B\/sku-fresh/ })).toBeTruthy()
    expect(screen.queryByRole('radio', { name: /sku-cached/ })).toBeNull()
    expect(listCandidates.mock.calls.filter(([force]) => force === true)).toEqual([
      [true, undefined, 'sku'],
      [true, 'brand/A'],
      [true, 'brand/B'],
    ])
  })

  it('reports a failed scan inside a business folder but keeps the folder tree through a nav-level failure', async () => {
    const browseFolders = ['brand/A', 'brand/B']
    const nav: ProductPipelineListCandidatesValue = { browseFolders, candidates: [] }
    let navFails = false
    const listCandidates = vi.fn(async (_force?: boolean, folder?: string) => {
      if (folder === 'brand/A') throw new Error('scan down')
      if (navFails) throw new Error('nav down')
      return nav
    })
    renderChip({ getCachedCandidates: () => nav, listCandidates })
    openPanel()
    fireEvent.click(screen.getByRole('button', { name: 'brand' }))
    fireEvent.click(screen.getByRole('button', { name: 'A' }))

    expect(await screen.findByText('加载货号列表失败：scan down')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '返回上一级' }))
    await waitFor(() => { expect(screen.getByRole('button', { name: '刷新货号列表' })).toHaveProperty('disabled', false) })
    navFails = true
    fireEvent.click(screen.getByRole('button', { name: '刷新货号列表' }))

    await waitFor(() => { expect(screen.getByRole('button', { name: '刷新货号列表' })).toHaveProperty('disabled', false) })
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: 'A' })).toBeTruthy()
  })

  it('paints the cached listing without waiting for the fetch', () => {
    const listCandidates = vi.fn(() => new Promise<ProductPipelineListCandidatesValue>(() => undefined))
    renderChip({ listCandidates })

    openPanel()

    expect(radio('123')).toBeTruthy()
    expect(radio('brand/456')).toBeTruthy()
  })

  it('refetches the product-code list from the panel refresh control', async () => {
    const listCandidates = vi.fn(async (force?: boolean) =>
      force === true
        ? { browseFolders: [], candidates: [{ relativePath: 'fresh-sku', hasPublishedOutput: true }] }
        : CATALOG)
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
      .mockResolvedValue({ browseFolders: [], candidates: [{ relativePath: 'fresh-sku', hasPublishedOutput: true }] })
    renderChip({ getCachedCandidates: () => null, listCandidates })
    openPanel()

    expect(await screen.findByText('加载货号列表失败：sourceRoot is not configured')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))

    expect(await screen.findByRole('radio', { name: /^fresh-sku/ })).toBeTruthy()
  })

  it('reports an empty drive and a query that matched nothing', async () => {
    renderChip({ getCachedCandidates: () => null, listCandidates: vi.fn(async () => ({ browseFolders: [], candidates: [] })) })
    openPanel()

    expect(await screen.findByText(zh['picker.empty'])).toBeTruthy()
    fireEvent.change(screen.getByRole('searchbox', { name: '筛选文件夹或货号' }), { target: { value: 'no-sku' } })
    expect(await screen.findByText('没有匹配「no-sku」的货号。')).toBeTruthy()

    cleanup()
    renderChip()
    openPanel()
    fireEvent.change(screen.getByRole('searchbox', { name: '筛选文件夹或货号' }), { target: { value: 'zzz' } })

    expect(screen.getByText('没有匹配「zzz」的货号。')).toBeTruthy()
  })

  it('writes the confirmed selection into the draft and never sends it', async () => {
    const { setDraft, submit, store } = renderChip()
    openPanel()

    fireEvent.click(radio('123'))
    fireEvent.click(radio('详情图'))
    fireEvent.click(await screen.findByText('Beta 实验模板（4）'))
    fireEvent.click(await screen.findByRole('radio', { name: /^男女街头穿搭/ }))
    fireEvent.click(fill())

    expect(setDraft).toHaveBeenCalledWith(
      '请制作商品套图：123\n生成范围：详情图（range=images）\n详情模板：男女街头穿搭（workflowId=hat-it-street-style-v1）',
    )
    expect(submit).not.toHaveBeenCalled()
    expect(store.getSnapshot()).toMatchObject({
      selectedPath: '123', range: 'images', workflowId: 'hat-it-street-style-v1',
    })
    // The panel is done; the chip now carries the confirmed summary.
    expect(screen.queryByRole('dialog', { name: '商品套图设置' })).toBeNull()
    expect(screen.getByRole('button', { name: '当前选择：123 · 详情图' })).toBeTruthy()
  })

  it('labels a cross-login total when the count is the console sum', async () => {
    renderChip({ listTemplateUsage: async () => ({ counts: new Map([['hat-closeup-ulzzang-v1', 12]]), aggregated: true }) })
    openPanel()
    fireEvent.click(radio('详情图'))
    expect(await screen.findByTitle('各登录名合计 12 次')).toHaveProperty('textContent', '12')
  })

  it('keeps an available template catalog usable while usage is pending and the range changes', async () => {
    const listTemplates = vi.fn(async () => TEMPLATES)
    const listTemplateUsage = vi.fn(() => new Promise<{
      readonly counts: ReadonlyMap<string, number>
      readonly aggregated: boolean
    }>(() => undefined))
    const { setDraft } = renderChip({ listTemplates, listTemplateUsage })
    openPanel()

    fireEvent.click(radio('123'))
    fireEvent.click(radio('详情图'))
    const template = await screen.findByRole('radio', { name: /^年轻人群25-40/u })
    expect(listTemplateUsage).toHaveBeenCalledTimes(1)
    expect(screen.queryByTitle('已用 0 次')).toBeNull()

    fireEvent.click(template)
    fireEvent.click(radio('整套'))

    expect(template).toHaveProperty('checked', true)
    expect(fill()).toHaveProperty('disabled', false)
    expect(listTemplates).toHaveBeenCalledTimes(1)
    fireEvent.click(fill())
    expect(setDraft).toHaveBeenCalledWith(expect.stringContaining('workflowId=hat-closeup-ulzzang-v1'))
  })

  it('shows the stable template and folds beta choices until opened', async () => {
    renderChip({ listTemplateUsage: async () => ({ counts: new Map([['hat-closeup-ulzzang-v1', 12]]), aggregated: false }) })
    openPanel()
    fireEvent.click(radio('详情图'))

    expect(await screen.findByRole('radio', { name: /^年轻人群25-40/ })).toBeTruthy()
    expect(screen.getByText('提供者：周强')).toBeTruthy()
    expect(screen.getByTitle('已用 12 次').textContent).toBe('12')
    expect(screen.getByText('型麦-IT棒球帽')).toBeTruthy()
    const beta = screen.getByText('Beta 实验模板（4）').closest('details')
    expect(beta).toHaveProperty('open', false)
    fireEvent.click(screen.getByText('Beta 实验模板（4）'))
    expect(beta).toHaveProperty('open', true)
    expect(screen.getByRole('radio', { name: /^男女街头穿搭/ })).toBeTruthy()
    fireEvent.click(radio('整套'))
    expect(radio('年轻人群25-40')).toHaveProperty('disabled', false)
  })

  it('shows each shelf count and folds that shelf when the heading is clicked', async () => {
    renderChip()
    openPanel()
    fireEvent.click(radio('详情图'))

    const shelf = await screen.findByRole('button', { name: '型麦-IT棒球帽，1 个模板' })
    expect(shelf.textContent).toContain('（1）')
    expect(shelf.getAttribute('aria-expanded')).toBe('true')
    expect(shelf.querySelector('[data-folded="false"] svg[data-icon*="chevron-down"]')).toBeTruthy()
    expect(screen.getByRole('radio', { name: /^年轻人群25-40/ })).toBeTruthy()
    fireEvent.click(shelf)
    expect(shelf.getAttribute('aria-expanded')).toBe('false')
    expect(shelf.querySelector('[data-folded="true"] svg[data-icon*="chevron-down"]')).toBeTruthy()
    expect(screen.queryByRole('radio', { name: /^年轻人群25-40/ })).toBeNull()
    fireEvent.click(shelf)
    expect(screen.getByRole('radio', { name: /^年轻人群25-40/ })).toBeTruthy()
  })

  it('headlines a renamed shelf in Chinese only and leaves the other shelves composed', async () => {
    const renamed = TEMPLATES.map(template => template.category.id === 'it-cap'
      ? { ...template, shelfName: { zh: '型麦-IT街头帽' } } : template)
    const chinese = renderChip({ listTemplates: vi.fn(async () => renamed) })
    openPanel()
    fireEvent.click(radio('详情图'))

    expect(await screen.findByText('型麦-IT街头帽')).toBeTruthy()
    // The original composed heading is replaced, not shown beside the override.
    expect(screen.queryByText('型麦-IT棒球帽')).toBeNull()
    // Scarf shelves live under Beta until expanded; composed brand-category heading still applies.
    fireEvent.click(await screen.findByText('Beta 实验模板（4）'))
    expect(screen.getByText('型麦-围巾')).toBeTruthy()
    chinese.view.unmount()

    renderChip({ listTemplates: vi.fn(async () => renamed), dictionary: en })
    fireEvent.click(screen.getByRole('button', { name: en['chip.open.aria'] }))
    fireEvent.click(radio(en['range.images']))

    expect(await screen.findByText('SHOMARNE IT baseball cap')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'SHOMARNE IT baseball cap, 1 templates' }).textContent).toContain('(1)')
    expect(screen.getByText('Provider: 周强')).toBeTruthy()
    expect(screen.queryByText('型麦-IT街头帽')).toBeNull()
  })

  it('keeps 主图＋SKU template-free and never asks for the catalog', () => {
    const { setDraft, listTemplates } = renderChip()
    openPanel()

    fireEvent.click(radio('123'))
    expect(screen.queryByRole('radio', { name: /^男女街头穿搭/ })).toBeNull()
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
    fireEvent.click(await screen.findByText('Beta 实验模板（4）'))
    fireEvent.click(await screen.findByRole('radio', { name: /^男女街头穿搭/ }))

    expect(radio('整套')).toHaveProperty('checked', true)
    fireEvent.click(fill())
    expect(setDraft).toHaveBeenLastCalledWith(
      '请制作商品套图：123\n生成范围：整套（range=all）\n详情模板：男女街头穿搭（workflowId=hat-it-street-style-v1）',
    )
  })

  it('offers the scarf templates for 详情图 only, and says why elsewhere', async () => {
    renderChip()
    openPanel()

    fireEvent.click(radio('123'))
    fireEvent.click(radio('整套'))
    fireEvent.click(await screen.findByText('Beta 实验模板（4）'))
    await waitFor(() => { expect(radio('围巾·通用')).toHaveProperty('disabled', true) })
    expect(radio('皮卡·围巾')).toHaveProperty('disabled', true)
    expect(radio('马克华菲·围巾')).toHaveProperty('disabled', true)
    expect(screen.getAllByText('不适用于「整套」')).toHaveLength(3)
    expect(radio('男女街头穿搭')).toHaveProperty('disabled', false)

    fireEvent.click(radio('详情图'))

    expect(radio('围巾·通用')).toHaveProperty('disabled', false)
    expect(radio('皮卡·围巾')).toHaveProperty('disabled', false)
    fireEvent.click(radio('马克华菲·围巾'))
    expect(radio('马克华菲·围巾')).toHaveProperty('checked', true)
  })

  it('clears a template the new range cannot use and asks for another', async () => {
    renderChip()
    openPanel()

    fireEvent.click(radio('123'))
    fireEvent.click(radio('详情图'))
    fireEvent.click(await screen.findByText('Beta 实验模板（4）'))
    fireEvent.click(await screen.findByRole('radio', { name: /^围巾·通用/ }))
    fireEvent.click(radio('整套'))

    expect(screen.getByText('模板已清空，请为「整套」重新选择。')).toBeTruthy()
    expect(radio('围巾·通用')).toHaveProperty('checked', false)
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

    expect(await screen.findByText('模板已清空，请为「整套」重新选择。')).toBeTruthy()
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

    fireEvent.click(await screen.findByText('Beta 实验模板（4）'))
    fireEvent.click(await screen.findByRole('radio', { name: /^男女街头穿搭/ }))
    expect(screen.queryByText('请选择详情模板')).toBeNull()
    // With nothing missing, the footer reads the pending selection back.
    expect(screen.getByText('123 · 整套 · 男女街头穿搭')).toBeTruthy()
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
    fireEvent.click(await screen.findByText('Beta 实验模板（4）'))
    fireEvent.click(await screen.findByRole('radio', { name: /^男女街头穿搭/ }))

    expect(fill()).toHaveProperty('disabled', false)
  })

  it('enlarges a template preview without closing the panel behind it', async () => {
    renderChip()
    openPanel()

    fireEvent.click(radio('123'))
    fireEvent.click(radio('整套'))
    fireEvent.click(await screen.findByText('Beta 实验模板（4）'))
    fireEvent.click(await screen.findByRole('button', { name: '放大预览：男女街头穿搭' }))

    expect(screen.getByRole('dialog', { name: '模板预览' })).toBeTruthy()
    expect(panel()).toBeTruthy()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '模板预览' })).toBeNull()
    expect(panel()).toBeTruthy()
  })

  it('pages every sample of a template and leaves a single sample without paging controls', async () => {
    renderChip()
    openPanel()
    fireEvent.click(radio('123'))
    fireEvent.click(radio('详情图'))

    fireEvent.click(await screen.findByRole('button', { name: '放大预览：年轻人群25-40' }))
    const single = screen.getByRole('dialog', { name: '模板预览' })
    expect(within(single).getByRole('img', { name: '年轻人群25-40' })).toHaveProperty('src', 'data:image/jpeg;base64,AA==')
    expect(within(single).queryByRole('button', { name: '上一张' })).toBeNull()
    expect(within(single).queryByRole('button', { name: '下一张' })).toBeNull()
    expect(within(single).queryByText('第 1 / 共 1 张')).toBeNull()
    fireEvent.click(within(single).getByRole('button', { name: '关闭预览' }))
    expect(screen.queryByRole('dialog', { name: '模板预览' })).toBeNull()
    expect(panel()).toBeTruthy()

    fireEvent.click(await screen.findByText('Beta 实验模板（4）'))
    const card = screen.getByRole('button', { name: '放大预览：男女街头穿搭' })
    expect(within(card).getByRole('img')).toHaveProperty('src', 'data:image/jpeg;base64,AA==')
    fireEvent.click(card)
    const dialog = screen.getByRole('dialog', { name: '模板预览' })
    const shown = (): HTMLElement => within(dialog).getByRole('img', { name: '男女街头穿搭' })
    expect(shown()).toHaveProperty('src', 'data:image/jpeg;base64,QQ==')
    expect(within(dialog).getByText('第 1 / 共 3 张')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: '下一张' }))
    expect(shown()).toHaveProperty('src', 'data:image/jpeg;base64,Qg==')
    expect(within(dialog).getByText('第 2 / 共 3 张')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: '第 3 张' }))
    expect(shown()).toHaveProperty('src', 'data:image/jpeg;base64,Qc==')
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(shown()).toHaveProperty('src', 'data:image/jpeg;base64,Qg==')
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(shown()).toHaveProperty('src', 'data:image/jpeg;base64,QQ==')
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(shown()).toHaveProperty('src', 'data:image/jpeg;base64,Qc==')
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(shown()).toHaveProperty('src', 'data:image/jpeg;base64,QQ==')
    fireEvent.click(within(dialog).getByRole('button', { name: '上一张' }))
    expect(shown()).toHaveProperty('src', 'data:image/jpeg;base64,Qc==')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: '模板预览' })).toBeNull()
    expect(panel()).toBeTruthy()
  })

  it('loads template gallery thumbnails separately from the selected full image', async () => {
    const sample = 'api/product-pipeline/template-preview?workflow=hat&file=one.jpg&version=abc'
    const template = TEMPLATES.find(item => item.workflowId === 'hat-it-street-style-v1')!
    renderChip({ listTemplates: async () => [{ ...template, previews: [sample, sample.replace('one.jpg', 'two.jpg')] }] })
    openPanel()
    fireEvent.click(radio('123'))
    fireEvent.click(radio('详情图'))
    fireEvent.click(await screen.findByText('Beta 实验模板（1）'))
    fireEvent.click(screen.getByRole('button', { name: '放大预览：男女街头穿搭' }))
    const dialog = screen.getByRole('dialog', { name: '模板预览' })
    // Full lightbox preview asks for w=1600; gallery thumbs keep &thumb=1 on the original query.
    expect(within(dialog).getByRole('img', { name: '男女街头穿搭' }).getAttribute('src')).toBe(`${sample}&w=1600`)
    expect(within(within(dialog).getByRole('button', { name: '第 1 张' })).getByRole('presentation').getAttribute('src')).toBe(`${sample}&thumb=1`)
  })

  it('offers a catalog refresh when a template preview fails and removes unavailable templates', async () => {
    const template = TEMPLATES.find(item => item.workflowId === 'hat-it-street-style-v1')!
    const listTemplates = vi.fn().mockResolvedValueOnce([template]).mockResolvedValueOnce([])
    renderChip({ listTemplates })
    openPanel()
    fireEvent.click(radio('123'))
    fireEvent.click(radio('详情图'))
    fireEvent.click(await screen.findByText('Beta 实验模板（1）'))
    fireEvent.click(screen.getByRole('button', { name: '放大预览：男女街头穿搭' }))
    const dialog = screen.getByRole('dialog', { name: '模板预览' })
    fireEvent.error(within(dialog).getByRole('img', { name: '男女街头穿搭' }))
    expect(screen.queryByRole('dialog', { name: '模板预览' })).toBeNull()
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('模板图片加载失败')
    fireEvent.click(within(alert).getByRole('button', { name: '刷新模板' }))
    await screen.findByText('暂无可用模板')
    expect(screen.queryByText('模板图片加载失败，请刷新模板后重试')).toBeNull()
    expect(screen.queryByRole('button', { name: '放大预览：男女街头穿搭' })).toBeNull()
    expect(listTemplates).toHaveBeenCalledTimes(2)
  })

  it('reloads a failed card even when its refreshed image URL is unchanged', async () => {
    renderChip()
    openPanel()
    fireEvent.click(radio('123'))
    fireEvent.click(radio('详情图'))
    const card = await screen.findByRole('button', { name: '放大预览：年轻人群25-40' })
    const image = within(card).getByRole('img')
    fireEvent.error(image)
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: '刷新模板' }))
    const refreshed = await screen.findByRole('button', { name: '放大预览：年轻人群25-40' })
    expect(within(refreshed).getByRole('img')).not.toBe(image)
    expect(screen.queryByText('模板图片加载失败，请刷新模板后重试')).toBeNull()
  })

  it('enlarges the card image when a template has no sample list', async () => {
    const [single] = TEMPLATES
    renderChip({ listTemplates: async () => [{ ...single!, previews: [] }] })
    openPanel()
    fireEvent.click(radio('123'))
    fireEvent.click(radio('详情图'))
    fireEvent.click(await screen.findByRole('button', { name: '放大预览：年轻人群25-40' }))
    const dialog = screen.getByRole('dialog', { name: '模板预览' })
    expect(within(dialog).getByRole('img', { name: '年轻人群25-40' })).toHaveProperty('src', 'data:image/jpeg;base64,AA==')
    expect(within(dialog).queryByRole('button', { name: '上一张' })).toBeNull()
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

    fireEvent.click(await screen.findByText('Beta 实验模板（4）'))
    fireEvent.click(await screen.findByRole('radio', { name: /^围巾·通用/ }))
    fireEvent.click(fill())
    act(() => { composer.type('更新后的要求') })
    expect(screen.queryByRole('button', { name: '替换草稿' })).toBeNull()
    fireEvent.click(fill())
    fireEvent.click(screen.getByRole('button', { name: '替换草稿' }))
    expect(setDraft).toHaveBeenCalledTimes(1)
    expect(setDraft).toHaveBeenCalledWith(expect.stringContaining('workflowId=scarf-universal-v1'))
  })

  it('blocks confirmation while refreshing a selected template catalog', async () => {
    let finish!: (value: readonly ProductTemplateChoice[]) => void
    const listTemplates = vi.fn().mockResolvedValueOnce(TEMPLATES)
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    const { setDraft } = renderChip({ listTemplates, draft: '保留我的要求' })
    openPanel()
    fireEvent.click(radio('123'))
    fireEvent.click(radio('详情图'))
    fireEvent.click(await screen.findByText('Beta 实验模板（4）'))
    fireEvent.click(await screen.findByRole('radio', { name: /^围巾·通用/ }))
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
    expect(instance.getSnapshot()).toEqual({ selectedPath: null, range: 'main-sku', workflowId: null, mainBackend: null })
  })
})

describe('product-pipeline client entry', () => {
  it('declares the expected inject list', () => {
    expect(inject).toEqual(['slots', 'remote', 'sessions', 'locale', 'conversation', 'uiConversation', 'uiWorkspace'])
  })

  it('waits for the Remote mount before registering the composer tool chip', async () => {
    const registers: { name: string; id?: string; key?: string }[] = []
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
        register: (spec: { name: string; id?: string; key?: string }, _component: unknown) => {
          registers.push({
            name: spec.name,
            ...(spec.id === undefined ? {} : { id: spec.id }),
            ...(spec.key === undefined ? {} : { key: spec.key }),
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
    const loading = mountProductPipeline(ctx as never, CONTRIBUTION)
    expect(ctx.remote.$mount).toHaveBeenCalled()
    expect(registers).toEqual([])

    resolveMount()
    await loading
    expect(registers).toEqual([
      { name: 'conversation.chat.node', key: 'product-pipeline-result' },
      { name: 'conversation.input.left', id: 'product-pipeline' },
      { name: 'conversation.chat.node', key: 'logo-removal-result' },
    ])
  })

  it('caches listCandidates Remote results across calls and routes focus requests', async () => {
    let injected: {
      listCandidates?: (force?: boolean, browseFolder?: string) => Promise<ProductPipelineListCandidatesValue>
      getCachedCandidates?: (browseFolder?: string) => ProductPipelineListCandidatesValue | null
      listTemplates?: (force?: boolean) => Promise<readonly ProductTemplateChoice[]>
      setFocus?: (id: string | null) => void
    } | undefined
    const remoteList = vi.fn(async () => ({
      ok: true as const,
      value: {
        ok: true as const,
        value: { browseFolders: [], candidates: [{ relativePath: 'sku-1', hasPublishedOutput: false }] },
      },
    }))
    const setToolFocus = vi.fn()
    const remoteTemplates = vi.fn(async () => ({ ok: true, value: { ok: true, value: { templates: [] } } }))
    const ctx = {
      remote: { $mount: vi.fn() },
      get: vi.fn(() => ({ listCandidates: remoteList, listTemplates: remoteTemplates })),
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
    await mountProductPipeline(ctx as never, CONTRIBUTION)
    await expect(injected?.listCandidates?.()).resolves.toEqual({
      browseFolders: [], candidates: [{ relativePath: 'sku-1', hasPublishedOutput: false }],
    })
    await expect(injected?.listCandidates?.()).resolves.toEqual({
      browseFolders: [], candidates: [{ relativePath: 'sku-1', hasPublishedOutput: false }],
    })
    expect(remoteList).toHaveBeenCalledOnce()
    expect(injected?.getCachedCandidates?.()).toEqual({
      browseFolders: [], candidates: [{ relativePath: 'sku-1', hasPublishedOutput: false }],
    })
    expect(ctx.get).toHaveBeenCalledWith('remote.productPipeline')
    await Promise.all([injected?.listCandidates?.(false, 'brand/A'), injected?.listCandidates?.(false, 'brand/A')])
    expect(remoteList).toHaveBeenCalledTimes(2)
    expect(remoteList).toHaveBeenLastCalledWith({ browseFolder: 'brand/A' })
    await injected?.listCandidates?.(false, 'brand/B')
    expect(remoteList).toHaveBeenCalledTimes(3)
    await injected?.listCandidates?.(false, 'brand/A')
    expect(remoteList).toHaveBeenCalledTimes(3)
    await injected?.listCandidates?.(true, 'brand/A')
    expect(remoteList).toHaveBeenCalledTimes(4)
    await Promise.all([injected?.listTemplates?.(), injected?.listTemplates?.()])
    expect(remoteTemplates).toHaveBeenCalledOnce()
    await injected?.listTemplates?.()
    expect(remoteTemplates).toHaveBeenCalledOnce()
    await injected?.listTemplates?.(true)
    expect(remoteTemplates).toHaveBeenCalledTimes(2)

    injected?.setFocus?.('product-pipeline')
    expect(setToolFocus).toHaveBeenCalledWith('session-1', 'product-pipeline')
  })

  it('surfaces both template catalog Remote failures and refetches once they clear', async () => {
    let injected: {
      listTemplates?: (force?: boolean) => Promise<readonly ProductTemplateChoice[]>
    } | undefined
    const responses = [
      { ok: false as const, error: { message: 'remote offline' } },
      { ok: true as const, value: { ok: false as const, error: { message: 'no verified template' } } },
      { ok: true as const, value: { ok: true as const, value: { templates: [] } } },
    ]
    let call = 0
    const remoteTemplates = vi.fn(async () => {
      const response = responses[Math.min(call, responses.length - 1)]
      call += 1
      return response
    })
    const remoteList = vi.fn(async () => ({
      ok: true as const,
      value: { ok: true as const, value: { browseFolders: [], candidates: [] } },
    }))
    const ctx = {
      remote: { $mount: vi.fn() },
      get: vi.fn(() => ({
        listTemplates: remoteTemplates,
        listCandidates: remoteList,
      })),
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
          set: vi.fn(),
          storeFor: () => ({ getSnapshot: () => null, subscribe: () => () => undefined }),
        },
        composerToolRoster: () => ({ getSnapshot: () => [], subscribe: () => () => undefined }),
      },
      sessions: {},
    }
    await mountProductPipeline(ctx as never, CONTRIBUTION)

    await expect(injected?.listTemplates?.()).rejects.toThrow('remote offline')
    await expect(injected?.listTemplates?.()).rejects.toThrow('no verified template')
    await expect(injected?.listTemplates?.()).resolves.toEqual([])
    await expect(injected?.listTemplates?.()).resolves.toEqual([])
    expect(remoteTemplates).toHaveBeenCalledTimes(3)
  })
})


const PARAMETER_TEMPLATES: readonly ProductTemplateChoice[] = [{
  ...TEMPLATES[0]!, workflowId: 'hat-closeup-ulzzang-v2', parameterPage: { width: 790, height: 681 },
}]
const REQUIRED_PARAMETER_TEMPLATE: ProductTemplateChoice = {
  ...TEMPLATES[2]!, workflowId: 'scarf-universal-v1',
  name: { zh: '围巾通用模板', en: 'Universal scarf' },
  parameterPage: { width: 790, height: 730, alwaysPresent: true,
    layout: { left: 470, top: 245, width: 240, rowHeight: 43, fontSize: 28 } },
}
const SMALL_REQUIRED_PARAMETER_TEMPLATE: ProductTemplateChoice = {
  ...REQUIRED_PARAMETER_TEMPLATE, parameterPage: { width: 790, height: 150, alwaysPresent: true },
}
const EMPTY_PARAMETERS: ProductParameters = { code: '', brand: '', name: '', material: '', size: '' }
const REVISION_ID = '00000000-0000-4000-8000-000000000001' as ProductParameterVersionId
const parameterSeed = { relativePath: '123', range: 'images' as const, workflowId: 'hat-closeup-ulzzang-v2' }

async function openParameterEditor(): Promise<void> {
  openPanel()
  fireEvent.click(await screen.findByRole('button', { name: '编辑参数' }))
}

it('saves exactly the confirmed five facts before filling the draft; empty fields remain explicit', async () => {
  const parameters = { ...EMPTY_PARAMETERS, code: '123', material: '主面料100%棉\n里料100%聚酯纤维' }
  const saved = Promise.withResolvers<{ id: ProductParameterVersionId; confirmedAt: number; parameters: ProductParameters }>()
  const saveParameters = vi.fn(() => saved.promise)
  const { setDraft } = renderChip({ seed: parameterSeed, listTemplates: async () => PARAMETER_TEMPLATES, saveParameters })
  await openParameterEditor()
  const code = await screen.findByLabelText<HTMLInputElement>('商品编号')
  await waitFor(() =>{  expect((code).disabled).toBe(false) })
  fireEvent.change(code, { target: { value: ' 123 ' } })
  fireEvent.change(screen.getByLabelText<HTMLTextAreaElement>('商品材质'), { target: { value: parameters.material } })
  fireEvent.click(screen.getByRole('button', { name: '填入输入框' }))
  await waitFor(() =>{  expect(saveParameters).toHaveBeenCalledWith({ relativePath: '123', parameters }) })
  expect(setDraft).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: '关闭设置面板' }).hasAttribute('disabled')).toBe(true)
  await act(async () => { saved.resolve({ id: REVISION_ID, confirmedAt: 1, parameters }) })
  await waitFor(() =>{  expect(setDraft).toHaveBeenCalled() })
  expect(setDraft.mock.calls[0]?.[0]).toContain('产品参数（parameters）：' + JSON.stringify(parameters))
})

it('retains edits after a failed save and cancels without saving them', async () => {
  const saveParameters = vi.fn().mockRejectedValueOnce(new Error('disk full')).mockResolvedValue({ id: REVISION_ID, confirmedAt: 1, parameters: EMPTY_PARAMETERS })
  const { setDraft } = renderChip({ seed: parameterSeed, listTemplates: async () => PARAMETER_TEMPLATES, saveParameters })
  await openParameterEditor()
  const material = await screen.findByLabelText<HTMLTextAreaElement>('商品材质')
  await waitFor(() =>{  expect((material).disabled).toBe(false) })
  fireEvent.change(material, { target: { value: '棉' } })
  fireEvent.click(screen.getByRole('button', { name: '填入输入框' }))
  await screen.findByText(zh['parameters.save.failed'])
  expect((screen.getByLabelText<HTMLTextAreaElement>('商品材质')).value).toBe('棉')
  expect(setDraft).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '填入输入框' }))
  await waitFor(() =>{  expect(saveParameters).toHaveBeenCalledTimes(2) })
  await waitFor(() =>{  expect(setDraft).toHaveBeenCalled() })
  cleanup()
  const cancelled = vi.fn()
  renderChip({ seed: parameterSeed, listTemplates: async () => PARAMETER_TEMPLATES, saveParameters: cancelled })
  await openParameterEditor()
  await screen.findByLabelText<HTMLTextAreaElement>('商品材质')
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(cancelled).not.toHaveBeenCalled()
})

it('copies a different product while preserving this product code and restores a historical revision as pending edits', async () => {
  const current = { ...EMPTY_PARAMETERS, code: '123', material: '棉' }
  const previous = { ...current, material: '羊毛' }
  const other = { ...EMPTY_PARAMETERS, code: '456', brand: '名创优品', material: '聚酯纤维' }
  const parameterHistory = vi.fn(async ({ relativePath }: ProductParameterHistoryRequest) => relativePath === undefined
    ? [{ relativePath: 'brand/456', versions: [{ id: REVISION_ID, confirmedAt: 2, parameters: other }] }]
    : [{ relativePath, versions: [{ id: REVISION_ID, confirmedAt: 2, parameters: current },
      { id: '00000000-0000-4000-8000-000000000002' as ProductParameterVersionId, confirmedAt: 1, parameters: previous }] }])
  const saveParameters = vi.fn()
  renderChip({ seed: parameterSeed, listTemplates: async () => PARAMETER_TEMPLATES, parameterHistory, saveParameters })
  await openParameterEditor()
  await waitFor(() =>{  expect((screen.getByLabelText<HTMLInputElement>('商品编号')).value).toBe('123') })
  fireEvent.click(screen.getByRole('button', { name: '复用其他货号' }))
  fireEvent.click(await screen.findByRole('button', { name: 'brand/456' }))
  expect((screen.getByLabelText<HTMLInputElement>('商品编号')).value).toBe('123')
  expect((screen.getByLabelText<HTMLInputElement>('商品品牌')).value).toBe('名创优品')
  fireEvent.click(screen.getByRole('button', { name: '历史版本' }))
  fireEvent.click(screen.getAllByRole('button', { name: '恢复到表单' })[1]!)
  expect((screen.getByLabelText<HTMLTextAreaElement>('商品材质')).value).toBe('羊毛')
  expect(saveParameters).not.toHaveBeenCalled()
})

it('does not apply an older history response after switching the product', async () => {
  const first = Promise.withResolvers<Awaited<ReturnType<ProductPipelineChipProps['parameterHistory']>>>()
  const parameterHistory = vi.fn(({ relativePath }: ProductParameterHistoryRequest) => relativePath === '123' ? first.promise
    : Promise.resolve([{ relativePath: 'brand/456', versions: [{
      id: REVISION_ID, confirmedAt: 1, parameters: { ...EMPTY_PARAMETERS, code: '456' },
    }] }]))
  renderChip({ seed: parameterSeed, listTemplates: async () => PARAMETER_TEMPLATES, parameterHistory })
  await openParameterEditor()
  await waitFor(() =>{  expect(parameterHistory).toHaveBeenCalledWith({ relativePath: '123' }) })
  fireEvent.click(screen.getByRole('radio', { name: /brand\/456/u }))
  await waitFor(() =>{  expect((screen.getByLabelText<HTMLInputElement>('商品编号')).value).toBe('456') })
  await act(async () => { first.resolve([{ relativePath: '123', versions: [{ id: REVISION_ID, confirmedAt: 1, parameters: { ...EMPTY_PARAMETERS, code: '123' } }] }]) })
  expect((screen.getByLabelText<HTMLInputElement>('商品编号')).value).toBe('456')
})

it('blocks text that cannot fit the parameter page and confirms an empty snapshot', async () => {
  const saveParameters = vi.fn(async () => ({ id: REVISION_ID, confirmedAt: 1, parameters: EMPTY_PARAMETERS }))
  renderChip({ seed: parameterSeed, listTemplates: async () => PARAMETER_TEMPLATES, saveParameters })
  await openParameterEditor()
  const material = await screen.findByLabelText<HTMLTextAreaElement>('商品材质')
  await waitFor(() =>{  expect((material).disabled).toBe(false) })
  fireEvent.change(material, { target: { value: '棉'.repeat(1000) } })
  expect(screen.getByRole('button', { name: '填入输入框' }).hasAttribute('disabled')).toBe(true)
  fireEvent.change(material, { target: { value: '' } })
  fireEvent.click(screen.getByRole('button', { name: '填入输入框' }))
  await waitFor(() =>{  expect(saveParameters).toHaveBeenCalledWith({ relativePath: '123', parameters: EMPTY_PARAMETERS }) })
})

it('includes a required blank page and sends its empty parameter snapshot', async () => {
  const saveParameters = vi.fn(async () => ({ id: REVISION_ID, confirmedAt: 1, parameters: EMPTY_PARAMETERS }))
  const { setDraft } = renderChip({
    seed: { ...parameterSeed, workflowId: REQUIRED_PARAMETER_TEMPLATE.workflowId },
    listTemplates: async () => [REQUIRED_PARAMETER_TEMPLATE],
    saveParameters,
  })
  openPanel()

  await screen.findByRole('button', { name: '编辑参数' })
  expect(screen.getByRole('tab', { name: '产品参数' })).toBeTruthy()
  expect(screen.queryByRole('tab', { name: '产品参数（可选）' })).toBeNull()
  expect(await screen.findByText('空白参数页仍会生成。')).toBeTruthy()
  expect(screen.getByText('含参数页')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: '编辑参数' }))
  const toggle = screen.getByRole<HTMLInputElement>('checkbox', { name: '本次生成参数页' })
  await waitFor(() => { expect(toggle.checked).toBe(true) })
  expect(toggle.disabled).toBe(true)
  const material = screen.getByLabelText<HTMLTextAreaElement>('商品材质')
  expect(material.value).toBe('')
  expect(material.disabled).toBe(false)
  expect(screen.getByText('五项标签始终保留，未填写的值留空；全部留空也会生成参数页。')).toBeTruthy()

  fireEvent.click(fill())
  await waitFor(() => { expect(saveParameters).toHaveBeenCalledWith({ relativePath: '123', parameters: EMPTY_PARAMETERS }) })
  await waitFor(() => { expect(setDraft).toHaveBeenCalled() })
  expect(setDraft.mock.calls[0]?.[0]).toContain('产品参数（parameters）：' + JSON.stringify(EMPTY_PARAMETERS))
})

it('reserves blank rows when checking a required page against its template capacity', async () => {
  renderChip({
    seed: { ...parameterSeed, workflowId: SMALL_REQUIRED_PARAMETER_TEMPLATE.workflowId },
    listTemplates: async () => [SMALL_REQUIRED_PARAMETER_TEMPLATE],
  })
  openPanel()
  await screen.findByRole('button', { name: '编辑参数' })

  expect(await screen.findByRole('alert')).toHaveProperty('textContent', '「商品编号」内容超出参数页容量，请缩短填写内容')
  expect(fill().hasAttribute('disabled')).toBe(true)
})

it('keeps entered facts inside the template artwork rows before allowing submission', async () => {
  renderChip({ seed: { ...parameterSeed, workflowId: REQUIRED_PARAMETER_TEMPLATE.workflowId },
    listTemplates: async () => [REQUIRED_PARAMETER_TEMPLATE] })
  await openParameterEditor()
  const material = await screen.findByLabelText<HTMLTextAreaElement>('商品材质')
  await waitFor(() => { expect(material.disabled).toBe(false) })
  for (const value of ['棉\n聚酯纤维\n羊毛', '棉'.repeat(50)]) {
    fireEvent.change(material, { target: { value } })
    await waitFor(() => { expect(fill().hasAttribute('disabled')).toBe(true) })
    expect(screen.getByRole('alert').textContent).toContain('商品材质')
  }
  for (const value of ['棉\n聚酯纤维', '69.6%聚酯纤维 22%腈纶 5%绵羊毛 3.4%氨纶', '100%聚酯纤维']) {
    fireEvent.change(material, { target: { value } })
    await waitFor(() => { expect(fill().hasAttribute('disabled')).toBe(false) })
  }
})

it('keeps an optional page disabled when switching through a required template', async () => {
  const parameters = { ...EMPTY_PARAMETERS, code: '123', material: '棉' }
  const saveParameters = vi.fn(async () => ({ id: REVISION_ID, confirmedAt: 1, parameters }))
  const templates = [PARAMETER_TEMPLATES[0]!, REQUIRED_PARAMETER_TEMPLATE]
  const { setDraft } = renderChip({
    seed: parameterSeed,
    listTemplates: async () => templates,
    parameterHistory: async ({ relativePath }) => relativePath === undefined ? [] : [{
      relativePath,
      versions: [{ id: REVISION_ID, confirmedAt: 1, parameters }],
    }],
    saveParameters,
  })
  await openParameterEditor()
  const optionalToggle = screen.getByRole<HTMLInputElement>('checkbox', { name: '本次生成参数页' })
  await waitFor(() => { expect(optionalToggle.disabled).toBe(false) })
  fireEvent.click(optionalToggle)
  fireEvent.click(fill())
  await waitFor(() => { expect(setDraft).toHaveBeenCalled() })
  expect(setDraft.mock.calls[0]?.[0]).not.toContain('产品参数（parameters）')

  fireEvent.click(screen.getByRole('button', { name: '编辑商品套图设置' }))
  // Required scarf template has no stable release tag, so it sits under Beta until expanded.
  fireEvent.click(await screen.findByText('Beta 实验模板（1）'))
  fireEvent.click(radio('围巾通用模板'))
  fireEvent.click(await screen.findByRole('button', { name: '编辑参数' }))
  const requiredToggle = screen.getByRole<HTMLInputElement>('checkbox', { name: '本次生成参数页' })
  await waitFor(() => { expect(requiredToggle.checked).toBe(true) })
  expect(requiredToggle.disabled).toBe(true)
  expect(screen.getByLabelText<HTMLTextAreaElement>('商品材质').value).toBe('棉')

  fireEvent.click(screen.getByRole('button', { name: '返回生成设置' }))
  fireEvent.click(radio('年轻人群25-40'))
  fireEvent.click(await screen.findByRole('button', { name: '编辑参数' }))
  const restoredToggle = screen.getByRole<HTMLInputElement>('checkbox', { name: '本次生成参数页' })
  expect(restoredToggle.checked).toBe(false)
  expect(restoredToggle.disabled).toBe(false)
  expect(screen.queryByRole('textbox', { name: '商品材质' })).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: '返回生成设置' }))
  // Beta stays open from the earlier expand; do not toggle it closed.
  fireEvent.click(radio('围巾通用模板'))
  fireEvent.click(await screen.findByRole('button', { name: '编辑参数' }))
  fireEvent.click(fill())
  await waitFor(() => { expect(setDraft).toHaveBeenCalledTimes(2) })
  expect(setDraft.mock.calls[1]?.[0]).toContain('产品参数（parameters）：' + JSON.stringify(parameters))
})

it('opens with a parameter summary and retains edits across views and product switches', async () => {
  renderChip({ seed: parameterSeed, listTemplates: async () => PARAMETER_TEMPLATES })
  openPanel()
  expect(screen.getByRole('tabpanel', { name: '生成设置' })).toBeTruthy()
  expect(screen.queryByRole('textbox', { name: '商品编号' })).toBeNull()
  fireEvent.click(await screen.findByRole('button', { name: '编辑参数' }))
  const material = screen.getByRole('textbox', { name: '商品材质' })
  await waitFor(() => { expect(material.hasAttribute('disabled')).toBe(false) })
  fireEvent.change(material, { target: { value: '水洗棉' } })
  fireEvent.click(screen.getByRole('button', { name: '返回生成设置' }))
  expect(within(screen.getByRole('tabpanel', { name: '生成设置' })).getByText('水洗棉')).toBeTruthy()
  fireEvent.click(screen.getByRole('tab', { name: '产品参数（可选）' }))
  fireEvent.click(radio('brand/456'))
  await waitFor(() => { expect(screen.getByRole('textbox', { name: '商品材质' }).hasAttribute('disabled')).toBe(false) })
  fireEvent.change(screen.getByRole('textbox', { name: '商品材质' }), { target: { value: '羊毛' } })
  fireEvent.click(radio('123'))
  await waitFor(() => { expect(screen.getByRole('textbox', { name: '商品材质' }).getAttribute('aria-invalid')).not.toBe('true') })
  expect(screen.getByLabelText<HTMLTextAreaElement>('商品材质').value).toBe('水洗棉')
})

it('omits a disabled parameter page from the draft while saving and retaining its facts', async () => {
  const parameters = { ...EMPTY_PARAMETERS, code: '123', material: '棉' }
  const saveParameters = vi.fn(async () => ({ id: REVISION_ID, confirmedAt: 1, parameters }))
  const parameterHistory = vi.fn(async () => [{ relativePath: '123', versions: [{ id: REVISION_ID, confirmedAt: 1, parameters }] }])
  const { setDraft } = renderChip({ seed: parameterSeed, listTemplates: async () => PARAMETER_TEMPLATES, saveParameters, parameterHistory })
  await openParameterEditor()
  const toggle = screen.getByRole('checkbox', { name: '本次生成参数页' })
  await waitFor(() => { expect(toggle.hasAttribute('disabled')).toBe(false) })
  fireEvent.click(toggle)
  expect(screen.queryByRole('textbox', { name: '商品材质' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '填入输入框' }))
  await waitFor(() => { expect(setDraft).toHaveBeenCalled() })
  expect(saveParameters).toHaveBeenCalledWith({ relativePath: '123', parameters })
  expect(setDraft.mock.calls[0]?.[0]).not.toContain('产品参数（parameters）')
  fireEvent.click(screen.getByRole('button', { name: '编辑商品套图设置' }))
  fireEvent.click(await screen.findByRole('button', { name: '编辑参数' }))
  await waitFor(() => { expect(screen.getByRole('checkbox', { name: '本次生成参数页' }).hasAttribute('disabled')).toBe(false) })
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: '本次生成参数页' }).checked).toBe(false)
  fireEvent.click(screen.getByRole('checkbox', { name: '本次生成参数页' }))
  expect(screen.getByLabelText<HTMLTextAreaElement>('商品材质').value).toBe('棉')
})

it('limits parameter loading and reuse to the operations root', async () => {
  const brandFolder = '【商品套图-原图-运营】'
  const relativePath = `${brandFolder}/62610245围巾`
  const catalog = { browseFolders: [], browseRootLabels: [brandFolder], candidates: [] }
  const parameterHistory = vi.fn(async () => [])
  renderChip({ seed: { ...parameterSeed, relativePath }, listTemplates: async () => PARAMETER_TEMPLATES,
    getCachedCandidates: () => catalog, listCandidates: async () => catalog, parameterHistory })
  await openParameterEditor()
  const reuse = screen.getByRole('button', { name: '复用其他货号' })
  await waitFor(() => { expect(reuse.hasAttribute('disabled')).toBe(false) })
  expect(parameterHistory).toHaveBeenCalledWith({ relativePath, brandFolder })
  fireEvent.click(reuse)
  await waitFor(() => { expect(parameterHistory).toHaveBeenCalledWith({ brandFolder }) })
})

it('requests copy history for the selected brand and clears the selected product when browsing another brand', async () => {
  const relativePath = '型麦-得物-品牌/原图/123'
  const catalog: ProductPipelineListCandidatesValue = {
    browseFolders: ['型麦-得物-品牌/原图', 'IT-GZO-品牌/原图'],
    candidates: [{ relativePath, hasPublishedOutput: false }],
  }
  const parameterHistory = vi.fn(async () => [])
  renderChip({ seed: { ...parameterSeed, relativePath }, listTemplates: async () => PARAMETER_TEMPLATES,
    getCachedCandidates: () => catalog, listCandidates: vi.fn(async () => catalog), parameterHistory })
  await openParameterEditor()
  await waitFor(() => { expect(screen.getByRole('button', { name: '复用其他货号' }).hasAttribute('disabled')).toBe(false) })
  expect(parameterHistory).toHaveBeenCalledWith({ relativePath, brandFolder: '型麦-得物-品牌' })
  fireEvent.click(screen.getByRole('button', { name: '复用其他货号' }))
  await waitFor(() => { expect(parameterHistory).toHaveBeenCalledWith({ brandFolder: '型麦-得物-品牌' }) })
  expect(screen.queryByRole('textbox', { name: '商品编号' })).toBeNull()
  expect(within(screen.getByRole('tabpanel', { name: '产品参数（可选）' })).getByText('历史范围：型麦-得物-品牌')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '返回上一级' }))
  fireEvent.click(screen.getByRole('button', { name: '返回上一级' }))
  fireEvent.click(screen.getByRole('button', { name: 'IT-GZO-品牌' }))
  await waitFor(() => { expect(screen.queryByRole('button', { name: '历史版本' })).toBeNull() })
  expect(screen.getByRole('button', { name: '填入输入框' }).hasAttribute('disabled')).toBe(true)
})

describe('product-pipeline upload Hosts', () => {
  afterEach(() => { cleanup() })

  const UPLOAD_FOLDER = '上传/商品'
  const UPLOAD_HOST = {
    mainBackend: 'cloud' as const,
    cloudMainModel: 'gpt-image-2.5',
    upload: { folder: UPLOAD_FOLDER, route: 'api/product-pipeline/upload', maxFileBytes: 1024 * 1024, maxFiles: 2 },
    downloadRoute: 'api/product-pipeline/download',
  }

  it('uploads originals into the upload folder and selects the new product', async () => {
    const before: ProductPipelineListCandidatesValue = {
      browseFolders: [UPLOAD_FOLDER],
      candidates: [{ relativePath: `${UPLOAD_FOLDER}/old`, hasPublishedOutput: true }],
    }
    const after: ProductPipelineListCandidatesValue = {
      browseFolders: [UPLOAD_FOLDER],
      candidates: [...before.candidates, { relativePath: `${UPLOAD_FOLDER}/p9`, hasPublishedOutput: false }],
    }
    const listCandidates = vi.fn(async (force?: boolean) => force === true ? after : before)
    const uploadOriginals = vi.fn<ProductPipelineChipProps['uploadOriginals']>(async (_code, files, onProgress) => {
      onProgress(files.length, files.length)
      return `${UPLOAD_FOLDER}/p9`
    })
    renderChip({ getCachedCandidates: () => before, listCandidates, capabilities: async () => UPLOAD_HOST, uploadOriginals })
    openPanel()
    fireEvent.click(screen.getByRole('button', { name: '上传' }))
    fireEvent.click(await screen.findByRole('button', { name: '商品' }))

    const box = await screen.findByRole('group', { name: '上传原图' })
    const submit = within(box).getByRole('button', { name: '上传' })
    expect(submit).toHaveProperty('disabled', true)
    fireEvent.change(within(box).getByRole('textbox', { name: '货号' }), { target: { value: 'p9' } })
    const image = new File(['img'], 'a.jpg', { type: 'image/jpeg' })
    const ignored = new File(['txt'], 'notes.txt', { type: 'text/plain' })
    fireEvent.change(within(box).getByLabelText('选择图片'), { target: { files: [image, ignored] } })
    expect(within(box).getByText('已选 1 张')).toBeTruthy()
    fireEvent.click(submit)

    await waitFor(() => { expect(radio('p9')).toHaveProperty('checked', true) })
    expect(uploadOriginals).toHaveBeenCalledWith('p9', [image], expect.any(Function))
    expect(listCandidates).toHaveBeenCalledWith(true, UPLOAD_FOLDER)
    expect(within(box).getByText('已上传 1 张原图')).toBeTruthy()
  })

  it('drops the cached all-folder search after a new product is uploaded', async () => {
    const other = 'brand/A'
    const browseFolders = [UPLOAD_FOLDER, other]
    const nav: ProductPipelineListCandidatesValue = { browseFolders, candidates: [] }
    let uploaded = false
    const listCandidates = vi.fn(async (_force?: boolean, folder?: string): Promise<ProductPipelineListCandidatesValue> => {
      if (folder === undefined) return nav
      const cached = folder === UPLOAD_FOLDER
        ? [{ relativePath: `${UPLOAD_FOLDER}/old`, hasPublishedOutput: false }]
        : [{ relativePath: `${other}/old-b`, hasPublishedOutput: false }]
      const candidates = uploaded && folder === UPLOAD_FOLDER
        ? [...cached, { relativePath: `${UPLOAD_FOLDER}/p9`, hasPublishedOutput: false }]
        : cached
      return { browseFolders, candidates }
    })
    const uploadOriginals = vi.fn<ProductPipelineChipProps['uploadOriginals']>(async () => {
      uploaded = true
      return `${UPLOAD_FOLDER}/p9`
    })
    renderChip({ getCachedCandidates: () => nav, listCandidates, capabilities: async () => UPLOAD_HOST, uploadOriginals })
    openPanel()

    fireEvent.change(screen.getByRole('searchbox', { name: '筛选文件夹或货号' }), { target: { value: 'old' } })
    expect(await screen.findByRole('radio', { name: /上传\/商品\/old/ })).toBeTruthy()
    expect(listCandidates).toHaveBeenCalledWith(false, UPLOAD_FOLDER)
    expect(listCandidates).toHaveBeenCalledWith(false, other)

    fireEvent.change(screen.getByRole('searchbox', { name: '筛选文件夹或货号' }), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: '上传' }))
    fireEvent.click(await screen.findByRole('button', { name: '商品' }))
    const box = await screen.findByRole('group', { name: '上传原图' })
    fireEvent.change(within(box).getByRole('textbox', { name: '货号' }), { target: { value: 'p9' } })
    fireEvent.change(within(box).getByLabelText('选择图片'), { target: { files: [new File(['img'], 'a.jpg', { type: 'image/jpeg' })] } })
    fireEvent.click(within(box).getByRole('button', { name: '上传' }))
    await waitFor(() => { expect(radio('p9')).toHaveProperty('checked', true) })

    fireEvent.click(screen.getByRole('button', { name: '返回上一级' }))
    fireEvent.click(screen.getByRole('button', { name: '返回上一级' }))
    const callsBeforeSecondSearch = listCandidates.mock.calls.length
    fireEvent.change(screen.getByRole('searchbox', { name: '筛选文件夹或货号' }), { target: { value: 'p9' } })

    expect(await screen.findByRole('radio', { name: /上传\/商品\/p9/ })).toBeTruthy()
    expect(listCandidates.mock.calls.slice(callsBeforeSecondSearch)).toEqual([
      [false, undefined, 'p9'],
      [false, UPLOAD_FOLDER],
      [false, other],
    ])
  })

  it('names what blocks an upload and reports a failed batch', async () => {
    const catalog: ProductPipelineListCandidatesValue = { browseFolders: [UPLOAD_FOLDER], candidates: [] }
    const uploadOriginals = vi.fn<ProductPipelineChipProps['uploadOriginals']>(async () => { throw new Error('upload batch exceeds 2 files') })
    renderChip({
      getCachedCandidates: () => catalog,
      listCandidates: vi.fn(async () => catalog),
      capabilities: async () => UPLOAD_HOST,
      uploadOriginals,
    })
    openPanel()
    fireEvent.click(screen.getByRole('button', { name: '上传' }))
    fireEvent.click(await screen.findByRole('button', { name: '商品' }))
    const box = await screen.findByRole('group', { name: '上传原图' })

    fireEvent.change(within(box).getByLabelText('选择图片'), { target: { files: [new File(['x'.repeat(1024 * 1024 + 1)], 'big.png')] } })
    expect(within(box).getByText('请先填写货号')).toBeTruthy()
    fireEvent.change(within(box).getByRole('textbox', { name: '货号' }), { target: { value: 'p1' } })
    expect(within(box).getByText('「big.png」超过单张 1 MB 上限')).toBeTruthy()

    fireEvent.change(within(box).getByLabelText('选择图片'), { target: { files: [new File(['x'], 'a.png')] } })
    fireEvent.click(within(box).getByRole('button', { name: '上传' }))
    expect(await within(box).findByRole('alert')).toHaveProperty('textContent', '上传失败：upload batch exceeds 2 files')
  })

  it('keeps the upload box off drive Hosts and links each published product to its ZIP', async () => {
    renderChip({ capabilities: async () => ({ mainBackend: 'cloud', cloudMainModel: 'gpt-image-2.5', upload: null, downloadRoute: 'api/product-pipeline/download' }) })
    openPanel()
    const link = await screen.findByRole('link', { name: '下载 brand/456 的成品压缩包' })
    expect(link.getAttribute('href')).toBe(`api/product-pipeline/download?${new URLSearchParams({ relativePath: 'brand/456' }).toString()}`)
    expect(link.hasAttribute('download')).toBe(true)
    expect(screen.queryByRole('link', { name: /123/ })).toBeNull()
    expect(screen.queryByRole('group', { name: '上传原图' })).toBeNull()
  })
})

describe('product-pipeline original images', () => {
  const originalPreviewRoute = 'api/product-pipeline/original-preview'
  const legacyHost = {
    mainBackend: 'cloud' as const,
    cloudMainModel: 'gpt-image-2.5',
    upload: null,
    downloadRoute: 'api/product-pipeline/download',
  }
  const originalHost = { ...legacyHost, originalPreviewRoute }
  const singleCodeCatalog: ProductPipelineListCandidatesValue = {
    browseFolders: [], candidates: [{ relativePath: '123', hasPublishedOutput: false }],
  }

  function interceptManifest(readManifest: (signal: AbortSignal, init: RequestInit) => Response | Promise<Response>): void {
    const realFetch = globalThis.fetch
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input, document.baseURI)
      if (url.pathname !== `/${originalPreviewRoute}` || url.searchParams.get('relativePath') !== '123'
        || url.searchParams.has('file')) return realFetch(input, init)
      if (init?.signal == null) throw new Error('expected an abortable original preview request')
      return readManifest(init.signal, init)
    })
  }

  it('leaves the text picker and downloads available when the Host has no original-preview route', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
    const { setDraft } = renderChip({ capabilities: async () => legacyHost })
    openPanel()
    await screen.findByRole('link', { name: '下载 brand/456 的成品压缩包' })
    expect(screen.queryByRole('button', { name: /查看原图/ })).toBeNull()
    expect(screen.queryByText('无原图')).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
    const pending = screen.getByRole('radio', { name: '123', description: '待生成' })
    const published = screen.getByRole('radio', { name: 'brand/456', description: '已有输出' })
    fireEvent.click(screen.getByText('待生成'))
    fireEvent.click(screen.getByText('已有输出'))
    expect(pending).toHaveProperty('checked', false)
    expect(published).toHaveProperty('checked', false)
    fireEvent.click(screen.getByText('123'))
    expect(pending).toHaveProperty('checked', true)
    fireEvent.click(fill())
    expect(setDraft).toHaveBeenCalledWith('请制作商品套图：123\n生成范围：主图＋SKU（range=main-sku）')
  })

  it('labels an empty original folder and keeps the product selectable', async () => {
    interceptManifest(() => Response.json({ files: [] }))
    renderChip({
      capabilities: async () => originalHost,
      listCandidates: async () => singleCodeCatalog,
      getCachedCandidates: () => singleCodeCatalog,
    })
    openPanel()
    expect(await screen.findByText('无原图')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /查看原图|重试加载原图/ })).toBeNull()
    fireEvent.click(radio('123'))
    expect(radio('123')).toHaveProperty('checked', true)
  })

  it('retries a failed original list and thumbnail without showing an empty folder', async () => {
    const readManifest = vi.fn(() => Response.json({ files: ['front.jpg'] }))
      .mockReturnValueOnce(new Response(null, { status: 503 }))
      .mockReturnValueOnce(Response.json({ files: [''] }))
    interceptManifest(readManifest)
    renderChip({
      capabilities: async () => originalHost,
      listCandidates: async () => singleCodeCatalog,
      getCachedCandidates: () => singleCodeCatalog,
    })
    openPanel()
    const retry = await screen.findByRole('button', { name: '重试加载原图：123' })
    expect(screen.queryByText('无原图')).toBeNull()
    fireEvent.click(retry)
    fireEvent.click(await screen.findByRole('button', { name: '重试加载原图：123' }))
    const loading = (): HTMLElement => screen.getByRole('button', { name: '正在加载原图：123' })
    const thumbnail = await within(loading()).findByRole('presentation')
    expect(thumbnail.getAttribute('src')).toContain('thumb=1')
    expect(readManifest).toHaveBeenCalledTimes(3)

    fireEvent.error(thumbnail)
    expect(screen.queryByText('无原图')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '重试加载原图：123' }))
    const reloaded = await within(loading()).findByRole('presentation')
    expect(reloaded).not.toBe(thumbnail)
    fireEvent.load(reloaded)
    fireEvent.click(screen.getByRole('button', { name: '查看原图：123' }))
    const preview = within(screen.getByRole('dialog', { name: '商品原图：123' }))
    fireEvent.error(preview.getByRole('img'))
    expect(preview.getByRole('alert').textContent).toBe('原图加载失败')
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: '查看原图：123' }))
    expect(within(screen.getByRole('dialog', { name: '商品原图：123' })).getByRole('img')).toBeTruthy()
    expect(readManifest).toHaveBeenCalledTimes(4)
    expect(radio('123')).toHaveProperty('checked', false)
  })

  it('browses all originals of an unselected product without selecting it', async () => {
    interceptManifest(() => Response.json({
      files: ['front.jpg', 'side.png', 'back.jpg'],
      versions: { 'front.jpg': 'front-v1', 'side.png': 'side-v2', 'back.jpg': 'back-v3' },
    }))
    renderChip({
      capabilities: async () => originalHost,
      listCandidates: async () => singleCodeCatalog,
      getCachedCandidates: () => singleCodeCatalog,
    })
    openPanel()
    const loading = await screen.findByRole('button', { name: '正在加载原图：123' })
    const thumbnail = await within(loading).findByRole('presentation')
    expect(thumbnail.getAttribute('src')).toContain('v=front-v1')
    fireEvent.load(thumbnail)
    const opener = screen.getByRole('button', { name: '查看原图：123' })
    fireEvent.click(opener)
    const preview = within(screen.getByRole('dialog', { name: '商品原图：123' }))
    const frame = (): string | null => preview.getByRole('img').getAttribute('src')
    expect(preview.getByText('原图 · 123')).toBeTruthy()
    expect(frame()).toContain('file=front.jpg')
    expect(frame()).toContain('v=front-v1')
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(frame()).toContain('file=back.jpg')
    expect(frame()).toContain('v=back-v3')
    fireEvent.click(preview.getByRole('button', { name: '下一张' }))
    expect(frame()).toContain('file=front.jpg')
    fireEvent.click(preview.getByRole('button', { name: '第 2 张' }))
    expect(frame()).toContain('file=side.png')
    expect(frame()).toContain('v=side-v2')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(panel()).toBeTruthy()
    expect(document.activeElement).toBe(opener)
    expect(radio('123')).toHaveProperty('checked', false)
  })

  it('warms a bounded set only for the folder being revisited and consumes each new list once', async () => {
    const warmup = new OriginalWarmup()
    const route = 'api/product-pipeline/original-preview'
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({
      files: ['new.jpg'], versions: { 'new.jpg': 'v2' },
    }))
    try {
      warmup.remember('other/code', route + '?file=other.jpg')
      for (let i = 0; i < 16; i++) warmup.remember(`brand/folder/${i}`, `${route}?file=${i}.jpg`)
      warmup.start(route, 'brand/folder')
      expect(fetch).toHaveBeenCalledTimes(10)
      expect(warmup.take(route, 'other/code')).toBeUndefined()
      expect(warmup.take('other-route', 'brand/folder/0')).toBeUndefined()
      expect(warmup.take(route, 'brand/folder/0')).toBeUndefined()
      const entry = warmup.take(route, 'brand/folder/15')
      if (entry === undefined) throw new Error('expected a warm manifest')
      await expect(entry.result).resolves.toMatchObject({ files: ['new.jpg'] })
      entry.cancel()
      expect(warmup.take(route, 'brand/folder/15')).toBeUndefined()
      warmup.stop()
      expect(warmup.take(route, 'brand/folder/1')).toBeUndefined()
    } finally {
      warmup.stop()
      fetch.mockRestore()
    }
  })

  it('lets a row cancel a claimed warm manifest without cancelling other rows', async () => {
    const warmup = new OriginalWarmup()
    const route = 'api/product-pipeline/original-preview'
    const signals: AbortSignal[] = []
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation((_input, init) => {
      const signal = init?.signal
      if (signal === undefined || signal === null) throw new Error('expected an abort signal')
      signals.push(signal)
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => { reject(new DOMException('Aborted', 'AbortError')) })
      })
    })
    try {
      warmup.remember('folder/a', route + '?file=a.jpg')
      warmup.remember('folder/b', route + '?file=b.jpg')
      warmup.start(route, 'folder')
      const entry = warmup.take(route, 'folder/b')
      if (entry === undefined) throw new Error('expected a warm manifest')
      entry.cancel()
      await expect(entry.result).rejects.toMatchObject({ name: 'AbortError' })
      expect(signals[0]?.aborted).toBe(true)
      expect(signals[1]?.aborted).toBe(false)
      warmup.stop()
      expect(signals[1]?.aborted).toBe(true)
    } finally {
      warmup.stop()
      fetch.mockRestore()
    }
  })

  it('uses default manifest caching until an explicit picker refresh or thumbnail retry', async () => {
    const cacheModes: (RequestCache | undefined)[] = []
    interceptManifest((_signal, init) => {
      cacheModes.push(init.cache)
      return Response.json({ files: ['front.jpg'] })
    })
    renderChip({
      capabilities: async () => originalHost,
      listCandidates: async () => singleCodeCatalog,
      getCachedCandidates: () => singleCodeCatalog,
    })
    openPanel()

    const loading = await screen.findByRole('button', { name: '正在加载原图：123' })
    const thumbnail = await within(loading).findByRole('presentation')
    expect(cacheModes).toHaveLength(1)
    expect(cacheModes[0]).not.toBe('reload')
    fireEvent.error(thumbnail)
    fireEvent.click(await screen.findByRole('button', { name: '重试加载原图：123' }))
    await screen.findByRole('button', { name: '正在加载原图：123' })
    await waitFor(() => { expect(cacheModes.slice(1)).toEqual(['reload']) })

    const pickerRefresh = screen.getByRole('button', { name: '刷新货号列表' })
    fireEvent.click(pickerRefresh)
    await screen.findByRole('button', { name: '正在加载原图：123' })
    await waitFor(() => { expect(cacheModes.slice(1)).toEqual(['reload', 'reload']) })
  })

  it('uses the next source image for the thumbnail when the first image fails', async () => {
    const readManifest = vi.fn(() => Response.json({ files: ['front.jpg', 'side.png', 'back.jpg'] }))
    interceptManifest(readManifest)
    renderChip({
      capabilities: async () => originalHost,
      listCandidates: async () => singleCodeCatalog,
      getCachedCandidates: () => singleCodeCatalog,
    })
    openPanel()
    const loading = await screen.findByRole('button', { name: '正在加载原图：123' })
    const first = await within(loading).findByRole('presentation')
    expect(first.getAttribute('src')).toContain('file=front.jpg')
    fireEvent.error(first)
    const next = within(loading).getByRole('presentation')
    expect(next.getAttribute('src')).toContain('file=side.png')
    expect(readManifest).toHaveBeenCalledOnce()
    fireEvent.load(next)

    const opener = screen.getByRole('button', { name: '查看原图：123' })
    expect(opener.getAttribute('aria-description')).toBe('共 3 张原图')
    fireEvent.click(opener)
    const preview = within(screen.getByRole('dialog', { name: '商品原图：123' }))
    expect(preview.getByText('第 2 / 共 3 张')).toBeTruthy()
    expect(preview.getByRole('img').getAttribute('src')).toContain('file=side.png')
    fireEvent.click(preview.getByRole('button', { name: '上一张' }))
    expect(preview.getByRole('img').getAttribute('src')).toContain('file=front.jpg')
    expect(radio('123')).toHaveProperty('checked', false)
  })

  it('loads originals near the list viewport and ignores a request aborted on exit', async () => {
    const observed = new Map<Element, (near: boolean) => void>()
    type Observe = (entries: Pick<IntersectionObserverEntry, 'target' | 'isIntersecting'>[]) => void
    const controller: { deliver?: Observe } = {}
    class ControlledObserver {
      constructor(private readonly notify: Observe) { controller.deliver = notify }
      observe(target: Element): void {
        observed.set(target, (near) => { this.notify([{ target, isIntersecting: near }]) })
      }
      unobserve(target: Element): void { observed.delete(target) }
      disconnect(): void { observed.clear() }
    }
    const stale = Promise.withResolvers<Response>()
    const abandoned = Promise.withResolvers<Response>()
    const emptyResponse = new Response()
    vi.spyOn(emptyResponse, 'json').mockResolvedValue({ files: [] })
    const readManifest = vi.fn<(signal: AbortSignal) => Promise<Response>>()
      .mockReturnValueOnce(stale.promise)
      .mockReturnValueOnce(abandoned.promise)
      .mockImplementation(async () => Response.json({ files: ['visible.jpg'] }))
    interceptManifest(readManifest)
    vi.stubGlobal('IntersectionObserver', ControlledObserver)
    try {
      const { view } = renderChip({
        capabilities: async () => originalHost,
        listCandidates: async () => singleCodeCatalog,
        getCachedCandidates: () => singleCodeCatalog,
      })
      openPanel()
      const loading = await screen.findByRole('button', { name: '正在加载原图：123' })
      const observation = [...observed].find(([element]) => element.contains(loading))
      const { deliver } = controller
      if (observation === undefined || deliver === undefined) throw new Error('expected the original thumbnail to be observed')
      const [target, notify] = observation
      expect(readManifest).not.toHaveBeenCalled()
      fireEvent.click(loading)
      expect(screen.queryByRole('dialog', { name: '商品原图：123' })).toBeNull()

      act(() => { notify(true) })
      expect(readManifest).toHaveBeenCalledOnce()
      act(() => { notify(false) })
      expect(readManifest.mock.calls[0]?.[0].aborted).toBe(true)
      await act(async () => { stale.resolve(emptyResponse) })
      expect(screen.queryByText('无原图')).toBeNull()

      act(() => { notify(true) })
      expect(readManifest).toHaveBeenCalledTimes(2)
      act(() => { notify(false) })
      expect(readManifest.mock.calls[1]?.[0].aborted).toBe(true)
      await act(async () => { abandoned.reject(new Error('late request rejection')) })
      expect(screen.queryByRole('button', { name: '重试加载原图：123' })).toBeNull()

      act(() => { notify(true) })
      const image = await within(loading).findByRole('presentation')
      expect(image.getAttribute('src')).toContain('file=visible.jpg')
      fireEvent.load(image)
      act(() => { notify(false) })
      act(() => { notify(true) })
      expect(screen.getByRole('button', { name: '查看原图：123' })).toBeTruthy()
      expect(readManifest).toHaveBeenCalledTimes(3)
      view.unmount()
      expect(observed.size).toBe(0)
      deliver([{ target, isIntersecting: true }])
      expect(readManifest).toHaveBeenCalledTimes(3)
    } finally {
      cleanup()
      vi.unstubAllGlobals()
    }
  })
})

describe('product-set generation settings', () => {
  const cloudCapabilities = {
    mainBackend: 'cloud' as const,
    cloudMainModel: 'gpt-image-2.5',
    upload: null,
    downloadRoute: 'api/product-pipeline/download',
  }

  it.each(['cloud', 'comfyui'] as const)('offers three ranges with no renderer controls for a %s Host', async (mainBackend) => {
    const capabilities = vi.fn(async () => ({ ...cloudCapabilities, mainBackend }))
    renderChip({ capabilities })
    openPanel()
    await waitFor(() => { expect(capabilities).toHaveBeenCalledOnce() })
    const ranges = within(screen.getByRole('radiogroup', { name: '生成范围' }))
    expect(ranges.getAllByRole('radio').map(input => input.closest('label')?.textContent)).toEqual([
      '主图＋SKU仅主图、SKU 图', '详情图仅详情图', '整套主图＋SKU＋详情图',
    ])
    expect(screen.queryByRole('radiogroup', { name: '主图来源' })).toBeNull()
    expect(screen.queryByText(/云端模型|SKU 使用本地服务|本地主图需要/)).toBeNull()
    expect(screen.getByText('无需选择模板')).toBeTruthy()
  })

  it.each(['main', 'sku'] as const)('restores a saved %s range to Main + SKU and clears the hidden renderer on confirmation', (range) => {
    const { store, setDraft, listTemplates } = renderChip({
      seed: { relativePath: '123', range, mainBackend: 'comfyui', workflowId: 'hat-it-street-style-v1' },
    })
    openPanel()
    expect(radio('主图＋SKU')).toHaveProperty('checked', true)
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(store.getSnapshot()).toMatchObject({ range, mainBackend: 'comfyui' })
    expect(setDraft).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '编辑商品套图设置' }))
    fireEvent.click(fill())
    expect(setDraft).toHaveBeenCalledWith('请制作商品套图：123\n生成范围：主图＋SKU（range=main-sku）')
    expect(store.getSnapshot()).toMatchObject({ range: 'main-sku', mainBackend: null, workflowId: 'hat-it-street-style-v1' })
    expect(listTemplates).not.toHaveBeenCalled()
  })

  it('keeps generation usable when optional upload and download configuration fails, and retries on reopening', async () => {
    const capabilities = vi.fn<ProductPipelineChipProps['capabilities']>()
      .mockRejectedValueOnce(new Error('connection lost')).mockResolvedValue(cloudCapabilities)
    const { setDraft } = renderChip({ capabilities, seed: { relativePath: '123' } })
    openPanel()
    await waitFor(() => { expect(capabilities).toHaveBeenCalledOnce() })
    fireEvent.click(fill())
    expect(setDraft).toHaveBeenCalledWith('请制作商品套图：123\n生成范围：主图＋SKU（range=main-sku）')
    fireEvent.click(screen.getByRole('button', { name: '编辑商品套图设置' }))
    expect(await screen.findByRole('link', { name: '下载 brand/456 的成品压缩包' })).toBeTruthy()
    expect(capabilities).toHaveBeenCalledTimes(2)
  })
})

it('loads original photos on request and saves independent image choices only on fill', async () => {
  const readColors = vi.fn(async () => ({
    version: 'photos', colors: [
      { id: 'opaque-front', name: 'front', thumbnail: 'front.jpg' },
      { id: 'opaque-cream', name: 'cream', thumbnail: 'cream.jpg' },
      { id: 'opaque-detail', name: 'x_1', thumbnail: 'detail.jpg' },
    ],
    frames: [{ stem: 'front', thumbnail: 'front.jpg', angle: 'front' }],
    pages: [{ id: '01', index: 0, multi: false }, { id: '02', index: 0, multi: true }],
  }))
  const { setDraft, submit } = renderChip({ readColors, seed: {
    relativePath: '123', range: 'all', workflowId: 'hat-it-street-style-v1',
  } })
  openPanel()
  expect(readColors).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '更多操作' }))
  await waitFor(() => { expect(screen.getByRole('button', { name: '指定颜色' })).toHaveProperty('disabled', false) })
  fireEvent.click(screen.getByRole('button', { name: '指定颜色' }))
  const main = await screen.findByRole('group', { name: '主图 · 1' })
  const detail = screen.getByRole('group', { name: '详情 01' })
  const tiled = screen.getByRole('group', { name: '详情 02' })
  expect(within(main).getByRole('button', { name: '自动' }).getAttribute('aria-pressed')).toBe('true')
  expect(within(tiled).queryByRole('button', { name: 'x_1' })).toBeNull()
  fireEvent.click(within(main).getByRole('button', { name: 'cream' }))
  fireEvent.click(screen.getByRole('button', { name: '恢复自动配色' }))
  expect(within(main).getByRole('button', { name: '自动' }).getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(within(main).getByRole('button', { name: 'cream' }))
  fireEvent.click(within(detail).getByRole('button', { name: 'x_1' }))
  expect(within(main).getByRole('button', { name: 'cream' }).getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: '完成' }))
  expect(setDraft).not.toHaveBeenCalled()
  fireEvent.click(fill())
  expect(setDraft).toHaveBeenCalledWith(expect.stringContaining(
    '"overrides":[{"target":"main:front","color":"opaque-cream"},{"target":"images:01","color":"opaque-detail"}]',
  ))
  expect(submit).not.toHaveBeenCalled()
})
