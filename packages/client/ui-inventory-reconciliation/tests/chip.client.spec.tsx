// @vitest-environment jsdom
/** Browser workbook staging and ordinary Session submission. */
import { onTestFinished, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ComposerSubmitRequest } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { SessionInputShell } from '../../ui-conversation/src/client/input/facade.ts'
import { ComposerToolFocusRegistry } from '../../ui-conversation/src/client/composer/tool-focus.ts'
import { apply } from '../src/client/index.ts'
import type { InventoryChipInjected } from '../src/client/Chip.tsx'
import type { InventoryActivityInjected } from '../src/client/ActivityCard.tsx'
import { InventoryWorkbookError, type InventoryRunResult } from '../src/client/protocol.ts'
import { zh } from '../src/client/locales.ts'
import * as worker from '../src/client/run.ts'

const sid = SessionId('inventory-session')
const result: InventoryRunResult = {
  bytes: new ArrayBuffer(4), summary: { debtCount: 5, debtQuantity: 98, shortageQuantity: 0 },
}

function mount() {
  const disposers: Array<() => void> = []
  const focus = new ComposerToolFocusRegistry()
  let source: InputTriggerSource | undefined
  let accept: (() => void) | undefined
  const entries: Array<{ name: string; inject: (id: typeof sid) => unknown }> = []
  const shell = new SessionInputShell({
    actx: {} as never,
    commandAttachments: { serialize: async () => [], release: () => {}, unsupportedNotice: () => '' },
    defaultSink: async () => ({ kind: 'success' }),
  })
  const prompt = vi.fn(async () => {
    accept?.()
    return { ok: true as const, value: { accepted: true as const } }
  })
  const beginSubmission = vi.fn((input: { onAccept?: () => void }) => {
    accept = input.onAccept
    return { requestId: 'request-id', abandon: vi.fn() }
  })
  apply({
    locale: { register: () => () => {}, bind: () => makeTranslate(zh) },
    effect: (setup: () => () => void) => { disposers.push(setup()) },
    inputTriggers: { registerSource: (value: InputTriggerSource) => { source = value; return () => {} } },
    sessions: { binding: () => ({ ctx: {}, session: { beginSubmission, prompt } }) },
    conversation: {
      toolFocus: focus,
      input: { for: () => shell },
      composerToolChip: () => ({
        setFocus: (id: string | null) => { focus.set(sid, id) },
        hooks: { toolFocus: focus.storeFor(sid), toolRoster: createSnapshotStore([]) },
      }),
      registerSubmitInterceptor: () => () => {},
    },
    uiConversation: { events: { register: () => () => {} } },
    slots: {
      inject: (_name: string, register: () => () => void) => { disposers.push(register()) },
      register: (entry: typeof entries[number]) => { entries.push(entry); return () => {} },
    },
  } as never)
  const chip = entries.find(entry => entry.name === 'conversation.input.left')?.inject(sid) as InventoryChipInjected
  const card = entries.find(entry => entry.name === 'conversation.chat.node')?.inject(sid) as InventoryActivityInjected
  if (source?.codec === undefined || chip === undefined || card === undefined) throw new Error('Inventory entries missing')
  const codec = source.codec
  onTestFinished(() => {
    for (const dispose of disposers.reverse()) dispose()
    shell.dispose()
    vi.restoreAllMocks()
  })
  const request = async (): Promise<ComposerSubmitRequest> => {
    const snapshot = shell.state.getSnapshot()
    const occurrence = snapshot.occurrences[0]
    if (occurrence === undefined) throw new Error('Workbook reference missing')
    const signal = new AbortController().signal
    const serializedText = await codec.serialize(occurrence.ref, signal)
    return {
      sessionId: sid, draftText: snapshot.draft, text: snapshot.draft,
      references: [{ ...occurrence, serializedText }], attachmentIds: [], mode: 'queue', signal,
      composerFocus: { id: 'inventory-reconciliation', direct: true },
    }
  }
  return { chip, card, codec, shell, focus, prompt, beginSubmission, request }
}

