/** Input budgets and terminal ownership of the browser Worker. */
import { zipSync } from 'fflate'
import { afterEach, expect, it, vi } from 'vitest'
import { checkArchiveSize } from '../src/client/archive.ts'
import type { InventoryLimits, InventoryWorkerRequest, InventoryWorkerResponse } from '../src/client/protocol.ts'
import { runInventory } from '../src/client/run.ts'

vi.mock('../src/client/worker-script.ts', () => ({ default: 'test-worker' }))

const limits: InventoryLimits = {
  maxFileBytes: 8, maxExpandedBytes: 16, maxRowsPerSheet: 5, timeoutMs: 10_000, maxWorkbooks: 10,
}
const file = new File(['sample'], 'sample.xlsx')

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function workerHarness() {
  const worker = {
    onmessage: null as ((event: MessageEvent<InventoryWorkerResponse>) => void) | null,
    onerror: null as (() => void) | null,
    onmessageerror: null as (() => void) | null,
    terminate: vi.fn(),
    postMessage: vi.fn<(request: InventoryWorkerRequest, transfers: Transferable[]) => void>(),
  }
  const posted = Promise.withResolvers<undefined>()
  worker.postMessage.mockImplementation(() => { posted.resolve(undefined) })
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:inventory-worker')
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
  const start = vi.fn(function () { return worker })
  vi.stubGlobal('Worker', start)
  return { worker, posted: posted.promise, create, revoke, start }
}

it('rejects oversized archives using the combined expanded size', () => {
  const bytes = new Uint8Array(zipSync({ a: new Uint8Array(4), b: new Uint8Array(5) })).buffer
  expect(() => { checkArchiveSize(bytes, 9) }).not.toThrow()
  expect(() => { checkArchiveSize(bytes, 8) }).toThrow(expect.objectContaining({ code: 'tooLarge' }))
  expect(() => { checkArchiveSize(new ArrayBuffer(0), 8) }).toThrow()
})

it('rejects unsupported files and already-cancelled work before creating a Worker', async () => {
  const { create } = workerHarness()
  const { signal } = new AbortController()
  await expect(runInventory(new File([], 'sample.xls'), limits, signal)).rejects.toMatchObject({ code: 'invalidExtension' })
  await expect(runInventory(new File(['123456789'], 'large.xlsx'), limits, signal)).rejects.toMatchObject({ code: 'tooLarge' })
  await expect(runInventory(file, limits, AbortSignal.abort('closed'))).rejects.toBe('closed')
  expect(create).not.toHaveBeenCalled()
})

it('transfers the input once and releases the Worker on successful output', async () => {
  const { worker, posted, revoke } = workerHarness()
  const result = { bytes: new ArrayBuffer(4), summary: { debtCount: 1, debtQuantity: 2, shortageQuantity: 0 } }
  const pending = runInventory(file, limits, new AbortController().signal)
  await posted
  const call = worker.postMessage.mock.calls[0]
  expect(call?.[0].bytes.byteLength).toBe(file.size)
  expect(call?.[1]).toEqual([call?.[0].bytes])
  worker.onmessage?.(new MessageEvent('message', { data: { ok: true, result } }))
  await expect(pending).resolves.toBe(result)
  expect(worker.terminate).toHaveBeenCalledOnce()
  expect(revoke).toHaveBeenCalledWith('blob:inventory-worker')
})

it.each(['diagnostic', 'abort', 'timeout', 'runtime', 'decode'] as const)(
  'releases the Worker on %s',
  async (outcome) => {
    vi.useFakeTimers()
    const { worker, posted, revoke } = workerHarness()
    const controller = new AbortController()
    const pending = runInventory(file, limits, controller.signal)
    const diagnostic = { ok: false, code: 'invalidQuantity', sheet: '出库表', cell: 'E2' } as const
    let expected: Record<string, unknown>
    if (outcome === 'diagnostic') expected = { code: diagnostic.code, sheet: diagnostic.sheet, cell: diagnostic.cell }
    else if (outcome === 'abort') expected = { name: 'AbortError' }
    else if (outcome === 'timeout') expected = { code: 'timeout' }
    else expected = { code: 'unavailable' }
    const rejection = expect(pending).rejects.toMatchObject(expected)
    await posted
    switch (outcome) {
      case 'diagnostic':
        worker.onmessage?.(new MessageEvent('message', { data: diagnostic }))
        break
      case 'abort': controller.abort(); break
      case 'timeout': vi.advanceTimersByTime(limits.timeoutMs); break
      case 'runtime': worker.onerror?.(); break
      case 'decode': worker.onmessageerror?.(); break
    }
    await rejection
    expect(worker.terminate).toHaveBeenCalledOnce()
    expect(revoke).toHaveBeenCalledOnce()
  },
)

it('releases the blob URL if startup or posting fails', async () => {
  const { worker, start, revoke } = workerHarness()
  const signal = new AbortController().signal
  start.mockImplementationOnce(() => { throw new Error('worker unavailable') })
  await expect(runInventory(file, limits, signal)).rejects.toMatchObject({ code: 'unavailable' })
  worker.postMessage.mockImplementationOnce(() => { throw new Error('transfer failed') })
  await expect(runInventory(file, limits, signal)).rejects.toMatchObject({ code: 'unavailable' })
  expect(worker.terminate).toHaveBeenCalledOnce()
  expect(revoke).toHaveBeenCalledTimes(2)
})

it('reports file-read failures and checks cancellation before starting a Worker', async () => {
  const { start } = workerHarness()
  const controller = new AbortController()
  const nextFile = new File([], 'next.xlsx')
  const read = vi.spyOn(nextFile, 'arrayBuffer')
  read.mockRejectedValueOnce(new Error('file unavailable'))
  await expect(runInventory(nextFile, limits, controller.signal)).rejects.toMatchObject({ code: 'unavailable' })
  read.mockImplementationOnce(async () => {
    controller.abort('closed during failed read')
    throw new Error('file unavailable')
  })
  await expect(runInventory(nextFile, limits, controller.signal)).rejects.toBe('closed during failed read')
  const replacement = new AbortController()
  read.mockImplementationOnce(async () => {
    replacement.abort('closed during successful read')
    return new ArrayBuffer(0)
  })
  await expect(runInventory(nextFile, limits, replacement.signal)).rejects.toBe('closed during successful read')
  expect(start).not.toHaveBeenCalled()
})
