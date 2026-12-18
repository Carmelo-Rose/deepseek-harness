// @vitest-environment jsdom
/**
 * REAL-composition coverage: a test-only client cordis.yml loads the production
 * browser entry through the vendored Loader. The live SlotRegistry observes its
 * chip registration, while the rendered chip proves selection writes the
 * composer draft without starting a product-pipeline run.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { useSyncExternalStore } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { contextMenuHook, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import { Context, Service } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader, { type ModuleLoaderV2 } from '@deepseek-ai/cordis-plugin-loader'
import type { ComposerTool, InputActions, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { StoredEntry, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ProductPipelineChip, type ProductPipelineChipProps,
} from '../src/client/ProductPipelineChip.tsx'
import { inject, mountProductPipeline } from '../src/client/mount.ts'
import { createProductPipelineStore } from '../src/client/store.ts'
import { ProductResultCard, type ProductResultActions } from '../src/client/ProductResultCard.tsx'
import type { ProductPipelineJobId, ProductTemplateChoice } from '@deepseek-ai/dsh-product-pipeline/types'
import { zh } from '../src/client/locales.ts'

/** The Session the composed chip is bound to, as the slot machinery passes it. */
const SESSION = SessionId('session-1')

/** The composer tool row this chip holds while the suite renders it. */
const FOCUSED_ID: string | null = 'product-pipeline'

/** The composer roster the framework publishes while this chip holds the tool row. */
const TOOLS: readonly ComposerTool[] = [{ id: 'product-pipeline', label: '商品套图' }]

/** An empty composer draft, so confirming fills it without the replace-existing-draft step. */
const INPUT_STATE: InputState = {
  draft: '', attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [],
}

// Any translate key resolves here, so a shared common-vocabulary key falls
// through to its echo the way the locale service's lookup chain does.
const templates: Readonly<Record<string, string>> = zh

/** Locale mock resolving the zh dictionary, with `{param}` interpolation. */
const t: TranslateNS<'productPipeline'> = (key, params) => {
  const template = templates[key] ?? key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name]
    return typeof value === 'string' ? value : whole
  })
}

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

/** Framework seats of a session-scope slot component, every merge the checked programs know. */
const standard = {
  sessionId: SESSION,
  ...responsiveHooks(), ...themeHooks(), useContextMenu: contextMenuHook(),
  useSession: unused,
  useProjection: unused,
  useConversation: unused,
  useChat: unused,
  useTrajectory: unused,
  useInput: <S,>(select: (state: InputState) => S): S => select(INPUT_STATE),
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
  registerActivation: () => () => undefined,
}

/** The chip's inject face as its props declare it, minus the hooks compartment the renderer binds. */
type ChipInjected = Pick<
  ProductPipelineChipProps, 'getCachedCandidates' | 'listCandidates' | 'listBrowseRoot' | 'listTemplates' | 'listTemplateUsage' | 'parameterHistory' | 'saveParameters'
  | 'capabilities' | 'uploadOriginals' | 'setFocus' | 'registerReleaseHandler'
>

/**
 * Check the injected members the chip consumes. {@link StoredEntry} keeps the
 * registrant's face as `Record<string, unknown>`, so nothing above this point
 * proves a member is present or callable.
 * @param face - the face returned by the registration's inject factory.
 * @returns the same face, narrowed to the declared member set.
 */
function isChipInjected(face: Record<string, unknown>): face is ChipInjected {
  const consumed = ['getCachedCandidates', 'listCandidates', 'listBrowseRoot', 'listTemplates', 'listTemplateUsage', 'parameterHistory', 'saveParameters',
    'capabilities', 'uploadOriginals', 'setFocus', 'registerReleaseHandler']
  return consumed.every(name => typeof face[name] === 'function')
}

const SLOTS = 'test-product-pipeline-client-slots'
const SERVICES = 'test-product-pipeline-client-services'
const UI = '@deepseek-ai/dsh-ui-product-pipeline/client'
const CONTRIBUTION: TypertRemoteContribution = { package: '@deepseek-ai/dsh-ui-product-pipeline', descriptors: [] }
const RELEASE_TEMPLATE: ProductTemplateChoice = {
  workflowId: 'release-template', name: { zh: '演示模板', en: 'Demo template' },
  description: { zh: '演示', en: 'Example' },
  brand: { id: 'demo-brand', order: 1, zh: '演示品牌', en: 'Demo brand' },
  category: { id: 'demo-category', order: 1, zh: '演示品类', en: 'Demo category' },
  supportedRanges: ['images'], preview: '/templates/demo.png', previews: ['/templates/demo.png'],
  paidCount: 0, informationCount: 0,
}
const FRESH_SESSION = SessionId('fresh-session')

