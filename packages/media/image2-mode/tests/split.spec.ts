import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { cropPanels, detectPanels } from '../src/split.ts'
import type { Image2PanelBox } from '../src/types.ts'

/** Paint textured pixels into an RGB plane: what a photograph looks like here. */
function paint(
  rgb: Buffer,
  stride: number,
  box: Image2PanelBox,
  seed: number,
): void {
  for (let y = box.top; y < box.top + box.height; y++) {
    for (let x = box.left; x < box.left + box.width; x++) {
      const offset = (y * stride + x) * 3
      rgb[offset] = (x * 37 + y * 91 + seed) % 256
      rgb[offset + 1] = (x * 17 + y * 53 + seed) % 256
      rgb[offset + 2] = (x * 29 + y * 11 + seed) % 256
    }
  }
}

/** One hero panel beside a stack of three, separated by white gutters. */
async function collage(width: number, height: number): Promise<{
  png: Buffer
  hero: Image2PanelBox
}> {
  const rgb = Buffer.alloc(width * height * 3, 255)
  const hero = { left: 0, top: 0, width: 588, height: 1200 }
  paint(rgb, width, hero, 0)
  paint(rgb, width, { left: 600, top: 0, width: 300, height: 392 }, 40)
  paint(rgb, width, { left: 600, top: 404, width: 300, height: 392 }, 80)
  paint(rgb, width, { left: 600, top: 808, width: 300, height: 392 }, 120)
  const png = await sharp(rgb, { raw: { width, height, channels: 3 } }).png().toBuffer()
  return { png, hero }
}

/** Assert one box matches its intended rectangle within the reduction's rounding. */
function expectBox(
  boxes: readonly Image2PanelBox[],
  index: number,
  expected: Image2PanelBox,
): void {
  const box = boxes[index]
  if (box === undefined) throw new Error(`no panel at ${String(index)}`)
  expect(Math.abs(box.left - expected.left)).toBeLessThanOrEqual(4)
  expect(Math.abs(box.top - expected.top)).toBeLessThanOrEqual(4)
  expect(Math.abs(box.width - expected.width)).toBeLessThanOrEqual(4)
  expect(Math.abs(box.height - expected.height)).toBeLessThanOrEqual(4)
}

describe('detectPanels', () => {
  it('reads a collage larger than the detection raster back in stored pixels', async () => {
    const { png } = await collage(900, 1200)

    const boxes = await detectPanels(png)

    expect(boxes).toHaveLength(4)
    expectBox(boxes, 0, { left: 0, top: 0, width: 588, height: 1200 })
    expectBox(boxes, 1, { left: 600, top: 0, width: 300, height: 392 })
    expectBox(boxes, 2, { left: 600, top: 404, width: 300, height: 392 })
    expectBox(boxes, 3, { left: 600, top: 808, width: 300, height: 392 })
  })

  it('reads a collage smaller than the detection raster without reducing it', async () => {
    const { png } = await collage(900, 1200)
    const small = await sharp(png).resize(300, 400).png().toBuffer()

    const boxes = await detectPanels(small)

    expect(boxes).toHaveLength(4)
    expectBox(boxes, 0, { left: 0, top: 0, width: 196, height: 400 })
    expectBox(boxes, 3, { left: 200, top: 268, width: 100, height: 132 })
  })

  it('reads a plain photograph as nothing to split', async () => {
    const rgb = Buffer.alloc(200 * 200 * 3, 255)
    paint(rgb, 200, { left: 0, top: 0, width: 200, height: 200 }, 7)
    const png = await sharp(rgb, { raw: { width: 200, height: 200, channels: 3 } }).png().toBuffer()

    await expect(detectPanels(png)).resolves.toEqual([])
  })
})

describe('cropPanels', () => {
  it('cuts the detected boxes out of the stored pixels and numbers them', async () => {
    const { png } = await collage(900, 1200)
    const boxes = await detectPanels(png)

    const panels = await cropPanels(png, 'image/png', boxes, 'shot')

    expect(panels.map(panel => panel.name)).toEqual([
      'shot-01.png', 'shot-02.png', 'shot-03.png', 'shot-04.png',
    ])
    const sizes = await Promise.all(panels.map(panel => sharp(panel.data).metadata()))
    for (const [index, size] of sizes.entries()) {
      expect(size.width).toBe(boxes[index]?.width)
      expect(size.height).toBe(boxes[index]?.height)
    }
  })

  it('keeps the source encoding family, and makes a still out of an animated source', async () => {
    const { png } = await collage(900, 1200)
    const box = [{ left: 0, top: 0, width: 10, height: 10 }]

    await expect(cropPanels(png, 'image/jpeg', box, 'a')).resolves.toMatchObject([
      { mediaType: 'image/jpeg', name: 'a-01.jpg' },
    ])
    await expect(cropPanels(png, 'image/webp', box, 'a')).resolves.toMatchObject([
      { mediaType: 'image/webp', name: 'a-01.webp' },
    ])
    await expect(cropPanels(png, 'image/gif', box, 'a')).resolves.toMatchObject([
      { mediaType: 'image/png', name: 'a-01.png' },
    ])
  })
})
