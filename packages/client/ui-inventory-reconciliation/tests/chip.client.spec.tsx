// @vitest-environment jsdom
/** Browser workbook staging and model-free conversation command submission. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { strToU8, zipSync } from 'fflate'
import { onTestFinished, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ComposerSubmitRequest } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { SessionInputShell } from '../../ui-conversation/src/client/input/facade.ts'
import { ComposerToolFocusRegistry } from '../../ui-conversation/src/client/composer/tool-focus.ts'
import { apply } from '../src/client/index.ts'
import { InventoryCommandCard, type InventoryActivityInjected } from '../src/client/ActivityCard.tsx'
import { InventoryChip, WorkbookPicker, type InventoryChipInjected } from '../src/client/Chip.tsx'
import { InventoryWorkbookError, type InventoryRunResult } from '../src/client/protocol.ts'
import { readInventoryCommand } from '../src/command.ts'
import { INVENTORY_TOOL_ID } from '../src/client/constants.ts'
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
  const entries: Array<{ name: string; focusedOnly?: true; inject: (id: typeof sid) => unknown }> = []
  const claims: Array<(sessionId: SessionId, files: readonly File[]) => boolean> = []
  const shell = new SessionInputShell({
    actx: {} as never,
    commandAttachments: { serialize: async () => [], release: () => {}, unsupportedNotice: () => '' },
    defaultSink: async () => ({ kind: 'success' }),
  })
  const execute = vi.fn(async (_sessionId: SessionId, _line: string) => ({
    ok: true as const, value: { commandId: 'command-id', result: { kind: 'success' } },
  }))
  const drafts = new Map<string, File>()
  const released: string[] = []
  const list = createSnapshotStore({ ids: [sid], byId: {}, phase: 'ready' as const, projectionsBySession: {} })
  apply({
    locale: { register: () => () => {}, bind: () => makeTranslate(zh) },
    effect: (setup: () => () => void) => { disposers.push(setup()) },
    inputTriggers: { registerSource: (value: InputTriggerSource) => { source = value; return () => {} } },
    sessions: {
      binding: (sessionId: SessionId) => sessionId === sid ? { ctx: {} } : undefined,
      list,
    },
    remote: { commands: { execute } },
    conversation: {
      toolFocus: focus,
      input: { for: () => shell },
      composerToolChip: () => ({
        setFocus: (id: string | null) => { focus.set(sid, id) },
        hooks: { toolFocus: focus.storeFor(sid), toolRoster: createSnapshotStore([]) },
      }),
      registerSubmitInterceptor: () => () => {},
      registerFileIntakeClaim: (claim: (sessionId: SessionId, files: readonly File[]) => boolean) => {
        claims.unshift(claim)
        return () => {
          const index = claims.indexOf(claim)
          if (index !== -1) claims.splice(index, 1)
        }
      },
      createDrafts: (_id: SessionId, files: readonly File[]) => files.map((file) => {
        const id = `upload-${drafts.size}`
        drafts.set(id, file)
        return { id, file }
      }),
      resolveDraftAttachments: (ids: readonly string[]) => ids.flatMap((id) => {
        const file = drafts.get(id)
        return file === undefined ? [] : [{ kind: 'file' as const, id, file }]
      }),
      releaseDraftAttachment: (id: string) => { drafts.delete(id); released.push(id) },
    },
    uiConversation: { events: { register: () => () => {} } },
    slots: {
      inject: (_name: string, register: () => () => void) => { disposers.push(register()) },
      register: (entry: typeof entries[number]) => { entries.push(entry); return () => {} },
    },
  } as never)
  const entry = entries.find(item => item.name === 'conversation.input.left')
  const chip = entry?.inject(sid) as InventoryChipInjected
  const card = entries.find(item => item.name === 'conversation.chat.commandview')?.inject(sid) as InventoryActivityInjected
  const claim = claims[0]
  if (source?.codec === undefined || chip === undefined || card === undefined || entry === undefined || claim === undefined) {
    throw new Error('Inventory entries missing')
  }
  const codec = source.codec
  onTestFinished(() => {
    cleanup()
    for (const dispose of disposers.reverse()) dispose()
    shell.dispose()
    vi.restoreAllMocks()
  })
  const request = async (): Promise<ComposerSubmitRequest> => {
    const snapshot = shell.state.getSnapshot()
    const signal = new AbortController().signal
    const references = await Promise.all(snapshot.occurrences.map(async occurrence => ({
      ...occurrence, serializedText: await codec.serialize(occurrence.ref, signal),
    })))
    return {
      sessionId: sid, draftText: snapshot.draft, text: snapshot.draft,
      references, attachmentIds: snapshot.attachmentIds, mode: 'queue', signal,
      composerFocus: { id: 'inventory-reconciliation', direct: true },
    }
  }
  return { chip, card, codec, shell, focus, execute, request, drafts, released, claim, entry }
}

it('waits for Send and records only the metadata of the browser result', async () => {
  const pending = Promise.withResolvers<InventoryRunResult>()
  const run = vi.spyOn(worker, 'runInventory').mockReturnValue(pending.promise)
  const app = mount()
  const file = new File(['local bytes'], '库存.xlsx')
  app.chip.stage([file], () => app.shell.actions.captureInsertion())
  expect(run).not.toHaveBeenCalled()
  expect(app.focus.modelSeatHiddenFor(sid).getSnapshot()).toBe(true)
  expect(app.focus.submitInterceptorRequiredFor(sid).getSnapshot()).toBe(true)
  const send = app.chip.submit(await app.request())
  expect(run).toHaveBeenCalledOnce()
  expect(app.execute).not.toHaveBeenCalled()
  const pricingIssues = { missingCount: 2, conflictCount: 1 }
  pending.resolve({ ...result, pricingIssues })
  await expect(send).resolves.toEqual({ kind: 'success' })
  expect(app.execute).toHaveBeenCalledExactlyOnceWith(sid, '/inventory-reconciliation ["库存.xlsx",5,98,0]', [])
  expect(app.card.hooks.inventoryActivity.getSnapshot()).toEqual([
    expect.objectContaining({ id: 'command-id', kind: 'ready', pricingIssues }),
  ])
  expect(app.focus.storeFor(sid).getSnapshot()).toBeNull()
  app.chip.clear()
  expect(app.card.hooks.inventoryActivity.getSnapshot()).toEqual([
    expect.objectContaining({ id: 'command-id', kind: 'ready' }),
  ])
})

it('retains the draft when the Session rejects the command', async () => {
  vi.spyOn(worker, 'runInventory').mockResolvedValue(result)
  const app = mount()
  app.execute.mockResolvedValueOnce({ ok: false, error: {} } as never)
  app.chip.stage([new File([], '库存.xlsx')], () => app.shell.actions.captureInsertion())
  await expect(app.chip.submit(await app.request())).resolves.toEqual({ kind: 'error', text: zh['error.record'] })
  expect(app.shell.state.getSnapshot().draft).toContain('库存.xlsx')
  expect(app.card.hooks.inventoryActivity.getSnapshot()).toEqual([])
  app.execute.mockResolvedValueOnce({ ok: true, value: { commandId: 'command-id', result: { kind: 'error' } } } as never)
  await expect(app.chip.submit(await app.request())).resolves.toEqual({ kind: 'error', text: zh['error.record'] })
  app.execute.mockResolvedValueOnce({ ok: true, value: undefined } as never)
  await expect(app.chip.submit(await app.request())).resolves.toEqual({ kind: 'error', text: zh['error.record'] })
  app.execute.mockRejectedValueOnce(new Error('transport'))
  await expect(app.chip.submit(await app.request())).resolves.toEqual({ kind: 'error', text: zh['error.record'] })
  expect(app.shell.state.getSnapshot().draft).toContain('库存.xlsx')
})

it('records one failed workbook on its own result card', async () => {
  vi.spyOn(worker, 'runInventory').mockRejectedValue(new InventoryWorkbookError('invalidQuantity', '进货表', 'E2'))
  const app = mount()
  app.chip.stage([new File([], '无效.xlsx')], () => app.shell.actions.captureInsertion())
  await expect(app.chip.submit(await app.request())).resolves.toEqual({ kind: 'success' })
  const args = commandArgs(app.execute.mock.calls[0]?.[1])
  expect(readInventoryCommand(args)).toEqual({
    filename: '无效.xlsx', failure: { code: 'invalidQuantity', sheet: '进货表', cell: 'E2' },
  })
  renderFailure(args)
  expect(screen.getByText('无效.xlsx')).toBeTruthy()
  expect(screen.getByRole('alert').textContent).toBe('「进货表」E2：数量须为空白或非负整数，请核对这一格')
})

it('aborts calculation when the workbook mode is closed', async () => {
  const pending = Promise.withResolvers<InventoryRunResult>()
  const run = vi.spyOn(worker, 'runInventory').mockReturnValue(pending.promise)
  const app = mount()
  app.chip.stage([new File([], '库存.xlsx')], () => app.shell.actions.captureInsertion())
  const send = app.chip.submit(await app.request())
  app.chip.clear()
  expect(run.mock.calls[0]?.[2].aborted).toBe(true)
  pending.resolve(result)
  await expect(send).resolves.toEqual({ kind: 'error', text: zh.cancelled })
  expect(app.execute).not.toHaveBeenCalled()
})

it('clears a staged reference and rejects its later serialization', async () => {
  const app = mount()
  app.chip.stage([new File([], '库存.xlsx')], () => app.shell.actions.captureInsertion())
  const occurrence = app.shell.state.getSnapshot().occurrences[0]
  if (occurrence === undefined) throw new Error('Workbook reference missing')
  app.chip.clear()
  expect(app.shell.state.getSnapshot().occurrences).toEqual([])
  await expect(app.codec.serialize(occurrence.ref, new AbortController().signal)).rejects.toThrow(zh['error.selectAgain'])
})

it('stages a workbook when crypto.randomUUID is unavailable', () => {
  vi.spyOn(globalThis.crypto, 'randomUUID').mockImplementation(() => { throw new Error('secure context required') })
  const app = mount()
  app.chip.stage([new File([], '库存.xlsx')], () => app.shell.actions.captureInsertion())
  expect(app.shell.state.getSnapshot().draft).toContain('库存.xlsx')
})

function commandArgs(line: unknown): string {
  return typeof line === 'string' ? line.slice('/inventory-reconciliation '.length) : ''
}

/** Props the recorded-command card receives, used by the fixtures below. */
type CommandCardProps = ComponentProps<typeof InventoryCommandCard>

