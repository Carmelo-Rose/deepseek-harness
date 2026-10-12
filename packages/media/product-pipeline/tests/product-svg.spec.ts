import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { DOMParser } from '@xmldom/xmldom'
import { expect, it } from 'vitest'
import sharp from 'sharp'
import { z } from 'zod'
import { prepareProductSvg } from '../src/product-svg.ts'
import { rasterizeProductSvg } from '../src/fonts.ts'

it('rejects malformed XML and illegal operator characters without terminating an isolated renderer process', () => {
  const fixture = fileURLToPath(new URL('./fixtures/product-svg-invalid.ts', import.meta.url))
  const result = spawnSync(process.execPath, [fixture], { encoding: 'utf8' })
  expect(result.error).toBeUndefined()
  expect(result.signal).toBeNull()
  expect(result.status, result.stderr).toBe(0)
  const counts = z.object({ rejected: z.number(), expected: z.number(), pngBytes: z.number() }).parse(JSON.parse(result.stdout))
  expect(counts.rejected).toBe(counts.expected)
  expect(counts.pngBytes).toBeGreaterThan(100)
})

it('turns the formal rotated scarf heading spacing into explicit character offsets', async () => {
  const svg = await readFile(new URL('../templates/scarf-universal-v1/overlay-05.svg', import.meta.url))
  const document = new DOMParser().parseFromString(prepareProductSvg(svg), 'image/svg+xml')
  const text = document.getElementsByTagName('text').item(0)!
  expect(text.getAttribute('letter-spacing')).toBe('4')
  expect(text.getAttribute('transform')).toBe('rotate(90 687 275)')
  expect(text.getAttribute('x')).toBe('687')
  expect(text.getAttribute('y')).toBe('275')
  expect(text.getAttribute('dx')?.split(' ').map(Number))
    .toEqual(Array.from(text.textContent ?? '').map((_character, index) => index ? 4 : 0))
  const spaced = await sharp(await rasterizeProductSvg(svg)).trim().png().toBuffer({ resolveWithObject: true })
  const baseline = await sharp(await rasterizeProductSvg(Buffer.from(svg.toString().replace('letter-spacing="4"', 'letter-spacing="0"'))))
    .trim().png().toBuffer({ resolveWithObject: true })
  expect(spaced.info.trimOffsetLeft).toBe(baseline.info.trimOffsetLeft)
  expect(spaced.info.trimOffsetTop).toBe(baseline.info.trimOffsetTop)
  expect(Math.abs(spaced.info.height - baseline.info.height - (Array.from(text.textContent ?? '').length - 1) * 4))
    .toBeLessThanOrEqual(1)
})

it.each([1.5, 4])('preserves %s pixel spacing in actual glyph geometry', async (spacing) => {
  const source = (attribute: string): Buffer => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="70">'
    + `<text x="20" y="45" font-family="Source Han Sans CN" font-size="30" ${attribute}>ABCD</text></svg>`)
  const spaced = await rasterizeProductSvg(source(`letter-spacing="${spacing}"`))
  const explicit = await rasterizeProductSvg(source(`dx="0 ${spacing} ${spacing} ${spacing}"`))
  expect(spaced).toEqual(explicit)
  const measure = async (input: Buffer): Promise<{ width: number; left: number }> => {
    const { info } = await sharp(input).trim().toBuffer({ resolveWithObject: true })
    return { width: info.width, left: info.trimOffsetLeft ?? 0 }
  }
  const base = await measure(await rasterizeProductSvg(source('')))
  const changed = await measure(spaced)
  expect(changed.left).toBe(base.left)
  expect(Math.abs(changed.width - base.width - spacing * 3)).toBeLessThanOrEqual(1)
})
