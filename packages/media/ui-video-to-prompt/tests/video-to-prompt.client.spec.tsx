// @vitest-environment jsdom
import { contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader, { type ModuleLoaderV2 } from '@deepseek-ai/cordis-plugin-loader'
import type {
  ComposerTool, DraftAttachmentId, InputActions, InputState, PickedAttachments,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { ComposerToolFocusRegistry } from '@deepseek-ai/dsh-client-ui-conversation/src/client/composer/tool-focus.ts'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { StoredEntry, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VideoToPromptChip, type VideoToPromptChipProps } from '../src/client/VideoToPromptChip.tsx'
import * as VideoToPromptClient from '../src/client/index.ts'
import { zh } from '../src/client/locales.ts'

const SLOTS = 'test-video-to-prompt-client-slots'
const SERVICES = 'test-video-to-prompt-client-services'

// The service adapter binds the requested Session into its focus callback.
const setToolFocus = vi.fn()
const UI = '@deepseek-ai/dsh-ui-video-to-prompt/client'

let root: string | undefined
let context: Context | undefined
let toolRow: { remove: () => void; restore: () => void } | undefined

/** The composer roster the framework publishes while this chip holds the tool row. */
const TOOLS: readonly ComposerTool[] = [{ id: 'video-to-prompt', label: '视频反推' }]

// Any translate key resolves here, so a shared common-vocabulary key falls
// through to its echo the way the locale service's lookup chain does.
const templates: Readonly<Record<string, string>> = zh

/** Locale mock resolving the Chinese dictionary, with `{param}` interpolation. */
const t: TranslateNS<'videoToPrompt'> = (key, params) => {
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

/** Input-machine snapshot carrying only the draft, the one field this chip reads. */
function inputSelector(draft: string) {
  const state = { draft } as InputState
  return <S,>(select: (input: InputState) => S): S => select(state)
}

/** Framework seats of a session-scope slot component, every merge the checked programs know. */
const standard = {
  sessionId: SessionId('video-to-prompt-chip'),
  useSession: unused,
  useProjection: unused,
  useConversation: unused,
  useChat: unused,
  useTrajectory: unused,
  useInput: inputSelector(''),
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
  useContextMenu: contextMenuHook(),
  registerActivation: () => () => undefined,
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
      const toolFocus = new ComposerToolFocusRegistry()
      setToolFocus.mockImplementation(toolFocus.set.bind(toolFocus))
      toolFocus.set = setToolFocus
      ctx.provide('locale', { register: vi.fn(() => () => undefined), bind: () => t })
      ctx.provide('conversation', {
        toolFocus,
        composerToolChip: (sessionId: string) => ({
          setFocus: (id: string | null) => { setToolFocus(sessionId, id) },
          hooks: {
            toolFocus: toolFocus.storeFor(SessionId(sessionId)),
            toolRoster: { getSnapshot: () => [], subscribe: () => () => undefined },
          },
        }),
      })
      const declare = () => ctx.slots.register({
        name: 'root',
        children: {
          'conversation.input.left': { kind: 'list', scope: 'session' },
        },
      } as never, (() => null) as never)
      const declaration = { remove: declare(), restore: () => { declaration.remove = declare() } }
      toolRow = declaration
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
  toolRow = undefined
  vi.restoreAllMocks()
})

/** Render the chip with mocked composer wiring and report the spies. */
function mountChip(): {
  setDraft: ReturnType<typeof vi.fn>
  submit: ReturnType<typeof vi.fn>
  setFocus: ReturnType<typeof vi.fn>
  pickAttachments: ReturnType<typeof vi.fn>
  activate: () => void
} {
  const setDraft = vi.fn()
  const submit = vi.fn()
  const setFocus = vi.fn()
  const pickAttachments = vi.fn()
  let activate: (() => void) | undefined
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
      registerActivation: (callback: () => void) => { activate = callback; return () => { activate = undefined } },
      t,
    } satisfies VideoToPromptChipProps
    return <VideoToPromptChip {...props} />
  }
  render(<Harness />)
  if (activate === undefined) throw new Error('activation callback not registered')
  return { setDraft, submit, setFocus, pickAttachments, activate }
}

