/**
 * Session title for one inventory send, including a send that fails the check.
 * The sentence comes from the dictionary active at this call (`session.title`,
 * `session.titleMany`, and `workbook.fallback`). Renaming later does not follow
 * a page-language change.
 */
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'

type Copy = TranslateNS<'inventoryReconciliation'>

/**
 * Build the session title from the chosen workbook names.
 * @param names - file names in send order. The `.xlsx` suffix is removed.
 * @param t - inventory dictionary at the moment the check starts.
 * @returns the title passed to `session.rename` before calculation starts.
 */
export function inventorySessionTitle(names: readonly string[], t: Copy): string {
  const count = names.length
  const rest = count > 0 ? count - 1 : 0
  const params = { name: workbookStem(names[0] ?? '', t), count, rest }
  return count <= 1 ? t('session.title', params) : t('session.titleMany', params)
}

/**
 * @param name - one workbook file name.
 * @param t - inventory dictionary at the moment the check starts.
 * @returns the file stem, or `workbook.fallback` when the stem is empty.
 */
function workbookStem(name: string, t: Copy): string {
  const stem = name.replace(/[\r\n]/gu, '').replace(/\.xlsx$/iu, '')
  return stem === '' ? t('workbook.fallback') : stem
}
