/** One workbook per Worker, with a terminal response and transferred export bytes. */
import { checkArchiveSize } from './client/archive.ts'
import { InventoryWorkbookError, type InventoryWorkerRequest, type InventoryWorkerResponse } from './client/protocol.ts'
import { inventoryTemplateBytes, reconcileWorkbook } from './client/workbook.ts'

type WorkerInbound = InventoryWorkerRequest | { readonly kind: 'template' }

globalThis.onmessage = (event: MessageEvent<WorkerInbound>): void => {
  void respond(event.data)
}

async function respond(message: WorkerInbound): Promise<void> {
  if (isTemplateRequest(message)) {
    try {
      const bytes = await inventoryTemplateBytes()
      const copy = new ArrayBuffer(bytes.byteLength)
      new Uint8Array(copy).set(bytes)
      const response: InventoryWorkerResponse = { ok: true, template: copy }
      globalThis.postMessage(response, { transfer: [copy] })
    } catch (error: unknown) {
      void error
      const response: InventoryWorkerResponse = { ok: false, code: 'unavailable' }
      globalThis.postMessage(response)
    }
    return
  }
  const { bytes, limits } = message
  try {
    checkArchiveSize(bytes, limits.maxExpandedBytes)
    const result = await reconcileWorkbook(bytes, limits)
    const response: InventoryWorkerResponse = { ok: true, result }
    globalThis.postMessage(response, { transfer: [result.bytes] })
  } catch (error) {
    const response: InventoryWorkerResponse = error instanceof InventoryWorkbookError
      ? { ok: false, code: error.code, sheet: error.sheet, cell: error.cell }
      : { ok: false, code: 'invalidWorkbook' }
    globalThis.postMessage(response)
  }
}

function isTemplateRequest(message: WorkerInbound): message is { readonly kind: 'template' } {
  return 'kind' in message && message.kind === 'template'
}
