/** One-click creation draft through the composer chip and attachment picker. */
// @vitest-environment jsdom
import { contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  ComposerTool, DraftAttachmentId, InputActions, InputState, PickedAttachments,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { ComposerToolFocusRegistry } from '@deepseek-ai/dsh-client-ui-conversation/src/client/composer/tool-focus.ts'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { apply } from '../src/client/index.ts'
import { Intake } from '../src/client/Intake.tsx'
import { zh } from '../src/client/locales.ts'

const TOOLS: readonly ComposerTool[] = [{ id: 'script-cut', label: '口播去停顿' }]
const templates: Readonly<Record<string, string>> = zh
const t: TranslateNS<'scriptCut'> = (key, params) => {
  const template = templates[key] ?? key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name]
    return typeof value === 'string' ? value : whole
  })
}

afterEach(cleanup)

/** Framework seats this chip never reads; a surface that starts reading one fails loudly. */
function unused(): never {
  throw new Error('framework seat unused by this chip')
}

/** A complete `InputActions`; only the draft write carries the caller's implementation. */
function makeInputActions(onDraft: (text: string) => void): InputActions {
  return {
    captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }),
    insertText: () => false,
    insertQuote: () => false,
    setDraft: onDraft,
    persistDraft: () => undefined,
    addAttachments: () => false,
    removeAttachment: () => undefined,
    pruneAttachments: () => undefined,
    submit: () => undefined,
  }
}

/** Framework seats of a session-scope slot component, every merge the checked programs know. */
const standard = {
  sessionId: SessionId('script-cut-intake'),
  useSession: unused,
  useProjection: unused,
  useConversation: unused,
  useChat: unused,
  useTrajectory: unused,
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
}

/** Composer snapshot this chip reads: draft text and attachment ids. */
function inputState(draft: string, attachmentIds: readonly string[] = []): InputState {
  return {
    draft,
    attachmentIds: attachmentIds.map(id => id as DraftAttachmentId),
    occurrences: [],
    phase: 'plain',
    draftRev: 0,
    queue: [],
  }
}

/** Render the chip with mocked composer wiring and report the spies. */
function mountChip(attachmentIds: string[] = []): {
  setDraft: ReturnType<typeof vi.fn>
  setFocus: ReturnType<typeof vi.fn>
  pickAttachments: ReturnType<typeof vi.fn>
  focusInput: ReturnType<typeof vi.fn>
  activate: () => void
} {
  const setDraft = vi.fn()
  const setFocus = vi.fn()
  const pickAttachments = vi.fn()
  const focusInput = vi.fn()
  let activate: (() => void) | undefined
  function Harness() {
    const [focusedId, setFocusedId] = useState<string | null>(null)
    const props = {
      ...standard,
      inputActions: makeInputActions(setDraft),
      useInput: <S,>(select: (input: InputState) => S): S => select(inputState('', attachmentIds)),
      pickAttachments,
      focusInput,
      useToolFocus: <S,>(select: (id: string | null) => S): S => select(focusedId),
      useToolRoster: <S,>(select: (tools: readonly ComposerTool[]) => S): S => select(TOOLS),
      setFocus: (id: string | null) => {
        setFocus(id)
        setFocusedId(id)
      },
      registerActivation: (callback: () => void) => { activate = callback; return () => { activate = undefined } },
      t,
    } satisfies Parameters<typeof Intake>[0]
    return <Intake {...props} />
  }
  render(<Harness />)
  if (activate === undefined) throw new Error('activation callback not registered')
  return { setDraft, setFocus, pickAttachments, focusInput, activate }
}

describe('Intake activate', () => {
  it('writes a trim-only request, opens the picker and focuses the composer', () => {
    const { setDraft, setFocus, pickAttachments, focusInput, activate } = mountChip()

    const activation = activate
    act(() => { activation() })

    expect(setFocus).toHaveBeenCalledWith('script-cut')
    expect(setDraft).toHaveBeenCalledWith(zh['chip.draft.trim'])
    expect(zh['chip.draft.trim']).toBe('请只剪这条视频的口播停顿，保留原声。')
    expect(pickAttachments).toHaveBeenCalledTimes(1)
    expect(focusInput).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: '关闭' })).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe(zh.upload)
    fireEvent.click(screen.getByRole('button', { name: zh.chooseVideo }))
    expect(pickAttachments).toHaveBeenCalledTimes(2)
  })

  it('asks to keep only one video when more than one attachment is present', () => {
    mountChip(['a', 'b'])
    fireEvent.click(screen.getByRole('button', { name: '口播去停顿' }))
    expect(screen.getByRole('status').textContent).toBe(zh.oneVideo)
  })

  it('hides the tip once exactly one video is attached', () => {
    mountChip(['video-id'])
    fireEvent.click(screen.getByRole('button', { name: '口播去停顿' }))
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByRole('button', { name: zh.chooseVideo })).toBeTruthy()
  })

  it('stays inert until the chip is activated', () => {
    const { setDraft, pickAttachments } = mountChip()
    expect(pickAttachments).not.toHaveBeenCalled()
    expect(setDraft).not.toHaveBeenCalled()
  })
})