describe('VideoToPromptChip', () => {
  it('offers both intakes and opens no file dialog on activation', () => {
    const { setDraft, setFocus, pickAttachments, submit, activate } = mountChip()

    act(() => { activate() })

    expect(setFocus).toHaveBeenCalledWith('video-to-prompt')
    // The whole point of the source menu: a user with a link is not
    // interrupted by a picker they did not ask for.
    expect(pickAttachments).not.toHaveBeenCalled()
    expect(setDraft).not.toHaveBeenCalled()
    expect(submit).not.toHaveBeenCalled()
    expect(screen.getByText('粘贴分享链接')).toBeTruthy()
    expect(screen.getByText('选择本地文件')).toBeTruthy()
    expect(screen.getByRole('button', { name: '退出视频反推' })).toBeTruthy()
  })

  it('writes the file draft and opens the picker when the file row is chosen', () => {
    const { setDraft, pickAttachments, submit } = mountChip()

    fireEvent.click(screen.getByRole('button', { name: '打开视频反推' }))
    fireEvent.click(screen.getByText('选择本地文件'))

    expect(setDraft).toHaveBeenCalledWith(zh['chip.draft.file'])
    expect(pickAttachments).toHaveBeenCalledTimes(1)
    expect(submit).not.toHaveBeenCalled()
  })

  it('reduces pasted share text to its URL and never opens the picker', () => {
    const { setDraft, pickAttachments } = mountChip()

    fireEvent.click(screen.getByRole('button', { name: '打开视频反推' }))
    fireEvent.click(screen.getByText('粘贴分享链接'))
    const field = screen.getByLabelText('视频分享链接')
    fireEvent.change(field, {
      target: { value: '3.58 谁能拒绝这首歌呢 https://v.douyin.com/bNVnPiXfrJg/ 复制此链接，打开Dou音搜索' },
    })
    fireEvent.click(screen.getByText('用这个链接'))

    expect(setDraft).toHaveBeenCalledWith(
      t('chip.draft.link', { url: 'https://v.douyin.com/bNVnPiXfrJg/' }),
    )
    expect(pickAttachments).not.toHaveBeenCalled()
  })

  it('refuses a link commit while the field carries no URL', () => {
    const { setDraft } = mountChip()

    fireEvent.click(screen.getByRole('button', { name: '打开视频反推' }))
    fireEvent.click(screen.getByText('粘贴分享链接'))
    fireEvent.change(screen.getByLabelText('视频分享链接'), { target: { value: '还没贴呢' } })
    fireEvent.click(screen.getByText('用这个链接'))

    expect(setDraft).not.toHaveBeenCalled()
  })

  it('stays inert until the chip is activated', () => {
    const { setDraft, pickAttachments } = mountChip()

    // Rendering the idle chip must not touch the composer: the picker dialog
    // needs the click itself as its user gesture.
    expect(pickAttachments).not.toHaveBeenCalled()
    expect(setDraft).not.toHaveBeenCalled()
  })
})

