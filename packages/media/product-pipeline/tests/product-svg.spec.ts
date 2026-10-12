import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DOMParser } from '@xmldom/xmldom'
import { expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { z } from 'zod'
import { prepareProductSvg } from '../src/product-svg.ts'
import { rasterizeProductSvg } from '../src/fonts.ts'
import { EMPTY_PRODUCT_PARAMETERS } from '../src/parameters.ts'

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

it('normalizes only SVG attributes while preserving identical syntax in text nodes', () => {
  const literal = 'fill="#11223344" stroke="#AABBCCDD" stop-color="#00000055" font-family="Source Han Sans CN"'
  const source = Buffer.from('<svg width="400" height="80" font-family="Source Han Sans CN">'
    + '<text fill="#11223344" stroke="#AABBCCDD" stop-color="#00000055">'
    + literal.replace(/"/gu, '&quot;') + '</text></svg>')
  const document = new DOMParser().parseFromString(prepareProductSvg(source, 'private test family'), 'image/svg+xml')
  const text = document.getElementsByTagName('text').item(0)!
  expect(text.textContent).toBe(literal)
  expect(document.documentElement.getAttribute('font-family')).toBe('private test family')
  expect(text.getAttribute('fill')).toBe(`rgba(17,34,51,${68 / 255})`)
  expect(text.getAttribute('stroke')).toBe(`rgba(170,187,204,${221 / 255})`)
  expect(text.getAttribute('stop-color')).toBe(`rgba(0,0,0,${85 / 255})`)
})

it('delivers operator parameter literals unchanged to the real native outline conversion', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-parameter-literals-'))
  const actual = await vi.importActual<typeof import('@napi-rs/canvas')>('@napi-rs/canvas')
  const captured: string[] = []
  try {
    vi.doMock('@napi-rs/canvas', () => ({ ...actual, convertSVGTextToPath: (svg: Buffer | string) => {
      const document = new DOMParser().parseFromString(svg.toString(), 'image/svg+xml')
      for (const text of Array.from(document.getElementsByTagName('text'))) captured.push(text.textContent)
      return actual.convertSVGTextToPath(svg)
    } }))
    vi.resetModules()
    const { renderParameterPage } = await import('../src/parameter-page.ts')
    const parameters = { ...EMPTY_PRODUCT_PARAMETERS, code: 'fill="#11223344"', brand: 'Source Han Sans CN',
      material: 'font-family="Source Han Sans CN"' }
    await renderParameterPage(parameters, 790, 730, join(root, 'parameters.jpg'))
    expect(captured).toContain(parameters.code)
    // The layout may wrap long facts; their ordered text segments must retain every character.
    expect(captured.join('')).toContain(parameters.material)
  } finally {
    vi.doUnmock('@napi-rs/canvas')
    vi.resetModules()
    await rm(root, { recursive: true, force: true })
  }
})
