// @vitest-environment jsdom
/** The real Loader mounts the production entry and its Session-bound intake callbacks. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Context, Service } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader, { type ModuleLoaderV2 } from '@deepseek-ai/cordis-plugin-loader'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { ResourceProtocol, ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots'
import type { StoredEntry } from '@deepseek-ai/dsh-client-ui-slots'
import type { InputActions, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment/types'
import type { FileUploadReceiptId, FileUploadService } from '@deepseek-ai/dsh-client-file-upload/client'
import { RemoteError, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { ComplianceStarted } from '@deepseek-ai/dsh-product-compliance/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ComplianceChip, type ComplianceChipProps, type ComplianceChipInjected } from '../src/client/ComplianceChip.tsx'
import { ReportPanel } from '../src/client/ReportPanel.tsx'
import type { PaneId, TabId } from '@deepseek-ai/dsh-client-ui-dockkit'
import { ReportCard, ReportTitle, type ReportCardActions } from '../src/client/ReportCard.tsx'
import type { ComplianceApi } from '../src/client/api.ts'
import * as Client from '../src/client/index.ts'
import * as Host from '../src/index.ts'
import { REPORT, SESSION, ASSET, capabilities, report, t } from './fixtures.client.ts'

vi.mock('@deepseek-ai/dsh-product-compliance/remote', () => ({ default: {} }))

let context: Context | undefined
let directory: string | undefined
const SLOTS = 'test-compliance-slots'
const SERVICES = 'test-compliance-services'
const UI = '@deepseek-ai/dsh-ui-product-compliance/client'
type StartCall = (...args: Parameters<ComplianceApi['start']>) => Promise<RemoteResult<ComplianceStarted>>
type PrepareCall = (...args: Parameters<ComplianceApi['prepare']>) => Promise<RemoteResult<Awaited<ReturnType<ComplianceApi['prepare']>>>>

class RemoteService extends Service {
  readonly mounts = vi.fn()
  constructor(ctx: Context) { super(ctx, 'remote') }
  $mount(value: object): void { this.mounts(value) }
}

async function load() {
  directory = await mkdtemp(join(tmpdir(), 'dsh-compliance-ui-'))
  const file = join(directory, 'cordis.yml')
  await writeFile(file, [`- name: '${SLOTS}'`, `- name: '${SERVICES}'`, `- name: '${UI}'`, ''].join('\n'))
  const starts = vi.fn<StartCall>(async () => ({
    ok: true, value: { reportId: REPORT, jobId: 'job-one' },
  }))
  const prepares = vi.fn<PrepareCall>(async () => ({ ok: true, value: { products: report.products } }))
  const uploads = vi.fn<FileUploadService['upload']>(async () => ({ ok: true, value: {
    receiptId: 'generic-receipt' as FileUploadReceiptId,
    file: { attachmentId: 'stored-attachment' as AttachmentId, name: 'a.png', bytes: 5 },
  } }))
  const openResource = vi.fn()
  const scope = vi.fn<() => { id: SessionId } | undefined>(() => ({ id: SESSION }))
  const composer = { state: { getSnapshot: () => input }, setDraft: vi.fn(), focus: vi.fn() }
  const calls = {
    browse: vi.fn(async (_session: SessionId) => ({ ok: true, value: { relativePath: '', entries: [] } })),
    report: vi.fn(async (_session: SessionId) => ({ ok: true, value: report })),
    cancel: vi.fn(async (_session: SessionId) => ({ ok: true, value: { cancelled: true } })),
    resume: vi.fn(async (_session: SessionId) => ({ ok: true, value: { reportId: REPORT, jobId: 'job-resume' } })),
    exportReport: vi.fn(async (_session: SessionId) => ({ ok: true, value: { data: new Uint8Array([1]), name: 'report.xlsx' } })),
    asset: vi.fn(async (_session: SessionId) => ({ ok: true, value: { data: new Uint8Array([1]), mediaType: 'image/png', name: 'a.png' } })),
    takeControl: vi.fn(async (_session: SessionId) => ({ ok: true, value: { controlId: 'control' } })),
    browserFrame: vi.fn(async (_session: SessionId) => ({ ok: true, value: { data: new Uint8Array([1]), width: 100, height: 100, hostname: 'taobao.com' } })),
    browserInput: vi.fn(async (_session: SessionId) => ({ ok: true, value: { ok: true } })),
    releaseControl: vi.fn(async (_session: SessionId) => ({ ok: true, value: { ok: true } })),
    logout: vi.fn(async (_session: SessionId) => ({ ok: true, value: { ok: true } })),
  }
  const resources = new Set<string>()
  const definitions = new Set<string>()
  const tabs = new Set<string>()
  const tabDefinitions = new Map<string, { canOpen: (address: string) => boolean; title: () => string }>()
  let remote: RemoteService | undefined
  const slots = { name: SLOTS, apply(ctx: Context): void { ctx.plugin(SlotRegistry) } }
  const services = {
    name: SERVICES, inject: ['slots'],
    apply(ctx: Context): void {
      remote = new RemoteService(ctx)
      ctx.provide('remote.productCompliance', {
        capabilities: vi.fn(async () => ({ ok: true, value: capabilities })),
        list: vi.fn(async () => ({ ok: true, value: [] })), start: starts, prepare: prepares, ...calls,
      })
      ctx.provide('sessions', { scope })
      ctx.provide('locale', { register: () => () => undefined, bind: () => t })
      ctx.provide('conversation', {
        input: { for: () => composer },
        toolFocus: { set: vi.fn(), storeFor: () => ({ getSnapshot: () => null, subscribe: () => () => undefined }) },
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
        'sidebar.right.pane.tab': { kind: 'keyed', scope: 'session' },
        'sidebar.right.pane.tab.title': { kind: 'keyed', scope: 'session' },
      } } as never, (() => null) as never)
    },
  }
  context = new Context()
  context.baseUrl = pathToFileURL(directory).href + '/'
  await context.plugin(Loader)
  context.loader.builtins.include = Include
  const modules = new Map<string, unknown>([[SLOTS, slots], [SERVICES, services], [UI, { ...Client, name: UI }]])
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
  return { ctx: context, remote, starts, prepares, uploads, openResource, resources, definitions, tabs,
    calls, scope, composer, tabDefinitions }
}

function unused(): never { throw new Error('this surface does not consume that framework seat') }

function injection(entry: StoredEntry): Omit<ComplianceChipInjected, 'hooks'> {
  if (typeof entry.inject !== 'function') throw new Error('missing Session injection')
  const face = (entry.inject as (sessionId: SessionId) => Record<string, unknown>)(SESSION)
  if (typeof face.api !== 'object' || face.api === null || typeof face.openReport !== 'function' || typeof face.setFocus !== 'function') throw new Error('incomplete intake face')
  return face as Omit<ComplianceChipInjected, 'hooks'>
}

const input: InputState = { draft: '', attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [] }
const inputActions: InputActions = {
  captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }), insertText: () => false, setDraft: unused,
  persistDraft: () => undefined, addAttachments: () => false, removeAttachment: () => undefined,
  pruneAttachments: () => undefined, submit: unused,
}

function standardSeat() {
  return {
    sessionId: SESSION, useSession: unused, useProjection: unused, useConversation: unused,
    useChat: unused, useTrajectory: unused, useInput: <T,>(select: (state: InputState) => T) => select(input), inputActions,
    useSessions: unused, useSessionStatus: unused, useSessionRetainInfo: unused, usePanelInfo: unused,
    useWorkspaces: unused, useResource: unused, useRemoteAccess: () => true, useAccess: () => true,
    useSessionAccess: () => true, useWorkspaceAccess: () => true,
  }
}

function chipProps(entry: StoredEntry): ComplianceChipProps {
  return {
    ...standardSeat(), ...injection(entry), pickAttachments: unused,
    useToolFocus: <T,>(select: (value: string | null) => T) => select(null), t,
  }
}

function cardProps(entry: StoredEntry): Parameters<typeof ReportCard>[0] {
  if (typeof entry.inject !== 'function') throw new Error('missing report Session injection')
  const face = (entry.inject as (sessionId: SessionId) => Record<string, unknown>)(SESSION)
  if (typeof face.openReport !== 'function') throw new Error('missing report navigation')
  return {
    ...standardSeat(), openReport: face.openReport as ReportCardActions['openReport'], t,
    node: { key: 'saved-report-node', id: REPORT, kind: 'product-compliance', target: 'chat', anchorSeq: 9,
      location: { kind: 'session' }, visibility: 'visible',
      data: { reportId: REPORT, state: 'completed', products: 2, findings: 3 } },
    openFile: unused, inspectCall: unused, forkAt: unused, loadImage: unused, fileMentions: () => undefined,
    useTurnData: () => undefined, useDisclosure: unused, useGroupAction: unused,
  }
}

afterEach(async () => {
  cleanup()
  await context?.fiber.dispose()
  context = undefined
  if (directory !== undefined) await rm(directory, { recursive: true, force: true })
  directory = undefined
  vi.restoreAllMocks()
})

describe('Loader-composed product compliance UI', () => {
  it('starts the selected link batch through the scoped Host API and opens its report', async () => {
    const { ctx, starts, openResource, remote } = await load()
    const entry = ctx.slots.entries('conversation.input.left').find(item => item.options.id === 'product-compliance')
    if (entry === undefined) throw new Error('missing intake contribution')
    expect(entry.component).toBe(ComplianceChip)
    expect(remote.mounts).toHaveBeenCalledOnce()
    render(<ComplianceChip {...chipProps(entry)} />)
    fireEvent.click(screen.getByRole('button', { name: '商品违禁检测' }))
    fireEvent.change(screen.getByRole('textbox', { name: '商品链接，每行一条' }), { target: { value: 'https://item.taobao.com/item.htm?id=123' } })
    fireEvent.click(screen.getByRole('button', { name: '开始检测' }))
    await waitFor(() => { expect(openResource).toHaveBeenCalledWith(SESSION, `dsh-resource://product-compliance/${SESSION}/${REPORT}`) })
    expect(starts).toHaveBeenCalledWith(SESSION, { source: { kind: 'links', urls: ['https://item.taobao.com/item.htm?id=123'] }, partOverrides: [] }, expect.any(AbortSignal))
  })

  it('uses a generic upload receipt for preview and start while retaining the relative path', async () => {
    const { ctx, prepares, starts, uploads, openResource } = await load()
    const entry = ctx.slots.entries('conversation.input.left').find(item => item.options.id === 'product-compliance')
    if (entry === undefined) throw new Error('missing intake contribution')
    render(<ComplianceChip {...chipProps(entry)} />)
    fireEvent.click(screen.getByRole('button', { name: '商品违禁检测' }))
    fireEvent.click(screen.getByRole('tab', { name: '公司共享盘' }))
    await screen.findByRole('button', { name: 'P 暂时无法连接' })
    fireEvent.click(screen.getByRole('tab', { name: '图片与文案' }))
    const image = new File(['image'], 'a.png', { type: 'image/png' })
    Object.defineProperty(image, 'webkitRelativePath', { value: 'P1/主图/a.png' })
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')
    if (input === null) throw new Error('file input missing')
    fireEvent.change(input, { target: { files: [image] } })
    fireEvent.click(screen.getByRole('button', { name: '预览并确认' }))
    await screen.findByText('P1')
    expect(uploads).toHaveBeenCalledWith(SESSION, image, 'a.png', expect.any(AbortSignal))
    const expected = {
      source: { kind: 'materials', files: [{ receiptId: 'generic-receipt', relativePath: 'P1/主图/a.png' }], grouping: 'single' },
      partOverrides: [],
    }
    expect(prepares).toHaveBeenCalledWith(SESSION, expected, expect.any(AbortSignal))
    expect(starts).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('checkbox', { name: '我已确认商品分组和图片部位' }))
    fireEvent.click(screen.getByRole('button', { name: '开始检测' }))
    await waitFor(() => { expect(openResource).toHaveBeenCalledWith(SESSION, `dsh-resource://product-compliance/${SESSION}/${REPORT}`) })
    expect(starts).toHaveBeenCalledWith(SESSION, expected, expect.any(AbortSignal))
    expect(uploads).toHaveBeenCalledOnce()
  })

  it('renders the persisted report summary and navigates within its receiving Session', async () => {
    const { ctx, starts, prepares, openResource } = await load()
    const entry = ctx.slots.entries('conversation.chat.node').find(item => item.options.key === 'product-compliance')
    if (entry === undefined) throw new Error('missing report card contribution')
    expect(entry.component).toBe(ReportCard)
    render(<ReportCard {...cardProps(entry)} />)
    expect(screen.getByText('商品检测报告')).toBeTruthy()
    expect(screen.getByText('检测完成')).toBeTruthy()
    expect(screen.getByText('2 个商品 · 3 条检查结果')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '查看报告' }))
    expect(openResource).toHaveBeenCalledWith(SESSION, `dsh-resource://product-compliance/${SESSION}/${REPORT}`)
    expect(starts).not.toHaveBeenCalled()
    expect(prepares).not.toHaveBeenCalled()
  })

  it('localizes the stable model-configuration reason and retains the batch for retry', async () => {
    const { ctx, starts, openResource } = await load()
    starts.mockResolvedValueOnce({ ok: false, error: new RemoteError('product-compliance/unavailable',
      'private-host-configuration', { reason: 'model-configuration' }) })
    const entry = ctx.slots.entries('conversation.input.left').find(item => item.options.id === 'product-compliance')
    if (entry === undefined) throw new Error('missing intake contribution')
    render(<ComplianceChip {...chipProps(entry)} />)
    fireEvent.click(screen.getByRole('button', { name: '商品违禁检测' }))
    const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '商品链接，每行一条' })
    fireEvent.change(field, { target: { value: 'https://item.taobao.com/item.htm?id=123' } })
    fireEvent.click(screen.getByRole('button', { name: '开始检测' }))
    await screen.findByText('检测服务尚未配置视觉模型，请联系管理员完成配置后重试')
    expect(document.body.textContent).not.toContain('private-host-configuration')
    expect(field.value).toBe('https://item.taobao.com/item.htm?id=123')
    expect(openResource).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '开始检测' }))
    await waitFor(() => { expect(openResource).toHaveBeenCalledWith(SESSION, `dsh-resource://product-compliance/${SESSION}/${REPORT}`) })
  })

  it('keeps unclassified Remote diagnostics out of the rendered failure', async () => {
    const { ctx, starts } = await load()
    starts.mockResolvedValueOnce({ ok: false, error: new RemoteError('gateway/internal', 'private-unclassified-error', {}) })
    const entry = ctx.slots.entries('conversation.input.left').find(item => item.options.id === 'product-compliance')
    if (entry === undefined) throw new Error('missing intake contribution')
    render(<ComplianceChip {...chipProps(entry)} />)
    fireEvent.click(screen.getByRole('button', { name: '商品违禁检测' }))
    fireEvent.change(screen.getByRole('textbox', { name: '商品链接，每行一条' }), { target: { value: 'https://item.taobao.com/item.htm?id=123' } })
    fireEvent.click(screen.getByRole('button', { name: '开始检测' }))
    await screen.findByText('操作没有完成，请稍后重试')
    expect(document.body.textContent).not.toContain('private-unclassified-error')
  })

  it('wires every report and private browser operation to its Session and preserves upload failures', async () => {
    const { ctx, calls, uploads, scope, composer, tabDefinitions } = await load()
    const tab = tabDefinitions.get('@deepseek-ai/dsh-ui-product-compliance')
    expect(tab?.canOpen(`dsh-resource://product-compliance/${SESSION}/${REPORT}`)).toBe(true)
    expect(tab?.canOpen('https://example.com')).toBe(false)
    expect(tab?.title()).toBe('商品检测报告')
    render(<ReportTitle {...standardSeat()} useTabInfo={unused} t={t} />)
    expect(screen.getByText('商品检测报告')).toBeTruthy()
    Host.apply(ctx)
    expect(Host.name).toBe('ui-product-compliance')
    const entry = ctx.slots.entries('conversation.input.left')[0]
    if (entry === undefined) throw new Error('missing intake')
    const label = entry.options.label
    expect(typeof label === 'function' ? label() : label).toBe('商品违禁检测')
    const { api, setFocus } = injection(entry)
    setFocus('product-compliance')
    const target = { reportId: REPORT }
    const control = await api.takeControl(SESSION, target)
    const leased = { ...target, ...control }
    await api.browse(SESSION, { rootId: 'p', relativePath: '' })
    await api.report(SESSION, target)
    await api.cancel(SESSION, target)
    await api.resume(SESSION, target)
    await api.exportReport(SESSION, target)
    await api.asset(SESSION, { ...target, assetId: ASSET })
    await api.browserFrame(SESSION, leased)
    await api.browserInput(SESSION, { ...leased, action: { kind: 'text', text: 'private' } })
    await api.releaseControl(SESSION, leased)
    await api.logout(SESSION)
    for (const call of Object.values(calls)) expect(call.mock.calls[0]?.[0]).toBe(SESSION)
    const aborted = new AbortController()
    aborted.abort()
    await expect(api.report(SESSION, target, aborted.signal)).rejects.toMatchObject({ name: 'AbortError' })
    uploads.mockResolvedValueOnce({ ok: false, error: new RemoteError('gateway/internal', 'private', {}) })
    await expect(api.upload(SESSION, new File([], 'a.png'), 'P/a.png', new AbortController().signal)).rejects.toThrow('文件上传没有完成')
    const panel = ctx.slots.entries('sidebar.right.pane.tab')[0]
    if (panel === undefined || typeof panel.inject !== 'function') throw new Error('missing panel')
    const actions = (panel.inject as () => { prefill: (id: SessionId, text: string) => string })()
    expect(actions.prefill(SESSION, 'question')).toBe('filled')
    expect(composer.setDraft).toHaveBeenCalledWith('question')
    scope.mockReturnValueOnce(undefined)
    expect(actions.prefill(SESSION, 'question')).toBe('occupied')
  })

  it('closes an active tool entry and dismisses its owned error notice', async () => {
    const { ctx, starts } = await load()
    starts.mockResolvedValueOnce({ ok: false, error: new RemoteError('gateway/internal', 'private', {}) })
    const entry = ctx.slots.entries('conversation.input.left')[0]!
    const props = chipProps(entry)
    props.useToolFocus = select => select('product-compliance')
    render(<ComplianceChip {...props} />)
    fireEvent.click(screen.getByRole('button', { name: '商品违禁检测' }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'https://item.taobao.com/item.htm?id=123' } })
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: '开始检测' }))
    try {
      await act(async () => { await Promise.resolve() })
      expect(screen.getByText('操作没有完成，请稍后重试')).toBeTruthy()
      await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
      expect(screen.queryByText('操作没有完成，请稍后重试')).toBeNull()
    }
    finally { vi.useRealTimers() }
    fireEvent.click(screen.getAllByRole('button', { name: '关闭' })[0]!)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('reads an owned report tab and rejects a foreign tab address', async () => {
    const { ctx } = await load()
    const entry = ctx.slots.entries('conversation.input.left')[0]!
    const { api } = injection(entry)
    const tabInfo: ReturnType<Parameters<typeof ReportPanel>[0]['useTabInfo']> = {
      sidebar: { expanded: true, fullscreen: false }, panel: { id: 'pane' as PaneId },
      tab: { id: 'tab' as TabId, kind: 'product-compliance', contentId: 'report', title: 'report', visible: true,
        signal: new AbortController().signal, navigation: { address: 'https://example.com', params: undefined, revision: 0 },
        actions: { bindCommands: () => () => undefined, openResource: unused, openTab: unused, close: unused },
      },
    }
    function useResource<P extends ResourceProtocol>(address: string): ResourceSnapshot<ResourceProtocolMap[P]>
    function useResource(_address: string): ResourceSnapshot<ResourceProtocolMap[ResourceProtocol]> { return { status: 'live', value: report, failure: undefined } }
    const props = { ...standardSeat(), api, prefill: () => 'filled' as const, useTabInfo: () => tabInfo, t }
    const view = render(<ReportPanel {...props} />)
    expect(screen.getByRole('alert')).toBeTruthy()
    view.rerender(<ReportPanel {...props} useTabInfo={() => ({ ...tabInfo,
      tab: { ...tabInfo.tab, navigation: { ...tabInfo.tab.navigation, address: `dsh-resource://product-compliance/${SESSION}/${REPORT}` } },
    })} useResource={useResource} />)
    expect(screen.getByRole('heading', { name: '商品检测报告' })).toBeTruthy()
  })

  it('removes intake, report cards, resources, and tab ownership on unload', async () => {
    const { ctx, resources, definitions, tabs } = await load()
    expect(resources.size).toBe(2)
    expect(definitions.has('product-compliance')).toBe(true)
    expect(tabs.has('@deepseek-ai/dsh-ui-product-compliance')).toBe(true)
    const entry = [...ctx.loader.entries()].find(item => item.options.name === UI)
    if (entry?.fiber === undefined) throw new Error('missing UI fiber')
    await entry.fiber.dispose()
    expect(ctx.slots.entries('conversation.input.left')).toHaveLength(0)
    expect(ctx.slots.entries('conversation.chat.node')).toHaveLength(0)
    expect(resources.size).toBe(0)
    expect(definitions.size).toBe(0)
    expect(tabs.size).toBe(0)
  })
})
