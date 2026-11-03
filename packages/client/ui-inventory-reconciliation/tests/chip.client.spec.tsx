// @vitest-environment jsdom
/** Staging, explicit submission, and the browser-owned workbook lifetime. */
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
import type { InventoryRecord } from '../src/types.ts'
import { InventoryWorkbookError, type InventoryRunResult } from '../src/client/protocol.ts'
import { zh } from '../src/client/locales.ts'
import * as worker from '../src/client/run.ts'

const sid = SessionId('inventory-session')

function mount() {
  const records: InventoryRecord[] = []
  const disposers: Array<() => void> = []
  const focus = new ComposerToolFocusRegistry()
  let source: InputTriggerSource | undefined
  const entries: Array<{ name: string; inject: (id: typeof sid) => unknown }> = []
  const shell = new SessionInputShell({
    actx: {} as never,
    commandAttachments: { serialize: async () => [], release: () => {}, unsupportedNotice: () => '' },
    defaultSink: async () => ({ kind: 'success' }),
  })
  const record = vi.fn(async (_id: typeof sid, value: InventoryRecord) => {
    records.push(value)
    return { ok: true as const, value: undefined }
  })
  apply({
    locale: { register: () => () => {}, bind: () => makeTranslate(zh) },
    effect: (setup: () => () => void) => { disposers.push(setup()) },
    inputTriggers: { registerSource: (value: InputTriggerSource) => { source = value; return () => {} } },
    sessions: { binding: () => ({ ctx: {} }) },
    conversation: {
      toolFocus: focus,
      input: { for: () => shell },
      composerToolChip: () => ({
        setFocus: (id: string | null) => { focus.set(sid, id) },
        hooks: { toolFocus: focus.storeFor(sid), toolRoster: createSnapshotStore([]) },
      }),
      registerSubmitInterceptor: () => () => {},
    },
    remote: { inventoryRecords: { record } },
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
      sessionId: sid,
      draftText: snapshot.draft,
      text: snapshot.draft,
      references: [{ ...occurrence, serializedText }],
      attachmentIds: [],
      mode: 'queue',
      signal,
      composerFocus: { id: 'inventory-reconciliation', direct: true },
    }
  }
  return { chip, card, codec, shell, focus, record, records, request }
}

it('stages the workbook until Send and records the result without uploading its bytes', async () => {
  const pending = Promise.withResolvers<InventoryRunResult>()
  const run = vi.spyOn(worker, 'runInventory').mockReturnValue(pending.promise)
  const app = mount()
  app.shell.setDraft('Please reconcile ')
  const file = new File(['local bytes'], '库存.xlsx')
  app.chip.stage(file, () => app.shell.actions.captureInsertion())
  expect(app.shell.state.getSnapshot().draft).toContain('库存.xlsx')
  expect(run).not.toHaveBeenCalled()
  expect(app.records).toEqual([])

  await expect(app.chip.submit(await app.request())).resolves.toEqual({ kind: 'success' })
  expect(run).toHaveBeenCalledOnce()
  expect(run.mock.calls[0]?.[0]).toBe(file)
  expect(app.records[0]).toMatchObject({ filename: '库存.xlsx', prompt: 'Please reconcile', status: 'running' })
  expect(app.focus.storeFor(sid).getSnapshot()).toBeNull()
  pending.resolve({ bytes: new ArrayBuffer(4), summary: { debtCount: 5, debtQuantity: 98, shortageQuantity: 0 } })
  await vi.waitFor(() => { expect(app.records.at(-1)).toMatchObject({ status: 'ready', debtCount: 5, debtQuantity: 98 }) })
  expect(app.card.hooks.inventoryActivity.getSnapshot()?.kind).toBe('ready')
})

it('keeps the workbook staged when saving the submission fails', async () => {
  const run = vi.spyOn(worker, 'runInventory')
  const app = mount()
  app.chip.stage(new File([], '库存.xlsx'), () => app.shell.actions.captureInsertion())
  app.record.mockRejectedValueOnce(new Error('offline'))
  await expect(app.chip.submit(await app.request())).resolves.toEqual({ kind: 'error', text: zh['error.record'] })
  expect(run).not.toHaveBeenCalled()
  expect(app.shell.state.getSnapshot().draft).toContain('库存.xlsx')
  expect(app.focus.storeFor(sid).getSnapshot()).toBe('inventory-reconciliation')
})

