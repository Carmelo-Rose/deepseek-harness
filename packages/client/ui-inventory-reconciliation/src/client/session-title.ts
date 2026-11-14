/**
 * Session title for an inventory run, including a run that fails the check.
 * One workbook: `库存核对 · {name}`. Several: `库存核对 · {first} 等 {N} 份`.
 */

/**
 * Build the session title from the chosen workbook names.
 * @param names - file names in the order they were sent. The `.xlsx` suffix is removed.
 * @returns the title to pin before the calculation starts.
 */
export function inventorySessionTitle(names: readonly string[]): string {
  const first = workbookStem(names[0] ?? '')
  if (names.length <= 1) return `库存核对 · ${first}`
  return `库存核对 · ${first} 等 ${String(names.length)} 份`
}

/** @param name - one workbook file name. */
function workbookStem(name: string): string {
  const stem = name.replace(/[\r\n]/gu, '').replace(/\.xlsx$/iu, '')
  return stem === '' ? '工作簿' : stem
}
