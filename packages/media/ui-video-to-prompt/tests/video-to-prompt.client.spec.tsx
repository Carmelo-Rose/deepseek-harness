// @vitest-environment jsdom
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { StoredEntry } from '@deepseek-ai/dsh-client-ui-slots'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VideoToPromptChip, type VideoToPromptChipProps } from '../src/client/VideoToPromptChip.tsx'
import * as VideoToPromptClient from '../src/client/index.ts'
import { zh } from '../src/client/locales.ts'

const SLOTS = 'test-video-to-prompt-client-slots'
const SERVICES = 'test-video-to-prompt-client-services'

// The assertion reads this mock directly: a bare reference to the conversation
// service's method is an unbound method.
const setToolFocus = vi.fn()
const UI = '@deepseek-ai/dsh-ui-video-to-prompt/client'

let root: string | undefined
let context: Context | undefined

/** Locale mock resolving the Chinese dictionary. */
function t(key: keyof typeof zh): string {
  return zh[key]
}

/** Boot the production browser entry through a test-only Loader composition. */
async function loadComposition(): Promise<Context> {
  root = await mkdtemp(join(tmpdir(), 'dsh-video-to-prompt-ui-'))
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, [
    `- name: '${SLOTS}'`,
    `- name: '${SERVICES}'`,
    `- name: '${UI}'`,
    '',
  ].join('\n'))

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
      ctx.provide('locale', { register: vi.fn(() => () => undefined), bind: () => t })
      ctx.provide('conversation', {
        toolFocus: {
          set: setToolFocus,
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
    [UI, { ...VideoToPromptClient, name: UI }],
  ])
  context.loader.internal = {
    version: 'v2',
    async import(specifier: string) {
      if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
      return modules.get(specifier)
    },
  } as unknown as NonNullable<typeof context.loader.internal>
  await context.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await context.loader.await()
  return context
}

/** Find the production contribution from the live slot registry. */
function entry(ctx: Context): StoredEntry {
  const matched = ctx.slots.entries('conversation.input.left').find(candidate => candidate.options.id === 'video-to-prompt')
  if (matched === undefined) throw new Error('expected video-to-prompt entry')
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

describe('VideoToPromptChip', () => {
  it('writes the stable draft, opens the file picker, and takes composer focus without submitting', () => {
    const setDraft = vi.fn()
    const submit = vi.fn()
    const setFocus = vi.fn()
    const pickAttachments = vi.fn()
    function Harness() {
      const [focusedId, setFocusedId] = useState<string | null>(null)
      return <VideoToPromptChip {...{
        inputActions: { setDraft, submit, addImages: () => false, removeImage: () => undefined, pruneImages: () => undefined },
        pickAttachments,
        useToolFocus: (select: (id: string | null) => string | null): string | null => select(focusedId),
        useToolRoster: (select: (list: readonly { id: string; label: string }[]) => unknown): unknown =>
          select([{ id: 'video-to-prompt', label: '视频反推' }]),
        focusedId,
        setFocus: (id: string | null) => {
          setFocus(id)
          setFocusedId(id)
        },
        t,
      } as unknown as VideoToPromptChipProps} />
    }
    render(<Harness />)

    fireEvent.click(screen.getByRole('button', { name: '打开视频反推' }))

    expect(setDraft).toHaveBeenCalledWith(zh['chip.draft'])
    expect(setFocus).toHaveBeenCalledWith('video-to-prompt')
    expect(pickAttachments).toHaveBeenCalledTimes(1)
    expect(submit).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '退出视频反推' })).toBeTruthy()
  })

  it('stays inert until the chip is activated', () => {
    const pickAttachments = vi.fn()
    const setDraft = vi.fn()
    function Harness() {
      const [focusedId, setFocusedId] = useState<string | null>(null)
      return <VideoToPromptChip {...{
        inputActions: { setDraft, submit: vi.fn(), addImages: () => false, removeImage: () => undefined, pruneImages: () => undefined },
        pickAttachments,
        useToolFocus: (select: (id: string | null) => string | null): string | null => select(focusedId),
        useToolRoster: (select: (list: readonly { id: string; label: string }[]) => unknown): unknown =>
          select([{ id: 'video-to-prompt', label: '视频反推' }]),
        focusedId,
        setFocus: setFocusedId,
        t,
      } as unknown as VideoToPromptChipProps} />
    }
    render(<Harness />)

    // Rendering the idle chip must not touch the composer: the picker dialog
    // needs the click itself as its user gesture.
    expect(pickAttachments).not.toHaveBeenCalled()
    expect(setDraft).not.toHaveBeenCalled()
  })
})

describe('real Loader composition', () => {
  it('registers the production chip and routes its focus callback to the active session', async () => {
    const ctx = await loadComposition()
    const chipEntry = entry(ctx)
    expect(chipEntry.component).toBe(VideoToPromptChip)
    const { label } = chipEntry.options
    expect(typeof label === 'function' ? label() : label).toBe('视频反推')
    const face = (chipEntry.inject as ((sessionId: string) => { setFocus: (id: string | null) => void }))('session-1')

    face.setFocus('video-to-prompt')

    expect(setToolFocus).toHaveBeenCalledWith('session-1', 'video-to-prompt')
  })

  it('removes the chip entry when its Loader fiber unloads', async () => {
    const ctx = await loadComposition()
    const uiEntry = [...ctx.loader.entries()].find(candidate => candidate.options.name === UI)
    if (uiEntry?.fiber === undefined) throw new Error('expected UI Loader fiber')

    await uiEntry.fiber.dispose()

    expect(ctx.slots.entries('conversation.input.left')).toHaveLength(0)
  })
})
