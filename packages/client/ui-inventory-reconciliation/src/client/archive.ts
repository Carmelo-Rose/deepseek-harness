/** Check the XLSX directory size before ExcelJS expands worksheet content. */
import { unzipSync } from 'fflate'
import { InventoryWorkbookError } from './protocol.ts'

/**
 * Sum the expanded sizes declared by the ZIP directory without inflating entries.
 * @param bytes - Compressed workbook.
 * @param maxExpandedBytes - Maximum combined expanded size.
 * @throws InventoryWorkbookError on an oversized workbook, or a ZIP parser error on a malformed directory.
 */
export function checkArchiveSize(bytes: ArrayBuffer, maxExpandedBytes: number): void {
  let expandedBytes = 0
  unzipSync(new Uint8Array(bytes), {
    filter: ({ originalSize }) => {
      expandedBytes += originalSize
      if (expandedBytes > maxExpandedBytes) throw new InventoryWorkbookError('tooLarge')
      return false
    },
  })
}
