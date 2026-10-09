/**
 * Browser-safe parameter normalization and conservative text layout shared by the form and renderer.
 * @module @deepseek-ai/dsh-product-pipeline/parameters
 */
import type { ProductParameterLayout, ProductParameters } from './types.ts'

/** Parameter row order used by the form and image. */
export const PRODUCT_PARAMETER_FIELDS = ['code', 'brand', 'name', 'material', 'size'] as const

/** Blank product facts; never populated from template examples. */
export const EMPTY_PRODUCT_PARAMETERS: ProductParameters = Object.freeze({ code: '', brand: '', name: '', material: '', size: '' })

/**
 * Trim field edges and normalize newlines without changing internal text.
 * @param value - the five operator-owned strings.
 * @returns a frozen snapshot suitable for requests and history.
 */
export function normalizeProductParameters(value: ProductParameters): ProductParameters {
  const trim = (text: string): string => text.replace(/\r\n?/gu, '\n').trim()
  return Object.freeze({
    code: trim(value.code), brand: trim(value.brand), name: trim(value.name),
    material: trim(value.material), size: trim(value.size),
  })
}

/**
 * Check whether any parameter row should be rendered.
 * @param value - current product facts; omission represents no facts.
 * @returns true when at least one field contains non-whitespace text.
 */
export function hasProductParameters(value: ProductParameters | undefined): boolean {
  return value !== undefined && PRODUCT_PARAMETER_FIELDS.some(field => value[field].trim() !== '')
}

/** One row's text and baseline in the 790-pixel reference layout. */
export interface ProductParameterRow {
  readonly field: typeof PRODUCT_PARAMETER_FIELDS[number]
  readonly lines: readonly string[]
  readonly baseline: number
}

/**
 * Wrap text into conservatively measured rows and reject a field that exceeds the page.
 * @param value - operator facts.
 * @param width - template page width.
 * @param height - template page height.
 * @param keepEmptyRows - reserve all five rows, including blank values.
 * @param fixed - fixed value column; each field must fit its original single row.
 * @returns rows, or the first field that cannot fit; no text is truncated.
 */
export function layoutProductParameters(
  value: ProductParameters, width: number, height: number, keepEmptyRows = false, fixed?: ProductParameterLayout,
):
  { readonly ok: true; readonly rows: readonly ProductParameterRow[] }
  | { readonly ok: false; readonly field: typeof PRODUCT_PARAMETER_FIELDS[number] } {
  const rows: ProductParameterRow[] = []
  let baseline = 162
  const bottom = height * 790 / width - 138
  for (const [index, field] of PRODUCT_PARAMETER_FIELDS.entries()) {
    const text = value[field].trim()
    if (fixed !== undefined) {
      let units = 0
      for (const char of text) units += /[\x20-\x7e]/u.test(char) ? 0.55 : 1
      if (text.includes('\n') || units * fixed.fontSize > fixed.width) return { ok: false, field }
      rows.push({ field, lines: [text], baseline: fixed.top + fixed.fontSize + index * fixed.rowHeight })
      continue
    }
    if (text === '' && !keepEmptyRows) continue
    const lines: string[] = []
    for (const paragraph of text.split('\n')) {
      let line = ''
      let units = 0
      for (const char of paragraph) {
        const advance = /[\x20-\x7e]/u.test(char) ? 0.7 : 1.1
        if (units + advance > 14 && line !== '') {
          lines.push(line)
          line = ''
          units = 0
        }
        line += char
        units += advance
      }
      lines.push(line)
    }
    if (baseline + (lines.length - 1) * 34 > bottom) return { ok: false, field }
    rows.push({ field, lines, baseline })
    baseline += lines.length * 34 + 10
  }
  return { ok: true, rows }
}