it('clears a staged workbook on exit and refuses its stale reference', async () => {
  const app = mount()
  app.chip.stage(new File([], '库存.xlsx'), () => app.shell.actions.captureInsertion())
  const occurrence = app.shell.state.getSnapshot().occurrences[0]
  if (occurrence === undefined) throw new Error('Workbook reference missing')
  app.chip.clear()
  expect(app.shell.state.getSnapshot().occurrences).toEqual([])
  expect(app.focus.storeFor(sid).getSnapshot()).toBeNull()
  await expect(app.codec.serialize(occurrence.ref, new AbortController().signal)).rejects.toThrow(zh['error.selectAgain'])
})

it('stages a workbook when the browser does not expose crypto.randomUUID', () => {
  vi.spyOn(globalThis.crypto, 'randomUUID').mockImplementation(() => { throw new Error('secure context required') })
  const app = mount()
  app.chip.stage(new File([], '库存.xlsx'), () => app.shell.actions.captureInsertion())
  expect(app.shell.state.getSnapshot().draft).toContain('库存.xlsx')
})

it('records cancellation and aborts the local worker when a new workbook is staged', async () => {
  const pending = Promise.withResolvers<InventoryRunResult>()
  const run = vi.spyOn(worker, 'runInventory').mockReturnValue(pending.promise)
  const app = mount()
  app.chip.stage(new File([], '旧.xlsx'), () => app.shell.actions.captureInsertion())
  await app.chip.submit(await app.request())
  app.chip.stage(new File([], '新.xlsx'), () => app.shell.actions.captureInsertion())
  expect(run.mock.calls[0]?.[2].aborted).toBe(true)
  await vi.waitFor(() => { expect(app.records.at(-1)?.status).toBe('cancelled') })
  pending.resolve({ bytes: new ArrayBuffer(0), summary: { debtCount: 0, debtQuantity: 0, shortageQuantity: 0 } })
})

it('does not start the worker when the user exits during submission', async () => {
  const accepted = Promise.withResolvers<{ ok: true; value: undefined }>()
  const run = vi.spyOn(worker, 'runInventory')
  const app = mount()
  app.chip.stage(new File([], '库存.xlsx'), () => app.shell.actions.captureInsertion())
  app.record.mockReturnValueOnce(accepted.promise)
  const submission = app.chip.submit(await app.request())
  app.chip.clear()
  accepted.resolve({ ok: true, value: undefined })
  await expect(submission).resolves.toEqual({ kind: 'error', text: zh.cancelled })
  await vi.waitFor(() => { expect(app.records.at(-1)?.status).toBe('cancelled') })
  expect(run).not.toHaveBeenCalled()
})

it('records the sheet and cell of an invalid workbook', async () => {
  vi.spyOn(worker, 'runInventory').mockRejectedValue(new InventoryWorkbookError('invalidQuantity', '进货表', 'E2'))
  const app = mount()
  app.chip.stage(new File([], '无效.xlsx'), () => app.shell.actions.captureInsertion())
  await app.chip.submit(await app.request())
  await vi.waitFor(() => {
    expect(app.records.at(-1)).toMatchObject({
      status: 'failed', code: 'invalidQuantity', sheet: '进货表', cell: 'E2',
    })
  })
})

it('retries a failed record without recalculating the workbook', async () => {
  const run = vi.spyOn(worker, 'runInventory').mockResolvedValue({
    bytes: new ArrayBuffer(4), summary: { debtCount: 5, debtQuantity: 98, shortageQuantity: 0 },
  })
  const app = mount()
  app.record.mockImplementationOnce(async (_id, value) => {
    app.records.push(value)
    return { ok: true, value: undefined }
  }).mockRejectedValueOnce(new Error('offline'))
  app.chip.stage(new File([], '库存.xlsx'), () => app.shell.actions.captureInsertion())
  await app.chip.submit(await app.request())
  await vi.waitFor(() => { expect(app.card.hooks.inventoryActivity.getSnapshot()?.recordFailed).toBe(true) })
  const activity = app.card.hooks.inventoryActivity.getSnapshot()
  if (activity === undefined) throw new Error('Inventory task missing')
  app.card.retryRecord(activity.id)
  await vi.waitFor(() => { expect(app.records.at(-1)?.status).toBe('ready') })
  expect(run).toHaveBeenCalledOnce()
})
