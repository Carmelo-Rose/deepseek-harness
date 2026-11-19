/** File admission and ownership of one cancellable workbook Worker. */
import type { InventoryLimits, InventoryRunResult, InventoryWorkerRequest, InventoryWorkerResponse } from './protocol.ts'
import { InventoryWorkbookError } from './protocol.ts'

/**
 * Produce the inventory workbook without sending file bytes to the Host.
 * @param file - Workbook selected by the user.
 * @param limits - Deployment budgets for input and Worker runtime.
 * @param signal - Panel run lifetime.
 * @returns The download bytes and unique-debt summary.
 * @throws An inventory error for input or Worker failures. Cancellation rejects without a result.
 */
export async function runInventory(file: File, limits: InventoryLimits, signal: AbortSignal): Promise<InventoryRunResult> {
  signal.throwIfAborted()
  if (!/\.xlsx$/i.test(file.name)) throw new InventoryWorkbookError('invalidExtension')
  if (file.size > limits.maxFileBytes) throw new InventoryWorkbookError('tooLarge')

  let bytes: ArrayBuffer
  let workerSource: string
  try {
    const [source, input] = await Promise.all([import('./worker-script.ts'), file.arrayBuffer()])
    workerSource = source.default
    bytes = input
  } catch {
    signal.throwIfAborted()
    throw new InventoryWorkbookError('unavailable')
  }
  signal.throwIfAborted()

  const url = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }))
  try {
    return await invokeWorker(url, { bytes, limits }, signal)
  } finally {
    URL.revokeObjectURL(url)
  }
}

function invokeWorker(url: string, request: InventoryWorkerRequest, signal: AbortSignal): Promise<InventoryRunResult> {
  return new Promise((resolve, reject) => {
    let worker: Worker
    try {
      worker = new Worker(url, { name: 'dsh-inventory-reconciliation' })
    } catch {
      reject(new InventoryWorkbookError('unavailable'))
      return
    }
    const finish = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      worker.onmessage = null
      worker.onerror = null
      worker.onmessageerror = null
      worker.terminate()
    }
    const abort = (): void => { finish(); reject(new DOMException('Inventory calculation cancelled', 'AbortError')) }
    const fail = (): void => { finish(); reject(new InventoryWorkbookError('unavailable')) }
    const timer = setTimeout(() => {
      finish()
      reject(new InventoryWorkbookError('timeout'))
    }, request.limits.timeoutMs)
    signal.addEventListener('abort', abort, { once: true })
    worker.onerror = fail
    worker.onmessageerror = fail
    worker.onmessage = (event: MessageEvent<InventoryWorkerResponse>) => {
      finish()
      const message = event.data
      if (message.ok) resolve(message.result)
      else reject(new InventoryWorkbookError(message.code, message.sheet, message.cell))
    }
    try {
      worker.postMessage(request, [request.bytes])
    } catch {
      fail()
    }
  })
}
