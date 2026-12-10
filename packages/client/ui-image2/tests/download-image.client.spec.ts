// @vitest-environment jsdom
/** Saving one stored image: WebP becomes a PNG, every other format is saved untouched. */
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { downloadImage, extensionOf, imageForArchive, pngFilenameOf } from '../src/client/download-image.ts'

interface SavedAnchor { readonly href: string; readonly download: string }

function spyOnSaves(): { readonly saved: SavedAnchor[] } {
  const saved: SavedAnchor[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click(this: HTMLAnchorElement) {
    saved.push({ href: this.href, download: this.download })
  })
  return { saved }
}

/** Stub the browser's decode and canvas encode so a conversion can run without a real image. */
function stubConversion(
  options: { readonly decodeFails?: boolean; readonly encodeFails?: boolean } = {},
): { readonly close: () => number; readonly revokeObjectURL: Mock<typeof URL.revokeObjectURL> } {
  let closed = 0
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ blob: () => Promise.resolve(new Blob(['webp'], { type: 'image/webp' })) })))
  vi.stubGlobal('createImageBitmap', vi.fn(() => options.decodeFails === true
    ? Promise.reject(new Error('decode failed'))
    : Promise.resolve({ width: 8, height: 6, close: () => { closed += 1 } })))
  const context: Pick<CanvasRenderingContext2D, 'drawImage'> = { drawImage: vi.fn() }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
    callback(options.encodeFails === true ? null : new Blob(['png'], { type: 'image/png' }))
  })
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:converted-png')
  const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  return { close: () => closed, revokeObjectURL }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('pngFilenameOf', () => {
  it.each([
    ['1d9776bf.webp', '1d9776bf.png'],
    ['Upper.WEBP', 'Upper.png'],
    ['old-name.png', 'old-name.png'],
    ['no-extension', 'no-extension.png'],
    ['a.b.webp', 'a.b.png'],
  ])('%s is saved as %s', (name, expected) => {
    expect(pngFilenameOf(name)).toBe(expected)
  })
})

describe('extensionOf', () => {
  it.each([['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp']])('%s -> %s', (mediaType, expected) => {
    expect(extensionOf(mediaType)).toBe(expected)
  })
})

describe('imageForArchive', () => {
  it('converts a WebP with a PNG name to PNG for an archive', async () => {
    stubConversion()
    const file = await imageForArchive('blob:original', 'photo-miniso.png', 'image/webp')
    expect(file.filename).toBe('photo-miniso.png')
    expect(file.blob.type).toBe('image/png')
  })

  it('keeps the WebP and corrects its name when conversion fails', async () => {
    stubConversion({ decodeFails: true })
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({
      ok: true, blob: () => Promise.resolve(new Blob(['webp'], { type: 'image/webp' })),
    })))
    const file = await imageForArchive('blob:original', 'photo-miniso.png', 'image/webp')
    expect(file.filename).toBe('photo-miniso.webp')
    expect(file.blob.type).toBe('image/webp')
  })
})

describe('downloadImage', () => {
  it('saves a non-WebP image untouched, synchronously', async () => {
    const { saved } = spyOnSaves()
    const pending = downloadImage('blob:original', 'cat.jpg', 'image/jpeg')
    expect(saved).toEqual([{ href: 'blob:original', download: 'cat.jpg' }])
    await pending
  })

  it('converts a WebP to a PNG and saves it under a .png name', async () => {
    const { saved } = spyOnSaves()
    const conversion = stubConversion()
    await downloadImage('blob:original', '1d9776bf.webp', 'image/webp')
    expect(saved).toEqual([{ href: 'blob:converted-png', download: '1d9776bf.png' }])
    expect(conversion.close()).toBe(1)
  })

  it('renames a WebP that was stored under a .png name', async () => {
    const { saved } = spyOnSaves()
    stubConversion()
    await downloadImage('blob:original', 'older.png', 'image/webp')
    expect(saved).toEqual([{ href: 'blob:converted-png', download: 'older.png' }])
  })

  it('releases the converted PNG once the browser has started the save', async () => {
    vi.useFakeTimers()
    spyOnSaves()
    const { revokeObjectURL } = stubConversion()
    await downloadImage('blob:original', 'cat.webp', 'image/webp')
    expect(revokeObjectURL).not.toHaveBeenCalled()
    vi.advanceTimersByTime(60_000)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:converted-png')
  })

  it.each([
    ['decoding', { decodeFails: true }],
    ['encoding', { encodeFails: true }],
  ] as const)('still saves the original WebP when %s fails', async (_stage, failure) => {
    const { saved } = spyOnSaves()
    stubConversion(failure)
    await downloadImage('blob:original', 'cat.webp', 'image/webp')
    expect(saved).toEqual([{ href: 'blob:original', download: 'cat.webp' }])
  })
})
