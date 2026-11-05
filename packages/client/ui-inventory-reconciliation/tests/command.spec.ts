/** Command arguments for one successful or failed workbook. */
import { expect, it } from 'vitest'
import { formatInventoryCommand, readInventoryCommand } from '../src/command.ts'
import type { InventoryErrorCode } from '../src/types.ts'

const codes: readonly InventoryErrorCode[] = [
  'invalidWorkbook', 'missingSheet', 'invalidHeader', 'missingBarcode', 'invalidBarcode', 'invalidQuantity',
  'conflictingStyle', 'unsupportedWorkbook', 'tooLarge', 'overflow', 'timeout', 'invalidExtension', 'unavailable',
]

it('keeps the success tuple and reads a per-file failure', () => {
  const success = { filename: '库存.xlsx', summary: { debtCount: 5, debtQuantity: 98, shortageQuantity: 0 } }
  expect(readInventoryCommand(formatInventoryCommand(success))).toEqual(success)
  const located = {
    filename: '坏表.xlsx', failure: { code: 'invalidQuantity' as const, sheet: '进货表', cell: 'E2' },
  }
  expect(readInventoryCommand(formatInventoryCommand(located))).toEqual(located)
  const sheetOnly = { filename: '坏表.xlsx', failure: { code: 'missingSheet' as const, sheet: '进货表' } }
  expect(readInventoryCommand(formatInventoryCommand(sheetOnly))).toEqual(sheetOnly)
  const unlocated = { filename: '坏表.xlsx', failure: { code: 'unavailable' as const } }
  expect(readInventoryCommand(formatInventoryCommand(unlocated))).toEqual(unlocated)
  for (const code of codes) {
    expect(readInventoryCommand(JSON.stringify(['坏表.xlsx', code, null, null]))).toEqual({
      filename: '坏表.xlsx', failure: { code },
    })
  }
})

it('rejects malformed command arguments', () => {
  const rejected = [
    null,
    'x'.repeat(4097),
    '{',
    '{}',
    JSON.stringify(['库存.xlsx']),
    JSON.stringify([1, 0, 0, 0]),
    JSON.stringify(['notes.txt', 0, 0, 0]),
    JSON.stringify(['a\nb.xlsx', 0, 0, 0]),
    JSON.stringify(['库存.xlsx', 'nope', null, null]),
    JSON.stringify(['库存.xlsx', 1.5, 0, 0]),
    JSON.stringify(['库存.xlsx', -1, 0, 0]),
    JSON.stringify(['库存.xlsx', 1, 'x', 0]),
    JSON.stringify(['库存.xlsx', 1, 0, -1]),
    JSON.stringify(['坏表.xlsx', 'not-a-code', null, null]),
    JSON.stringify(['坏表.xlsx', 'invalidQuantity', null, 'E2']),
    JSON.stringify(['坏表.xlsx', 'invalidQuantity', '', null]),
    JSON.stringify(['坏表.xlsx', 'invalidQuantity', '进货表', '']),
    JSON.stringify(['坏表.xlsx', 'invalidQuantity', 1, null]),
  ]
  for (const args of rejected) expect(readInventoryCommand(args)).toBeUndefined()
})
