// @vitest-environment jsdom
/** Browser workbook staging and model-free conversation command submission. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useSyncExternalStore, type ComponentProps } from 'react'
import { onTestFinished, expect, it, vi } from 'vitest'
import { contextMenuHook, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ComposerSubmitRequest, ComposerTool, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { SessionInputShell } from '../../ui-conversation/src/client/input/facade.ts'
import { ComposerToolFocusRegistry } from '../../ui-conversation/src/client/composer/tool-focus.ts'
import { apply } from '../src/client/index.ts'
import { InventoryCommandCard, type InventoryActivityInjected } from '../src/client/ActivityCard.tsx'
import {
  InventoryChip, InventoryGuide, WorkbookPicker, type InventoryChipInjected, type InventoryGuideInjected,
} from '../src/client/Chip.tsx'
import { InventoryWorkbookError, type InventoryRunResult } from '../src/client/protocol.ts'
import { readInventoryCommand } from '../src/command.ts'
import { INVENTORY_TOOL_ID } from '../src/client/constants.ts'
import { inventorySessionTitle } from '../src/client/session-title.ts'
import { INVENTORY_CONFIG_GLOBAL } from '../src/config.ts'
import { de, en, es, fr, ja, pt, ru, zh } from '../src/client/locales.ts'
import * as worker from '../src/client/run.ts'

const sid = SessionId('inventory-session')
/** Owner share of conversation.input.dock. The guide does not read these fields. */
const blankSession: SessionSnapshot = {
  sessionId: sid,
  pendingSubmissions: [],
  running: false,
  subagent: null,
  removed: false,
  openState: 'open',
  openError: null,
  hasMore: false,
  historyWasPartial: false,
  loadingOlder: false,
  historyLoadStatus: 'idle',
  promptError: null,
  blank: true,
  lastAgentError: null,
  promptAttempted: false,
  awaitingFirstTurn: false,
}
const result: InventoryRunResult = {
  bytes: new ArrayBuffer(4), summary: { debtCount: 5, debtQuantity: 98, shortageQuantity: 0 },
}

function unused(): never {
  throw new Error('framework seat unused by this chip')
}

