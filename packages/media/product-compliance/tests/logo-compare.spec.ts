import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { compareLogo, prepareLogoReference, type LogoMatchSettings } from '../src/logo-compare.ts'

const settings: LogoMatchSettings = {
  sampleWidth: 128, colorTolerance: 0.16, maxForegroundColorDistance: 0.04, minPartHeightRatio: 0.5,
  pixelThreshold: 0.1, maxDifferenceRatio: 0.025,
  localWindowSize: 16, maxLocalDifferenceRatio: 0.15, searchPaddingRatio: 0.5, minRegionOverlapRatio: 0.6,
  minSourceWidth: 32, maxAspectRatioError: 0.08, alignmentSearchPixels: 2, maxSearchPixels: 500_000,
}
const fixture = async (name: string): Promise<Buffer> => await readFile(new URL(`./fixtures/logo/${name}.png`, import.meta.url))
const reference = async () => await prepareLogoReference('approved-bag', await fixture('reference'), settings, 1_000_000)
const candidate = { x: 35, y: 52, width: 100, height: 100 }

async function placeLogo(logo: Uint8Array, options: { scale?: number; background?: string; copies?: number } = {}): Promise<Buffer> {
  const scale = options.scale ?? 1
  const resized = await sharp(logo).resize({ width: Math.round(99 * scale) }).png().toBuffer()
  return await sharp({ create: { width: 340, height: 240, channels: 4, background: options.background ?? '#ffffff' } })
    .composite(Array.from({ length: options.copies ?? 1 }, (_, index) => ({ input: resized, left: 36 + index * 120, top: 40 })))
    .png().toBuffer()
}