function renderFailure(args: string): void {
  render(<InventoryCommandCard {...{
    node: {
      kind: 'command', seq: 1, time: 0, commandId: 'failed-command',
      name: 'inventory-reconciliation', args, outcome: { kind: 'success' },
    },
    inputActions: { captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }) },
    useInventoryActivity: (select: (activities: readonly never[]) => unknown) => select([]),
    stage: () => {},
    download: () => {},
    t: makeTranslate(zh),
  } as CommandCardProps} />)
}

function commandIds(execute: ReturnType<typeof mount>['execute']): void {
  let count = 0
  execute.mockImplementation(async () => {
    count += 1
    return { ok: true as const, value: { commandId: `command-${count}`, result: { kind: 'success' as const } } }
  })
}

it('names the failed workbook and keeps the successful output name', () => {
  const t = makeTranslate(zh)
  const props = {
    inputActions: { captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }) },
    stage: () => {},
    download: () => {},
    t,
  }
  renderFailure(JSON.stringify(['坏表.xlsx', 'missingSheet', '进货表', null]))
  expect(screen.getByRole('alert').textContent).toBe('「进货表」：缺少工作表，请补齐后重试')
  cleanup()
  renderFailure(JSON.stringify(['坏表.xlsx', 'unavailable', null, null]))
  expect(screen.getByRole('alert').textContent).toBe(zh['error.unavailable'])
  cleanup()
  render(<InventoryCommandCard {...{
    ...props,
    node: {
      kind: 'command', seq: 1, time: 0, commandId: 'command-id', name: 'inventory-reconciliation',
      args: 'not-json', outcome: { kind: 'success' },
    },
    useInventoryActivity: (select: (activities: readonly never[]) => unknown) => select([]),
  } as CommandCardProps} />)
  expect(screen.getByRole('alert').textContent).toBe(zh['error.commandInput'])
  cleanup()
  render(<InventoryCommandCard {...{
    ...props,
    node: {
      kind: 'command', seq: 1, time: 0, commandId: 'command-id', name: 'inventory-reconciliation',
      args: '["库存.xlsx",5,98,0]', outcome: null,
    },
    useInventoryActivity: (select: (activities: readonly never[]) => unknown) => select([]),
  } as CommandCardProps} />)
  expect(screen.getByText(zh.running)).toBeTruthy()
  cleanup()
  render(<InventoryCommandCard {...{
    ...props,
    node: {
      kind: 'command', seq: 1, time: 0, commandId: 'command-id', name: 'inventory-reconciliation',
      args: '["库存.xlsx",5,98,0]', outcome: { kind: 'error' },
    },
    useInventoryActivity: (select: (activities: readonly never[]) => unknown) => select([]),
  } as CommandCardProps} />)
  expect(screen.getByRole('alert').textContent).toBe(zh['error.record'])
  cleanup()
  render(<InventoryCommandCard {...{
    ...props,
    node: {
      kind: 'command', seq: 1, time: 0, commandId: 'command-id', name: 'inventory-reconciliation',
      args: '["库存.xlsx",1,2,3]', outcome: { kind: 'success' },
    },
    useInventoryActivity: (select: (activities: readonly unknown[]) => unknown) => select([{
      id: 'command-id', filename: '库存.xlsx', kind: 'ready', downloadFailed: true,
      pricingIssues: { missingCount: 1, conflictCount: 0 },
    }]),
  } as CommandCardProps} />)
  expect(screen.getByText('库存-库存核对.xlsx')).toBeTruthy()
  expect(screen.getByText(zh.keepResult)).toBeTruthy()
  expect(screen.getByText('缺少有效单价的商品 1 个，单价冲突的商品 0 个。请检查原工作簿的单价')).toBeTruthy()
  expect(screen.getByText(zh['error.download'])).toBeTruthy()
  cleanup()
})

