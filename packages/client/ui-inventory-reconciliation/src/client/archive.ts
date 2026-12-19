/** Check the XLSX directory size before ExcelJS expands worksheet content. */
import { unzipSync } from 'fflate/browser'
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

/** Sheet names shared by workbook routing and reconciliation. */
export const INVENTORY_SHEETS = ['进货表', '出库表'] as const

/**
 * Inspect just the sheet directory locally before allowing an ordinary upload.
 * A partial inventory template stays local so the worker can report the missing sheet.
 * @param file - workbook picked, pasted or dropped in the composer.
 * @param maxBytes - compressed workbook limit.
 * @returns whether the workbook contains an inventory sheet.
 * @throws When the directory cannot be safely inspected.
 */
export async function isInventoryWorkbook(file: File, maxBytes: number): Promise<boolean> {
  if (file.size > maxBytes) throw new InventoryWorkbookError('tooLarge')
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: ({ name, originalSize }) => {
      if (name !== 'xl/workbook.xml') return false
      if (originalSize > 2 * 1024 * 1024) throw new InventoryWorkbookError('tooLarge')
      return true
    },
  })
  const manifest = entries['xl/workbook.xml']
  if (manifest === undefined) throw new InventoryWorkbookError('invalidWorkbook')
  const document = new DOMParser().parseFromString(new TextDecoder('utf-8', { fatal: true }).decode(manifest), 'application/xml')
  const sheets = document.getElementsByTagNameNS('*', 'sheet')
  if (document.documentElement.localName !== 'workbook' || sheets.length === 0) throw new InventoryWorkbookError('invalidWorkbook')
  return Array.from(sheets).some(sheet => INVENTORY_SHEETS.some(name => name === sheet.getAttribute('name')))
}