let root: string | undefined
let context: Context | undefined

class RemoteService extends Service {
  readonly mounts = vi.fn()

  constructor(ctx: Context) {
    super(ctx, 'remote')
  }

  $mount(remote: unknown): void {
    this.mounts(remote)
  }
}

interface Bench {
  ctx: Context
  remote: RemoteService
  starts: ReturnType<typeof vi.fn>
  definitions: Map<string, unknown>
  draft: ReturnType<typeof vi.fn>
  focus: ReturnType<typeof vi.fn>
  sessionStarts: ReturnType<typeof vi.fn>
  addAttachments: ReturnType<typeof vi.fn>
}

/** Boot the real client entry after test-only services declare the conversation input slots. */
async function loadComposition(toolFocus: string | null = null): Promise<Bench> {
  // Logo removal stays unregistered unless the host answers HEAD 200. This suite does not boot that route.
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 401 })))
  root = await mkdtemp(join(tmpdir(), 'dsh-product-pipeline-ui-'))
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, [
    `- name: '${SLOTS}'`,
    `- name: '${SERVICES}'`,
    `- name: '${UI}'`,
    '',
  ].join('\n'))

  const browseFolders = ['型麦-得物-品牌/【原图】-待制作']
  const candidates = [{ relativePath: '型麦-得物-品牌/【原图】-待制作/sku-1', hasPublishedOutput: false }]
  const starts = vi.fn()
  const definitions = new Map<string, unknown>()
  const draft = vi.fn()
  const focus = vi.fn()
  const addAttachments = vi.fn(() => true)
  let currentSession: SessionId | undefined = SESSION
  const sessionStarts = vi.fn(async (_workspaceId?: unknown, _options?: unknown) => {
    currentSession = FRESH_SESSION
    return FRESH_SESSION
  })
  const sessionScopes = new Map<SessionId, { sessionId: SessionId }>([
    [SESSION, { sessionId: SESSION }], [FRESH_SESSION, { sessionId: FRESH_SESSION }],
  ])
  let remote: RemoteService | undefined
  const slotRuntime = {
    name: SLOTS,
    apply(ctx: Context): void {
      ctx.plugin(SlotRegistry)
    },
  }
  const services = {
    name: SERVICES,
    inject: ['slots'],
    apply(ctx: Context): void {
      remote = new RemoteService(ctx)
      ctx.provide('remote.productPipeline', {
        listCandidates: vi.fn(async () => ({
          ok: true as const,
          value: { ok: true as const, value: { browseFolders, candidates } },
        })),
        listTemplates: vi.fn(async () => ({ ok: true, value: { ok: true, value: { templates: [RELEASE_TEMPLATE] } } })),
        capabilities: vi.fn(async () => ({ ok: true, value: {
          mainBackend: 'cloud', cloudMainModel: 'gpt-image-2.5', upload: null, downloadRoute: 'api/product-pipeline/download',
        } })),
        start: starts,
      })
      ctx.provide('sessions', {
        scope: (id: SessionId) => sessionScopes.get(id),
        list: {
          getSnapshot: () => ({ ids: [...sessionScopes.keys()] }),
          subscribe: () => () => undefined,
        },
      })
      ctx.provide('uiWorkspace', {
        openSession: vi.fn(), currentSessionId: () => currentSession, startSession: sessionStarts,
      })
      ctx.provide('uiConversation', { events: { register: (definition: { kind: string }) => {
        definitions.set(definition.kind, definition)
        return () => { definitions.delete(definition.kind) }
      } } })
      ctx.provide('locales', undefined)
      ctx.provide('locale', { register: vi.fn(), bind: () => t })
      ctx.provide('conversation', {
        createDrafts: (sessionId: SessionId, files: readonly File[]) => files.map(file => ({
          kind: 'image', id: `draft-${sessionId}`, file,
        })),
        releaseDraftAttachments: vi.fn(),
        input: { for: () => ({
          state: { getSnapshot: () => INPUT_STATE }, setDraft: draft, focus, addAttachments,
        }) },
        toolFocus: {
          set: vi.fn(),
          storeFor: () => ({ getSnapshot: () => toolFocus, subscribe: () => () => undefined }),
        },
        composerToolRoster: () => ({ getSnapshot: () => [], subscribe: () => () => undefined }),
      })
      ctx.slots.register({
        name: 'root',
        children: {
          'conversation.input.left': { kind: 'list', scope: 'session' },
          'conversation.chat.node': { kind: 'keyed', scope: 'session' },
        },
      } as never, (() => null) as never)
    },
  }

  context = new Context()
  context.baseUrl = pathToFileURL(root).href + '/'
  await context.plugin(Loader)
  context.loader.builtins.include = Include
  const modules = new Map<string, unknown>([
    [SLOTS, slotRuntime],
    [SERVICES, services],
    [UI, { inject, apply: (ctx: Context) => mountProductPipeline(ctx, CONTRIBUTION), name: UI }],
  ])
  const internal: ModuleLoaderV2 = {
    version: 'v2',
    loadCache: new Map(),
    async import(specifier: string) {
      if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
      return modules.get(specifier)
    },
    register(): never { throw new Error('unexpected module hook registration') },
    getOrCreateModuleJob(): never { throw new Error('unexpected module job creation') },
    resolveSync(): never { throw new Error('unexpected synchronous module resolution') },
    load(): never { throw new Error('unexpected module load') },
  }
  context.loader.internal = internal
  await context.loader.create({
    name: 'cordis:include',
    config: { path: pathToFileURL(configPath).href },
  })
  await context.loader.await()
  if (remote === undefined) throw new Error('expected the test Remote service to mount')
  return { ctx: context, remote, starts, definitions, draft, focus, sessionStarts, addAttachments }
}