describe('Intake exit', () => {
  /**
   * Render the chip over a live draft: `setDraft` is the composer write that
   * exit compares against the remembered prefill.
   */
  function renderWithDraft(initialDraft = ''): {
    writes: string[]
    pick: (batch: PickedAttachments) => void
    typeDraft: (text: string) => void
  } {
    const writes: string[] = []
    let onPicked: ((batch: PickedAttachments) => void) | undefined
    let setDraftState!: (text: string) => void
    function Harness() {
      const [focusedId, setFocusedId] = useState<string | null>(null)
      const [draft, setDraft] = useState(initialDraft)
      setDraftState = setDraft
      const props = {
        ...standard,
        inputActions: makeInputActions((text) => {
          writes.push(text)
          setDraft(text)
        }),
        useInput: <S,>(select: (input: InputState) => S): S => select(inputState(draft)),
        pickAttachments: (callback?: (picked: PickedAttachments) => void) => { onPicked = callback },
        focusInput: () => undefined,
        useToolFocus: <S,>(select: (id: string | null) => S): S => select(focusedId),
        useToolRoster: <S,>(select: (tools: readonly ComposerTool[]) => S): S => select(TOOLS),
        setFocus: (id: string | null) => { setFocusedId(id) },
        registerActivation: () => () => undefined,
        t,
      } satisfies Parameters<typeof Intake>[0]
      return <>
        <Intake {...props} />
        <div data-testid="draft">{draft}</div>
      </>
    }
    render(<Harness />)
    return {
      writes,
      pick: (batch) => { onPicked?.(batch) },
      typeDraft: (text) => { act(() => { setDraftState(text) }) },
    }
  }

  it('clears the untouched draft through the persisted draft write on exit', () => {
    const { writes } = renderWithDraft()
    fireEvent.click(screen.getByRole('button', { name: '口播去停顿' }))
    expect(screen.getByTestId('draft').textContent).toBe(zh['chip.draft.trim'])
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(writes).toEqual([zh['chip.draft.trim'], ''])
    expect(screen.queryByRole('button', { name: '关闭' })).toBeNull()
  })

  it('takes back the video its own pick attached on exit', () => {
    const remove = vi.fn()
    const { pick } = renderWithDraft()
    fireEvent.click(screen.getByRole('button', { name: '口播去停顿' }))
    act(() => { pick({ ids: ['picked' as never], remove }) })
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(remove).toHaveBeenCalledOnce()
  })

  it('leaves text the user edited in place on exit', () => {
    const { writes, typeDraft } = renderWithDraft()
    fireEvent.click(screen.getByRole('button', { name: '口播去停顿' }))
    const edited = `${zh['chip.draft.trim']}\n只剪停顿，不删重拍`
    typeDraft(edited)
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(writes).toEqual([zh['chip.draft.trim']])
    expect(screen.getByTestId('draft').textContent).toBe(edited)
  })

  it('removes no attachment on exit when the picker was cancelled', () => {
    const remove = vi.fn()
    renderWithDraft()
    fireEvent.click(screen.getByRole('button', { name: '口播去停顿' }))
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(remove).not.toHaveBeenCalled()
  })
})

describe('script-cut focus', () => {
  it('holds send with the missing-video hint while the chip is focused', () => {
    const focus = new ComposerToolFocusRegistry()
    const sessionId = SessionId('script-cut-hold')
    const entries: Array<{ name: string; inject?: (id: SessionId) => { setFocus?: (id: string | null) => void } }> = []
    apply({
      effect: (setup: () => void) => { setup() },
      locale: { register: () => () => {}, bind: () => t },
      sidebarRightTabs: { register: () => () => {} },
      slots: {
        inject: (_name: string, register: () => void) => { register() },
        register: (entry: typeof entries[number]) => { entries.push(entry); return () => {} },
      },
      conversation: {
        toolFocus: focus,
        composerToolChip: () => ({ setFocus: () => {} }),
      },
      sessions: { scope: () => undefined, binding: () => undefined },
      uiConversation: { events: { register: () => () => {} } },
      sidebarRight: { mounted: { getSnapshot: () => null }, openResource: () => {} },
      jobs: { kill: async () => ({ ok: true }) },
    } as never, { pollIntervalMs: 1000 })
    const face = entries.find(entry => entry.name === 'conversation.input.left')?.inject?.(sessionId)
    face?.setFocus?.('script-cut')
    expect(focus.attachmentHoldFor(sessionId).getSnapshot()).toBe(zh.upload)
    face?.setFocus?.(null)
    expect(focus.attachmentHoldFor(sessionId).getSnapshot()).toBeNull()
    focus.set(sessionId, null)
  })
})
