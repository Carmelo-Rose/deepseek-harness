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
import type { ComposerTool, InputActions } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { StoredEntry, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ImageToPromptChip, type ImageToPromptChipProps } from '../src/client/ImageToPromptChip.tsx'
import * as ImageToPromptClient from '../src/client/index.ts'
import { zh } from '../src/client/locales.ts'

const SLOTS = 'test-image-to-prompt-client-slots'
const SERVICES = 'test-image-to-prompt-client-services'

// The service adapter binds the requested Session into its focus callback.
const setToolFocus = vi.fn()
const UI = '@deepseek-ai/dsh-ui-image-to-prompt/client'

let root: string | undefined
let context: Context | undefined

/** The composer roster the framework publishes while this chip holds the tool row. */
const TOOLS: readonly ComposerTool[] = [{ id: 'image-to-prompt', label: '图片反推' }]

// Any translate key resolves here, so a shared common-vocabulary key falls
// through to its echo the way the locale service's lookup chain does.
const templates: Readonly<Record<string, string>> = zh

/** Locale mock resolving the Chinese dictionary. */
const t: TranslateNS<'imageToPrompt'> = key => templates[key] ?? key

/** Framework seats this chip never reads; a surface that starts reading one fails loudly. */
function unused(): never {
  throw new Error('framework seat unused by this chip')
}

/** A complete `InputActions`; only the draft write and submit carry the caller's implementation. */
function makeInputActions(onDraft: (text: string) => void, onSubmit: () => void): InputActions {
  return {
    captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }),
    insertText: () => false,
    setDraft: onDraft,
    addAttachments: () => false,
    removeAttachment: () => undefined,
    pruneAttachments: () => undefined,
    submit: onSubmit,
  }
}

/** Framework seats of a session-scope slot component, every merge the checked programs know. */
const standard = {
  sessionId: SessionId('image-to-prompt-chip'),
  useSession: unused,
  useProjection: unused,
  useConversation: unused,
  useChat: unused,
  useTrajectory: unused,
  useInput: unused,
  inputActions: makeInputActions(() => undefined, () => undefined),
  useSessions: unused,
  useSessionStatus: unused,
  useSessionRetainInfo: unused,
  usePanelInfo: unused,
  useWorkspaces: unused,
  useResource: unused,
}

/** Boot the production browser entry through a test-only Loader composition. */
async function loadComposition(): Promise<Context> {
  root = await mkdtemp(join(tmpdir(), 'dsh-image-to-prompt-ui-'))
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
        composerToolChip: (sessionId: string) => ({
          setFocus: (id: string | null) => { setToolFocus(sessionId, id) },
          hooks: {
            toolFocus: { getSnapshot: () => null, subscribe: () => () => undefined },
            toolRoster: { getSnapshot: () => [], subscribe: () => () => undefined },
          },
        }),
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
    [UI, { ...ImageToPromptClient, name: UI }],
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
  const matched = ctx.slots.entries('conversation.input.left').find(candidate => candidate.options.id === 'image-to-prompt')
  if (matched === undefined) throw new Error('expected image-to-prompt entry')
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

describe('ImageToPromptChip', () => {
  it('writes the stable draft, opens the file picker, and takes composer focus without submitting', () => {
    const setDraft = vi.fn()
    const submit = vi.fn()
    const setFocus = vi.fn()
    const pickAttachments = vi.fn()
    function Harness() {
      const [focusedId, setFocusedId] = useState<string | null>(null)
      const props = {
        ...standard,
        inputActions: makeInputActions(setDraft, submit),
        pickAttachments,
        useToolFocus: <S,>(select: (id: string | null) => S): S => select(focusedId),
        useToolRoster: <S,>(select: (tools: readonly ComposerTool[]) => S): S => select(TOOLS),
        setFocus: (id: string | null) => {
          setFocus(id)
          setFocusedId(id)
        },
        t,
      } satisfies ImageToPromptChipProps
      return <ImageToPromptChip {...props} />
    }
    render(<Harness />)

    fireEvent.click(screen.getByRole('button', { name: '打开图片反推' }))

    expect(setDraft).toHaveBeenCalledWith(zh['chip.draft'])
    expect(setFocus).toHaveBeenCalledWith('image-to-prompt')
    expect(pickAttachments).toHaveBeenCalledTimes(1)
    expect(submit).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '退出图片反推' })).toBeTruthy()
  })
})

describe('real Loader composition', () => {
  it('registers the production chip and routes its focus callback to the active session', async () => {
    const ctx = await loadComposition()
    const chipEntry = entry(ctx)
    expect(chipEntry.component).toBe(ImageToPromptChip)
    const { label } = chipEntry.options
    expect(typeof label === 'function' ? label() : label).toBe('图片反推')
    const face = (chipEntry.inject as ((sessionId: string) => { setFocus: (id: string | null) => void }))('session-1')

    face.setFocus('image-to-prompt')

    expect(setToolFocus).toHaveBeenCalledWith('session-1', 'image-to-prompt')
  })

  it('removes the chip entry when its Loader fiber unloads', async () => {
    const ctx = await loadComposition()
    const uiEntry = [...ctx.loader.entries()].find(candidate => candidate.options.name === UI)
    if (uiEntry?.fiber === undefined) throw new Error('expected UI Loader fiber')

    await uiEntry.fiber.dispose()

    expect(ctx.slots.entries('conversation.input.left')).toHaveLength(0)
  })
})
