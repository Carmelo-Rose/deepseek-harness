// @vitest-environment jsdom
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader, { type ModuleLoaderV2 } from '@deepseek-ai/cordis-plugin-loader'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { StoredEntry } from '@deepseek-ai/dsh-client-ui-slots'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DewuCatalogCard } from '../src/client/DewuCatalogCard.tsx'
import { DewuResultCard } from '../src/client/DewuResultCard.tsx'
import { DewuSourcingChip } from '../src/client/DewuSourcingChip.tsx'
import * as DewuSourcingClient from '../src/client/index.ts'
import { zh } from '../src/client/locales.ts'

const SLOTS = 'test-dewu-sourcing-client-slots'
const SERVICES = 'test-dewu-sourcing-client-services'
const UI = '@deepseek-ai/dsh-experimental-ui-dewu-sourcing/client'
const setToolFocus = vi.fn()

let root: string | undefined
let context: Context | undefined

function t(key: keyof typeof zh): string {
  return zh[key]
}

async function loadComposition(): Promise<Context> {
  root = await mkdtemp(join(tmpdir(), 'dsh-dewu-sourcing-ui-'))
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, [
    `- name: '${SLOTS}'`,
    `- name: '${SERVICES}'`,
    `- name: '${UI}'`,
    '',
  ].join('\n'))

  const slotRuntime = {
    name: SLOTS,
    apply(ctx: Context): void { ctx.plugin(SlotRegistry) },
  }
  const services = {
    name: SERVICES,
    inject: ['slots'],
    apply(ctx: Context): void {
      ctx.provide('locale', { register: vi.fn(() => () => undefined), bind: () => t })
      ctx.provide('conversation', {
        toolFocus: {
          set: setToolFocus,
          storeFor: () => ({ getSnapshot: () => null, subscribe: () => () => undefined }),
        },
        toolPlaceholder: { set: vi.fn() },
        sendHold: { set: vi.fn() },
        registerSubmitInterceptor: vi.fn(() => () => undefined),
        composerToolRoster: () => ({ getSnapshot: () => [], subscribe: () => () => undefined }),
      })
      ctx.slots.register({
        name: 'root',
        children: {
          'conversation.input.left': { kind: 'list', scope: 'session' },
          'tool.call.toolview': { kind: 'keyed', scope: 'session' },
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
    [UI, { ...DewuSourcingClient, name: UI }],
  ])
  // The Loader reads this table only through `import`; the other module-loader
  // members belong to Node's private loader.
  const internalModules: Pick<ModuleLoaderV2, 'version' | 'import'> = {
    version: 'v2',
    async import(specifier: string) {
      if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
      return modules.get(specifier)
    },
  }
  context.loader.internal = internalModules as NonNullable<typeof context.loader.internal>
  await context.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await context.loader.await()
  return context
}

function entry(ctx: Context): StoredEntry {
  const matched = ctx.slots.entries('conversation.input.left').find(candidate => candidate.options.id === 'dewu-sourcing')
  if (matched === undefined) throw new Error('expected dewu-sourcing entry')
  return matched
}

function catalogEntry(ctx: Context): StoredEntry {
  const matched = ctx.slots.entries('tool.call.toolview').find(candidate => candidate.options.key === 'alibaba_catalog')
  if (matched === undefined) throw new Error('expected alibaba_catalog entry')
  return matched
}

function resultEntry(ctx: Context): StoredEntry {
  const matched = ctx.slots.entries('tool.call.toolview').find(candidate => candidate.options.key === 'job_output')
  if (matched === undefined) throw new Error('expected job_output entry')
  return matched
}

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
  vi.restoreAllMocks()
})

describe('real Loader composition', () => {
  it('registers the production chip and catalog card for the active session', async () => {
    const ctx = await loadComposition()
    const chip = entry(ctx)
    expect(chip.component).toBe(DewuSourcingChip)
    expect(typeof chip.options.label === 'function' ? chip.options.label() : chip.options.label).toBe('1688 筛款')
    expect(typeof chip.options.tag === 'function' ? chip.options.tag() : chip.options.tag).toBe('实验')
    const face = (chip.inject as (sessionId: string) => { setFocus: (id: string | null) => void })('session-1')
    face.setFocus('dewu-sourcing')
    expect(setToolFocus).toHaveBeenCalledWith('session-1', 'dewu-sourcing')

    const card = catalogEntry(ctx)
    expect(card.component).toBe(DewuCatalogCard)
    const cardFace = (card.inject as (sessionId: string) => { clearSourcingFocus: () => void })('session-1')
    cardFace.clearSourcingFocus()
    expect(setToolFocus).toHaveBeenCalledWith('session-1', null)

    const result = resultEntry(ctx)
    expect(result.component).toBe(DewuResultCard)
    // `client-ui-tool` registers `job_output` with `DetailsRow` at the default priority 0.
    // A keyed cell rejects a second entry at an occupied priority, so this entry must sit
    // strictly below it to shadow that row instead of failing the fiber at activation.
    expect(result.options.priority ?? 0).toBeLessThan(0)
  })

  it('removes the entry when its Loader fiber unloads', async () => {
    const ctx = await loadComposition()
    const uiEntry = [...ctx.loader.entries()].find(candidate => candidate.options.name === UI)
    if (uiEntry?.fiber === undefined) throw new Error('expected UI Loader fiber')
    await uiEntry.fiber.dispose()
    expect(ctx.slots.entries('conversation.input.left')).toHaveLength(0)
    expect(ctx.slots.entries('tool.call.toolview')).toHaveLength(0)
  })
})
