import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { convertSVGTextToPath, GlobalFonts } from '@napi-rs/canvas'
import { rasterizeProductSvg } from '../../src/fonts.ts'

const svg = (weight: number): Buffer => Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="70">'
  + `<text x="4" y="48" font-family="Source Han Sans CN" font-size="32" font-weight="${weight}">思源黑体 ABC 0123</text></svg>`,
)
const hash = async (input: Buffer): Promise<string> => createHash('sha256').update(await sharp(input).raw().toBuffer()).digest('hex')
const weight = Number(process.argv[2])
if (weight) {
  const style = weight === 700 ? 'Bold' : weight === 500 ? 'Medium' : 'Regular'
  const font = await readFile(new URL(`../../fonts/SourceHanSansCN-${style}.otf`, import.meta.url))
  if (GlobalFonts.register(font) === null) throw new Error('control font registration failed')
  console.log(await hash(await sharp(convertSVGTextToPath(svg(weight))).png().toBuffer()))
} else {
  // Prime the SVG cache before any packaged faces exist in this fresh process.
  const fallback = await hash(await sharp(svg(400)).png().toBuffer())
  for (const face of [400, 500, 700]) {
    await sharp(svg(face), { svg: { stylesheet: 'text { font-family: "Source Han Sans CN"; }' } }).png().toBuffer()
    convertSVGTextToPath(svg(face))
  }
  const hashes = await Promise.all([400, 500, 700].map(async face => hash(await rasterizeProductSvg(svg(face)))))
  console.log(JSON.stringify({ fallback, hashes }))
}
