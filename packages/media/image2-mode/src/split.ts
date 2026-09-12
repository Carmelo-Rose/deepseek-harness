/**
 * Raster half of Image2 panel splitting: read one stored collage, measure it
 * for {@link detectImage2Panels}, and cut the confirmed boxes out of the
 * original pixels.
 *
 * Detection runs on a reduced greyscale copy because a gutter is a property of
 * the layout, not of the resolution — a 4K plate would cost sixteen times the
 * pixel reads to learn the same thing. Cutting always returns to the stored
 * bytes, so a panel is exactly the pixels the original carried.
 * @module @deepseek-ai/dsh-image2-mode/split
 */

import sharp, { type Sharp } from 'sharp'
import type { ImageMediaType, SaveImageAttachment } from '@deepseek-ai/dsh-attachment'
import { detectImage2Panels } from './split-detect.ts'
import type { Image2PanelBox } from './types.ts'

/**
 * Longest edge of the raster detection runs on. A collage gutter survives this
 * reduction — it is drawn across a whole edge — while a 4K plate costs one
 * megapixel of reads instead of sixteen.
 */
const DETECTION_EDGE = 1024

/** The media type one source encoding yields; an animated GIF panel is a still. */
function outputTypeOf(mediaType: ImageMediaType): ImageMediaType {
  if (mediaType === 'image/jpeg') return 'image/jpeg'
  if (mediaType === 'image/webp') return 'image/webp'
  return 'image/png'
}

/** Filename extension of one output media type. */
function extensionOf(mediaType: ImageMediaType): string {
  if (mediaType === 'image/jpeg') return 'jpg'
  if (mediaType === 'image/webp') return 'webp'
  return 'png'
}

/**
 * Encode one cut panel in the output family of its source.
 *
 * A cut is not a re-render: the pixels leaving here are the pixels that came
 * in, so the encoder is asked for as little generational loss as its format
 * allows. PNG carries a panel through untouched; the lossy families are pinned
 * high rather than left on their library defaults, which are tuned for
 * publishing a fresh render and would quietly cost a panel quality its source
 * never lost.
 */
function encode(pipeline: Sharp, mediaType: ImageMediaType): Sharp {
  if (mediaType === 'image/jpeg') return pipeline.jpeg({ quality: 95 })
  if (mediaType === 'image/webp') return pipeline.webp({ quality: 95 })
  return pipeline.png()
}

/**
 * Project one detection box back onto the stored raster, clamped so an
 * extract can never reach outside the image.
 * @param box - the box in detection pixels.
 * @param scaleX - stored width over detection width.
 * @param scaleY - stored height over detection height.
 * @param width - stored width in pixels.
 * @param height - stored height in pixels.
 * @returns the box in stored pixels, at least one pixel on each axis.
 */
function project(
  box: Image2PanelBox,
  scaleX: number,
  scaleY: number,
  width: number,
  height: number,
): Image2PanelBox {
  const left = Math.min(width - 1, Math.max(0, Math.round(box.left * scaleX)))
  const top = Math.min(height - 1, Math.max(0, Math.round(box.top * scaleY)))
  const right = Math.min(width, Math.max(left + 1, Math.round((box.left + box.width) * scaleX)))
  const bottom = Math.min(height, Math.max(top + 1, Math.round((box.top + box.height) * scaleY)))
  return { left, top, width: right - left, height: bottom - top }
}

/**
 * Measure one stored image and propose its panels.
 * @param data - stored image bytes.
 * @returns panel boxes in the stored image's own pixel space, in reading
 * order; empty when the picture carries no separator.
 */
export async function detectPanels(data: Uint8Array): Promise<readonly Image2PanelBox[]> {
  const { width, height } = await sharp(data).metadata()
  const scale = Math.min(1, DETECTION_EDGE / Math.max(width, height))
  const raster = await sharp(data)
    .resize({
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
      fit: 'fill',
      kernel: 'nearest',
    })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const boxes = detectImage2Panels(raster.data, raster.info.width, raster.info.height)
  const scaleX = width / raster.info.width
  const scaleY = height / raster.info.height
  return boxes.map(box => project(box, scaleX, scaleY, width, height))
}

/**
 * Cut confirmed boxes out of one stored image.
 * @param data - stored image bytes.
 * @param mediaType - the stored image's media type; panels keep its family.
 * @param boxes - boxes in the stored image's pixel space, already inside it.
 * @param baseName - display-name stem the panels are numbered under.
 * @returns admission inputs in box order.
 */
export async function cropPanels(
  data: Uint8Array,
  mediaType: ImageMediaType,
  boxes: readonly Image2PanelBox[],
  baseName: string,
): Promise<readonly SaveImageAttachment[]> {
  const output = outputTypeOf(mediaType)
  const extension = extensionOf(output)
  const panels: SaveImageAttachment[] = []
  for (const [index, box] of boxes.entries()) {
    const cut = await encode(sharp(data).extract({
      left: box.left,
      top: box.top,
      width: box.width,
      height: box.height,
    }), output).toBuffer()
    panels.push({
      data: cut,
      mediaType: output,
      name: `${baseName}-${String(index + 1).padStart(2, '0')}.${extension}`,
    })
  }
  return panels
}