/** Framework seats of a session-scope slot component, every merge the checked programs know. */
const standard = {
  sessionId: sid,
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

function mount(rename?: (title: string) => Promise<unknown>, copy: Record<string, string> = zh) {
  const disposers: Array<() => void> = []
  const focus = new ComposerToolFocusRegistry()
  let source: InputTriggerSource | undefined
  const entries: Array<{ name: string; inject: (id: typeof sid) => unknown }> = []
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
  apply({
    locale: { register: () => () => {}, bind: () => makeTranslate(copy) },
    effect: (setup: () => () => void) => { disposers.push(setup()) },
    // apply() decorates the slash row through ctx.inject. This seat lets that call finish.
    inject: (_names: readonly string[], register: (scope: {
      effect: (setup: () => () => void) => void
      commandUi: { decorate: () => () => void }
    }) => void) => {
      register({
        effect: (setup) => { disposers.push(setup()) },
        commandUi: { decorate: () => () => {} },
      })
    },
    inputTriggers: { registerSource: (value: InputTriggerSource) => { source = value; return () => {} } },
    sessions: { binding: () => ({ ctx: {}, ...(rename === undefined ? {} : { session: { rename } }) }) },
    remote: { commands: { execute } },
    conversation: {
      toolFocus: focus,
      input: { for: () => shell },
      composerToolChip: () => ({
        setFocus: (id: string | null) => { focus.set(sid, id) },
        hooks: { toolFocus: focus.storeFor(sid), toolRoster: createSnapshotStore([]) },
      }),
      registerSubmitInterceptor: () => () => {},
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
  const chip = entries.find(entry => entry.name === 'conversation.input.left')?.inject(sid) as InventoryChipInjected
  const card = entries.find(entry => entry.name === 'conversation.chat.commandview')?.inject(sid) as InventoryActivityInjected
  const guide = entries.find(entry => entry.name === 'conversation.input.dock')?.inject(sid) as InventoryGuideInjected | undefined
  if (source?.codec === undefined || chip === undefined || card === undefined || guide === undefined) throw new Error('Inventory entries missing')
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
  return { chip, card, guide, codec, shell, focus, execute, request, drafts, released }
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

it('asks for a workbook when inventory mode has nothing staged', async () => {
  const app = mount()
  app.focus.set(sid, INVENTORY_TOOL_ID)
  await expect(app.chip.submit(await app.request())).resolves.toEqual({ kind: 'error', text: zh['error.selectAgain'] })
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

it('names the session from every chosen workbook before the check runs', async () => {
  const rename = vi.fn(async () => ({ ok: true }))
  vi.spyOn(worker, 'runInventory').mockResolvedValue(result)
  const app = mount(rename)
  const insert = () => app.shell.actions.captureInsertion()
  app.chip.stage([new File([], '甲.xlsx')], insert)
  app.chip.stage([new File([], '乙.xlsx')], insert)
  await expect(app.chip.submit(await app.request())).resolves.toEqual({ kind: 'success' })
  expect(rename).toHaveBeenCalledWith('库存核对 · 甲 等 2 份')
})

it('names the session when the check fails', async () => {
  const rename = vi.fn(async () => ({ ok: true }))
  vi.spyOn(worker, 'runInventory').mockRejectedValue(new InventoryWorkbookError('invalidQuantity', '进货表', 'E2'))
  const app = mount(rename)
  app.chip.stage([new File([], '无效.xlsx')], () => app.shell.actions.captureInsertion())
  await expect(app.chip.submit(await app.request())).resolves.toEqual({ kind: 'success' })
  expect(rename).toHaveBeenCalledWith('库存核对 · 无效')
})

it('continues the check when renaming the session fails', async () => {
  const rename = vi.fn(async () => { throw new Error('rename failed') })
  const run = vi.spyOn(worker, 'runInventory').mockResolvedValue(result)
  const app = mount(rename)
  app.chip.stage([new File([], '库存.xlsx')], () => app.shell.actions.captureInsertion())
  await expect(app.chip.submit(await app.request())).resolves.toEqual({ kind: 'success' })
  expect(rename).toHaveBeenCalledWith('库存核对 · 库存')
  expect(run).toHaveBeenCalledOnce()
})

it('does not rename a send that still has extra text', async () => {
  const rename = vi.fn(async () => ({ ok: true }))
  const app = mount(rename)
  app.chip.stage([new File(['a'], '甲.xlsx')], () => app.shell.actions.captureInsertion())
  const request = await app.request()
  await expect(app.chip.submit({ ...request, draftText: `${request.draftText}请再说明` })).resolves.toEqual({
    kind: 'error', text: zh['error.extraText'],
  })
  expect(rename).not.toHaveBeenCalled()
})

function filled(template: string, params: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/gu, (match, name: string) =>
    Object.hasOwn(params, name) ? params[name] ?? match : match)
}

function FocusedGuide({ app, t }: {
  app: ReturnType<typeof mount>
  t: ComponentProps<typeof InventoryGuide>['t']
}) {
  const useToolFocus = <S,>(select: (id: string | null) => S): S => select(app.focus.storeFor(sid).getSnapshot())
  const useInput = <S,>(select: (state: InputState) => S): S => select(app.shell.state.getSnapshot())
  return <InventoryGuide {...{
    ...standard,
    session: blankSession,
    input: app.shell.state.getSnapshot(),
    useInput,
    useToolFocus,
    t,
    ...app.guide,
    inputActions: app.shell.actions,
  } satisfies ComponentProps<typeof InventoryGuide>} />
}

it('builds session titles from one name, several names, and a blank stem', () => {
  const t = makeTranslate(zh)
  expect(inventorySessionTitle(['库存.xlsx'], t)).toBe('库存核对 · 库存')
  expect(inventorySessionTitle(['甲.xlsx', '乙.xlsx'], t)).toBe('库存核对 · 甲 等 2 份')
  expect(inventorySessionTitle(['甲\r\n.xlsx'], t)).toBe('库存核对 · 甲')
  expect(inventorySessionTitle(['.XLSX'], t)).toBe('库存核对 · 工作簿')
})

it('uses the single-workbook fallback when no file is chosen', () => {
  const t = makeTranslate(zh)
  expect(inventorySessionTitle([], t)).toBe(filled(zh['session.title'], { name: zh['workbook.fallback'] }))
})

it.each([
  ['ja', ja],
  ['es', es],
  ['fr', fr],
  ['de', de],
  ['ru', ru],
  ['pt', pt],
] as const)('builds the %s session title and grouped row limit from the dictionary', (lang, copy) => {
  const t = makeTranslate(copy)
  expect(inventorySessionTitle(['stock.xlsx'], t)).toBe(filled(copy['session.title'], { name: 'stock' }))
  expect(inventorySessionTitle(['stock.xlsx', 'other.xlsx'], t)).toBe(filled(copy['session.titleMany'], {
    name: 'stock', count: '2', rest: '1',
  }))
  expect(inventorySessionTitle(['.XLSX'], t)).toBe(filled(copy['session.title'], { name: copy['workbook.fallback'] }))
  const previousLang = document.documentElement.lang
  const holder = globalThis as Record<string, unknown>
  holder[INVENTORY_CONFIG_GLOBAL] = { maxFileBytes: 8 * 1024 * 1024, maxWorkbooks: 3, maxRowsPerSheet: 25_000 }
  document.documentElement.lang = lang
  try {
    const app = mount(undefined, copy)
    app.focus.set(sid, INVENTORY_TOOL_ID)
    render(<FocusedGuide app={app} t={t} />)
    expect(screen.getByText(filled(copy['guide.limits'], {
      fileSize: '8 MB',
      rows: new Intl.NumberFormat(lang).format(25_000),
      workbooks: '3',
    }).replace(/\s+/gu, ' '))).toBeTruthy()
  } finally {
    Reflect.deleteProperty(holder, INVENTORY_CONFIG_GLOBAL)
    document.documentElement.lang = previousLang
  }
})

it('uses the English page for the session title and the row limit', async () => {
  const holder = globalThis as Record<string, unknown>
  const previousLang = document.documentElement.lang
  holder[INVENTORY_CONFIG_GLOBAL] = { maxFileBytes: 8 * 1024 * 1024, maxWorkbooks: 3, maxRowsPerSheet: 25_000 }
  document.documentElement.lang = 'en'
  const rename = vi.fn(async () => ({ ok: true }))
  vi.spyOn(worker, 'runInventory').mockResolvedValue(result)
  const t = makeTranslate(en)
  try {
    expect(inventorySessionTitle(['stock.xlsx'], t)).toBe('Inventory reconciliation · stock')
    expect(inventorySessionTitle(['stock.xlsx', 'other.xlsx'], t)).toBe('Inventory reconciliation · stock +1')
    expect(inventorySessionTitle(['.XLSX'], t)).toBe('Inventory reconciliation · Workbook')
    const app = mount(rename, en)
    app.focus.set(sid, INVENTORY_TOOL_ID)
    render(<FocusedGuide app={app} t={t} />)
    expect(screen.getByText('Each file up to 8 MB, each sheet up to 25,000 rows, and up to 3 files at a time.')).toBeTruthy()
    const insert = () => app.shell.actions.captureInsertion()
    app.chip.stage([new File([], 'stock.xlsx')], insert)
    app.chip.stage([new File([], 'other.xlsx')], insert)
    await expect(app.chip.submit(await app.request())).resolves.toEqual({ kind: 'success' })
    expect(rename).toHaveBeenCalledWith('Inventory reconciliation · stock +1')
  } finally {
    Reflect.deleteProperty(holder, INVENTORY_CONFIG_GLOBAL)
    document.documentElement.lang = previousLang
  }
})

it('shows the guide instead of the file dialog and prints the configured limits', () => {
  const holder = globalThis as Record<string, unknown>
  const previousLang = document.documentElement.lang
  holder[INVENTORY_CONFIG_GLOBAL] = { maxFileBytes: 8 * 1024 * 1024, maxWorkbooks: 3, maxRowsPerSheet: 25_000 }
  document.documentElement.lang = ''
  const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined)
  try {
    const app = mount()
    function Harness() {
      const focused = useSyncExternalStore(
        callback => app.focus.storeFor(sid).subscribe(callback),
        () => app.focus.storeFor(sid).getSnapshot(),
      )
      const useToolFocus = <S,>(select: (id: string | null) => S): S => select(focused)
      const guideFocused = useSyncExternalStore(
        callback => app.guide.hooks.toolFocus.subscribe(callback),
        () => app.guide.hooks.toolFocus.getSnapshot(),
      )
      const useGuideFocus = <S,>(select: (id: string | null) => S): S => select(guideFocused)
      const useInput = <S,>(select: (state: InputState) => S): S => select(app.shell.state.getSnapshot())
      const shared = { useInput, useToolFocus, t: makeTranslate(zh) }
      const useToolRoster = <S,>(select: (tools: readonly ComposerTool[]) => S): S => select([])
      return <>
        <InventoryChip {...{
          ...standard,
          ...shared,
          useToolRoster,
          ...app.chip,
          registerActivation: () => () => {},
          pickAttachments: () => {},
          inputActions: app.shell.actions,
        } satisfies ComponentProps<typeof InventoryChip>} />
        <InventoryGuide {...{
          ...standard,
          session: blankSession,
          input: app.shell.state.getSnapshot(),
          ...shared,
          ...app.guide,
          useToolFocus: useGuideFocus,
          inputActions: app.shell.actions,
        } satisfies ComponentProps<typeof InventoryGuide>} />
      </>
    }
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: '库存核对' }))
    expect(click).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: '库存核对' })).toBeTruthy()
    expect(screen.getByText('单份不超过 8 MB，每张表不超过 2.5万行，一次最多 3 份')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '选择库存工作簿' }))
    expect(click).toHaveBeenCalledOnce()
  } finally {
    Reflect.deleteProperty(holder, INVENTORY_CONFIG_GLOBAL)
    document.documentElement.lang = previousLang
  }
})
