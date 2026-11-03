// @vitest-environment jsdom
/** Local workbook intake and task lifetimes through the registered conversation entries. */
import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots'
import { INVENTORY_CONFIG_GLOBAL } from '../src/config.ts'
import type { RunInventory } from '../src/client/activity.ts'
import { apply, inject } from '../src/client/index.ts'
import { zh } from '../src/client/locales.ts'
import { InventoryWorkbookError, type InventoryRunResult } from '../src/client/protocol.ts'
import * as worker from '../src/client/run.ts'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function result(debtCount: number, debtQuantity: number, shortageQuantity: number): InventoryRunResult {
  return { bytes: new ArrayBuffer(1), summary: { debtCount, debtQuantity, shortageQuantity } }
}

async function mount(run?: RunInventory) {
  if (run !== undefined) vi.spyOn(worker, 'runInventory').mockImplementation((file, _limits, signal) => run(file, signal))
  const savedScroll = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
  const scrollIntoView = vi.fn()
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView })
  onTestFinished(() => {
    if (savedScroll === undefined) Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    else Object.defineProperty(Element.prototype, 'scrollIntoView', savedScroll)
  })
  const runtime = await SlotTestRuntime.create()
  const releaseSessions: Array<() => void> = []
  onTestFinished(async () => {
    await runtime.dispose()
    for (const release of releaseSessions) release()
  })
  const locale = new LocaleRuntime(runtime.ctx)
  locale.setLocale('zh')
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  await runtime.declare({
    'conversation.input.left': { kind: 'list', scope: 'session' },
    'conversation.localActivity': { kind: 'list', scope: 'session' },
  })
  const plugin = await runtime.mount({ inject, apply })
  const addSession = async (name: string) => {
    const session = runtime.sessions.retain(await runtime.sessions.add({ id: name }))
    releaseSessions.push(() => { session.release() })
    await session.ready
    return session
  }
  const session = await addSession('inventory-session')
  let activate: (() => void) | undefined
  runtime.renderSlot('conversation.input.left', {
    registerActivation: (callback) => { activate = callback; return () => { activate = undefined } },
    pickAttachments: () => { throw new Error('Inventory workbook entered the composer attachment picker') },
  }, { session })
  const activity = runtime.renderSlot('conversation.localActivity', {}, { session })
  return { runtime, plugin, addSession, session, activity, scrollIntoView, openFromMore: () => { act(() => { activate?.() }) } }
}

function choose(label: string, ...files: File[]): void {
  const input = screen.getByLabelText(label, { selector: 'input[type=file]' })
  fireEvent.change(input, { target: { files } })
}

function click(label: string): void {
  fireEvent.click(screen.getByRole('button', { name: label }))
}

it('uses the same dedicated picker for Chip and More and settles the same card', async () => {
  const pending = Promise.withResolvers<InventoryRunResult>()
  const run = vi.fn<RunInventory>().mockReturnValue(pending.promise)
  const app = await mount(run)
  const input = screen.getByLabelText(zh.select, { selector: 'input[type=file]' })
  const openPicker = vi.spyOn(input, 'click')
  click(zh.title)
  app.openFromMore()
  expect(openPicker).toHaveBeenCalledTimes(2)
  choose(zh.select)
  expect(screen.queryByRole('region', { name: zh.title })).toBeNull()

  const workbook = new File(['xlsx'], '盘点.xlsx')
  choose(zh.select, workbook)
  expect(run.mock.calls[0]?.[0]).toBe(workbook)
  const card = screen.getByRole('region', { name: zh.title })
  expect(screen.getByRole('status').textContent).toContain(zh.running)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(app.scrollIntoView).toHaveBeenCalledOnce()

  await act(async () => { pending.resolve(result(5, 98, 0)); await pending.promise })
  expect(screen.getByRole('region', { name: zh.title })).toBe(card)
  expect(screen.getByRole('status').textContent).toBe('核对完成，共 5 笔、98 件，无待核差额。')
  expect(screen.getByText('盘点-库存核对.xlsx')).toBeTruthy()
  expect(screen.getByText(zh.keepResult)).toBeTruthy()
  expect(app.scrollIntoView).toHaveBeenCalledOnce()
})

it('keeps results scoped to the selected session and ignores a replaced task', async () => {
  const first = Promise.withResolvers<InventoryRunResult>()
  const run = vi.fn<RunInventory>().mockReturnValueOnce(first.promise).mockResolvedValueOnce(result(5, 98, 2))
  const app = await mount(run)
  const other = await app.addSession('another-session')
  choose(zh.select, new File([], '旧.xlsx'))
  choose(zh.select, new File([], '新.xlsx'))
  expect(run.mock.calls[0]?.[1].aborted).toBe(true)
  await screen.findByText('核对完成，共 5 笔、98 件，待核差额 2 件。')
  await act(async () => { first.resolve(result(1, 1, 0)); await first.promise })
  expect(screen.queryByText('旧.xlsx')).toBeNull()

  const revealCount = app.scrollIntoView.mock.calls.length
  app.activity.update({}, { session: other })
  expect(screen.queryByRole('region', { name: zh.title })).toBeNull()
  app.activity.update({}, { session: app.session })
  expect(screen.getByText('新.xlsx')).toBeTruthy()
  expect(app.scrollIntoView).toHaveBeenCalledTimes(revealCount)
})