it('passes every selected workbook through one picker', () => {
  const onSelect = vi.fn()
  render(<WorkbookPicker input={{ current: null }} label={zh.select} onSelect={onSelect} />)
  const picker = screen.getByLabelText(zh.select)
  expect(picker.hasAttribute('multiple')).toBe(true)
  const first = new File(['a'], '甲.xlsx')
  const second = new File(['b'], '乙.xlsx')
  fireEvent.change(picker, { target: { files: [first, second] } })
  expect(onSelect).toHaveBeenCalledExactlyOnceWith([first, second])
  fireEvent.change(picker, { target: { files: [] } })
  fireEvent.change(picker, { target: { files: null } })
  expect(onSelect).toHaveBeenCalledOnce()
  cleanup()
})

it('reconciles each staged workbook in one send', async () => {
  vi.spyOn(worker, 'runInventory').mockResolvedValue(result)
  const app = mount()
  commandIds(app.execute)
  app.chip.stage([
    new File(['a'], '甲.xlsx'),
    new File(['b'], '乙.xlsx'),
  ], () => app.shell.actions.captureInsertion())
  await expect(app.chip.submit(await app.request())).resolves.toEqual({ kind: 'success' })
  expect(app.execute.mock.calls.map(call => call[1])).toEqual([
    '/inventory-reconciliation ["甲.xlsx",5,98,0]',
    '/inventory-reconciliation ["乙.xlsx",5,98,0]',
  ])
  expect(app.card.hooks.inventoryActivity.getSnapshot()).toEqual([
    expect.objectContaining({ id: 'command-1', filename: '甲.xlsx' }),
    expect.objectContaining({ id: 'command-2', filename: '乙.xlsx' }),
  ])
})

