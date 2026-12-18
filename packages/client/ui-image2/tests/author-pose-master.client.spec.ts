/**
 * Guarantee tests for the pose-master packager (`scripts/author-pose-master.ts`).
 *
 * The packager's whole contract is "normalize without losing anything": a
 * cropped master silently drops a hem or a fringe, and a master that keeps its
 * C2PA manifest inflates the inlined module. Both failures are invisible in a
 * thumbnail, so they are asserted here instead.
 */
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import {
  constantForSlug,
  packageMaster,
  padGeometry,
  padMaster,
  parseRatio,
  renderMasterModule,
  sampleBackground,
} from '../scripts/author-pose-master.ts'

/** A deterministic non-3:4 source with distinct content in every corner. */
async function source(width: number, height: number): Promise<Buffer> {
  const pixels = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 3
      pixels[at] = (x * 7) % 256
      pixels[at + 1] = (y * 11) % 256
      pixels[at + 2] = (x * y) % 256
    }
  }
  return await sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer()
}

describe('parseRatio', () => {
  it('reads w:h and rejects anything else', () => {
    expect(parseRatio('3:4')).toEqual([3, 4])
    expect(parseRatio('16:9')).toEqual([16, 9])
    expect(() => parseRatio('3')).toThrow(/expects w:h/u)
    expect(() => parseRatio('3:0')).toThrow(/expects w:h/u)
    expect(() => parseRatio('a:b')).toThrow(/expects w:h/u)
    expect(() => parseRatio('3:4:5')).toThrow(/expects w:h/u)
  })
})

describe('padGeometry', () => {
  it('grows the short axis only, and centers the source in the canvas', () => {
    // Wider than 3:4: the height grows.
    expect(padGeometry({ width: 1200, height: 1200 }, [3, 4])).toEqual({ width: 1200, height: 1600, left: 0, top: 200 })
    // Narrower than 3:4: the width grows.
    expect(padGeometry({ width: 600, height: 1600 }, [3, 4])).toEqual({ width: 1200, height: 1600, left: 300, top: 0 })
  })

  it('leaves a source that already matches the ratio untouched', () => {
    expect(padGeometry({ width: 864, height: 1152 }, [3, 4])).toEqual({ width: 864, height: 1152, left: 0, top: 0 })
  })
})

describe('sampleBackground', () => {
  it('reads the backdrop color off the corners', async () => {
    const flat = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#f0e6d8' } }).png().toBuffer()
    expect(await sampleBackground(flat)).toBe('#f0e6d8')
  })
})

describe('padMaster', () => {
  it('keeps every source pixel, unmoved and unaltered, inside the padded canvas', async () => {
    const original = await source(301, 500)
    const padded = await padMaster(original, { ratio: [3, 4], background: '#f0e6d8' })
    expect(padded.placement).toEqual({ width: 375, height: 500, left: 37, top: 0 })
    const restored = await sharp(padded.data)
      .extract({ left: padded.placement.left, top: padded.placement.top, width: 301, height: 500 })
      .raw()
      .toBuffer()
    const expected = await sharp(original).raw().toBuffer()
    expect(Buffer.compare(restored, expected)).toBe(0)
  })

  it('fills the new margin with the requested color', async () => {
    const original = await source(301, 500)
    const padded = await padMaster(original, { ratio: [3, 4], background: '#f0e6d8' })
    const margin = await sharp(padded.data).extract({ left: 0, top: 0, width: 10, height: 10 }).raw().toBuffer()
    expect([...margin.subarray(0, 3)]).toEqual([0xf0, 0xe6, 0xd8])
  })
})

describe('packageMaster', () => {
  it('emits an exactly ratio-sized JPEG carrying no EXIF, ICC or C2PA', async () => {
    const master = await packageMaster(await source(1102, 1427), { ratio: [3, 4], width: 864 })
    expect({ width: master.width, height: master.height }).toEqual({ width: 864, height: 1152 })
    const metadata = await sharp(master.data).metadata()
    expect(metadata.format).toBe('jpeg')
    expect({ width: metadata.width, height: metadata.height }).toEqual({ width: 864, height: 1152 })
    expect(metadata.exif).toBeUndefined()
    expect(metadata.icc).toBeUndefined()
    expect(metadata.xmp).toBeUndefined()
    // C2PA rides in a JUMBF box; its manifest store is named in cleartext.
    expect(master.data.includes(Buffer.from('jumb'))).toBe(false)
    expect(master.data.includes(Buffer.from('c2pa'))).toBe(false)
  })

  it('refuses an output width the ratio cannot divide', async () => {
    await expect(packageMaster(await source(120, 160), { ratio: [3, 4], width: 100 }))
      .rejects.toThrow(/not a multiple of the ratio/u)
  })
})

describe('renderMasterModule', () => {
  it('renders the committed module shape', () => {
    expect(renderMasterModule({
      constant: 'SCARF_FOLD_POSE_KNOT',
      description: 'Knotted-loop scarf master: neutral fold geometry.',
      mediaType: 'image/jpeg',
      base64: '/9j/4AAQ',
    })).toBe([
      "import type { EncodedImageAttachment } from '@deepseek-ai/dsh-attachment'",
      '',
      '/** Knotted-loop scarf master: neutral fold geometry. */',
      'export const SCARF_FOLD_POSE_KNOT = {',
      "  mediaType: 'image/jpeg',",
      "  data: '/9j/4AAQ',",
      '} satisfies EncodedImageAttachment',
      '',
    ].join('\n'))
  })
})

describe('constantForSlug', () => {
  it('screaming-snakes a module slug', () => {
    expect(constantForSlug('scarf-fold-pose-roll-collar')).toBe('SCARF_FOLD_POSE_ROLL_COLLAR')
  })
})