describe('approved Logo pixel comparison', { timeout: 30_000 }, () => {
  it.each([
    { name: 'main-2', box: { x: 38, y: 42, width: 100, height: 114 } },
    { name: 'main-7', box: { x: 37, y: 54, width: 89, height: 90 } },
    { name: 'main-9', box: { x: 35, y: 65, width: 100, height: 95 } },
    { name: 'sku-2', box: { x: 36, y: 53, width: 102, height: 102 } },
    { name: 'main-5', box: { x: 36, y: 38, width: 96, height: 108 } },
  ])('matches the incident Logo in $name without interpreting its internal mark as letters', async ({ name, box }) => {
    const result = await compareLogo(await fixture(name), box, [await reference()], settings, 1_000_000)
    expect(result.kind).toBe('match')
    if (result.kind !== 'match') return
    expect(result.referenceId).toBe('approved-bag')
    expect(result.box).toEqual({ x: 36, y: 40, width: 99, height: 117 })
  })

  it.each(['#ffffff', '#123456', '#101010'])('excludes the handle opening and outside background on %s', async (background) => {
    const image = await placeLogo(await fixture('reference'), { background })
    expect((await compareLogo(image, candidate, [await reference()], settings, 1_000_000)).kind).toBe('match')
  })

  it('matches a uniformly resized and JPEG-encoded Logo', async () => {
    const image = await sharp(await placeLogo(await fixture('reference'), { scale: 1.5 })).jpeg({ quality: 85 }).toBuffer()
    const result = await compareLogo(image, { x: 36, y: 40, width: 149, height: 176 }, [await reference()], settings, 1_000_000)
    expect(result.kind).toBe('match')
    if (result.kind === 'match') expect(result.box.width).toBeGreaterThan(140)
  })

  it.each([
    { name: 'letter stroke', left: 13, top: 36, width: 8, height: 12, color: '#e51c2d' },
    { name: 'internal curved mark', left: 60, top: 91, width: 10, height: 8, color: '#e51c2d' },
    { name: 'outer body', left: 0, top: 45, width: 8, height: 20, color: '#ffffff' },
    { name: 'dark replacement glyph', left: 13, top: 36, width: 8, height: 12, color: '#111111' },
    { name: 'filled handle opening', left: 36, top: 7, width: 24, height: 10, color: '#e51c2d' },
  ])('rejects a changed $name', async ({ left, top, width, height, color }) => {
    const patch = await sharp({ create: { width, height, channels: 4, background: color } }).png().toBuffer()
    const logo = await sharp(await fixture('reference')).composite([{ input: patch, left, top }]).png().toBuffer()
    const result = await compareLogo(await placeLogo(logo), candidate, [await reference()], settings, 1_000_000)
    expect(result.kind).not.toBe('match')
  })

  it('returns only the matched Logo rectangle when a separate neighboring graphic is present', async () => {
    const graphic = await sharp({ create: { width: 16, height: 16, channels: 4, background: '#111111' } }).png().toBuffer()
    const image = await sharp(await placeLogo(await fixture('reference'))).composite([{ input: graphic, left: 150, top: 90 }]).png().toBuffer()
    const result = await compareLogo(image, candidate, [await reference()], settings, 1_000_000)
    expect(result.kind).toBe('match')
    if (result.kind === 'match') expect(result.box.x + result.box.width).toBeLessThan(150)
  })

  it('does not use a partially overlapping Logo to certify an allegation over a different graphic', async () => {
    const graphic = await sharp({ create: { width: 16, height: 16, channels: 4, background: '#111111' } }).png().toBuffer()
    const image = await sharp(await placeLogo(await fixture('reference'))).composite([{ input: graphic, left: 150, top: 90 }]).png().toBuffer()
    expect(await compareLogo(image, { x: 80, y: 50, width: 100, height: 100 }, [await reference()], settings, 1_000_000))
      .toEqual({ kind: 'unreadable', reason: 'no-region' })
  })

  it('does not certify a double-bag region using one correct bag', async () => {
    const image = await placeLogo(await fixture('reference'), { copies: 2 })
    expect(await compareLogo(image, { x: 30, y: 35, width: 225, height: 125 }, [await reference()], settings, 1_000_000))
      .toEqual({ kind: 'unreadable', reason: 'ambiguous' })
  })

  it('does not stretch a distorted Logo into the approved proportions', async () => {
    const logo = await sharp(await fixture('reference')).resize(125, 117, { fit: 'fill' }).png().toBuffer()
    const image = await placeLogo(logo)
    expect((await compareLogo(image, candidate, [await reference()], settings, 1_000_000)).kind).not.toBe('match')
  })

  it('keeps cropped and too-small regions unreadable', async () => {
    const crop = await sharp(await fixture('main-8')).extract({ left: 45, top: 40, width: 90, height: 117 }).png().toBuffer()
    expect((await compareLogo(crop, { x: 0, y: 0, width: 90, height: 117 }, [await reference()], settings, 1_000_000)).kind).toBe('unreadable')
    const tiny = await placeLogo(await fixture('reference'), { scale: 0.2 })
    expect(await compareLogo(tiny, { x: 36, y: 40, width: 20, height: 24 }, [await reference()], settings, 1_000_000))
      .toEqual({ kind: 'unreadable', reason: 'too-small' })
  })

  it('bounds localization work and does not claim completion without a reference', async () => {
    const image = await fixture('main-8')
    expect(await compareLogo(image, candidate, [], settings, 1_000_000)).toEqual({ kind: 'unreadable', reason: 'no-reference' })
    expect(await compareLogo(image, candidate, [await reference()], { ...settings, maxSearchPixels: 10 }, 1_000_000))
      .toEqual({ kind: 'unreadable', reason: 'search-limit' })
  })

  it('rejects an empty or undifferentiated reference', async () => {
    for (const background of ['#00000000', '#e51c2d']) {
      const image = await sharp({ create: { width: 99, height: 117, channels: 4, background } }).png().toBuffer()
      await expect(prepareLogoReference('invalid', image, settings, 1_000_000)).rejects.toThrow('Logo reference')
    }
  })

  describe('separate-letter wordmark', () => {
    const wordmark = async (): Promise<Buffer> => await fixture('wordmark')
    const placed = async (
      color: readonly [number, number, number], width: number, patch?: { left: number; top: number; width: number; height: number },
    ): Promise<Buffer> => {
      const { data, info } = await sharp(await wordmark()).resize({ width }).raw().toBuffer({ resolveWithObject: true })
      for (let offset = 0; offset < data.length; offset += 4) data.set(color, offset)
      const tinted = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer()
      const image = sharp({ create: { width: width + 80, height: 160, channels: 3, background: '#ffffff' } })
        .composite([{ input: tinted, left: 40, top: 40 }, ...(patch === undefined ? [] : [{
          input: await sharp({ create: { width: patch.width, height: patch.height, channels: 3, background: '#ffffff' } }).png().toBuffer(),
          left: 40 + patch.left, top: 40 + patch.top }])])
      return await sharp(await image.png().toBuffer()).jpeg({ quality: 85 }).toBuffer()
    }

    it('locates the letters as one Logo and measures the standard color', async () => {
      const reference = await prepareLogoReference('approved-wordmark', await wordmark(), settings, 1_000_000)
      expect(reference.parts).toBe(6)
      const result = await compareLogo(await placed([226, 0, 26], 176), { x: 36, y: 36, width: 184, height: 47 },
        [reference], settings, 1_000_000)
      expect(result.kind).toBe('match')
      if (result.kind !== 'match') return
      expect(result.box.width).toBeGreaterThanOrEqual(174)
      expect(result.colorDistance).toBeLessThan(settings.maxForegroundColorDistance)
    })

    it('matches the letter shapes of an off-standard red and reports its measured color', async () => {
      const reference = await prepareLogoReference('approved-wordmark', await wordmark(), settings, 1_000_000)
      const result = await compareLogo(await placed([241, 37, 53], 317), { x: 36, y: 36, width: 325, height: 79 },
        [reference], settings, 1_000_000)
      expect(result.kind).toBe('match')
      if (result.kind !== 'match') return
      expect(result.colorDistance).toBeGreaterThan(0.1)
      result.color.forEach((channel, index) => {
        expect(Math.abs(channel - [241, 37, 53][index]!)).toBeLessThanOrEqual(3)
      })
    })

    it.each([
      { name: 'blue', color: [0, 60, 200] as const },
      { name: 'black', color: [20, 20, 20] as const },
      { name: 'magenta', color: [200, 0, 120] as const },
    ])('locates a $name wordmark outside the standard color mask and reports its measured color', async ({ color }) => {
      const reference = await prepareLogoReference('approved-wordmark', await wordmark(), settings, 1_000_000)
      const result = await compareLogo(await placed(color, 317), { x: 36, y: 36, width: 325, height: 79 }, [reference], settings, 1_000_000)
      expect(result.kind).toBe('match')
      if (result.kind !== 'match') return
      expect(result.colorDistance).toBeGreaterThan(settings.maxForegroundColorDistance)
      result.color.forEach((channel, index) => {
        expect(Math.abs(channel - color[index]!)).toBeLessThanOrEqual(3)
      })
    })

    it('locates a recolored wordmark on a transparent background', async () => {
      const reference = await prepareLogoReference('approved-wordmark', await wordmark(), settings, 1_000_000)
      const { data, info } = await sharp(await wordmark()).resize({ width: 317 }).raw().toBuffer({ resolveWithObject: true })
      for (let offset = 0; offset < data.length; offset += 4) data.set([0, 60, 200], offset)
      const blue = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer()
      const image = await sharp({ create: { width: 397, height: 160, channels: 4, background: '#00000000' } })
        .composite([{ input: blue, left: 40, top: 40 }]).png().toBuffer()
      const result = await compareLogo(image, { x: 36, y: 36, width: 325, height: 79 }, [reference], settings, 1_000_000)
      expect(result.kind).toBe('match')
      if (result.kind === 'match') expect(result.colorDistance).toBeGreaterThan(settings.maxForegroundColorDistance)
    })

    it('does not locate a differently colored Logo whose letter shapes differ from the standard', async () => {
      const reference = await prepareLogoReference('approved-wordmark', await wordmark(), settings, 1_000_000)
      const image = await placed([0, 60, 200], 317, { left: 205, top: 0, width: 50, height: 71 })
      expect((await compareLogo(image, { x: 36, y: 36, width: 325, height: 79 }, [reference], settings, 1_000_000)).kind).toBe('unreadable')
    })

    it('rejects a wordmark with a missing letter', async () => {
      const reference = await prepareLogoReference('approved-wordmark', await wordmark(), settings, 1_000_000)
      const image = await placed([226, 0, 26], 317, { left: 205, top: 0, width: 50, height: 71 })
      expect((await compareLogo(image, { x: 36, y: 36, width: 325, height: 79 }, [reference], settings, 1_000_000)).kind).not.toBe('match')
    })
  })
})