it('keeps the successful workbook when another workbook fails', async () => {
  vi.spyOn(worker, 'runInventory').mockImplementation(async (file: File) => {
    if (file.name === '坏表.xlsx') throw new InventoryWorkbookError('invalidQuantity', '进货表', 'E2')
    return result
  })
  const app = mount()
  commandIds(app.execute)
  app.chip.stage([
    new File(['ok'], '库存.xlsx'),
    new File(['bad'], '坏表.xlsx'),
  ], () => app.shell.actions.captureInsertion())
  await expect(app.chip.submit(await app.request())).resolves.toEqual({ kind: 'success' })
  expect(app.execute.mock.calls.map(call => call[1])).toEqual([
    '/inventory-reconciliation ["库存.xlsx",5,98,0]',
    `/inventory-reconciliation ${JSON.stringify(['坏表.xlsx', 'invalidQuantity', '进货表', 'E2'])}`,
  ])
  expect(app.card.hooks.inventoryActivity.getSnapshot()).toEqual([
    expect.objectContaining({ id: 'command-1', filename: '库存.xlsx', kind: 'ready' }),
  ])
  renderFailure(commandArgs(app.execute.mock.calls[1]?.[1]))
  expect(screen.getByText('坏表.xlsx')).toBeTruthy()
  expect(screen.getByRole('alert').textContent).toBe('「进货表」E2：数量须为空白或非负整数，请核对这一格')
})

