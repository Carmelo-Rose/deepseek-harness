import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { afterEach, expect, it } from 'vitest'
import { applyBrandMark } from '../src/layouts.ts'
import { PRODUCT_FONT_FAMILY, renderProductSvg } from '../src/product-font.ts'

const roots: string[] = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })

const sample = '好看好玩又好用 Aa 0123'

function textSvg(weight: number | string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="120">` +
    `<rect width="900" height="120" fill="white"/>` +
    `<text x="10" y="80" font-family="'${PRODUCT_FONT_FAMILY}'" font-weight="${weight}" font-size="64" fill="black">${sample}</text>` +
    `</svg>`
}

it('rasterizes packaged Source Han Sans weights and rejects a missing face', async () => {
  const regular = await renderProductSvg(textSvg(400))
  const fromBuffer = await renderProductSvg(Buffer.from(textSvg(400)))
  expect(Buffer.compare(regular, fromBuffer)).toBe(0)
  expect(await sharp(regular).metadata()).toMatchObject({ width: 900, height: 120, format: 'png' })
  const pixels = await sharp(regular).removeAlpha().raw().toBuffer()
  expect([...pixels].some(channel => channel < 40)).toBe(true)
  for (const weight of [300, 500, 700, 'bold']) {
    expect(Buffer.compare(regular, await renderProductSvg(textSvg(weight)))).not.toBe(0)
  }
  await expect(renderProductSvg(textSvg(400), ['/definitely/missing-source-han.otf'])).rejects.toThrow('bundled font is missing')
  await expect(renderProductSvg('<not-svg>')).rejects.toThrow('SVG text render failed')
})

it('keeps scarf overlay text on Source Han Sans and stamps a text brand mark', async () => {
  const templateRoot = fileURLToPath(new URL('../templates/scarf-universal-v1/', import.meta.url))
  const overlays = (await readdir(templateRoot)).filter(name => name.startsWith('overlay-') && name.endsWith('.svg'))
  expect(overlays.length).toBeGreaterThan(0)
  for (const name of overlays) {
    const svg = await readFile(join(templateRoot, name), 'utf8')
    expect(svg).toContain(`font-family="'${PRODUCT_FONT_FAMILY}'"`)
    expect(svg).not.toContain('Microsoft YaHei')
    const png = await renderProductSvg(svg)
    const meta = await sharp(png).metadata()
    expect(meta.width).toBe(790)
    expect(meta.height).toBeGreaterThan(0)
  }
  const root = await mkdtemp(join(tmpdir(), 'dsh-product-font-'))
  roots.push(root)
  const file = join(root, 'page.jpg')
  await sharp({ create: { width: 400, height: 160, channels: 3, background: '#ffffff' } }).jpeg().toFile(file)
  await applyBrandMark(file, { slots: ['01'], text: 'SHOMARNE 型麦', color: '#111111', fontSize: 28 }, root)
  const band = await sharp(file).extract({ left: 30, top: 8, width: 280, height: 36 }).raw().toBuffer()
  expect([...band].some(channel => channel < 80)).toBe(true)
})
