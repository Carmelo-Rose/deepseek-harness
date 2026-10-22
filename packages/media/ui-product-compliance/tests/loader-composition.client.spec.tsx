// @vitest-environment jsdom
/** The real Loader mounts the production entry and its Session-bound intake callbacks. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Context, Service } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader, { type ModuleLoaderV2 } from '@deepseek-ai/cordis-plugin-loader'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { StoredEntry } from '@deepseek-ai/dsh-client-ui-slots'
import type { InputActions, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { ComplianceStarted } from '@deepseek-ai/dsh-product-compliance/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ComplianceChip, type ComplianceChipProps, type ComplianceChipInjected } from '../src/client/ComplianceChip.tsx'
import type { ComplianceApi } from '../src/client/api.ts'
import * as Client from '../src/client/index.ts'
import { REPORT, SESSION, capabilities, t } from './fixtures.client.ts'

vi.mock('@deepseek-ai/dsh-product-compliance/remote', () => ({ default: {} }))

let context: Context | undefined
let directory: string | undefined
const SLOTS = 'test-compliance-slots'
const SERVICES = 'test-compliance-services'
const UI = '@deepseek-ai/dsh-ui-product-compliance/client'
type StartCall = (...args: Parameters<ComplianceApi['start']>) => Promise<RemoteResult<ComplianceStarted>>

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
  const openResource = vi.fn()
  const resources = new Set<string>()
  const definitions = new Set<string>()
  const tabs = new Set<string>()
  let remote: RemoteService | undefined
  const slots = { name: SLOTS, apply(ctx: Context): void { ctx.plugin(SlotRegistry) } }
  const services = {
    name: SERVICES, inject: ['slots'],
    apply(ctx: Context): void {
      remote = new RemoteService(ctx)
      ctx.provide('remote.productCompliance', {
        capabilities: vi.fn(async () => ({ ok: true, value: capabilities })),
        list: vi.fn(async () => ({ ok: true, value: [] })), start: starts,
      })
      ctx.provide('sessions', {})
      ctx.provide('locale', { register: () => () => undefined, bind: () => t })
      ctx.provide('conversation', {
        toolFocus: { set: vi.fn(), storeFor: () => ({ getSnapshot: () => null, subscribe: () => () => undefined }) },
      })
      ctx.provide('fileUpload', { upload: vi.fn() })
      ctx.provide('sidebarRight', { openResourceIn: openResource })
      ctx.provide('sidebarRightTabs', { register: (definition: { id: string }) => {
        tabs.add(definition.id)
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
  return { ctx: context, remote, starts, openResource, resources, definitions, tabs }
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

function chipProps(entry: StoredEntry): ComplianceChipProps {
  return {
    sessionId: SESSION, ...injection(entry), useSession: unused, useProjection: unused, useConversation: unused,
    useChat: unused, useTrajectory: unused, useInput: <T,>(select: (state: InputState) => T) => select(input), inputActions,
    useSessions: unused, useSessionStatus: unused, useSessionRetainInfo: unused, usePanelInfo: unused,
    useWorkspaces: unused, useResource: unused, useRemoteAccess: () => true, useAccess: () => true,
    useSessionAccess: () => true, useWorkspaceAccess: () => true, pickAttachments: unused,
    useToolFocus: <T,>(select: (value: string | null) => T) => select(null), t,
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