it('reconciles composer attachments in the same send', async () => {
  vi.spyOn(worker, 'runInventory').mockResolvedValue(result)
  const app = mount()
  commandIds(app.execute)
  app.chip.stage([new File(['a'], '甲.xlsx')], () => app.shell.actions.captureInsertion())
  app.drafts.set('draft-b', new File(['b'], '乙.xlsx'))
  app.shell.addAttachments(['draft-b' as never])
  await expect(app.chip.submit(await app.request())).resolves.toEqual({ kind: 'success' })
  expect(app.released).toEqual(['draft-b'])
  expect(app.execute.mock.calls.map(call => call[1])).toEqual([
    '/inventory-reconciliation ["甲.xlsx",5,98,0]',
    '/inventory-reconciliation ["乙.xlsx",5,98,0]',
  ])
})

it('reports a non-xlsx attachment without dropping the staged workbook', async () => {
  const run = vi.spyOn(worker, 'runInventory').mockResolvedValue(result)
  const app = mount()
  app.chip.stage([new File(['a'], '甲.xlsx')], () => app.shell.actions.captureInsertion())
  app.drafts.set('draft-b', new File(['b'], 'notes.txt'))
  app.shell.addAttachments(['draft-b' as never])
  await expect(app.chip.submit(await app.request())).resolves.toEqual({ kind: 'error', text: zh['error.attachments'] })
  expect(run).not.toHaveBeenCalled()
  expect(app.shell.state.getSnapshot().draft).toContain('甲.xlsx')
  expect(app.shell.state.getSnapshot().attachmentIds).toEqual(['draft-b'])
})

it('refuses a selection that includes a non-xlsx file', () => {
  const app = mount()
  app.chip.stage([
    new File(['a'], '甲.xlsx'),
    new File(['b'], 'notes.txt'),
  ], () => app.shell.actions.captureInsertion())
  expect(app.shell.notices.getSnapshot()).toMatchObject({ level: 'error', text: zh['error.attachments'] })
  expect(app.shell.state.getSnapshot().occurrences).toEqual([])
})

it('refuses a selection above the workbook limit', () => {
  const app = mount()
  const files = Array.from({ length: 11 }, (_, index) => new File(['x'], `book-${index}.xlsx`))
  app.chip.stage(files, () => app.shell.actions.captureInsertion())
  expect(app.shell.notices.getSnapshot()).toMatchObject({ level: 'error', text: '一次最多核对 10 份工作簿' })
  expect(app.shell.state.getSnapshot().occurrences).toEqual([])
})

it('refuses a send that would exceed the workbook limit', async () => {
  const run = vi.spyOn(worker, 'runInventory').mockResolvedValue(result)
  const app = mount()
  const files = Array.from({ length: 10 }, (_, index) => new File(['x'], `book-${index}.xlsx`))
  app.chip.stage(files, () => app.shell.actions.captureInsertion())
  app.drafts.set('draft-extra', new File(['x'], 'extra.xlsx'))
  app.shell.addAttachments(['draft-extra' as never])
  await expect(app.chip.submit(await app.request())).resolves.toEqual({
    kind: 'error', text: '一次最多核对 10 份工作簿',
  })
  expect(run).not.toHaveBeenCalled()
  expect(app.shell.state.getSnapshot().occurrences).toHaveLength(10)
  expect(app.shell.state.getSnapshot().attachmentIds).toEqual(['draft-extra'])
})

