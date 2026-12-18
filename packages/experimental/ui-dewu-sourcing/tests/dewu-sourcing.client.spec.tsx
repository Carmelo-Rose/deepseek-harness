// @vitest-environment jsdom
import { contextMenuHook, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-store'
import type {
  ComposerSubmitInterceptor, ComposerSubmitRequest, InputActions, InputState,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { DewuSourcingChip, type DewuSourcingChipProps } from '../src/client/DewuSourcingChip.tsx'
import { zh } from '../src/client/locales.ts'
import { parseDewuSourcingSources } from '../src/client/sources.ts'

/** Seat lookup chain: the `dewuSourcing` dictionary over the shared common vocabulary. */
const copy = new Map<string, string>([...Object.entries(commonZh), ...Object.entries(zh)])

/** The locale seat, with `{name}` interpolation. */
const t: DewuSourcingChipProps['t'] = (key, params) => Object.entries(params ?? {}).reduce(
  (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
  copy.get(key) ?? key,
)

/** One fixture snapshot served through the framework selector-hook signature. */
function hookOf<T>(snapshot: T): SnapshotSelectorHook<T> {
  return <S,>(select: (state: T) => S): S => select(snapshot)
}

/** Composer input state as these cases drive it: only the draft moves. */
function inputState(draft: string): InputState {
  return { draft, attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [] }
}

/** Input actions other than the draft write, which each case spies on. */
const inputActions: InputActions = {
  captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }),
  insertText: () => false,
  insertQuote: () => false,
  setDraft: () => undefined,
  persistDraft: () => undefined,
  addAttachments: () => false,
  removeAttachment: () => undefined,
  pruneAttachments: () => undefined,
  submit: () => undefined,
}

/** A framework seat no case here reads; a spec that starts reading it fails loudly. */
function unused(): never {
  throw new Error('composer seat unused by the Dewu sourcing chip')
}

/** Seats every render here shares: the entry identity, the owner verb, and the framework seats no case reads. */
const chipSeats: Omit<DewuSourcingChipProps, 'inputActions' | 'useInput' | 'useToolFocus' | 'setFocus'> = {
  sessionId: SessionId('dewu-sourcing-spec'),
  pickAttachments: () => undefined,
  useConversation: unused,
  useChat: unused,
  useSession: unused,
  useSessions: unused,
  useSessionStatus: unused,
  useSessionRetainInfo: unused,
  useProjection: unused,
  useWorkspaces: unused,
  useTrajectory: unused,
  usePanelInfo: unused,
  useResource: unused,
  useToolRoster: unused,
  setPlaceholder: () => undefined,
  registerActivation: () => () => undefined,
  registerSubmitInterceptor: () => () => undefined,
  useRemoteAccess: () => true,
  useAccess: () => true,
  useSessionAccess: () => true,
  useWorkspaceAccess: () => true,
  ...responsiveHooks(), ...themeHooks(), useContextMenu: contextMenuHook(),
  t,
}

afterEach(() => { cleanup() })

function validatorBench(initialFocus: string | null) {
  let interceptor: ComposerSubmitInterceptor | undefined
  const props: DewuSourcingChipProps = {
    ...chipSeats,
    inputActions,
    useInput: hookOf(inputState('')),
    useToolFocus: hookOf(initialFocus),
    setFocus: () => {},
    registerSubmitInterceptor: (registered) => { interceptor = registered; return () => {} },
  }
  const view = render(<DewuSourcingChip {...props} />)
  return {
    focus: (next: string | null) => { view.rerender(<DewuSourcingChip {...props} useToolFocus={hookOf(next)} />) },
    validate: (request: ComposerSubmitRequest) => {
      if (interceptor === undefined) throw new Error('sourcing validator is not mounted')
      return interceptor(request)
    },
  }
}

function sendRequest(overrides: Partial<ComposerSubmitRequest> = {}): ComposerSubmitRequest {
  return {
    sessionId: chipSeats.sessionId, text: '', draftText: '', references: [], attachmentIds: [],
    mode: 'queue', signal: new AbortController().signal,
    ...overrides,
  }
}

describe('parseDewuSourcingSources', () => {
  it('classifies, canonicalizes, and deduplicates mixed 1688 URLs', () => {
    const result = parseDewuSourcingSources([
      'https://sale.1688.com/factory/card.html?memberId=1#top',
      'https://detail.1688.com/offer/123.html?spm=x',
      'https://m.1688.com/offer/123.html',
      'https://example.com/item',
    ].join('\n'))

    expect(result.catalogs.map(source => source.url)).toEqual([
      'https://sale.1688.com/factory/card.html?memberId=1',
    ])
    expect(result.products).toEqual([{
      kind: 'product', offerId: '123', url: 'https://detail.1688.com/offer/123.html',
    }])
    expect(result.invalidUrls).toEqual(['https://example.com/item'])
    expect(result.duplicateCount).toBe(1)
  })
})

describe('DewuSourcingChip', () => {
  it.each([null, 'image-to-prompt', 'video-to-prompt'])(
    'does not validate an earlier %s request after sourcing gains focus', async (initialFocus) => {
      const bench = validatorBench(initialFocus)
      const request = sendRequest({
        text: 'reverse this attachment', attachmentIds: ['image' as ComposerSubmitRequest['attachmentIds'][number]],
        composerFocus: { id: initialFocus, direct: false },
      })
      bench.focus('dewu-sourcing')
      await expect(bench.validate(request)).resolves.toBeNull()
    },
  )

  it.each([null, 'image-to-prompt', 'image2'])(
    'validates the original sourcing text after focus moves to %s', async (nextFocus) => {
      const bench = validatorBench('dewu-sourcing')
      const captured = { id: 'dewu-sourcing', direct: false }
      const valid = 'https://detail.1688.com/offer/123.html'
      const requests = [
        { input: { text: 'no sources' }, expected: { kind: 'error', text: zh['submit.noSources'] } },
        { input: { text: `${valid}\nhttps://example.com/item` }, expected: { kind: 'error', text: zh['submit.invalidUrls'] } },
        { input: { text: valid, attachmentIds: ['file' as ComposerSubmitRequest['attachmentIds'][number]] },
          expected: { kind: 'error', text: zh['submit.attachments'] } },
        { input: { text: valid }, expected: null },
      ].map(({ input, expected }) => ({ request: sendRequest({ ...input, composerFocus: captured }), expected }))
      bench.focus(nextFocus)
      for (const { request, expected } of requests) {
        await expect(bench.validate(request)).resolves.toEqual(expected)
      }
    },
  )

  it('retains active-mode validation for callers that omit focus capture', async () => {
    const bench = validatorBench('dewu-sourcing')
    const request = sendRequest({ text: 'no sources' })
    await expect(bench.validate(request)).resolves.toEqual({ kind: 'error', text: zh['submit.noSources'] })
    bench.focus(null)
    await expect(bench.validate(request)).resolves.toBeNull()
  })

  it('focuses, supplies a placeholder, summarizes sources, and writes an editable instruction', async () => {
    const setDraft = vi.fn()
    const setPlaceholder = vi.fn()
    const setFocus = vi.fn()

    function Harness() {
      const [focusedId, setFocusedId] = useState<string | null>(null)
      const [draft, setDraftState] = useState('')
      setDraft.mockImplementation(setDraftState)
      const props: DewuSourcingChipProps = {
        ...chipSeats,
        inputActions: { ...inputActions, setDraft },
        useInput: hookOf(inputState(draft)),
        useToolFocus: hookOf(focusedId),
        setFocus: (id: string | null) => { setFocus(id); setFocusedId(id) },
        setPlaceholder,
      }
      return <DewuSourcingChip {...props} />
    }

    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: '打开 1688 筛款' }))
    expect(setFocus).toHaveBeenCalledWith('dewu-sourcing')
    expect(setPlaceholder).toHaveBeenCalledWith('粘贴 1688 店铺、目录或商品链接，每行一条')

    setDraft.mock.calls.length = 0
    setDraft('https://sale.1688.com/factory/card.html\nhttps://detail.1688.com/offer/123.html')

    await waitFor(() => {
      expect(setDraft).toHaveBeenLastCalledWith(expect.stringContaining(zh['prompt.mixed']))
    })
    expect(await screen.findByText('已识别 1 个店铺 · 1 个商品')).toBeTruthy()
  })

  it('keeps a shop-link entry focused on the next step instead of empty product and limit internals', async () => {
    const setDraft = vi.fn()

    function Harness() {
      const [focusedId, setFocusedId] = useState<string | null>(null)
      const [draft, setDraftState] = useState('')
      setDraft.mockImplementation(setDraftState)
      const props: DewuSourcingChipProps = {
        ...chipSeats,
        inputActions: { ...inputActions, setDraft },
        useInput: hookOf(inputState(draft)),
        useToolFocus: hookOf(focusedId),
        setFocus: setFocusedId,
      }
      return <DewuSourcingChip {...props} />
    }

    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: '打开 1688 筛款' }))
    setDraft('https://sale.1688.com/factory/card.html?memberId=1')

    expect(await screen.findByText('已识别 1 个店铺')).toBeTruthy()
    expect(screen.queryByText('0 个商品')).toBeNull()
    expect(screen.queryByText('目录默认')).toBeNull()
  })
})
