/**
 * Deterministic parameter rendering; user text is XML-escaped and never sent to an image model.
 * @module @deepseek-ai/dsh-product-pipeline/parameter-page
 */
import sharp from 'sharp'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { PRODUCT_FONT_STACK, renderProductSvg } from './product-font.ts'
import { layoutProductParameters } from './parameters.ts'
import { assertFixedPixels, assertImageAreas, parameterValueAreas } from './fixed-pixels.ts'
import type { ProductParameterLayout, ProductParameters } from './types.ts'

const labels = { code: '商品编码', brand: '商品品牌', name: '商品名称', material: '商品材质', size: '商品尺寸' }
const escapeXml = (value: string): string => value.replace(/[&<>"']/gu, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char] ?? char)

async function fixedValueImage(
  lines: readonly string[], field: string, layout: ProductParameterLayout, scale: number, fontSize: number,
): Promise<Buffer> {
  const width = Math.max(layout.width, ...lines.map(line => line.length * fontSize * 2 + 16))
  // Regular, not Bold: at this size Bold exceeds the fixed 240px column for codes such as MINISO-62512034.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${layout.rowHeight}">`
    + lines.map((line, index) => `<text x="0" y="${fontSize + index * (fontSize + 1)}" fill="#000" `
      + `font-family="${PRODUCT_FONT_STACK}" font-weight="400" font-size="${fontSize}" xml:space="preserve">${escapeXml(line)}</text>`).join('')
    + '</svg>'
  const image = await renderProductSvg(svg)
  const { info } = await sharp(image).trim().png().toBuffer({ resolveWithObject: true })
  const right = info.width + Math.abs(info.trimOffsetLeft ?? 0)
  if (right > layout.width) throw /* plain-error: fixedValueImage throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: parameter ${field} exceeds page capacity`)
  return await sharp(image).extract({ left: 0, top: 0, width: layout.width, height: layout.rowHeight })
    .resize(Math.round(layout.width * scale), Math.round(layout.rowHeight * scale)).png().toBuffer()
}

/** Raster bounds, rather than SVG textLength support, keep wide glyphs inside the value column. */
async function valueImage(line: string, scale: number): Promise<Buffer> {
  const width = line.length * 48 + 16
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="48">`
    + `<text x="3" y="30" fill="#111" font-family="${PRODUCT_FONT_STACK}" font-weight="400" font-size="24" xml:space="preserve">${escapeXml(line)}</text></svg>`
  const image = await renderProductSvg(svg)
  const { info } = await sharp(image).trim().png().toBuffer({ resolveWithObject: true })
  const right = Math.min(width, info.width + Math.abs(info.trimOffsetLeft ?? 0) + 2)
  return await sharp(image).extract({ left: 0, top: 0, width: right, height: 48 })
    .resize(Math.max(1, Math.round(Math.min(300, right) * scale)), Math.max(1, Math.round(48 * scale)), { fit: 'fill' })
    .png().toBuffer()
}

/**
 * Render the exact supplied facts in the template's page geometry.
 * @param parameters - normalized operator-confirmed text.
 * @param width - output pixel width.
 * @param height - output pixel height.
 * @param output - destination image.
 * @param keepEmptyRows - show all five labels with blank values left empty.
 * @param artwork - original blank card and its fixed value column; only supplied values are overlaid.
 * @param outputFormat - actual image encoding, retaining JPEG for existing callers.
 * @returns completion after the image is atomically written; rejects overflowing text.
 */
export async function renderParameterPage(
  parameters: ProductParameters, width: number, height: number, output: string, keepEmptyRows = false,
  artwork?: { readonly background: Buffer; readonly layout: ProductParameterLayout },
  outputFormat: 'jpeg' | 'png' = 'jpeg',
): Promise<void> {
  const layout = layoutProductParameters(parameters, width, height, keepEmptyRows, artwork?.layout)
  if (!layout.ok) throw /* plain-error: renderParameterPage throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: parameter ${layout.field} exceeds page capacity`)
  const h = height * 790 / width
  const scale = width / 790
  if (artwork !== undefined) {
    const meta = await sharp(artwork.background).metadata()
    if (meta.width !== width || meta.height !== height) throw /* plain-error: renderParameterPage throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: parameter artwork size differs from page')
    const areas = parameterValueAreas(artwork.layout, width)
    assertImageAreas(areas, width, height, 'parameter value')
    if (artwork.layout.fontSize + 4 > artwork.layout.rowHeight) throw /* plain-error: renderParameterPage throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: parameter value area exceeds page capacity')
    const values = await Promise.all(layout.rows.filter(row => row.lines.some(line => line.trim() !== '')).map(async row => ({
      input: await fixedValueImage(row.lines, row.field, artwork.layout, scale, row.fontSize ?? artwork.layout.fontSize),
      left: Math.round(artwork.layout.left * scale), top: Math.round((row.baseline - artwork.layout.fontSize) * scale),
    })))
    const image = sharp(artwork.background).composite(values)
    const bytes = outputFormat === 'png'
      ? await image.png().toBuffer() : await image.jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer()
    if (outputFormat === 'png') await assertFixedPixels(artwork.background, bytes, areas, 'parameters')
    await writeFileAtomic(output, bytes, { mode: 0o644 })
    return
  }
  const text = layout.rows.map(row => `<text x="105" y="${row.baseline}">${labels[row.field]}：</text>`).join('')
  const values = await Promise.all(layout.rows.flatMap(row => row.lines.flatMap((line, index) =>
    line.trim() === '' ? [] : [valueImage(line, scale).then(input => ({
      input, left: Math.round(420 * scale), top: Math.round((row.baseline + index * 34 - 30) * scale),
    }))],
  )))
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 790 ${h}">`
    + `<rect width="790" height="${h}" fill="#e6e6e6"/><rect x="26" y="28" width="738" height="${h - 56}" rx="24" fill="white"/>`
    + `<g fill="#111" font-family="${PRODUCT_FONT_STACK}" font-weight="400" font-size="24">`
    + '<text x="395" y="100" text-anchor="middle" font-size="40" font-weight="500">产品参数</text>' + text
    + `<g font-size="18"><text x="75" y="${h - 106}">备注：</text>`
    + `<text x="75" y="${h - 80}">产品图片仅供参考，产品表面图案效果可能因光线不同等原因</text>`
    + `<text x="75" y="${h - 54}">产生变化，请以产品实际为准。</text></g></g></svg>`
  const image = sharp(await renderProductSvg(svg)).composite(values)
  const bytes = outputFormat === 'png' ? await image.png().toBuffer() : await image.jpeg({ quality: 95 }).toBuffer()
  await writeFileAtomic(output, bytes, { mode: 0o644 })
}
