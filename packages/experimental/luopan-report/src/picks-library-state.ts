/** Product membership and result transitions for a recommendation card's test library. */
import type { PicksLibraryChange, PicksTestEntry } from './report-api.ts'

/**
 * Apply a repeatable change. Adding restores a removed product at the end of the active list.
 * @param entries - stored entries in library order.
 * @param action - mutation to apply.
 * @returns the next entries, or the original array if nothing changed.
 */
export function applyPicksLibraryChange(entries: PicksTestEntry[], action: PicksLibraryChange): PicksTestEntry[] {
  const entry = entries.find(item => item.productKey === action.productKey)
  if (action.kind === 'add') {
    if (entry?.active === true) return entries
    const updated: PicksTestEntry = entry === undefined
      ? { productKey: action.productKey, month: action.month, day: action.day, active: true, result: null }
      : { ...entry, active: true }
    return [...entries.filter(item => item !== entry), updated]
  }
  if (entry?.active !== true) return entries
  if (action.kind === 'remove') return entries.map(item => item === entry ? { ...entry, active: false } : item)
  return entry.result === action.result ? entries
    : entries.map(item => item === entry ? { ...entry, result: action.result } : item)
}
