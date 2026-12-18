// @vitest-environment jsdom

import { contextMenuHook, responsiveHooks, themeHooks } from '@deepseek-ai/dsh-client-test-runtime'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { InputActions } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { DewuCatalogCard, type DewuCatalogCardProps } from '../src/client/DewuCatalogCard.tsx'
import { zh } from '../src/client/locales.ts'

const URL = 'https://sale.1688.com/factory/card.html?memberId=b2b-card'

/** Card props for one settled `alibaba_catalog` result. */
type SettledProps = Extract<DewuCatalogCardProps, { phase: 'result' }>

/** Card props for a call whose result has not landed. */
type RunningProps = Extract<DewuCatalogCardProps, { phase: 'start' }>

/**
 * Translate seat over the package dictionary. A key outside it — the shared common
 * vocabulary the runtime chain consults after a namespace miss — stays visible verbatim.
 */
const dictionary: Record<string, string> = zh
const t: DewuCatalogCardProps['t'] = (key, params) => Object.entries(params ?? {}).reduce(
  (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
  dictionary[key] ?? key,
)

/**
 * Composer action seat. The card writes a draft and submits it, so the attachment
 * and insertion verbs stay inert; a case that needs them passes its own spies.
 */
const inputActions = {
  captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }),
  insertText: () => false,
  insertQuote: () => false,
  setDraft: () => undefined,
  persistDraft: () => undefined,
  addAttachments: () => false,
  removeAttachment: () => undefined,
  pruneAttachments: () => undefined,
  submit: () => undefined,
} satisfies InputActions

/** Framework seat this card never reads; a case that reads one fails loudly. */
const unused = (): never => {
  throw new Error('framework seat unused by the catalog card')
}

/**
 * Every card prop except the phase-paired block, shared by both lifecycle builders.
 * Their declared return types check this seat against the card props, so every seat
 * the props carry has a value.
 */
const seat = {
  callId: 'catalog-card',
  toolName: 'alibaba_catalog',
  clearSourcingFocus: vi.fn(),
  inputActions,
  openFile: vi.fn(),
  loadImage: Object.assign(vi.fn(async () => 'blob:image'), { peek: () => undefined }),
  sessionId: SessionId('catalog-card'),
  t,
  useChat: unused,
  useConversation: unused,
  useDisclosure: unused,
  useInput: unused,
  usePanelInfo: unused,
  useProjection: unused,
  useResource: unused,
  useSession: unused,
  useSessionRetainInfo: unused,
  useSessionStatus: unused,
  useSessions: unused,
  useTrajectory: unused,
  useWorkspaces: unused,
  useRemoteAccess: () => true,
  useAccess: () => true,
  useSessionAccess: () => true,
  useWorkspaceAccess: () => true,
  ...responsiveHooks(), ...themeHooks(), useContextMenu: contextMenuHook(),
}

function settled(over: Partial<SettledProps['block']> = {}): SettledProps['block'] {
  const call = over.call === undefined ? { name: 'alibaba_catalog', argsRaw: '{}' } : over.call
  return {
    kind: 'tool-result',
    seq: 3,
    time: 3_000,
    callId: 'catalog-card',
    name: call?.name ?? '',
    args: call === null ? PartialArguments.EMPTY : PartialArguments.fromText(call.argsRaw),
    call,
    callTime: 2_000,
    content: [{ type: 'text', text: '品类结果' }],
    isError: false,
    subCalls: [],
    meta: {
      dewuSourcing: {
        kind: 'categories',
        url: URL,
        categories: [{ name: '帽子', count: 42 }, { name: '围巾', count: 18 }],
      },
    },
    ...over,
  }
}

function running(): RunningProps['block'] {
  return {
    callId: 'catalog-card', name: 'alibaba_catalog', args: PartialArguments.fromText('{}'), argsRaw: '{}', turn: 1, step: 1, time: 2_000, phase: 'start', subCalls: [],
  }
}

/** Props of a settled card: the shared seat, one result block, and the case's overrides. */
function settledProps(
  block: SettledProps['block'],
  over: Partial<Omit<SettledProps, 'block'>> = {},
): SettledProps {
  return { ...seat, phase: 'result', block, ...over }
}

/** Props of a card still waiting for its result. */
function runningProps(
  block: RunningProps['block'],
  over: Partial<Omit<RunningProps, 'block'>> = {},
): RunningProps {
  return { ...seat, phase: 'start', block, ...over }
}

afterEach(cleanup)

describe('DewuCatalogCard', () => {
  it('turns a user-selected category and count into one ordinary sourcing message', () => {
    const clearSourcingFocus = vi.fn()
    const setDraft = vi.fn()
    const submit = vi.fn()
    render(<DewuCatalogCard {...settledProps(settled(), {
      clearSourcingFocus,
      inputActions: { ...inputActions, setDraft, submit },
    })} />)

    expect(screen.getByText('已读取 2 个可选品类')).toBeTruthy()
    expect(screen.getByRole('button', { name: '开始筛款' })).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByRole('button', { name: /帽子/ }))
    expect(screen.getByText('选择筛选数量')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '5 款' }))
    fireEvent.click(screen.getByRole('button', { name: '开始筛款' }))

    expect(clearSourcingFocus).toHaveBeenCalledTimes(1)
    expect(setDraft).toHaveBeenCalledWith([
      '开始 1688 店铺筛款。',
      `店铺链接：${URL}`,
      '筛选品类：帽子',
      '筛选数量：5 款',
      '请同时筛选上一条消息中的所有 1688 商品详情链接。',
    ].join('\n'))
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('shows the actual running, failed, and text-fallback states without an action', () => {
    const runningView = render(<DewuCatalogCard {...runningProps(running())} />)
    expect(runningView.container.querySelector('[data-state="running"]')).not.toBeNull()
    expect(runningView.container.textContent).toContain('正在读取店铺品类')
    cleanup()

    const failed = render(<DewuCatalogCard {...settledProps(settled({
      isError: true,
      content: [{ type: 'text', text: 'bridge failed' }],
    }))} />)
    expect(failed.container.querySelector('[data-state="error"]')).not.toBeNull()
    expect(failed.container.querySelector('pre')?.textContent).toBe('bridge failed')
    cleanup()

    const fallback = render(<DewuCatalogCard {...settledProps(settled({
      meta: {},
      content: [{ type: 'text', text: 'offer list' }],
    }))} />)
    expect(fallback.container.querySelector('[data-state="fallback"]')).not.toBeNull()
    expect(fallback.container.querySelector('pre')?.textContent).toBe('offer list')
    expect(screen.queryByRole('button', { name: '开始筛款' })).toBeNull()
  })
})
