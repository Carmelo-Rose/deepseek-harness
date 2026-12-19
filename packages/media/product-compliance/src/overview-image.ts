/** Raster overview for WeCom, which has no interactive chart. */
import sharp from 'sharp'
import type { ComplianceOverview } from './overview.ts'

const WIDTH = 960
const BAR_PRODUCTS = 8
const PRIORITY_ROWS = 6
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/**
 * Escape text placed in the overview SVG.
 * @param value - product or finding text.
 * @returns XML-safe text.
 */
function xml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

/**
 * Shorten a label so one row stays inside the image.
 * @param value - original label.
 * @param max - maximum characters.
 * @returns the label, with an ellipsis when it was shortened.
 */
function clip(value: string, max: number): string {
  const chars = Array.from(GRAPHEMES.segment(value), part => part.segment)
  return chars.length <= max ? value : `${chars.slice(0, max - 1).join('')}…`
}

/**
 * Draw the wireframe-3 overview: KPI counts, stacked bars, and the priority list.
 * @param overview - counts derived from a saved report.
 * @returns an SVG document using a CJK font stack.
 */
export function overviewSvg(overview: ComplianceOverview): string {
  const products = overview.products.slice(0, BAR_PRODUCTS)
  const hiddenProducts = overview.products.length - products.length
  const priority = overview.priority.slice(0, PRIORITY_ROWS)
  const height = 196 + products.length * 36 + (hiddenProducts > 0 ? 28 : 0) + 48 + priority.length * 28 + 28
  const bars = products.map((product, index) => {
    const total = product.fix + product.confirm + product.unchecked
    const y = 188 + index * 36
    const scale = total === 0 ? 0 : 520 / total
    const fixWidth = Math.round(product.fix * scale)
    const confirmWidth = Math.round(product.confirm * scale)
    const uncheckedWidth = total === 0 ? 0 : 520 - fixWidth - confirmWidth
    return `<text x="32" y="${y + 14}" font-size="16" fill="#1c1917">${xml(clip(product.name, 12))}</text>
      <rect x="180" y="${y}" width="520" height="16" rx="4" fill="#f5f5f4"/>
      <rect x="180" y="${y}" width="${fixWidth}" height="16" fill="#c2410c"/>
      <rect x="${180 + fixWidth}" y="${y}" width="${confirmWidth}" height="16" fill="#b45309"/>
      <rect x="${180 + fixWidth + confirmWidth}" y="${y}" width="${uncheckedWidth}" height="16" fill="#64748b"/>
      <text x="716" y="${y + 14}" font-size="14" fill="#57534e">${total === 0 ? '未发现问题' : `${product.fix}/${product.confirm}/${product.unchecked}`}</text>`
  }).join('')
  const more = hiddenProducts > 0
    ? `<text x="32" y="${188 + products.length * 36 + 16}" font-size="14" fill="#57534e">另有 ${hiddenProducts} 个商品</text>` : ''
  const priorityTop = 188 + products.length * 36 + (hiddenProducts > 0 ? 36 : 8) + 28
  const rows = priority.map((action, index) => {
    let label: string
    if (action.kind === 'fix') label = '要改'
    else if (action.kind === 'confirm') label = '需确认'
    else label = '暂无法判定'
    const y = priorityTop + index * 28
    return `<text x="32" y="${y}" font-size="16" fill="#1c1917">${index + 1}. ${xml(clip(action.productName, 10))} · ${label} · ${xml(clip(action.summary, 28))}</text>`
  }).join('')
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}">
  <rect width="100%" height="100%" fill="#ffffff"/>
  <g font-family="WenQuanYi Micro Hei, Microsoft YaHei, Noto Sans CJK SC, sans-serif">
    <text x="32" y="48" font-size="28" font-weight="500" fill="#1c1917">商品违禁检测</text>
    <text x="32" y="112" font-size="42" font-weight="500" fill="#c2410c">${overview.fix}</text>
    <text x="32" y="142" font-size="16" fill="#57534e">要改</text>
    <text x="220" y="112" font-size="42" font-weight="500" fill="#b45309">${overview.confirm}</text>
    <text x="220" y="142" font-size="16" fill="#57534e">需确认</text>
    <text x="440" y="112" font-size="42" font-weight="500" fill="#64748b">${overview.unchecked}</text>
    <text x="440" y="142" font-size="16" fill="#57534e">暂无法判定</text>
    <text x="32" y="176" font-size="16" fill="#57534e">各商品</text>
    ${bars}
    ${more}
    <text x="32" y="${priorityTop - 16}" font-size="16" fill="#57534e">优先处理</text>
    ${rows}
  </g>
</svg>`
}

/**
 * Rasterize the overview for a WeCom image message.
 * @param overview - counts derived from a saved report.
 * @returns PNG bytes. The SVG is the source of the labels; a missing CJK font does not change those bytes' format.
 */
export async function renderOverviewPng(overview: ComplianceOverview): Promise<Uint8Array> {
  return new Uint8Array(await sharp(Buffer.from(overviewSvg(overview))).png().toBuffer())
}
