// @vitest-environment jsdom
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-store'
import type { InputActions, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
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
  registerSubmitInterceptor: () => () => undefined,
  t,
}

afterEach(() => { cleanup() })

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
