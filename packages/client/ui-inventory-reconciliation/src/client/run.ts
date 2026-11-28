/** File admission and ownership of one cancellable workbook Worker. */
import { INVENTORY_TEMPLATE_FILENAME } from './constants.ts'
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
      if (message.ok && 'result' in message) resolve(message.result)
      else if (message.ok) reject(new InventoryWorkbookError('unavailable'))
      else reject(new InventoryWorkbookError(message.code, message.sheet, message.cell))
    }
    try {
      worker.postMessage(request, [request.bytes])
    } catch {
      fail()
    }
  })
}

/**
 * Download the upload template from the package Worker.
 *
 * This module must not import `workbook.ts`. That module shares `protocol.ts`
 * with the client plugin, and the bundle then requires the spreadsheet chunk
 * while the plugin factory runs, so the composer entry never registers.
 *
 * @param timeoutMs - Worker limit from the plugin configuration.
 * @returns Resolves after the browser starts the download, or when the Worker cannot start.
 */
export async function downloadInventoryTemplate(timeoutMs: number): Promise<void> {
  if (typeof document === 'undefined') return
  let workerSource: string
  try {
    workerSource = (await import('./worker-script.ts')).default
  } catch (error: unknown) {
    void error
    return
  }
  const url = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }))
  try {
    saveTemplate(await requestTemplate(url, timeoutMs))
  } catch (error: unknown) {
    void error
  } finally {
    URL.revokeObjectURL(url)
  }
}

function requestTemplate(url: string, timeoutMs: number): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    let worker: Worker
    try {
      worker = new Worker(url, { name: 'dsh-inventory-reconciliation' })
    } catch (error: unknown) {
      void error
      reject(new InventoryWorkbookError('unavailable'))
      return
    }
    const finish = (): void => {
      clearTimeout(timer)
      worker.onmessage = null
      worker.onerror = null
      worker.onmessageerror = null
      worker.terminate()
    }
    const fail = (): void => { finish(); reject(new InventoryWorkbookError('unavailable')) }
    const timer = setTimeout(fail, timeoutMs)
    worker.onerror = fail
    worker.onmessageerror = fail
    worker.onmessage = (event: MessageEvent<InventoryWorkerResponse>) => {
      finish()
      const message = event.data
      if (message.ok && 'template' in message) resolve(message.template)
      else reject(new InventoryWorkbookError('unavailable'))
    }
    try {
      worker.postMessage({ kind: 'template' })
    } catch (error: unknown) {
      void error
      fail()
    }
  })
}

function saveTemplate(bytes: ArrayBuffer): void {
  const url = URL.createObjectURL(new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }))
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = INVENTORY_TEMPLATE_FILENAME
    link.click()
  } finally {
    URL.revokeObjectURL(url)
  }
}
