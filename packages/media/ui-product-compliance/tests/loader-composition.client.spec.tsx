// @vitest-environment jsdom
/** The real Loader mounts direct submission, report navigation, and localized Host failures. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import { Context, Service } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader, { type ModuleLoaderV2 } from '@deepseek-ai/cordis-plugin-loader'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment/types'
import type { ResourceProtocol, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { FileUploadReceiptId, FileUploadService } from '@deepseek-ai/dsh-client-file-upload/client'
import type {
  ComposerAttachment, ComposerSubmitInterceptor, ComposerSubmitRequest, DraftAttachmentId, InputActions, InputState,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PaneId, TabId } from '@deepseek-ai/dsh-client-ui-dockkit'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { ResourceProtocolMap, StoredEntry } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError, type RemoteResult, type TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import type { ComplianceStarted, ComplianceWecomForwardResult } from '@deepseek-ai/dsh-product-compliance/types'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ComplianceChip, type ComplianceChipInjected, type ComplianceChipProps } from '../src/client/ComplianceChip.tsx'
import { ComplianceToolView } from '../src/client/ComplianceToolView.tsx'
import { ReportCard, ReportTitle, type ReportCardActions } from '../src/client/ReportCard.tsx'
import { ReportPanel, type ReportPanelActions } from '../src/client/ReportPanel.tsx'
import type { ComplianceApi } from '../src/client/api.ts'
import { inject, mountProductCompliance } from '../src/client/mount.ts'
import { COMPLIANCE_USER_PROMPT_PREFIX } from '../src/client/prompt.ts'
import { REPORT, SESSION, ASSET, PRODUCT, capabilities, report, t } from './fixtures.client.ts'

const CONTRIBUTION: TypertRemoteContribution = { package: '@deepseek-ai/dsh-ui-product-compliance', descriptors: [] }

let context: Context | undefined
let directory: string | undefined
const SLOTS = 'test-compliance-slots'
const SERVICES = 'test-compliance-services'
const UI = '@deepseek-ai/dsh-ui-product-compliance/client'
const DRAFT = 'loader-draft' as DraftAttachmentId
type StartCall = (...args: Parameters<ComplianceApi['start']>) => Promise<RemoteResult<ComplianceStarted>>
type ForwardWecomCall = (...args: Parameters<ComplianceApi['forwardWecom']>) => Promise<RemoteResult<ComplianceWecomForwardResult>>

class RemoteService extends Service {
  readonly mounts = vi.fn()
  constructor(ctx: Context) { super(ctx, 'remote') }
  $mount(value: object): void { this.mounts(value) }
}

function submitRequest(text: string): ComposerSubmitRequest {
  return {
    sessionId: SESSION, text, draftText: text, references: [], attachmentIds: [],
    mode: 'queue', signal: new AbortController().signal,
    composerFocus: { id: 'product-compliance', direct: true },
  }
}

async function load() {
  directory = await mkdtemp(join(tmpdir(), 'dsh-compliance-ui-'))
  const file = join(directory, 'cordis.yml')
  await writeFile(file, [`- name: '${SLOTS}'`, `- name: '${SERVICES}'`, `- name: '${UI}'`, ''].join('\n'))
  const starts = vi.fn<StartCall>(async () => ({
    ok: true, value: { reportId: REPORT, jobId: 'job-one' },
  }))
  const uploads = vi.fn<FileUploadService['upload']>(async () => ({ ok: true, value: {
    receiptId: 'generic-receipt' as FileUploadReceiptId,
    file: { attachmentId: 'stored-attachment' as AttachmentId, name: 'a.png', bytes: 5 },
  } }))
  const openResource = vi.fn()
  let sessionScope: Context | undefined
  const scope = vi.fn<() => Context | undefined>(() => sessionScope)
  let currentInput = input
  const composer = { state: { getSnapshot: () => currentInput }, setDraft: vi.fn(), focus: vi.fn(),
    removeAttachment: vi.fn((id: DraftAttachmentId) => {
      currentInput = { ...currentInput, attachmentIds: currentInput.attachmentIds.filter(item => item !== id) }
    }),
    pruneAttachments: vi.fn((ids: readonly DraftAttachmentId[]) => {
      currentInput = { ...currentInput, attachmentIds: currentInput.attachmentIds.filter(id => ids.includes(id)) }
    }),
  }
  const calls = {
    report: vi.fn(async (_session: SessionId) => ({ ok: true, value: report })),
    cancel: vi.fn(async (_session: SessionId) => ({ ok: true, value: { cancelled: true } })),
    resume: vi.fn(async (_session: SessionId) => ({ ok: true, value: { reportId: REPORT, jobId: 'job-resume' } })),
    exportReport: vi.fn(async (_session: SessionId) => ({ ok: true, value: { data: new Uint8Array([1]), name: 'report.xlsx' } })),
    forwardOptions: vi.fn(async (_session: SessionId) => ({ ok: true, value: { wecomReady: false, wecom: [], share: [] } })),
    forwardWecom: vi.fn<ForwardWecomCall>(async () => ({ ok: true, value: { sent: true, userId: 'member-a' } })),
    shareReport: vi.fn(async (_session: SessionId) => ({ ok: true, value: { shared: true as const } })),
    sharedReports: vi.fn(async (_session: SessionId) => ({ ok: true, value: { reports: [] } })),
    sharedReport: vi.fn(async (_session: SessionId) => ({ ok: true, value: report })),
    asset: vi.fn(async (_session: SessionId) => ({ ok: true, value: { data: new Uint8Array([1]), mediaType: 'image/png', name: 'a.png' } })),
    takeControl: vi.fn(async (_session: SessionId) => ({ ok: true, value: { controlId: 'control' } })),
    browserFrame: vi.fn(async (_session: SessionId) => ({ ok: true, value: { data: new Uint8Array([1]), width: 100, height: 100, hostname: 'taobao.com' } })),
    browserInput: vi.fn(async (_session: SessionId) => ({ ok: true, value: { ok: true } })),
    releaseControl: vi.fn(async (_session: SessionId) => ({ ok: true, value: { ok: true } })),
    logout: vi.fn(async (_session: SessionId) => ({ ok: true, value: { ok: true } })),
    account: vi.fn(async (_session: SessionId) => ({ ok: true, value: { state: 'logged-in' as const } })),
    loginOpen: vi.fn(async (_session: SessionId) => ({ ok: true, value: { controlId: 'control' } })),
    loginFrame: vi.fn(async (_session: SessionId) => ({ ok: true, value: { data: new Uint8Array([1]), width: 100, height: 100, hostname: 'taobao.com' } })),
    loginInput: vi.fn(async (_session: SessionId) => ({ ok: true, value: { ok: true } })),
    loginClose: vi.fn(async (_session: SessionId) => ({ ok: true, value: { state: 'logged-in' as const } })),
  }
  const resources = new Set<string>()
  const definitions = new Set<string>()
  const tabs = new Set<string>()
  const tabDefinitions = new Map<string, { canOpen: (address: string) => boolean; title: () => string }>()
  const focusStore = createSnapshotStore<string | null>(null)
  const toolFocusSet = vi.fn((_sessionId: SessionId, id: string | null) => { focusStore.set(id) })
  const toolFocusRelease = vi.fn()
  const registerSubmitInterceptor = vi.fn((_sessionId: SessionId, _interceptor: ComposerSubmitInterceptor) => () => undefined)
  const draft: ComposerAttachment = { kind: 'file', id: DRAFT, file: new File(['file'], 'folder/file.txt') }
  const drafts = new Map<DraftAttachmentId, ComposerAttachment>([[DRAFT, draft]])
  const createDrafts = vi.fn((_sessionId: SessionId, files: readonly File[], options?: { upload?: 'immediate' | 'inline' | 'manual' }) => files.map((file) => {
    const next: ComposerAttachment = { ...draft, file, ...(options?.upload === 'manual' ? { uploadPolicy: 'manual' as const } : {}) }
    drafts.set(DRAFT, next)
    return next
  }))
  const resolveDraftAttachments = vi.fn((ids: readonly DraftAttachmentId[]) => ids.flatMap((id) => {
    const found = drafts.get(id)
    return found === undefined ? [] : [found]
  }))
  const serializeDraftAttachments = vi.fn(async () => ({ attachments: [{
    type: 'file' as const, receiptId: 'ordinary-receipt' as FileUploadReceiptId,
  }] }))
  const releaseDraftAttachment = vi.fn((id: DraftAttachmentId) => { drafts.delete(id) })
  let remote: RemoteService | undefined
  const slots = { name: SLOTS, apply(ctx: Context): void { ctx.plugin(SlotRegistry) } }
  const services = {
    name: SERVICES, inject: ['slots'],
    apply(ctx: Context): void {
      sessionScope = ctx
      remote = new RemoteService(ctx)
      ctx.provide('remote.productCompliance', {
        capabilities: vi.fn(async () => ({ ok: true, value: capabilities })),
        list: vi.fn(async () => ({ ok: true, value: [] })), start: starts, ...calls,
      })
      ctx.provide('sessions', { scope })
      ctx.provide('locale', { register: () => () => undefined, bind: () => t })
      ctx.provide('conversation', {
        input: { for: () => composer },
        toolFocus: {
          set: toolFocusSet, release: toolFocusRelease,
          storeFor: () => focusStore,
        },
        registerSubmitInterceptor, createDrafts, resolveDraftAttachments,
        serializeDraftAttachments, releaseDraftAttachment,
      })
      ctx.provide('fileUpload', { upload: uploads })
      ctx.provide('sidebarRight', { openResourceIn: openResource })
      ctx.provide('sidebarRightTabs', { register: (definition: { id: string; canOpen: (address: string) => boolean; title: () => string }) => {
        tabs.add(definition.id)
        tabDefinitions.set(definition.id, definition)
        return () => { tabs.delete(definition.id) }
      } })
      ctx.provide('uiConversation', { events: { register: (definition: { kind: string }) => {
        definitions.add(definition.kind)
        return () => { definitions.delete(definition.kind) }
      } } })
      ctx.provide('resources', { register: (provider: { protocol: string }) => {
        resources.add(provider.protocol)
        return () => { resources.delete(provider.protocol) }
      } })
      ctx.slots.register({ name: 'root', children: {
        'conversation.input.left': { kind: 'list', scope: 'session' },
        'conversation.chat.node': { kind: 'keyed', scope: 'session' },
        'tool.call.toolview': { kind: 'keyed', scope: 'session' },
        'sidebar.right.pane.tab': { kind: 'keyed', scope: 'session' },
        'sidebar.right.pane.tab.title': { kind: 'keyed', scope: 'session' },
      } } as never, (() => null) as never)
    },
  }
  context = new Context()
  context.baseUrl = pathToFileURL(directory).href + '/'
  await context.plugin(Loader)
  context.loader.builtins.include = Include
  const modules = new Map<string, unknown>([[SLOTS, slots], [SERVICES, services], [UI, {
    inject, apply: (ctx: Context) => mountProductCompliance(ctx, CONTRIBUTION), name: UI,
  }]])
  const internal: ModuleLoaderV2 = {
    version: 'v2', loadCache: new Map(),
    async import(specifier) {
      if (!modules.has(specifier)) throw new Error(`unexpected fixture import: ${specifier}`)
      return modules.get(specifier)
    },
    register(): never { throw new Error('unexpected module hook') },
    getOrCreateModuleJob(): never { throw new Error('unexpected module job') },
    resolveSync(): never { throw new Error('unexpected synchronous resolution') },
    load(): never { throw new Error('unexpected module load') },
  }
  context.loader.internal = internal
  await context.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(file).href } })
  await context.loader.await()
  if (remote === undefined) throw new Error('Remote did not mount')
  return {
    ctx: context, remote, starts, uploads, openResource, resources, definitions, tabs, calls, scope, composer,
    tabDefinitions, toolFocusSet, toolFocusRelease, registerSubmitInterceptor, createDrafts,
    resolveDraftAttachments, serializeDraftAttachments, releaseDraftAttachment, drafts,
    setInput: (value: InputState) => { currentInput = value },
  }
}

function unused(): never { throw new Error('this surface does not consume that framework seat') }

function injection(entry: StoredEntry): Omit<ComplianceChipInjected, 'hooks'> {
  if (typeof entry.inject !== 'function') throw new Error('missing Session injection')
  const face = (entry.inject as (sessionId: SessionId) => Record<string, unknown>)(SESSION)
  if (typeof face.submit !== 'function' || typeof face.setFocus !== 'function'
    || typeof face.registerSubmitInterceptor !== 'function') throw new Error('incomplete intake face')
  return face as Omit<ComplianceChipInjected, 'hooks'>
}

function isReportPanelActions(value: Record<string, unknown>): value is Record<string, unknown> & ReportPanelActions {
  return typeof value.api === 'object' && value.api !== null && typeof value.prefill === 'function'
}

function panelActions(entry: StoredEntry): ReportPanelActions {
  if (typeof entry.inject !== 'function') throw new Error('missing report actions')
  const face = Reflect.apply(entry.inject, undefined, [])
  if (!isReportPanelActions(face)) throw new Error('incomplete report actions')
  return face
}

const input: InputState = { draft: '', attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [] }
const setDraft = vi.fn()
const inputActions: InputActions = {
  captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }), insertQuote: () => false, insertText: () => false, setDraft,
  persistDraft: () => undefined, addAttachments: () => true, removeAttachment: () => undefined,
  pruneAttachments: () => undefined, submit: unused,
}

function standardSeat() {
  return {
    sessionId: SESSION, useSession: unused, useProjection: unused, useConversation: unused,
    useContextMenu: contextMenuHook(),
    useChat: unused, useTrajectory: unused, useInput: <T,>(select: (state: InputState) => T) => select(input), inputActions,
    useSessions: unused, useSessionStatus: unused, useSessionRetainInfo: unused, usePanelInfo: unused,
    useWorkspaces: unused, useResource: unused, useRemoteAccess: () => true, useAccess: () => true,
    useSessionAccess: () => true, useWorkspaceAccess: () => true,
    registerActivation: () => () => undefined,
  }
}

function chipProps(entry: StoredEntry): ComplianceChipProps {
  return {
    ...standardSeat(), ...injection(entry), pickAttachments: unused,
    useToolFocus: <T,>(select: (value: string | null) => T) => select(null),
    useIntake: select => select({ uncertain: false }), t,
  }
}

function cardProps(entry: StoredEntry): Parameters<typeof ReportCard>[0] {
  if (typeof entry.inject !== 'function') throw new Error('missing report Session injection')
  const face = (entry.inject as (sessionId: SessionId) => Record<string, unknown>)(SESSION)
  if (typeof face.openReport !== 'function') throw new Error('missing report navigation')
  return {
    openReport: face.openReport as ReportCardActions['openReport'], t,
    sessionId: SESSION,
    refreshReport: face.refreshReport as ReportCardActions['refreshReport'],
    useReportUpdates: face.useReportUpdates as ReportCardActions['useReportUpdates'],
    useResource: (() => ({ status: 'loading', value: undefined, failure: undefined })),
    node: { key: 'saved-report-node', id: REPORT, kind: 'product-compliance', target: 'chat', anchorSeq: 9,
      location: { kind: 'session' }, visibility: 'visible',
      data: { reportId: REPORT, state: 'completed', products: 2, findings: 3 } },
  }
}

afterEach(async () => {
  cleanup()
  await context?.fiber.dispose()
  context = undefined
  if (directory !== undefined) await rm(directory, { recursive: true, force: true })
  directory = undefined
  vi.restoreAllMocks()
  setDraft.mockClear()
})

describe('Loader-composed product compliance UI', () => {
  it('mounts direct mode, hides the model seat, and starts without an ordinary chat turn', async () => {
    const loaded = await load()
    const entry = loaded.ctx.slots.entries('conversation.input.left').find(item => item.options.id === 'product-compliance')
    if (entry === undefined) throw new Error('missing direct-mode contribution')
    expect(entry.component).toBe(ComplianceChip)
    expect(loaded.remote.mounts).toHaveBeenCalledOnce()
    expect(loaded.ctx.slots.entries('tool.call.toolview').find(item => item.options.key === 'product_compliance_check')?.component)
      .toBe(ComplianceToolView)

    const actions = injection(entry)
    actions.setFocus('product-compliance')
    expect(loaded.toolFocusSet).toHaveBeenCalledWith(SESSION, 'product-compliance', { hidesModelSeat: true })
    actions.focusInput()
    expect(loaded.composer.focus).toHaveBeenCalledOnce()
    await expect(actions.submit(submitRequest(`${COMPLIANCE_USER_PROMPT_PREFIX}\nhttps://item.taobao.com/item.htm?id=123`)))
      .resolves.toEqual({ kind: 'success' })
    expect(loaded.starts).toHaveBeenCalledWith(SESSION, {
      source: { kind: 'links', urls: ['https://item.taobao.com/item.htm?id=123'] },
      userText: `${COMPLIANCE_USER_PROMPT_PREFIX}\nhttps://item.taobao.com/item.htm?id=123`,
    }, expect.any(AbortSignal))
    expect(loaded.openResource).not.toHaveBeenCalled()

    const file = new File(['x'], 'folder.zip')
    expect(actions.createDrafts([file])).toEqual([DRAFT])
    expect(loaded.createDrafts).toHaveBeenCalledWith(SESSION, [file], undefined)
    actions.releaseDrafts([DRAFT])
    expect(loaded.releaseDraftAttachment).toHaveBeenCalledWith(DRAFT)
    actions.setFocus(null)
    expect(loaded.toolFocusSet).toHaveBeenLastCalledWith(SESSION, null, { hidesModelSeat: false })

    const view = render(<ComplianceChip {...chipProps(entry)} />)
    fireEvent.click(screen.getByRole('button', { name: t('composer.open') }))
    expect(setDraft).toHaveBeenCalledWith(COMPLIANCE_USER_PROMPT_PREFIX)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(loaded.registerSubmitInterceptor).toHaveBeenCalledWith(SESSION, expect.any(Function))
    view.unmount()
  })

  it('renders the persisted report summary and navigates within its receiving Session', async () => {
    const { ctx, starts, openResource } = await load()
    const entry = ctx.slots.entries('conversation.chat.node').find(item => item.options.key === 'product-compliance')
    if (entry === undefined) throw new Error('missing report card contribution')
    expect(entry.component).toBe(ReportCard)
    const props = cardProps(entry)
    const view = render(<ReportCard {...props} />)
    expect(screen.getByText('商品检测报告')).toBeTruthy()
    expect(screen.getByText('检测完成 · 2 个商品')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '查看结果' }))
    expect(openResource).toHaveBeenCalledWith(SESSION, `dsh-resource://product-compliance/${SESSION}/${REPORT}`, undefined)
    view.rerender(<ReportCard {...props} node={{ ...props.node, data: { ...props.node.data,
      items: [{ productId: PRODUCT, name: 'P1', state: 'completed', issues: 1, confirm: 0, unchecked: 0, highlights: [
        { findingId: 'f1', ruleId: 'other-brand', kind: 'fix', summary: '主图出现 NIKE' },
      ] }],
    } }} />)
    fireEvent.click(screen.getByRole('button', { name: 'P1 1 处需修改' }))
    expect(openResource).toHaveBeenLastCalledWith(SESSION, `dsh-resource://product-compliance/${SESSION}/${REPORT}`,
      { params: { product: PRODUCT } })
    fireEvent.click(screen.getByRole('button', { name: /主图出现 NIKE/ }))
    expect(openResource).toHaveBeenLastCalledWith(SESSION, `dsh-resource://product-compliance/${SESSION}/${REPORT}`,
      { params: { product: PRODUCT, finding: 'f1' } })
    expect(starts).not.toHaveBeenCalled()
  })

  it('localizes structured Host failures, including invalid links, and hides diagnostics', async () => {
    const { ctx, starts, calls } = await load()
    const entry = ctx.slots.entries('sidebar.right.pane.tab')[0]
    if (entry === undefined) throw new Error('missing report panel')
    const { api } = panelActions(entry)
    const request = { source: { kind: 'links' as const, urls: ['https://item.taobao.com/item.htm?id=123'] } }
    starts.mockResolvedValueOnce({ ok: false, error: new RemoteError('product-compliance/unavailable',
      'private-host-configuration', { reason: 'model-configuration' }) })
    await expect(api.start(SESSION, request)).rejects.toThrow('检测服务尚未配置视觉模型，请联系管理员完成配置后重试')
    starts.mockResolvedValueOnce({ ok: false, error: new RemoteError('product-compliance/invalid-link',
      'private-invalid-url', {}) })
    await expect(api.start(SESSION, request)).rejects.toThrow(t('submit.invalidLink'))
    starts.mockResolvedValueOnce({ ok: false, error: new RemoteError('gateway/internal', 'private-unclassified-error', {}) })
    await expect(api.start(SESSION, request)).rejects.toThrow('操作没有完成，请稍后重试')
    calls.forwardWecom.mockResolvedValueOnce({ ok: false, error: new RemoteError('product-compliance/forward', 'hidden', { reason: 'already-sent' }) })
    await expect(api.forwardWecom(SESSION, { reportId: REPORT, userId: 'member-a' })).rejects.toThrow('这份报告已经发给该成员')
    calls.forwardWecom.mockResolvedValueOnce({ ok: false, error: new RemoteError('product-compliance/forward', 'hidden', { reason: 'wecom-rejected', wecomCode: 81013, wecomError: 'invaliduser:member-a' }) })
    await expect(api.forwardWecom(SESSION, { reportId: REPORT, userId: 'member-a' })).rejects.toThrow('可见范围')
  })

  it('wires report, private browser, image upload, and report-prefill operations to the Session', async () => {
    const { ctx, calls, uploads, scope, composer, tabDefinitions, toolFocusSet, openResource } = await load()
    const tab = tabDefinitions.get('@deepseek-ai/dsh-ui-product-compliance')
    expect(tab?.canOpen(`dsh-resource://product-compliance/${SESSION}/${REPORT}`)).toBe(true)
    expect(tab?.canOpen('https://example.com')).toBe(false)
    expect(tab?.title()).toBe('商品检测报告')
    render(<ReportTitle {...standardSeat()} useTabInfo={unused} t={t} />)
    expect(screen.getByText('商品检测报告')).toBeTruthy()
    const entry = ctx.slots.entries('sidebar.right.pane.tab')[0]
    if (entry === undefined) throw new Error('missing report panel')
    const { api, prefill, onOpenShared } = panelActions(entry)
    const target = { reportId: REPORT }
    const control = await api.takeControl(SESSION, target)
    const leased = { ...target, ...control }
    await api.report(SESSION, target)
    await api.cancel(SESSION, target)
    await api.resume(SESSION, target)
    await api.exportReport(SESSION, target)
    await api.forwardOptions(SESSION, target)
    await api.forwardWecom(SESSION, { ...target, userId: 'member-a' })
    await api.shareReport(SESSION, { ...target, accountId: 'acct-1' })
    await expect(api.sharedReports(SESSION)).resolves.toEqual([])
    await api.sharedReport(SESSION, target)
    onOpenShared?.(SESSION, REPORT)
    expect(openResource).toHaveBeenCalledWith(SESSION, `dsh-resource://product-compliance/${SESSION}/${REPORT}?share=1`)
    const chip = ctx.slots.entries('conversation.input.left').find(item => item.options.id === 'product-compliance')
    if (chip === undefined) throw new Error('missing direct-mode contribution')
    const inbox = injection(chip)
    await expect(inbox.listShared?.()).resolves.toEqual([])
    inbox.openShared?.(REPORT)
    expect(openResource).toHaveBeenCalledWith(SESSION, `dsh-resource://product-compliance/${SESSION}/${REPORT}?share=1`)
    await api.asset(SESSION, { ...target, assetId: ASSET })
    await api.browserFrame(SESSION, leased)
    await api.browserInput(SESSION, { ...leased, action: { kind: 'text', text: 'private' } })
    await api.releaseControl(SESSION, leased)
    await api.logout(SESSION)
    await api.account(SESSION)
    const login = await api.loginOpen(SESSION)
    await api.loginFrame(SESSION, login.controlId)
    await api.loginInput(SESSION, login.controlId, { kind: 'text', text: 'private' })
    await api.loginClose(SESSION, login.controlId)
    for (const call of Object.values(calls)) expect(call.mock.calls[0]?.[0]).toBe(SESSION)
    const aborted = new AbortController()
    aborted.abort()
    await expect(api.report(SESSION, target, aborted.signal)).rejects.toMatchObject({ name: 'AbortError' })
    await expect(api.upload(SESSION, new File(['x'], 'a.png'), 'P/a.png', new AbortController().signal))
      .resolves.toEqual({ receiptId: 'generic-receipt', relativePath: 'P/a.png' })
    uploads.mockResolvedValueOnce({ ok: false, error: new RemoteError('gateway/internal', 'private', {}) })
    await expect(api.upload(SESSION, new File([], 'a.png'), 'P/a.png', new AbortController().signal))
      .rejects.toThrow('文件上传没有完成')
    expect(prefill(SESSION, 'question')).toBe('filled')
    expect(composer.setDraft).toHaveBeenCalledWith('question')
    expect(toolFocusSet).toHaveBeenLastCalledWith(SESSION, null)
    scope.mockReturnValueOnce(undefined)
    expect(prefill(SESSION, 'question')).toBe('occupied')
  })

  it('reads an owned report tab and rejects a foreign tab address', async () => {
    const { ctx } = await load()
    const entry = ctx.slots.entries('sidebar.right.pane.tab')[0]
    if (entry === undefined) throw new Error('missing report panel')
    const actions = panelActions(entry)
    const tabInfo: ReturnType<Parameters<typeof ReportPanel>[0]['useTabInfo']> = {
      sidebar: { expanded: true, fullscreen: false }, panel: { id: 'pane' as PaneId, isFloating: false },
      tab: { id: 'tab' as TabId, kind: 'product-compliance', contentId: 'report', title: 'report', visible: true,
        signal: new AbortController().signal, navigation: { address: 'https://example.com', params: undefined, revision: 0 },
        actions: { bindCommands: () => () => undefined, openResource: unused, openTab: unused, close: unused },
      },
    }
    function useResource<P extends ResourceProtocol>(address: string): ResourceSnapshot<ResourceProtocolMap[P]>
    function useResource(_address: string): ResourceSnapshot<ResourceProtocolMap[ResourceProtocol]> {
      return { status: 'live', value: report, failure: undefined }
    }
    const props = { ...standardSeat(), ...actions, useTabInfo: () => tabInfo, t }
    const view = render(<ReportPanel {...props} />)
    expect(screen.getByRole('alert')).toBeTruthy()
    view.rerender(<ReportPanel {...props} useTabInfo={() => ({ ...tabInfo,
      tab: { ...tabInfo.tab, navigation: { ...tabInfo.tab.navigation,
        address: `dsh-resource://product-compliance/${SESSION}/${REPORT}` } },
    })} useResource={useResource} />)
    expect(screen.getByRole('heading', { name: '商品检测报告' })).toBeTruthy()
  })

  it.each(['mode exit', 'plugin unload'] as const)('releases folder originals but preserves loose attachments on %s', async (reason) => {
    const loaded = await load()
    const entry = loaded.ctx.slots.entries('conversation.input.left')[0]
    if (entry === undefined) throw new Error('missing compliance input')
    const actions = injection(entry)
    const folder = new File(['original'], 'a.png')
    Object.defineProperty(folder, 'webkitRelativePath', { value: '商品A/a.png' })
    actions.createDrafts([folder])
    const loose = 'loose-draft' as DraftAttachmentId
    loaded.drafts.set(loose, { kind: 'file', id: loose, file: new File(['sheet'], 'data.xlsx') })
    loaded.setInput({ ...input, attachmentIds: [DRAFT, loose] })
    actions.setFocus('product-compliance')
    if (reason === 'mode exit') actions.setFocus(null)
    else {
      const ui = [...loaded.ctx.loader.entries()].find(item => item.options.name === UI)
      if (ui?.fiber === undefined) throw new Error('missing compliance fiber')
      await ui.fiber.dispose()
    }
    expect(loaded.composer.state.getSnapshot().attachmentIds).toEqual([loose])
    expect(loaded.drafts.has(DRAFT)).toBe(false)
    expect(loaded.drafts.has(loose)).toBe(true)
  })

  it('removes direct mode, report views, resources, tab ownership, and focus ownership on unload', async () => {
    const { ctx, resources, definitions, tabs, toolFocusRelease } = await load()
    expect(resources.size).toBe(2)
    expect(definitions.has('product-compliance')).toBe(true)
    expect(tabs.has('@deepseek-ai/dsh-ui-product-compliance')).toBe(true)
    const entry = [...ctx.loader.entries()].find(item => item.options.name === UI)
    if (entry?.fiber === undefined) throw new Error('missing UI fiber')
    await entry.fiber.dispose()
    expect(ctx.slots.entries('conversation.input.left')).toHaveLength(0)
    expect(ctx.slots.entries('conversation.chat.node')).toHaveLength(0)
    expect(ctx.slots.entries('tool.call.toolview')).toHaveLength(0)
    expect(resources.size).toBe(0)
    expect(definitions.size).toBe(0)
    expect(tabs.size).toBe(0)
    expect(toolFocusRelease).toHaveBeenCalledWith('product-compliance')
  })
})
