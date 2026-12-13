/** Fixed MINISO wordmark compositing for Image2. */
import { Buffer } from 'node:buffer'
import sharp from 'sharp'
import { IMAGE2_MINISO_LOGO_DATA_URL } from './types.ts'

const WORDMARK = Buffer.from(IMAGE2_MINISO_LOGO_DATA_URL.slice('data:image/png;base64,'.length), 'base64')

/**
 * Place the approved wordmark at the standard position, scaled by image width.
 * @param data - normalized source image bytes.
 * @param width - source width in pixels.
 * @param height - source height in pixels.
 * @returns PNG bytes with the wordmark composited on the source.
 */
export async function addMinisoLogo(data: Uint8Array, width: number, height: number): Promise<Buffer> {
  const scale = width / 1440
  const left = Math.min(width - 1, Math.round(55 * scale))
  const top = Math.min(height - 1, Math.round(58 * scale))
  const logoWidth = Math.max(1, Math.round(317 * scale))
  const logoHeight = Math.max(1, Math.round(71 * scale))
  const visibleWidth = Math.min(logoWidth, width - left)
  const visibleHeight = Math.min(logoHeight, height - top)
  const resized = await sharp(WORDMARK).resize(logoWidth, logoHeight, { fit: 'fill' }).png().toBuffer()
  const overlay = visibleWidth === logoWidth && visibleHeight === logoHeight
    ? resized
    : await sharp(resized).extract({ left: 0, top: 0, width: visibleWidth, height: visibleHeight }).png().toBuffer()
  return sharp(data).composite([{ input: overlay, left, top }]).png().toBuffer()
}