/** Find one contribution registered by the production browser entry. */
function entry(ctx: Context, slot: 'conversation.input.left'): StoredEntry {
  const matched = ctx.slots.entries(slot).find(candidate => candidate.options.id === 'product-pipeline')
  if (matched === undefined) throw new Error(`expected product-pipeline entry in ${slot}`)
  return matched
}

afterEach(async () => {
  cleanup()
  vi.unstubAllGlobals()
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
  vi.restoreAllMocks()
})

describe('real Loader composition', () => {
  it.each([null, 'product-pipeline'])('fills only failed main sources without submitting when composer mode is %s', async (toolFocus) => {
    const { ctx, draft, focus, starts } = await loadComposition(toolFocus)
    const registered = ctx.slots.entries('conversation.chat.node')
      .find(candidate => candidate.options.key === 'product-pipeline-result')
    if (registered?.inject === undefined) throw new Error('expected result card actions')
    const face = Reflect.apply(registered.inject, undefined, [SESSION]) as Record<string, unknown>
    function hasResultActions(value: Record<string, unknown>): value is Record<string, unknown> & ProductResultActions {
      return typeof value.prefillRetry === 'function' && typeof value.readPreview === 'function'
        && typeof value.previewHref === 'function'
    }
    if (!hasResultActions(face)) throw new Error('expected retry draft action')
    expect(registered.component).toBe(ProductResultCard)
    render(<ProductResultCard t={t} {...face} node={{
      key: 'result', id: 'job', kind: 'product-pipeline-result', target: 'chat', anchorSeq: 2,
      location: { kind: 'session' }, visibility: 'visible', data: {
        jobId: 'product-set-loader-test' as ProductPipelineJobId, relativePath: 'brand/hat', overall: 'partial-success',
        mainBackend: 'cloud', branches: [{ branch: 'main', status: 'failed', failedSources: ['front.jpg'] }],
        publishedFiles: ['主图/rear.png'], error: null, main: { planned: 2, completed: 1, failed: [{
          stem: 'front', name: 'front.jpg', attempts: 3, reasonCode: 'generation-failed', reason: 'generate failed', retryable: true,
        }] },
      },
    }} />)
    await screen.findByText('成品暂时无法读取')
    fireEvent.click(screen.getByText('部分成功'))
    fireEvent.click(screen.getByRole('button', { name: '重试失败主图' }))
    expect(draft).toHaveBeenCalledWith(expect.stringContaining('onlyMain=["front"]'))
    expect(draft).toHaveBeenCalledWith(expect.stringContaining('range=main'))
    expect(focus).toHaveBeenCalledOnce()
    expect(starts).not.toHaveBeenCalled()
  })

  it('registers a durable product result card and removes it with the UI fiber', async () => {
    const { ctx, definitions } = await loadComposition()
    expect(definitions.has('product-pipeline-result')).toBe(true)
    expect(ctx.slots.entries('conversation.chat.node').some(candidate => candidate.options.key === 'product-pipeline-result')).toBe(true)
    const uiEntry = [...ctx.loader.entries()].find(candidate => candidate.options.name === UI)
    if (uiEntry?.fiber === undefined) throw new Error('expected the UI Loader fiber')
    await uiEntry.fiber.dispose()
    expect(definitions.size).toBe(0)
    expect(ctx.slots.entries('conversation.chat.node')).toHaveLength(0)
  })

  it('opens a template release action in the current Session without editing its draft', async () => {
    const { ctx, draft, starts, sessionStarts } = await loadComposition()
    const chipEntry = entry(ctx, 'conversation.input.left')
    if (typeof chipEntry.inject !== 'function') throw new Error('expected the chip release handler')
    const inject = chipEntry.inject as (sessionId: SessionId) => Record<string, unknown>
    const injected = inject(SESSION)
    if (!isChipInjected(injected)) throw new Error('expected the release handler injection')
    let received: unknown
    const unregister = injected.registerReleaseHandler((request) => { received = request })
    const release = ctx.get('productReleaseExperience')
    if (release === undefined) throw new Error('expected the product release service')
    const action = { kind: 'template' as const, templateId: RELEASE_TEMPLATE.workflowId }

    expect(release.available(action)).toBe(true)
    expect(await release.resolveAvailable(action)).toBe(true)
    await release.launch(action)

    expect(received).toEqual({ kind: 'template', templateId: RELEASE_TEMPLATE.workflowId, range: 'images' })
    expect(sessionStarts).not.toHaveBeenCalled()
    expect(draft).not.toHaveBeenCalled()
    expect(starts).not.toHaveBeenCalled()
    unregister()
  })

  it('prepares a publisher image and parameters in a fresh Session without submitting', async () => {
    const { ctx, draft, starts, sessionStarts, addAttachments } = await loadComposition()
    const controller = new AbortController()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['demo'], { type: 'image/png' }), { status: 200 })))
    const release = ctx.get('productReleaseExperience')
    if (release === undefined) throw new Error('expected the product release service')
    const action = {
      kind: 'example' as const, templateId: RELEASE_TEMPLATE.workflowId, imageUrl: '/release-example.png',
      parameters: { code: 'DEMO-1', brand: 'Demo', name: 'Hat', material: 'Cotton', size: 'Free' },
    }

    await release.launch(action, controller.signal)

    expect(fetch).toHaveBeenCalledWith('/release-example.png', { mode: 'same-origin', signal: controller.signal })
    expect(sessionStarts).toHaveBeenCalledWith(undefined, expect.objectContaining({ fresh: true }))
    const invocation: unknown = sessionStarts.mock.calls[0]
    if (!Array.isArray(invocation)) throw new Error('expected a startSession call')
    const options: unknown = invocation[1]
    if (typeof options !== 'object' || options === null || !('prompt' in options) || typeof options.prompt !== 'string') {
      throw new Error('expected a release prompt')
    }
    expect(options.prompt).toContain('workflowId=release-template')
    expect(options).not.toHaveProperty('whenDraftExists')
    expect(addAttachments).toHaveBeenCalledWith(['draft-fresh-session'])
    expect(draft).not.toHaveBeenCalled()
    expect(starts).not.toHaveBeenCalled()

    const chipEntry = entry(ctx, 'conversation.input.left')
    if (typeof chipEntry.inject !== 'function') throw new Error('expected the chip release handler')
    const inject = chipEntry.inject as (sessionId: SessionId) => Record<string, unknown>
    const injected = inject(FRESH_SESSION)
    if (!isChipInjected(injected)) throw new Error('expected the release handler injection')
    let received: unknown
    const unregister = injected.registerReleaseHandler((request) => { received = request })
    expect(received).toEqual({
      kind: 'example', templateId: RELEASE_TEMPLATE.workflowId, range: 'images', parameters: action.parameters,
    })
    unregister()
  })

  it('loads the three-range UI and writes Main + SKU without a detail template or renderer override', async () => {
    const range = 'main-sku'
    const label = '主图＋SKU'
    const { ctx, remote, starts } = await loadComposition()
    const chipEntry = entry(ctx, 'conversation.input.left')

    expect(remote.mounts).toHaveBeenCalledOnce()
    expect(chipEntry.component).toBe(ProductPipelineChip)
    expect(chipEntry.options.label).toBeDefined()
    expect(chipEntry.options.tag).toBeUndefined()
    // `StoredEntry` keeps the inject factory with its declared parameters
    // erased to `never[]`, so this restates the session-scoped call the
    // registration declared; the face it returns stays erased and is checked.
    if (typeof chipEntry.inject !== 'function') throw new Error('expected the chip listing injection')
    const inject = chipEntry.inject as (sessionId: SessionId) => Record<string, unknown>
    const sessionId = SessionId(`${SESSION}-${range}`)
    const injected = inject(sessionId)
    expect(injected).not.toHaveProperty('templateAuthoring')
    if (!isChipInjected(injected)) throw new Error('expected the chip to inject its listing and focus face')
    const store = createProductPipelineStore().create(sessionId)
    const setDraft = vi.fn()
    const submit = vi.fn()
    let activate: (() => void) | undefined
    const Chip = chipEntry.component as typeof ProductPipelineChip
    const props = {
      ...standard,
      sessionId,
      ...injected,
      useStore: <S,>(select: (state: ReturnType<typeof store.getSnapshot>) => S): S =>
        useSyncExternalStore(fn => store.subscribe(fn), () => select(store.getSnapshot())),
      actions: store.actions,
      inputActions: makeInputActions(setDraft, submit),
      pickAttachments: unused,
      useToolFocus: <S,>(select: (id: string | null) => S): S => select(FOCUSED_ID),
      useToolRoster: <S,>(select: (tools: readonly ComposerTool[]) => S): S => select(TOOLS),
      registerActivation: (callback: () => void) => { activate = callback; return () => { activate = undefined } },
      t,
    } satisfies ProductPipelineChipProps
    render(<Chip {...props} />)

    if (activate === undefined) throw new Error('activation callback not registered')
    const activation = activate
    act(() => { activation() })
    await waitFor(() => { expect(screen.getByRole('button', { name: '型麦-得物-品牌' })).toBeTruthy() })
    fireEvent.click(screen.getByRole('button', { name: '型麦-得物-品牌' }))
    fireEvent.click(screen.getByRole('button', { name: '【原图】-待制作' }))
    await waitFor(() => { expect(screen.getByRole('radio', { name: /^sku-1/ })).toBeTruthy() })
    fireEvent.click(screen.getByRole('radio', { name: /^sku-1/ }))
    fireEvent.click(screen.getByRole('radio', { name: new RegExp(`^${label}`) }))
    expect(screen.getByRole('radiogroup', { name: '生成范围' }).querySelectorAll('input')).toHaveLength(3)
    expect(screen.queryByRole('radiogroup', { name: '主图来源' })).toBeNull()
    expect(screen.queryByRole('button', { name: '创建模板' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '填入输入框' }))

    expect(setDraft).toHaveBeenCalledWith(`请制作商品套图：型麦-得物-品牌/【原图】-待制作/sku-1\n生成范围：${label}（range=${range}）`)
    expect(submit).not.toHaveBeenCalled()
    expect(starts).not.toHaveBeenCalled()
  })

  it('removes the chip entry when the UI Loader fiber unloads', async () => {
    const { ctx } = await loadComposition()
    const uiEntry = [...ctx.loader.entries()].find(candidate => candidate.options.name === UI)
    if (uiEntry?.fiber === undefined) throw new Error('expected the UI Loader fiber')

    await uiEntry.fiber.dispose()

    expect(ctx.slots.entries('conversation.input.left')).toHaveLength(0)
  })
})
