import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import sharp from 'sharp'
import {
  composeSkuFromField,
  composeSquareDeliverable,
  composeWhiteMaster,
  refineProductForeground,
  refineSkuForeground,
} from '../src/compose.ts'
import { parseWhiteFieldQaReport } from '../src/main.ts'
import type { RelativeBox } from '../src/classify.ts'

describe('white master composition', () => {
  let root: string | undefined

  afterEach(async () => {
    if (root !== undefined) await rm(root, { recursive: true, force: true })
    root = undefined
  })

  it('keeps the original canvas and replaces transparent cutout pixels with white', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-compose-'))
    const source = join(root, 'source.png')
    const cutout = join(root, 'cutout.png')
    const output = join(root, 'output.jpg')
    await sharp({ create: { width: 6, height: 4, channels: 3, background: '#2468c0' } }).png().toFile(source)
    const opaqueProduct = await sharp({
      create: { width: 2, height: 2, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } },
    }).png().toBuffer()
    await sharp({ create: { width: 6, height: 4, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: opaqueProduct, left: 2, top: 1 }]).png().toFile(cutout)

    await composeWhiteMaster(source, await readFile(cutout), output)
    const { data, info } = await sharp(output).raw().toBuffer({ resolveWithObject: true })
    const pixel = (x: number, y: number): number[] =>
      Array.from(data.subarray((y * info.width + x) * info.channels, (y * info.width + x + 1) * info.channels))
    expect(pixel(0, 0)).toEqual([255, 255, 255])
    expect(pixel(2, 1)[2]).toBeGreaterThan(150)
  })

  it('composes from bytes already read, without re-reading the source path', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-compose-'))
    const source = join(root, 'source.png')
    await sharp({ create: { width: 6, height: 4, channels: 3, background: '#2468c0' } }).png().toFile(source)
    const cutout = await sharp({ create: { width: 6, height: 4, channels: 3, background: '#ffffff' } }).png().toBuffer()
    const bytes = await readFile(source)
    await rm(source)
    const foreground = await composeWhiteMaster(bytes, cutout, join(root, 'output.jpg'))
    expect((await sharp(foreground).metadata()).width).toBe(6)
    expect((await sharp(join(root, 'output.jpg')).metadata()).height).toBe(4)
  })

  it('rejects a cutout whose canvas would alter the original composition', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-compose-'))
    const source = join(root, 'source.png')
    const cutout = join(root, 'cutout.png')
    await sharp({ create: { width: 6, height: 4, channels: 3, background: '#ffffff' } }).png().toFile(source)
    await sharp({
      create: { width: 5, height: 4, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    }).png().toFile(cutout)
    await expect(composeWhiteMaster(source, await readFile(cutout), join(root, 'output.jpg')))
      .rejects.toThrow('does not match the source')
  })
})

describe('foreground refinement', () => {
  it('removes low-confidence shadow fragments from the opaque product layer', async () => {
    const foreground = await sharp(Buffer.from([
      30, 30, 30, 32,
      30, 30, 30, 160,
      30, 30, 30, 255,
    ]), { raw: { width: 3, height: 1, channels: 4 } }).png().toBuffer()
    const alpha = await sharp(await refineProductForeground(foreground)).extractChannel('alpha').raw().toBuffer()
    expect(Array.from(alpha)).toEqual([0, 127, 255])
  })

  it('uses only the high-confidence silhouette for SKU', async () => {
    const foreground = await sharp(Buffer.from([
      30, 30, 30, 96,
      30, 30, 30, 200,
      30, 30, 30, 223,
      30, 30, 30, 255,
    ]), { raw: { width: 4, height: 1, channels: 4 } }).png().toBuffer()
    const alpha = await sharp(await refineSkuForeground(foreground)).extractChannel('alpha').raw().toBuffer()
    expect(Array.from(alpha)).toEqual([0, 0, 0, 255])
  })
})

describe('square SKU deliverable', () => {
  it('centres the product on an 800x800 white canvas', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-square-'))
    try {
      const opaque = await sharp({
        create: { width: 20, height: 16, channels: 4, background: { r: 200, g: 30, b: 30, alpha: 1 } },
      }).png().toBuffer()
      const foreground = await sharp({
        create: { width: 40, height: 30, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
      }).composite([{ input: opaque, left: 10, top: 7 }]).png().toBuffer()
      const box: RelativeBox = { left: 10 / 40, top: 7 / 30, width: 20 / 40, height: 16 / 30 }
      const output = join(root, 'square.png')
      await composeSquareDeliverable(foreground, box, output)
      const { data, info } = await sharp(output).raw().toBuffer({ resolveWithObject: true })
      expect(info).toMatchObject({ width: 800, height: 800, channels: 3 })
      const pixel = (x: number, y: number): number[] =>
        Array.from(data.subarray((y * info.width + x) * info.channels, (y * info.width + x + 1) * info.channels))
      expect(pixel(0, 0)).toEqual([255, 255, 255])
      const centre = pixel(400, 400)
      expect(centre[0]).toBeGreaterThan(centre[2] ?? 0)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('SKU field matte', () => {
  it('frames from the recut matte on the deshadowed plate', async () => {
    const field = await sharp({ create: { width: 100, height: 100, channels: 3, background: '#ffffff' } })
      .composite([{
        input: await sharp({ create: { width: 40, height: 40, channels: 3, background: '#202020' } }).png().toBuffer(),
        left: 30,
        top: 20,
      }])
      .png().toBuffer()
    const matte = await sharp({ create: { width: 100, height: 100, channels: 3, background: '#000000' } })
      .composite([{
        input: await sharp({ create: { width: 40, height: 40, channels: 3, background: '#ffffff' } }).png().toBuffer(),
        left: 30,
        top: 20,
      }])
      .removeAlpha().png().toBuffer()
    const { foreground, box } = await composeSkuFromField(field, matte)
    expect(box).toMatchObject({ left: 0.3, top: 0.2, width: 0.4, height: 0.4 })
    const centre = await sharp(foreground).removeAlpha()
      .extract({ left: 50, top: 40, width: 1, height: 1 }).raw().toBuffer()
    expect(centre[0]).toBe(0x20)
  })
})

describe('WhiteField QA', () => {
  it('rejects missing and non-zero node 9 values', () => {
    expect(() => parseWhiteFieldQaReport(undefined)).toThrow('node 9')
    expect(() => parseWhiteFieldQaReport({ text: ['[0] product_delta_max=0.001'] })).toThrow('QA failed')
  })

  it('accepts product_delta_max=0.000', () => {
    expect(parseWhiteFieldQaReport({ text: ['[0] product_delta_max=0.000 backdrop_pure_pct=99.00'] }).productDeltaMax)
      .toBe(0)
  })
})
