import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { rasterizeProductSvg } from '../../src/fonts.ts'

const svg = (weight: number): Buffer => Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="70">'
  + `<text x="4" y="48" font-family="Source Han Sans CN" font-size="32" font-weight="${weight}">思源黑体 ABC 0123</text></svg>`,
)
const hash = async (input: Buffer): Promise<string> => createHash('sha256').update(await sharp(input).raw().toBuffer()).digest('hex')
const weight = Number(process.argv[2])
if (weight) {
  const style = weight === 700 ? 'Bold' : weight === 500 ? 'Medium' : 'Regular'
  await sharp({ text: { text: '思源', font: 'Source Han Sans CN 12', rgba: true,
    fontfile: fileURLToPath(new URL(`../../fonts/SourceHanSansCN-${style}.otf`, import.meta.url)),
  } }).png().toBuffer()
  console.log(await hash(await sharp(svg(weight)).png().toBuffer()))
} else {
  // Prime the SVG cache before any packaged faces exist in this fresh process.
  const fallback = await hash(await sharp(svg(400)).png().toBuffer())
  const hashes = await Promise.all([400, 500, 700].map(async face => hash(await rasterizeProductSvg(svg(face)))))
  console.log(JSON.stringify({ fallback, hashes }))
}