it('retries a failed download without recomputing or suppressing a discrepancy', async () => {
  const run = vi.fn<RunInventory>().mockResolvedValue(result(5, 98, 2))
  await mount(run)
  choose(zh.select, new File([], '盘点.XLSX'))
  await screen.findByText('核对完成，共 5 笔、98 件，待核差额 2 件。')
  const createObjectURL = vi.fn(() => 'blob:inventory').mockImplementationOnce(() => { throw new Error('download blocked') })
  const revokeObjectURL = vi.fn()
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL = createObjectURL
    static override revokeObjectURL = revokeObjectURL
  })
  const downloads: string[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download)
  })
  click(zh.download)
  expect(screen.getByRole('alert').textContent).toBe(zh['error.download'])
  click(zh.download)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(downloads).toEqual(['盘点-库存核对.xlsx'])
  expect(run).toHaveBeenCalledOnce()
  await vi.waitFor(() => { expect(revokeObjectURL).toHaveBeenCalledWith('blob:inventory') })
  click(zh.dismiss)
  expect(screen.queryByRole('region', { name: zh.title })).toBeNull()
})

it('locates workbook errors and accepts a corrected selection from the same card', async () => {
  const run = vi.fn<RunInventory>()
    .mockRejectedValueOnce(new InventoryWorkbookError('invalidQuantity', '进货表', 'E2'))
    .mockResolvedValueOnce(result(0, 0, 0))
  await mount(run)
  choose(zh.select, new File([], '坏数据.xlsx'))
  expect((await screen.findByRole('alert')).textContent).toBe('「进货表」E2：数量须为空白或非负整数，请核对这一格')
  expect(screen.queryByRole('button', { name: zh.retry })).toBeNull()
  const picker = screen.getByLabelText(zh.replace, { selector: 'input[type=file]' })
  const openPicker = vi.spyOn(picker, 'click')
  click(zh.replace)
  expect(openPicker).toHaveBeenCalledOnce()
  choose(zh.replace, new File([], '修正.xlsx'))
  await screen.findByText('核对完成，共 0 笔、0 件，无待核差额。')
  expect(screen.queryByText('坏数据.xlsx')).toBeNull()
})

it('retries transient errors and cancels pending calculations on dismissal or plugin unload', async () => {
  const cancelled = Promise.withResolvers<InventoryRunResult>()
  const unloaded = Promise.withResolvers<InventoryRunResult>()
  const run = vi.fn<RunInventory>()
    .mockRejectedValueOnce(new Error('private failure details'))
    .mockReturnValueOnce(cancelled.promise)
    .mockReturnValueOnce(unloaded.promise)
  const app = await mount(run)
  const file = new File([], '盘点.xlsx')
  choose(zh.select, file)
  expect((await screen.findByRole('alert')).textContent).toBe(zh['error.unavailable'])
  click(zh.retry)
  expect(run.mock.calls[1]?.[0]).toBe(file)
  click(zh.cancel)
  expect(run.mock.calls[1]?.[1].aborted).toBe(true)
  expect(screen.getByRole('status').textContent).toBe(zh.cancelled)
  await act(async () => {
    cancelled.reject(new Error('aborted'))
    await expect(cancelled.promise).rejects.toThrow('aborted')
  })
  expect(screen.queryByRole('alert')).toBeNull()
  click(zh.dismiss)
  choose(zh.select, file)
  await app.plugin.dispose()
  expect(run.mock.calls[2]?.[1].aborted).toBe(true)
  expect(app.runtime.slots.entries('conversation.localActivity')).toEqual([])
  expect(app.runtime.slots.entries('conversation.input.left')).toEqual([])
  unloaded.resolve(result(0, 0, 0))
})

it.each([false, true])('checks file admission from the localized chip with custom limits %s', async (custom) => {
  if (custom) vi.stubGlobal(INVENTORY_CONFIG_GLOBAL, { maxFileBytes: 1 })
  const app = await mount()
  const [entry] = app.runtime.slots.entries('conversation.input.left')
  expect(entry?.options.id).toBe('inventory-reconciliation')
  expect(resolveSlotLabel(entry?.options.label)).toBe(zh.title)
  choose(zh.select, new File(['xx'], custom ? '盘点.xlsx' : '盘点.xls'))
  expect((await screen.findByRole('alert')).textContent).toBe(custom ? zh['error.tooLarge'] : zh['error.invalidExtension'])
})
