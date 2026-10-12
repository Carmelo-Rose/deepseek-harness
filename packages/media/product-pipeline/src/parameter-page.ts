/**
 * Deterministic parameter JPEG rendering; user text is XML-escaped and never sent to an image model.
 * @module @deepseek-ai/dsh-product-pipeline/parameter-page
 */
import sharp from 'sharp'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { PRODUCT_FONT_FAMILY, rasterizeProductSvg } from './fonts.ts'
import { assertProductXmlCharacters } from './product-svg.ts'
import { layoutProductParameters, PRODUCT_PARAMETER_FIELDS } from './parameters.ts'
import type { ProductParameterLayout, ProductParameters } from './types.ts'

const labels = { code: '商品编码', brand: '商品品牌', name: '商品名称', material: '商品材质', size: '商品尺寸' }
const escapeXml = (value: string): string => value.replace(/[&<>"']/gu, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char] ?? char)

async function fixedValueImage(text: string, field: string, layout: ProductParameterLayout, scale: number): Promise<Buffer> {
  const width = Math.max(layout.width, text.length * layout.fontSize * 2 + 16)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${layout.rowHeight}">`
    + `<text x="0" y="${layout.fontSize}" fill="#000" font-family="${PRODUCT_FONT_FAMILY}" `
    + `font-size="${layout.fontSize}" xml:space="preserve">${escapeXml(text)}</text></svg>`
  const image = await rasterizeProductSvg(Buffer.from(svg))
  const { info } = await sharp(image).trim().png().toBuffer({ resolveWithObject: true })
  const right = info.width + Math.abs(info.trimOffsetLeft ?? 0)
  if (right > layout.width) throw new Error(`product-pipeline: parameter ${field} exceeds page capacity`)
  return await sharp(image).extract({ left: 0, top: 0, width: layout.width, height: layout.rowHeight })
    .resize(Math.round(layout.width * scale), Math.round(layout.rowHeight * scale)).png().toBuffer()
}

/** Raster bounds, rather than SVG textLength support, keep wide glyphs inside the value column. */
async function valueImage(line: string, scale: number): Promise<Buffer> {
  const width = line.length * 48 + 16
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="48">`
    + `<text x="3" y="30" fill="#111" font-family="${PRODUCT_FONT_FAMILY}" font-size="24" xml:space="preserve">${escapeXml(line)}</text></svg>`
  const image = await rasterizeProductSvg(Buffer.from(svg))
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
 * @param output - destination JPEG.
 * @param keepEmptyRows - show all five labels with blank values left empty.
 * @param artwork - original blank card and its fixed value column; only supplied values are overlaid.
 * @returns completion after the image is atomically written; rejects overflowing text.
 */
export async function renderParameterPage(
  parameters: ProductParameters, width: number, height: number, output: string, keepEmptyRows = false,
  artwork?: { readonly background: Buffer; readonly layout: ProductParameterLayout },
): Promise<void> {
  for (const field of PRODUCT_PARAMETER_FIELDS) assertProductXmlCharacters(parameters[field])
  const layout = layoutProductParameters(parameters, width, height, keepEmptyRows, artwork?.layout)
  if (!layout.ok) throw new Error(`product-pipeline: parameter ${layout.field} exceeds page capacity`)
  const h = height * 790 / width
  const scale = width / 790
  if (artwork !== undefined) {
    const values = await Promise.all(layout.rows.flatMap(row => row.lines.filter(line => line.trim() !== '').map(async line => ({
      input: await fixedValueImage(line, row.field, artwork.layout, scale),
      left: Math.round(artwork.layout.left * scale), top: Math.round((row.baseline - artwork.layout.fontSize) * scale),
    }))))
    const bytes = await sharp(artwork.background).composite(values).jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer()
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
    + `<g fill="#111" font-family="${PRODUCT_FONT_FAMILY}" font-size="24">`
    + '<text x="395" y="100" text-anchor="middle" font-size="40" font-weight="500">产品参数</text>' + text
    + `<g font-size="18"><text x="75" y="${h - 106}">备注：</text>`
    + `<text x="75" y="${h - 80}">产品图片仅供参考，产品表面图案效果可能因光线不同等原因</text>`
    + `<text x="75" y="${h - 54}">产生变化，请以产品实际为准。</text></g></g></svg>`
  const bytes = await sharp(await rasterizeProductSvg(Buffer.from(svg))).composite(values).jpeg({ quality: 95 }).toBuffer()
  await writeFileAtomic(output, bytes, { mode: 0o644 })
}
