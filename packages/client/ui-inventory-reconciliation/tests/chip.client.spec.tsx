// @vitest-environment jsdom
/** Workbook selection, calculation lifetime, and downloads through the composer chip. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { makeTranslate, SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { resolveSlotLabel } from '@deepseek-ai/dsh-client-ui-slots'
import { INVENTORY_CONFIG_GLOBAL } from '../src/config.ts'
import { InventoryChip, type InventoryChipInjected } from '../src/client/Chip.tsx'
import { apply, inject } from '../src/client/index.ts'
import { zh } from '../src/client/locales.ts'
import { InventoryWorkbookError, type InventoryRunResult } from '../src/client/protocol.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const t = makeTranslate(zh)

function result(debtCount: number, debtQuantity: number, shortageQuantity: number): InventoryRunResult {
  return { bytes: new ArrayBuffer(1), summary: { debtCount, debtQuantity, shortageQuantity } }
}

function mount(run: InventoryChipInjected['run']) {
  let activate: (() => void) | undefined
  const view = render(<InventoryChip run={run} t={t} registerActivation={(callback) => {
    activate = callback
    return () => { activate = undefined }
  }} />)
  return { ...view, openFromMore: () => { act(() => { activate?.() }) } }
}

function choose(...files: File[]): void {
  const input = screen.getByLabelText(t('select'), { selector: 'input[type=file]' })
  fireEvent.change(input, { target: { files } })
}

function click(key: 'title' | 'calculate' | 'download' | 'close'): void {
  fireEvent.click(screen.getByRole('button', { name: t(key) }))
}

it('keeps the replacement result when an aborted calculation settles later', async () => {
  const original = Promise.withResolvers<InventoryRunResult>()
  const run = vi.fn<InventoryChipInjected['run']>()
    .mockReturnValueOnce(original.promise)
    .mockResolvedValueOnce(result(5, 98, 2))
  mount(run).openFromMore()
  const first = new File(['old'], '旧.xlsx')
  choose(first)
  click('calculate')
  expect(screen.getByRole('status').textContent).toContain(t('running'))

  const second = new File(['new'], '盘点.xlsx')
  choose(second)
  expect(run.mock.calls[0]?.[1].aborted).toBe(true)
  click('calculate')
  await screen.findByText('往来 5 笔，共 98 件')
  expect(screen.getByText('待核差额 2 件')).toBeTruthy()

  await act(async () => { original.resolve(result(1, 1, 0)); await original.promise })
  expect(screen.queryByText('往来 1 笔，共 1 件')).toBeNull()
  expect(run.mock.calls[1]?.[0]).toBe(second)
})

it('retains the result after a download fails and starts a retry with the same bytes', async () => {
  const run = vi.fn<InventoryChipInjected['run']>().mockResolvedValue(result(0, 0, 0))
  mount(run).openFromMore()
  choose(new File([], '盘点.XLSX'))
  click('calculate')
  await screen.findByText('待核差额 0 件')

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
  click('download')
  expect(screen.getByRole('alert').textContent).toBe(t('error.download'))
  expect(screen.getByText('待核差额 0 件')).toBeTruthy()
  click('download')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(downloads).toEqual(['盘点-库存核对.xlsx'])
  expect(createObjectURL).toHaveBeenCalledTimes(2)
  expect(run).toHaveBeenCalledOnce()
  await vi.waitFor(() => { expect(revokeObjectURL).toHaveBeenCalledWith('blob:inventory') })
})

it('reports a cell error in place and aborts work on close or unmount', async () => {
  const running = Promise.withResolvers<InventoryRunResult>()
  const run = vi.fn<InventoryChipInjected['run']>()
    .mockRejectedValueOnce(new InventoryWorkbookError('invalidQuantity', '进货表', 'E2'))
    .mockReturnValue(running.promise)
  const view = mount(run)
  click('title')
  choose(new File([], '坏数据.xlsx'))
  click('calculate')
  expect((await screen.findByRole('alert')).textContent).toBe('「进货表」E2：数量须为空白或非负整数，请核对这一格')
  expect(screen.getByText('坏数据.xlsx')).toBeTruthy()
  click('calculate')
  click('close')
  expect(run.mock.calls[1]?.[1].aborted).toBe(true)
  expect(screen.queryByRole('dialog')).toBeNull()

  view.openFromMore()
  expect(screen.queryByText('坏数据.xlsx')).toBeNull()
  choose(new File([], '新.xlsx'))
  click('calculate')
  view.unmount()
  expect(run.mock.calls[2]?.[1].aborted).toBe(true)
  await act(async () => {
    running.reject(new Error('aborted'))
    await expect(running.promise).rejects.toThrow('aborted')
  })
})

it('opens the local file picker and keeps the selection when the picker is cancelled', () => {
  const run = vi.fn<InventoryChipInjected['run']>()
  mount(run).openFromMore()
  const input = screen.getByLabelText(t('select'), { selector: 'input[type=file]' })
  const openPicker = vi.spyOn(input, 'click')
  fireEvent.click(screen.getByRole('button', { name: t('select') }))
  expect(openPicker).toHaveBeenCalledOnce()
  choose(new File([], '盘点.xlsx'))
  choose()
  expect(screen.getByText('盘点.xlsx')).toBeTruthy()
  expect(run).not.toHaveBeenCalled()
})

it('accepts only one calculation when a second click arrives during its start', async () => {
  const run = vi.fn<InventoryChipInjected['run']>()
    .mockImplementationOnce(() => {
      click('calculate')
      return Promise.resolve(result(0, 0, 0))
    })
  mount(run).openFromMore()
  choose(new File([], '盘点.xlsx'))
  click('calculate')
  await screen.findByText('待核差额 0 件')
  expect(run).toHaveBeenCalledOnce()
})

it.each([
  [new Error('load failed'), zh['error.unavailable']],
  [new InventoryWorkbookError('invalidExtension'), zh['error.invalidExtension']],
  [new InventoryWorkbookError('missingSheet', '出库表'), '「出库表」：缺少工作表，请补齐后重试'],
] as const)('describes workbook failures without exposing raw errors (%s)', async (reason, expected) => {
  const run = vi.fn<InventoryChipInjected['run']>().mockRejectedValue(reason)
  mount(run).openFromMore()
  choose(new File([], '盘点.xlsx'))
  click('calculate')
  expect((await screen.findByRole('alert')).textContent).toBe(expected)
})

it.each([false, true])('registers and disposes the localized entry with custom limits %s', async (custom) => {
  if (custom) vi.stubGlobal(INVENTORY_CONFIG_GLOBAL, { maxFileBytes: 1 })
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const locale = new LocaleRuntime(runtime.ctx)
  locale.setLocale('zh')
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  await runtime.declare({ 'conversation.input.left': { kind: 'list', scope: 'session' } })
  const plugin = await runtime.mount({ inject, apply })
  const [entry] = runtime.slots.entries('conversation.input.left')
  expect(entry?.options.id).toBe('inventory-reconciliation')
  expect(resolveSlotLabel(entry?.options.label)).toBe(zh.title)
  const seats = entry?.inject?.() as InventoryChipInjected | undefined
  const input = new File(['xx'], custom ? '盘点.xlsx' : '盘点.xls')
  await expect(seats?.run(input, new AbortController().signal)).rejects.toMatchObject({
    code: custom ? 'tooLarge' : 'invalidExtension',
  })
  await plugin.dispose()
  expect(runtime.slots.entries('conversation.input.left')).toEqual([])
})
