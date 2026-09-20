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
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Context, Service } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { StoredEntry } from '@deepseek-ai/dsh-client-ui-slots'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@deepseek-ai/dsh-product-pipeline/remote', () => ({ default: {} }))

import {
  ProductPipelineChip, type ProductPipelineCandidateListing, type ProductPipelineChipProps,
} from '../src/client/ProductPipelineChip.tsx'
import * as ProductPipelineClient from '../src/client/index.ts'
import { createProductPipelineStore } from '../src/client/store.ts'
import { zh } from '../src/client/locales.ts'

/** Locale mock resolving the zh dictionary, with parameter interpolation. */
function t(key: keyof typeof zh, params: Record<string, unknown> = {}): string {
  let text = zh[key]
  for (const [name, value] of Object.entries(params)) {
    text = text.replace(`{${name}}`, String(value))
  }
  return text
}

const SLOTS = 'test-product-pipeline-client-slots'
const SERVICES = 'test-product-pipeline-client-services'
const UI = '@deepseek-ai/dsh-ui-product-pipeline/client'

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
}

/** Boot the real client entry after test-only services declare the conversation input slots. */
async function loadComposition(): Promise<Bench> {
  root = await mkdtemp(join(tmpdir(), 'dsh-product-pipeline-ui-'))
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, [
    `- name: '${SLOTS}'`,
    `- name: '${SERVICES}'`,
    `- name: '${UI}'`,
    '',
  ].join('\n'))

  const candidates = [{ relativePath: 'sku-1', hasPublishedOutput: false }]
  const starts = vi.fn()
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
          value: { ok: true as const, value: { candidates } },
        })),
        listTemplates: vi.fn(async () => ({ ok: true, value: { ok: true, value: { templates: [] } } })),
        start: starts,
      })
      ctx.provide('sessions', {})
      ctx.provide('locales', undefined)
      ctx.provide('locale', { register: vi.fn(), bind: () => t })
      ctx.provide('conversation', {
        toolFocus: {
          set: vi.fn(),
          storeFor: () => ({ getSnapshot: () => null, subscribe: () => () => undefined }),
        },
        composerToolRoster: () => ({ getSnapshot: () => [], subscribe: () => () => undefined }),
      })
      ctx.slots.register({
        name: 'root',
        children: {
          'conversation.input.left': { kind: 'list', scope: 'session' },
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
    [UI, { ...ProductPipelineClient, name: UI }],
  ])
  context.loader.internal = {
    version: 'v2',
    async import(specifier: string) {
      if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
      return modules.get(specifier)
    },
  } as unknown as NonNullable<typeof context.loader.internal>
  await context.loader.create({
    name: 'cordis:include',
    config: { path: pathToFileURL(configPath).href },
  })
  await context.loader.await()
  if (remote === undefined) throw new Error('expected the test Remote service to mount')
  return { ctx: context, remote, starts }
}

/** Find one contribution registered by the production browser entry. */
function entry(ctx: Context, slot: 'conversation.input.left'): StoredEntry {
  const matched = ctx.slots.entries(slot).find(candidate => candidate.options.id === 'product-pipeline')
  if (matched === undefined) throw new Error(`expected product-pipeline entry in ${slot}`)
  return matched
}

afterEach(async () => {
  cleanup()
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
  vi.restoreAllMocks()
})

describe('real Loader composition', () => {
  it('loads the UI contribution and writes a selected folder only to the composer draft', async () => {
    const { ctx, remote, starts } = await loadComposition()
    const chipEntry = entry(ctx, 'conversation.input.left')

    expect(remote.mounts).toHaveBeenCalledOnce()
    expect(chipEntry.component).toBe(ProductPipelineChip)
    expect(chipEntry.options.label).toBeDefined()
    const injectFace = chipEntry.inject as unknown as
      ((sessionId: string) => ProductPipelineCandidateListing & { setFocus: (id: string | null) => void }) | undefined
    const injected = injectFace?.('session-1')
    if (injected === undefined) throw new Error('expected the chip listing injection')
    const store = createProductPipelineStore().create('session-1')
    const setDraft = vi.fn()
    const submit = vi.fn()
    const Chip = chipEntry.component as typeof ProductPipelineChip
    render(<Chip {...{
      sessionId: 'session-1',
      useStore: <T,>(selector: (value: ReturnType<typeof store.getSnapshot>) => T): T =>
        useSyncExternalStore(fn => store.subscribe(fn), () => selector(store.getSnapshot())),
      actions: store.actions,
      useInput: <T,>(select: (state: { draft: string }) => T): T => select({ draft: '' }),
      useToolFocus: (select: (id: string | null) => string | null): string | null => select('product-pipeline'),
      useToolRoster: (select: (list: readonly { id: string; label: string }[]) => unknown): unknown =>
        select([{ id: 'product-pipeline', label: '商品套图' }]),
      t,
      ...injected,
      inputActions: { setDraft, submit, addImages: () => false, removeImage: () => undefined, pruneImages: () => undefined },
    } as unknown as ProductPipelineChipProps} />)

    fireEvent.click(screen.getByRole('button', { name: '编辑商品套图设置' }))
    await waitFor(() => { expect(screen.getByRole('radio', { name: /^sku-1/ })).toBeTruthy() })
    fireEvent.click(screen.getByRole('radio', { name: /^sku-1/ }))
    fireEvent.click(screen.getByRole('button', { name: '填入输入框' }))

    expect(setDraft).toHaveBeenCalledWith('请制作商品套图：sku-1\n生成范围：主图＋SKU（range=main-sku）')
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