describe('VideoToPromptChip drafted request', () => {
  const SHARE_URL = 'https://v.douyin.com/bNVnPiXfrJg/'

  /**
   * Render the chip over a live draft: `setDraft` is the composer write that
   * also feeds the persisted Conversation draft mirror, so `writes` is what a
   * refresh would restore. `rail` is the composer's attachment list, holding
   * one attachment the user added themselves. The picker resolves only when a
   * test calls `settlePick`; otherwise it stands in for a cancelled dialog.
   */
  function renderWithDraft(initialDraft = '') {
    const writes: string[] = []
    const setFocus = vi.fn()
    let typeDraft: (text: string) => void = () => undefined
    let onPicked: ((picked: PickedAttachments) => void) | undefined
    let setRail: (update: (current: readonly string[]) => readonly string[]) => void = () => undefined
    let moveFocus: (id: string | null) => void = () => undefined
    function Harness() {
      // The composer's attachment rail; the user's own attachment is already there.
      const [rail, setRailState] = useState<readonly string[]>(['user-1'])
      setRail = setRailState
      const [draft, setDraftState] = useState(initialDraft)
      const [focusedId, setFocusedId] = useState<string | null>(null)
      typeDraft = setDraftState
      moveFocus = setFocusedId
      const props = {
        ...standard,
        useInput: inputSelector(draft),
        inputActions: makeInputActions((text) => {
          writes.push(text)
          setDraftState(text)
        }, () => undefined),
        pickAttachments: (callback?: (picked: PickedAttachments) => void) => { onPicked = callback },
        useToolFocus: <S,>(select: (id: string | null) => S): S => select(focusedId),
        useToolRoster: <S,>(select: (tools: readonly ComposerTool[]) => S): S => select(TOOLS),
        setFocus: (id: string | null) => {
          setFocus(id)
          setFocusedId(id)
        },
        t,
      } satisfies VideoToPromptChipProps
      return <><output data-testid="draft">{draft}</output><output data-testid="rail">{rail.join(',')}</output><VideoToPromptChip {...props} /></>
    }
    render(<Harness />)
    const removals: ReturnType<typeof vi.fn>[] = []
    /** The dialog settles: the composer attaches these ids and reports them to the picking chip. */
    const settlePick = (...ids: string[]): void => {
      act(() => { setRail(current => [...current, ...ids]) })
      const remove = vi.fn(() => { setRail(current => current.filter(id => !ids.includes(id))) })
      removals.push(remove)
      onPicked?.({ ids: ids.map(id => id as DraftAttachmentId), remove })
    }
    return {
      writes, setFocus, removals, settlePick,
      rail: () => screen.getByTestId('rail').textContent,
      /** Another composer tool takes (or releases) the row without this chip's exit. */
      moveFocus: (id: string | null) => { act(() => { moveFocus(id) }) },
      typeDraft: (text: string) => { act(() => { typeDraft(text) }) },
    }
  }

  function chooseFile(): void {
    fireEvent.click(screen.getByRole('button', { name: '打开视频反推' }))
    fireEvent.click(screen.getByText('选择本地文件'))
  }

  function chooseLink(): void {
    fireEvent.click(screen.getByRole('button', { name: '打开视频反推' }))
    fireEvent.click(screen.getByText('粘贴分享链接'))
    fireEvent.change(screen.getByLabelText('视频分享链接'), { target: { value: SHARE_URL } })
    fireEvent.click(screen.getByText('用这个链接'))
  }

  it('keeps the mode and its drafted request when the file picker is cancelled', () => {
    renderWithDraft()

    chooseFile()

    expect(screen.getByTestId('draft').textContent).toBe(zh['chip.draft.file'])
    expect(screen.getByRole('button', { name: '退出视频反推' })).toBeTruthy()
  })

  it('clears the untouched file request through the persisted draft write on exit', () => {
    const { writes, setFocus } = renderWithDraft()
    chooseFile()

    fireEvent.click(screen.getByRole('button', { name: '退出视频反推' }))

    expect(writes).toEqual([zh['chip.draft.file'], ''])
    expect(screen.getByTestId('draft').textContent).toBe('')
    expect(setFocus).toHaveBeenLastCalledWith(null)
    expect(screen.getByRole('button', { name: '打开视频反推' })).toBeTruthy()
  })

  it('clears the untouched link request, URL included, on exit', () => {
    const { writes } = renderWithDraft()
    chooseLink()
    const linkDraft = t('chip.draft.link', { url: SHARE_URL })

    fireEvent.click(screen.getByRole('button', { name: '退出视频反推' }))

    expect(writes).toEqual([linkDraft, ''])
    expect(screen.getByTestId('draft').textContent).toBe('')
  })

  it('takes back the video its own pick attached on exit and keeps the user\'s attachment', () => {
    const { removals, settlePick, rail } = renderWithDraft()
    chooseFile()
    settlePick('picked-1')
    expect(rail()).toBe('user-1,picked-1')

    fireEvent.click(screen.getByRole('button', { name: '退出视频反推' }))

    expect(removals).toHaveLength(1)
    expect(removals[0]).toHaveBeenCalledTimes(1)
    expect(rail()).toBe('user-1')
    expect(screen.getByTestId('draft').textContent).toBe('')
  })

  it('takes back the picked video even when the user edited the request', () => {
    // Exiting abandons the tool request; the video only rode along for it.
    const { removals, settlePick, rail, typeDraft } = renderWithDraft()
    chooseFile()
    settlePick('picked-1')
    const edited = `${zh['chip.draft.file']} 重点看转场`
    typeDraft(edited)

    fireEvent.click(screen.getByRole('button', { name: '退出视频反推' }))

    expect(removals[0]).toHaveBeenCalledTimes(1)
    expect(rail()).toBe('user-1')
    expect(screen.getByTestId('draft').textContent).toBe(edited)
  })

  it('removes no attachment on exit when the picker was cancelled or a link was used', () => {
    const { removals, rail } = renderWithDraft()
    chooseFile()
    fireEvent.click(screen.getByRole('button', { name: '退出视频反推' }))
    chooseLink()
    fireEvent.click(screen.getByRole('button', { name: '退出视频反推' }))

    expect(removals).toHaveLength(0)
    expect(rail()).toBe('user-1')
  })

  it('forgets an earlier visit\'s pick once the mode is entered again', () => {
    // Leaving through another tool hands the picked attachment to the user.
    const { removals, settlePick, rail, moveFocus } = renderWithDraft()
    chooseFile()
    settlePick('picked-1')
    moveFocus('other-tool')
    moveFocus(null)

    fireEvent.click(screen.getByRole('button', { name: '打开视频反推' }))
    fireEvent.click(screen.getByRole('button', { name: '退出视频反推' }))

    expect(removals[0]).not.toHaveBeenCalled()
    expect(rail()).toBe('user-1,picked-1')
  })

  it('leaves text the user edited in place on exit', () => {
    const { writes, setFocus, typeDraft } = renderWithDraft()
    chooseFile()
    const edited = `${zh['chip.draft.file']} 重点看转场`
    typeDraft(edited)

    fireEvent.click(screen.getByRole('button', { name: '退出视频反推' }))

    expect(writes).toEqual([zh['chip.draft.file']])
    expect(screen.getByTestId('draft').textContent).toBe(edited)
    expect(setFocus).toHaveBeenLastCalledWith(null)
  })

  it('does not touch the draft on exit when no source was chosen', () => {
    // The user's own text equals no request this chip wrote, so it survives.
    const { writes } = renderWithDraft(zh['chip.draft.file'])
    fireEvent.click(screen.getByRole('button', { name: '打开视频反推' }))

    fireEvent.click(screen.getByRole('button', { name: '退出视频反推' }))

    expect(writes).toEqual([])
    expect(screen.getByTestId('draft').textContent).toBe(zh['chip.draft.file'])
  })

  it('commits a pasted link on Enter and ignores every other key', () => {
    const { writes } = renderWithDraft()
    fireEvent.click(screen.getByRole('button', { name: '打开视频反推' }))
    fireEvent.click(screen.getByText('粘贴分享链接'))
    const field = screen.getByLabelText('视频分享链接')
    fireEvent.change(field, { target: { value: '还没贴呢' } })

    fireEvent.keyDown(field, { key: 'a' })
    expect(writes).toEqual([])
    // Enter is the only path that reaches the commit with no URL in the field:
    // the confirm row is disabled while there is none.
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(writes).toEqual([])

    fireEvent.change(field, { target: { value: SHARE_URL } })
    fireEvent.keyDown(field, { key: 'Enter' })

    expect(writes).toEqual([t('chip.draft.link', { url: SHARE_URL })])
  })

  describe('viewpoint', () => {
    /** Open the viewpoint menu off the focused chip's own segment. */
    function openViews(): void {
      fireEvent.click(screen.getByRole('button', { name: '选择反推视角' }))
    }

    /** Open the source menu, which the viewpoint menu closes on the way in. */
    function openSources(): void {
      fireEvent.click(screen.getByRole('button', { name: '选择视频来源' }))
    }

    it('appends the chosen viewpoint sentence to the drafted request', () => {
      const { writes } = renderWithDraft()
      chooseFile()
      openViews()

      fireEvent.click(screen.getByText('带货口播'))

      const composed = `${zh['chip.draft.file']}\n${zh['view.sentence.commerce']}`
      expect(writes).toEqual([zh['chip.draft.file'], composed])
      expect(screen.getByTestId('draft').textContent).toBe(composed)
      // The segment now reads the choice rather than the generic label.
      expect(screen.getByRole('button', { name: '选择反推视角' }).textContent).toContain('带货口播')
    })

    it('recomposes instead of appending twice when the viewpoint changes', () => {
      const { writes } = renderWithDraft()
      chooseFile()
      openViews()
      fireEvent.click(screen.getByText('纯展示'))
      openViews()

      fireEvent.click(screen.getByText('教程演示'))

      expect(writes).toHaveLength(3)
      expect(writes.at(-1)).toBe(`${zh['chip.draft.file']}\n${zh['view.sentence.tutorial']}`)
    })

    it('drops the sentence when the general row is chosen again', () => {
      const { writes } = renderWithDraft()
      chooseFile()
      openViews()
      fireEvent.click(screen.getByText('剧情叙事'))
      openViews()

      fireEvent.click(screen.getByText('通用'))

      expect(writes.at(-1)).toBe(zh['chip.draft.file'])
      expect(screen.getByRole('button', { name: '选择反推视角' }).textContent).toContain('反推视角')
    })

    it('carries a viewpoint chosen before any source into the first draft', () => {
      const { writes } = renderWithDraft()
      fireEvent.click(screen.getByRole('button', { name: '打开视频反推' }))
      openViews()
      fireEvent.click(screen.getByText('带货口播'))
      // No source is chosen yet, so there is no request to recompose and the
      // choice is kept for the source pick that follows.
      expect(writes).toEqual([])
      openSources()

      fireEvent.click(screen.getByText('选择本地文件'))

      expect(writes).toEqual([`${zh['chip.draft.file']}\n${zh['view.sentence.commerce']}`])
    })

    it('leaves a request the user edited alone', () => {
      const { writes, typeDraft } = renderWithDraft()
      chooseFile()
      typeDraft('我自己写的请求')
      openViews()

      fireEvent.click(screen.getByText('带货口播'))

      // Recomposing would discard the user's words, so the draft is untouched
      // and only the chip's own label records the choice.
      expect(writes).toEqual([zh['chip.draft.file']])
      expect(screen.getByTestId('draft').textContent).toBe('我自己写的请求')
    })

    it('closes the viewpoint menu on Escape without choosing anything', () => {
      const { writes } = renderWithDraft()
      chooseFile()
      openViews()

      fireEvent.keyDown(document, { key: 'Escape' })

      expect(screen.queryByText('带货口播')).toBeNull()
      expect(writes).toEqual([zh['chip.draft.file']])
      expect(screen.getByRole('button', { name: '选择反推视角' }).textContent).toContain('反推视角')
    })

    it('closes each menu from its own segment', () => {
      renderWithDraft()
      // Activation opens the source menu, so its own segment closes it again.
      fireEvent.click(screen.getByRole('button', { name: '打开视频反推' }))
      expect(screen.getByText('粘贴分享链接')).toBeTruthy()

      openSources()
      expect(screen.queryByText('粘贴分享链接')).toBeNull()

      openViews()
      expect(screen.getByText('带货口播')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: '选择反推视角' }))
      expect(screen.queryByText('带货口播')).toBeNull()
    })

    it('keeps only one of the two menus open', () => {
      renderWithDraft()
      fireEvent.click(screen.getByRole('button', { name: '打开视频反推' }))
      openViews()
      expect(screen.getByText('带货口播')).toBeTruthy()

      openSources()

      expect(screen.queryByText('带货口播')).toBeNull()
      expect(screen.getByText('粘贴分享链接')).toBeTruthy()
    })

    it('forgets the viewpoint on exit so the next visit starts general', () => {
      const { writes } = renderWithDraft()
      chooseFile()
      openViews()
      fireEvent.click(screen.getByText('带货口播'))

      fireEvent.click(screen.getByRole('button', { name: '退出视频反推' }))
      chooseFile()

      expect(writes.at(-1)).toBe(zh['chip.draft.file'])
    })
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

    expect(setToolFocus).toHaveBeenCalledWith('session-1', 'video-to-prompt', { promptToolFeature: 'video_to_prompt' })
    face.setFocus('other-tool')
    expect(setToolFocus).toHaveBeenLastCalledWith('session-1', 'other-tool', undefined)
    face.setFocus(null)
    expect(setToolFocus).toHaveBeenLastCalledWith('session-1', null, undefined)
  })

  it('releases its selected focus and feature when its Loader fiber unloads', async () => {
    const ctx = await loadComposition()
    const sessionId = SessionId('session-1')
    const face = (entry(ctx).inject as ((sessionId: SessionId) => { setFocus: (id: string | null) => void }))(sessionId)
    face.setFocus('video-to-prompt')
    expect(ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot()).toBe('video-to-prompt')
    expect(ctx.conversation.toolFocus.promptToolFeatureFor(sessionId)).toBe('video_to_prompt')
    const uiEntry = [...ctx.loader.entries()].find(candidate => candidate.options.name === UI)
    if (uiEntry?.fiber === undefined) throw new Error('expected UI Loader fiber')

    await uiEntry.fiber.dispose()

    expect(ctx.slots.entries('conversation.input.left')).toHaveLength(0)
    expect(ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot()).toBeNull()
    expect(ctx.conversation.toolFocus.promptToolFeatureFor(sessionId)).toBeUndefined()
  })

  it('preserves another entry\'s later focus and feature when its Loader fiber unloads', async () => {
    const ctx = await loadComposition()
    const sessionId = SessionId('session-1')
    const otherSessionId = SessionId('session-2')
    const chipEntry = entry(ctx)
    const face = (chipEntry.inject as ((sessionId: SessionId) => { setFocus: (id: string | null) => void }))(sessionId)
    const otherFace = (chipEntry.inject as ((sessionId: SessionId) => { setFocus: (id: string | null) => void }))(otherSessionId)
    face.setFocus('video-to-prompt')
    otherFace.setFocus('video-to-prompt')
    ctx.conversation.toolFocus.set(sessionId, 'other-tool', { promptToolFeature: 'other_feature' })
    const uiEntry = [...ctx.loader.entries()].find(candidate => candidate.options.name === UI)
    if (uiEntry?.fiber === undefined) throw new Error('expected UI Loader fiber')

    await uiEntry.fiber.dispose()

    expect(ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot()).toBe('other-tool')
    expect(ctx.conversation.toolFocus.promptToolFeatureFor(sessionId)).toBe('other_feature')
    expect(ctx.conversation.toolFocus.storeFor(otherSessionId).getSnapshot()).toBeNull()
    expect(ctx.conversation.toolFocus.promptToolFeatureFor(otherSessionId)).toBeUndefined()
  })

  it('releases focus on slot collapse and starts a fresh entry on redeclaration', async () => {
    const ctx = await loadComposition()
    if (toolRow === undefined) throw new Error('expected tool row declaration')
    const sessionId = SessionId('session-1')
    const firstEntry = entry(ctx)
    const face = (firstEntry.inject as ((sessionId: SessionId) => { setFocus: (id: string | null) => void }))(sessionId)
    face.setFocus('video-to-prompt')

    toolRow.remove()
    await Promise.resolve()

    expect(ctx.slots.entries('conversation.input.left')).toHaveLength(0)
    expect(ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot()).toBeNull()
    expect(ctx.conversation.toolFocus.promptToolFeatureFor(sessionId)).toBeUndefined()

    toolRow.restore()
    await Promise.resolve()

    const nextEntry = entry(ctx)
    expect(nextEntry).not.toBe(firstEntry)
    expect(ctx.conversation.toolFocus.promptToolFeatureFor(sessionId)).toBeUndefined()
    const nextFace = (nextEntry.inject as ((sessionId: SessionId) => { setFocus: (id: string | null) => void }))(sessionId)
    nextFace.setFocus('video-to-prompt')
    expect(ctx.conversation.toolFocus.promptToolFeatureFor(sessionId)).toBe('video_to_prompt')

    toolRow.remove()
    await Promise.resolve()

    expect(ctx.conversation.toolFocus.storeFor(sessionId).getSnapshot()).toBeNull()
    expect(ctx.conversation.toolFocus.promptToolFeatureFor(sessionId)).toBeUndefined()
  })
})