it('waits for Send and submits the browser result through the ordinary Session prompt', async () => {
  const pending = Promise.withResolvers<InventoryRunResult>()
  const run = vi.spyOn(worker, 'runInventory').mockReturnValue(pending.promise)
  const app = mount()
  app.shell.setDraft('请核对 ')
  const file = new File(['local bytes'], '库存.xlsx')
  app.chip.stage(file, () => app.shell.actions.captureInsertion())
  expect(run).not.toHaveBeenCalled()
  expect(app.focus.modelSeatHiddenFor(sid).getSnapshot()).toBe(false)
  expect(app.focus.submitInterceptorRequiredFor(sid).getSnapshot()).toBe(true)
  const send = app.chip.submit(await app.request())
  expect(run).toHaveBeenCalledOnce()
  expect(app.prompt).not.toHaveBeenCalled()
  pending.resolve(result)
  await expect(send).resolves.toEqual({ kind: 'success' })
  expect(app.prompt).toHaveBeenCalledOnce()
  expect(app.prompt.mock.calls[0]).toMatchObject([
    [{ type: 'text', text: expect.stringContaining('共 5 笔、98 件') }], 'queue', expect.anything(), 'request-id',
  ])
  expect(JSON.stringify(app.prompt.mock.calls)).not.toContain('local bytes')
  expect(app.card.hooks.inventoryActivity.getSnapshot()).toMatchObject({ id: 'request-id', kind: 'ready' })
  expect(app.focus.storeFor(sid).getSnapshot()).toBeNull()
  app.chip.clear()
  expect(app.card.hooks.inventoryActivity.getSnapshot()).toMatchObject({ id: 'request-id', kind: 'ready' })
})

it('retains the draft when the Session rejects the prompt', async () => {
  vi.spyOn(worker, 'runInventory').mockResolvedValue(result)
  const app = mount()
  app.prompt.mockResolvedValueOnce({ ok: false, error: {} } as never)
  app.chip.stage(new File([], '库存.xlsx'), () => app.shell.actions.captureInsertion())
  await expect(app.chip.submit(await app.request())).resolves.toEqual({ kind: 'error', text: zh['error.record'] })
  expect(app.shell.state.getSnapshot().draft).toContain('库存.xlsx')
  expect(app.card.hooks.inventoryActivity.getSnapshot()).toBeUndefined()
})

it('reports the worksheet and cell without sending an invalid workbook', async () => {
  vi.spyOn(worker, 'runInventory').mockRejectedValue(new InventoryWorkbookError('invalidQuantity', '进货表', 'E2'))
  const app = mount()
  app.chip.stage(new File([], '无效.xlsx'), () => app.shell.actions.captureInsertion())
  await expect(app.chip.submit(await app.request())).resolves.toEqual({
    kind: 'error', text: '「进货表」E2：数量须为空白或非负整数，请核对这一格',
  })
  expect(app.prompt).not.toHaveBeenCalled()
  expect(app.shell.state.getSnapshot().draft).toContain('无效.xlsx')
})

it('aborts calculation when the workbook mode is closed', async () => {
  const pending = Promise.withResolvers<InventoryRunResult>()
  const run = vi.spyOn(worker, 'runInventory').mockReturnValue(pending.promise)
  const app = mount()
  app.chip.stage(new File([], '库存.xlsx'), () => app.shell.actions.captureInsertion())
  const send = app.chip.submit(await app.request())
  app.chip.clear()
  expect(run.mock.calls[0]?.[2].aborted).toBe(true)
  pending.resolve(result)
  await expect(send).resolves.toEqual({ kind: 'error', text: zh.cancelled })
  expect(app.prompt).not.toHaveBeenCalled()
})

it('clears a staged reference and rejects its later serialization', async () => {
  const app = mount()
  app.chip.stage(new File([], '库存.xlsx'), () => app.shell.actions.captureInsertion())
  const occurrence = app.shell.state.getSnapshot().occurrences[0]
  if (occurrence === undefined) throw new Error('Workbook reference missing')
  app.chip.clear()
  expect(app.shell.state.getSnapshot().occurrences).toEqual([])
  await expect(app.codec.serialize(occurrence.ref, new AbortController().signal)).rejects.toThrow(zh['error.selectAgain'])
})

it('stages a workbook when crypto.randomUUID is unavailable', () => {
  vi.spyOn(globalThis.crypto, 'randomUUID').mockImplementation(() => { throw new Error('secure context required') })
  const app = mount()
  app.chip.stage(new File([], '库存.xlsx'), () => app.shell.actions.captureInsertion())
  expect(app.shell.state.getSnapshot().draft).toContain('库存.xlsx')
})
