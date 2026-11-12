/** One workbook per Worker, with a terminal response and transferred export bytes. */
import { checkArchiveSize } from './client/archive.ts'
import { InventoryWorkbookError, type InventoryWorkerRequest, type InventoryWorkerResponse } from './client/protocol.ts'
import { reconcileWorkbook } from './client/workbook.ts'

globalThis.onmessage = (event: MessageEvent<InventoryWorkerRequest>): void => {
  void respond(event.data)
}

async function respond({ bytes, limits }: InventoryWorkerRequest): Promise<void> {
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