it('records an unavailable failure when calculation throws an ordinary error', async () => {
  vi.spyOn(worker, 'runInventory').mockImplementation(async (file: File) => {
    if (file.name === '缺表.xlsx') throw new InventoryWorkbookError('missingSheet', '进货表')
    throw new Error('worker stopped')
  })
  const app = mount()
  commandIds(app.execute)
  app.chip.stage([
    new File(['a'], '甲.xlsx'),
    new File(['b'], '缺表.xlsx'),
  ], () => app.shell.actions.captureInsertion())
  await expect(app.chip.submit(await app.request())).resolves.toEqual({ kind: 'success' })
  expect(app.execute.mock.calls.map(call => readInventoryCommand(commandArgs(call[1])))).toEqual([
    { filename: '甲.xlsx', failure: { code: 'unavailable' } },
    { filename: '缺表.xlsx', failure: { code: 'missingSheet', sheet: '进货表' } },
  ])
})

it('keeps the workbook available after a download gesture fails', async () => {
  vi.spyOn(worker, 'runInventory').mockResolvedValue(result)
  const app = mount()
  app.chip.stage([new File(['a'], '甲.xlsx')], () => app.shell.actions.captureInsertion())
  await expect(app.chip.submit(await app.request())).resolves.toEqual({ kind: 'success' })
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:book')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  app.card.download('missing' as never)
  app.card.download('command-id' as never)
  expect(app.card.hooks.inventoryActivity.getSnapshot()).toEqual([
    expect.objectContaining({ id: 'command-id', downloadFailed: false }),
  ])
  create.mockImplementation(() => { throw new Error('download blocked') })
  app.card.download('command-id' as never)
  expect(app.card.hooks.inventoryActivity.getSnapshot()).toEqual([
    expect.objectContaining({ id: 'command-id', downloadFailed: true }),
  ])
  create.mockReturnValue('blob:book')
  app.card.download('command-id' as never)
  expect(app.card.hooks.inventoryActivity.getSnapshot()).toEqual([
    expect.objectContaining({ id: 'command-id', downloadFailed: false }),
  ])
  await new Promise((resolve) => { setTimeout(resolve, 0) })
})

it('rolls back a selection the editor cannot insert', () => {
  const app = mount()
  app.chip.stage([], () => app.shell.actions.captureInsertion())
  expect(app.shell.state.getSnapshot().occurrences).toEqual([])
  app.chip.stage([new File(['a'], '甲.xlsx')], () => ({ start: 0, end: 0, draftRev: -1 }))
  expect(app.shell.notices.getSnapshot()).toMatchObject({ level: 'error', text: zh['error.selectAgain'] })
  expect(app.shell.state.getSnapshot().occurrences).toEqual([])
  const span = app.shell.actions.captureInsertion()
  app.chip.stage([new File(['a'], '甲.xlsx'), new File(['b'], '乙.xlsx')], () => span)
  expect(app.shell.state.getSnapshot().occurrences).toEqual([])
})

it('asks for a workbook when a focused send has no files', async () => {
  const app = mount()
  app.chip.stage([new File(['a'], '甲.xlsx')], () => app.shell.actions.captureInsertion())
  const request = await app.request()
  await expect(app.chip.submit({
    ...request, references: [], attachmentIds: [], draftText: '',
  })).resolves.toEqual({ kind: 'error', text: zh['error.selectAgain'] })
})

it('releases inventory focus that has no workbook', async () => {
  const app = mount()
  app.focus.set(sid, INVENTORY_TOOL_ID)
  await Promise.resolve()
  expect(app.focus.storeFor(sid).getSnapshot()).toBeNull()
})

it('leaves inventory mode when the workbook reference is removed', async () => {
  const app = mount()
  app.chip.stage([new File(['a'], '甲.xlsx')], () => app.shell.actions.captureInsertion())
  expect(app.focus.storeFor(sid).getSnapshot()).toBe(INVENTORY_TOOL_ID)
  app.shell.removeReferences(() => true)
  await Promise.resolve()
  expect(app.focus.storeFor(sid).getSnapshot()).toBeNull()
  expect(app.shell.state.getSnapshot().occurrences).toEqual([])
})

function workbookFile(name: string, ...sheets: string[]): File {
  const xml = '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets>'
    + sheets.map(sheet => `<sheet name="${sheet}"/>`).join('') + '</sheets></workbook>'
  const bytes = zipSync({ 'xl/workbook.xml': strToU8(xml) })
  return Object.assign(new File([new Uint8Array(bytes)], name), { arrayBuffer: async () => new Uint8Array(bytes).buffer })
}

it.each(['before', 'after'])('keeps a quote workbook as a chat attachment with instructions typed %s the pick', async (order) => {
  const app = mount()
  const quote = workbookFile('冬季手套模拟报价.xlsx', '手套报价')
  if (order === 'before') app.shell.actions.setDraft('帮我选供应商')
  expect(app.claim(sid, [quote])).toBe(true)
  await waitFor(() => { expect(app.shell.state.getSnapshot().attachmentIds).toHaveLength(1) })
  if (order === 'after') app.shell.actions.setDraft('帮我选供应商')
  expect(app.shell.state.getSnapshot().draft).toBe('帮我选供应商')
  expect([...app.drafts.values()]).toEqual([quote])
  expect(app.focus.storeFor(sid).getSnapshot()).toBeNull()
  const { composerFocus: _focus, ...request } = await app.request()
  await expect(app.chip.submit(request)).resolves.toBeNull()
  expect(app.execute).not.toHaveBeenCalled()
})

it('keeps a mixed inventory and ordinary workbook batch local', async () => {
  const app = mount()
  expect(app.claim(sid, [workbookFile('报价.xlsx', '报价'), workbookFile('库存.xlsx', '进货表')])).toBe(true)
  await waitFor(() => { expect(app.shell.notices.getSnapshot()).toMatchObject({ text: zh['intake.mixed'] }) })
  expect(app.drafts.size).toBe(0)
  expect(app.shell.state.getSnapshot().occurrences).toHaveLength(0)
})

it('keeps inventory workbooks local without taking focus from another tool', async () => {
  const app = mount()
  const book = workbookFile('甲.xlsx', '进货表', '出库表')
  expect(app.claim(sid, [book])).toBe(true)
  expect(app.shell.state.getSnapshot().draft).toBe('')
  await waitFor(() => { expect(app.focus.storeFor(sid).getSnapshot()).toBe(INVENTORY_TOOL_ID) })
  expect(app.drafts.size).toBe(0)
  expect(app.shell.state.getSnapshot().draft).toContain('甲.xlsx')
  expect(app.focus.storeFor(sid).getSnapshot()).toBe(INVENTORY_TOOL_ID)
  app.chip.clear()
  expect(app.claim(sid, [new File(['a'], 'notes.txt')])).toBe(false)
  expect(app.claim(sid, [book, new File(['b'], 'notes.txt')])).toBe(false)
  app.focus.set(sid, 'image2')
  expect(app.claim(sid, [book])).toBe(false)
  expect(app.focus.storeFor(sid).getSnapshot()).toBe('image2')
  expect(app.entry.focusedOnly).toBe(true)
})

it('draws no composer shortcut', () => {
  render(<InventoryChip />)
  expect(screen.queryByRole('button')).toBeNull()
})

it('rejects extra draft text and a missing attachment', async () => {
  const run = vi.spyOn(worker, 'runInventory').mockResolvedValue(result)
  const app = mount()
  app.chip.stage([new File(['a'], '甲.xlsx')], () => app.shell.actions.captureInsertion())
  const request = await app.request()
  await expect(app.chip.submit({ ...request, draftText: `${request.draftText}请再说明` })).resolves.toEqual({
    kind: 'error', text: zh['error.extraText'],
  })
  const stagedRef = request.references[0]
  if (stagedRef === undefined) throw new Error('Workbook reference missing')
  await expect(app.chip.submit({
    ...request,
    references: [...request.references, { ...stagedRef, source: 'other', ref: 'other-ref' }],
  })).resolves.toEqual({ kind: 'error', text: zh['error.extraText'] })
  app.shell.addAttachments(['missing-draft' as never])
  await expect(app.chip.submit(await app.request())).resolves.toEqual({ kind: 'error', text: zh['error.selectAgain'] })
  expect(run).not.toHaveBeenCalled()
  expect(app.released).toEqual([])
})
