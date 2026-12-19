/**
 * Top-left logo detection and box-local repair.
 * Solid surrounds are filled in this process. Textured surrounds are sent to
 * an injected inpainter as a crop about three times the box, then only the
 * box is written back. Pixels outside the box are never assigned.
 * @module @deepseek-ai/dsh-product-pipeline/logo-pixels
 */

import sharp from 'sharp'

/** Red-channel floor for a logo pixel. */
const RED_MIN = 150
/** Green-channel ceiling for a logo pixel. */
const GREEN_MAX = 110
/** Blue-channel ceiling for a logo pixel. */
const BLUE_MAX = 120
/** Minimum red-minus-green gap for a logo pixel. */
const RED_GREEN_GAP = 80
/** Fraction of the image searched for a corner logo. */
const SEARCH_FRACTION = 0.5
/** Fraction that must contain the component's first pixel. */
const ORIGIN_FRACTION = 0.3
/** Box growth as a fraction of its height, applied on every side. */
const EXPAND_FRACTION = 0.15
/** Minimum growth, in pixels, on every side of the box. */
const EXPAND_MIN_PX = 6
/** Immediate surround used for the solid-color test. */
const INNER_RING_PX = 6
/** Farther surround that can reveal a local light plate. */
const OUTER_RING_FROM_PX = 28
/** Outer edge of the farther surround. */
const OUTER_RING_TO_PX = 48
/** Maximum per-channel standard deviation treated as one flat color. */
const SOLID_STDDEV = 6
/** Mean-channel gap that separates a local plate from the farther surround. */
const PLATE_MEAN_GAP = 8
/** Inside-only blend from the box edge toward the farther color. */
const FEATHER_PX = 8
/** Components smaller than this are kept but marked uncertain. */
const MIN_CONFIDENT_PIXELS = 20
/** Relative-box disagreement that marks a later image for review. */
const BOX_DISAGREE = 0.02

/** Inclusive-exclusive pixel rectangle. */
export interface LogoPixelBox {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** Box as fractions of the image width and height, each in `[0, 1]`. */
export interface LogoRelativeBox {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** One accepted corner component after the height margin is applied. */
export interface LogoDetection {
  readonly box: LogoRelativeBox
  readonly pixelBox: LogoPixelBox
  /** The component touches the search edge or is too small to trust. */
  readonly uncertain: boolean
}

/** How the box interior was replaced. */
export type LogoFillMethod = 'coons' | 'feather' | 'lama'

/** Crop sent to LaMa: the box plus about one box of context on each side. */
export interface LogoCrop {
  readonly rgba: Uint8Array
  readonly width: number
  readonly height: number
  /** 255 where the box sits inside the crop, 0 elsewhere. Length is `width * height`. */
  readonly mask: Uint8Array
}

/**
 * Replace the masked crop. The returned buffer is RGBA of the same size.
 * @param crop - image and mask of the cropped region.
 * @param signal - caller cancellation.
 */
export type LogoCropInpainter = (crop: LogoCrop, signal: AbortSignal) => Promise<Uint8Array>

/** Decoded raster the repair step can edit without touching the source file. */
export interface LogoRaster {
  readonly rgba: Uint8Array
  readonly width: number
  readonly height: number
  readonly format: 'png' | 'jpeg'
}

/** Replacement of one box and which filler produced it. */
export interface LogoRepair {
  readonly rgba: Uint8Array
  readonly method: LogoFillMethod
}

/** Outside-box per-pixel maximum channel difference. */
export interface OutsideRgbDiff {
  readonly count: number
  readonly mean: number
  readonly p99: number
  readonly max: number
}

type Rgb = readonly [number, number, number]

/**
 * True when the pixel matches the corner-logo red used by the sample set.
 * @param red - red channel, 0–255.
 * @param green - green channel, 0–255.
 * @param blue - blue channel, 0–255.
 * @returns whether the pixel counts as logo red.
 */
export function isLogoRed(red: number, green: number, blue: number): boolean {
  return red > RED_MIN && green < GREEN_MAX && blue < BLUE_MAX && (red - green) > RED_GREEN_GAP
}

/**
 * Find the largest red component whose first pixel lies in the top-left 30%.
 * The search itself covers the top-left 50%, so a logo that starts in the
 * 30% window and continues past it is kept whole. The box then grows by 15%
 * of its height, and by at least 6px, on every side.
 * @param rgba - row-major RGBA.
 * @param width - image width in pixels.
 * @param height - image height in pixels.
 * @returns the expanded box, or null when no qualifying component exists.
 */
export function detectLogo(rgba: Uint8Array, width: number, height: number): LogoDetection | null {
  const searchW = Math.floor(width * SEARCH_FRACTION)
  const searchH = Math.floor(height * SEARCH_FRACTION)
  const originW = Math.floor(width * ORIGIN_FRACTION)
  const originH = Math.floor(height * ORIGIN_FRACTION)
  if (searchW < 1 || searchH < 1 || originW < 1 || originH < 1) return null
  const visited = new Uint8Array(searchW * searchH)
  let best: { count: number; minX: number; minY: number; maxX: number; maxY: number } | undefined
  const queue = new Int32Array(searchW * searchH)
  for (let y = 0; y < searchH; y += 1) {
    for (let x = 0; x < searchW; x += 1) {
      const local = y * searchW + x
      if (visited[local] === 1 || !redAt(rgba, width, x, y)) continue
      visited[local] = 1
      let head = 0
      let tail = 0
      queue[tail] = local
      tail += 1
      let count = 0
      let minX = x
      const minY = y
      let maxX = x
      let maxY = y
      while (head < tail) {
        const current = queue[head] as number
        head += 1
        const cx = current % searchW
        const cy = Math.floor(current / searchW)
        count += 1
        // The seed is the topmost pixel, so later pixels never sit above it.
        if (cx < minX) minX = cx
        if (cx > maxX) maxX = cx
        if (cy > maxY) maxY = cy
        const neighbors = [cx - 1, cy, cx + 1, cy, cx, cy - 1, cx, cy + 1]
        for (let index = 0; index < neighbors.length; index += 2) {
          const nx = neighbors[index] as number
          const ny = neighbors[index + 1] as number
          if (nx < 0 || ny < 0 || nx >= searchW || ny >= searchH) continue
          const next = ny * searchW + nx
          if (visited[next] === 1 || !redAt(rgba, width, nx, ny)) continue
          visited[next] = 1
          queue[tail] = next
          tail += 1
        }
      }
      const originInside = x < originW && y < originH
      if (!originInside) continue
      if (best === undefined || count > best.count) best = { count, minX, minY, maxX, maxY }
    }
  }
  if (best === undefined) return null
  const rawHeight = best.maxY - best.minY + 1
  const margin = Math.max(EXPAND_MIN_PX, Math.round(rawHeight * EXPAND_FRACTION))
  const pixelBox = clampBox({
    x: best.minX - margin,
    y: best.minY - margin,
    width: best.maxX - best.minX + 1 + margin * 2,
    height: rawHeight + margin * 2,
  }, width, height)
  const uncertain = best.count < MIN_CONFIDENT_PIXELS || best.maxX >= searchW - 1 || best.maxY >= searchH - 1
  return { box: relativeFromPixel(pixelBox, width, height), pixelBox, uncertain }
}

/**
 * True when two fractional boxes differ by more than 2% of the image on any edge.
 * @param left - one box, usually the first image's selection.
 * @param right - another image's automatic box.
 * @returns whether the later image should be marked for review.
 */
export function boxesDisagree(left: LogoRelativeBox, right: LogoRelativeBox): boolean {
  return Math.abs(left.x - right.x) > BOX_DISAGREE
    || Math.abs(left.y - right.y) > BOX_DISAGREE
    || Math.abs(left.width - right.width) > BOX_DISAGREE
    || Math.abs(left.height - right.height) > BOX_DISAGREE
}

/**
 * Convert a fractional box into a clamped pixel rectangle.
 * @param box - fractions of the image.
 * @param width - image width in pixels.
 * @param height - image height in pixels.
 * @returns the pixel rectangle, at least 1×1 when the input has positive size.
 */
export function pixelFromRelative(box: LogoRelativeBox, width: number, height: number): LogoPixelBox {
  return clampBox({
    x: Math.round(box.x * width),
    y: Math.round(box.y * height),
    width: Math.max(1, Math.round(box.width * width)),
    height: Math.max(1, Math.round(box.height * height)),
  }, width, height)
}

/**
 * Express a pixel box as fractions of the image.
 * @param box - pixel rectangle.
 * @param width - image width in pixels.
 * @param height - image height in pixels.
 * @returns fractions in `[0, 1]`.
 */
export function relativeFromPixel(box: LogoPixelBox, width: number, height: number): LogoRelativeBox {
  return {
    x: box.x / width,
    y: box.y / height,
    width: box.width / width,
    height: box.height / height,
  }
}

/**
 * Decode a PNG or JPEG into RGBA without writing it back.
 * @param bytes - original file bytes.
 * @returns the raster and which encoder must be used for a repaired copy.
 */
export async function decodeLogoRaster(bytes: Uint8Array): Promise<LogoRaster> {
  const source = sharp(bytes, { failOn: 'error', autoOrient: false })
  const meta = await source.metadata()
  if (meta.format !== 'png' && meta.format !== 'jpeg') {
    throw /* plain-error: decodeLogoRaster throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: logo removal accepts PNG and JPEG only')
  }
  /* v8 ignore start -- sharp metadata for a decoded PNG or JPEG includes both edges */
  if (meta.width < 1 || meta.height < 1) {
    throw /* plain-error: decodeLogoRaster throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: logo removal could not read the image size')
  }
  /* v8 ignore stop */
  const { data, info } = await source.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { rgba: new Uint8Array(data), width: info.width, height: info.height, format: meta.format }
}

/**
 * Encode a single-channel mask as a red PNG for `ImageToMask`.
 * @param mask - 0 or 255 per pixel, length `width * height`.
 * @param width - mask width in pixels.
 * @param height - mask height in pixels.
 * @returns PNG bytes.
 */
export async function encodeLogoMask(mask: Uint8Array, width: number, height: number): Promise<Buffer> {
  const rgba = new Uint8Array(width * height * 4)
  for (let index = 0; index < width * height; index += 1) {
    const value = at(mask, index)
    rgba[index * 4] = value
    rgba[index * 4 + 3] = 255
  }
  return await sharp(Buffer.from(rgba), { raw: { width, height, channels: 4 } }).png().toBuffer()
}

/**
 * Encode a repaired raster in the source format.
 * JPEG uses quality 95 and 4:4:4 sampling. PNG is lossless.
 * @param rgba - row-major RGBA. Only the alpha channel may be ignored.
 * @param width - image width in pixels.
 * @param height - image height in pixels.
 * @param format - source format to preserve.
 * @returns encoded bytes of the same width and height.
 */
export async function encodeLogoRaster(
  rgba: Uint8Array, width: number, height: number, format: 'png' | 'jpeg',
): Promise<Buffer> {
  const image = sharp(Buffer.from(rgba), { raw: { width, height, channels: 4 } }).removeAlpha()
  if (format === 'png') return await image.png().toBuffer()
  return await image.jpeg({ quality: 95, chromaSubsampling: '4:4:4', mozjpeg: false }).toBuffer()
}

/**
 * Replace the box. A flat surround uses Coons interpolation of the box edges.
 * A flat farther surround behind a local plate uses that farther color, with
 * an inside-only feather. Anything else calls `inpaint`.
 * @param rgba - source RGBA. Not mutated.
 * @param width - image width in pixels.
 * @param height - image height in pixels.
 * @param box - rectangle to replace.
 * @param inpaint - LaMa crop filler, used only for a textured surround.
 * @param signal - caller cancellation forwarded to `inpaint`.
 * @returns a new raster and the filler that ran.
 */
export async function repairLogo(
  rgba: Uint8Array,
  width: number,
  height: number,
  box: LogoPixelBox,
  inpaint: LogoCropInpainter,
  signal: AbortSignal,
): Promise<LogoRepair> {
  const output = new Uint8Array(rgba)
  const inner = ringStats(rgba, width, height, box, 1, INNER_RING_PX)
  const outer = ringStats(rgba, width, height, box, OUTER_RING_FROM_PX, OUTER_RING_TO_PX)
  const gap = channelGap(inner.mean, outer.mean)
  const plate = inner.count > 0 && outer.count > 0 && outer.stddevMax < SOLID_STDDEV && gap >= PLATE_MEAN_GAP
    && (inner.stddevMax < SOLID_STDDEV || lightPlate(inner.mean))
  if (inner.count > 0 && inner.stddevMax < SOLID_STDDEV && !plate) {
    fillCoons(output, width, box)
    return { rgba: output, method: 'coons' }
  }
  if (plate) {
    fillFeather(output, rgba, width, height, box, outer.mean)
    return { rgba: output, method: 'feather' }
  }
  await fillLama(output, rgba, width, height, box, inpaint, signal)
  return { rgba: output, method: 'lama' }
}

/**
 * Count logo-red pixels inside a box.
 * @param rgba - row-major RGBA.
 * @param width - image width in pixels.
 * @param height - image height in pixels. The scan stops at this edge.
 * @param box - rectangle to scan.
 * @returns how many pixels match {@link isLogoRed}.
 */
export function countLogoRed(rgba: Uint8Array, width: number, height: number, box: LogoPixelBox): number {
  let count = 0
  const bottom = Math.min(height, box.y + box.height)
  const right = Math.min(width, box.x + box.width)
  for (let y = Math.max(0, box.y); y < bottom; y += 1) {
    for (let x = Math.max(0, box.x); x < right; x += 1) {
      if (redAt(rgba, width, x, y)) count += 1
    }
  }
  return count
}

/**
 * Summarize RGB differences outside a box. Each pixel contributes the largest
 * absolute channel delta.
 * @param before - source RGBA.
 * @param after - repaired RGBA of the same size.
 * @param width - image width in pixels.
 * @param height - image height in pixels.
 * @param box - rectangle excluded from the summary.
 * @returns count, mean, 99th percentile, and maximum.
 */
export function outsideRgbDiff(
  before: Uint8Array, after: Uint8Array, width: number, height: number, box: LogoPixelBox,
): OutsideRgbDiff {
  const diffs: number[] = []
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height) continue
      const index = (y * width + x) * 4
      const delta = Math.max(
        Math.abs(at(before, index) - at(after, index)),
        Math.abs(at(before, index + 1) - at(after, index + 1)),
        Math.abs(at(before, index + 2) - at(after, index + 2)),
      )
      diffs.push(delta)
    }
  }
  if (diffs.length === 0) return { count: 0, mean: 0, p99: 0, max: 0 }
  let sum = 0
  let max = 0
  for (const value of diffs) {
    sum += value
    if (value > max) max = value
  }
  const sorted = [...diffs].sort((left, right) => left - right)
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * 0.99) - 1))
  return { count: diffs.length, mean: sum / diffs.length, p99: sorted[rank] as number, max }
}

function redAt(rgba: Uint8Array, width: number, x: number, y: number): boolean {
  const index = (y * width + x) * 4
  return isLogoRed(at(rgba, index), at(rgba, index + 1), at(rgba, index + 2))
}

function clampBox(box: LogoPixelBox, width: number, height: number): LogoPixelBox {
  const x = Math.max(0, Math.min(width - 1, box.x))
  const y = Math.max(0, Math.min(height - 1, box.y))
  const right = Math.max(x + 1, Math.min(width, box.x + box.width))
  const bottom = Math.max(y + 1, Math.min(height, box.y + box.height))
  return { x, y, width: right - x, height: bottom - y }
}

function channelGap(left: Rgb, right: Rgb): number {
  return Math.max(Math.abs(left[0] - right[0]), Math.abs(left[1] - right[1]), Math.abs(left[2] - right[2]))
}

/** A light local plate is bright in every channel, unlike a colored logo edge. */
function lightPlate(mean: Rgb): boolean {
  return mean[0] > 180 && mean[1] > 180 && mean[2] > 180
}

function ringStats(
  rgba: Uint8Array, width: number, height: number, box: LogoPixelBox, fromPx: number, toPx: number,
): { count: number; stddevMax: number; mean: Rgb } {
  const reds: number[] = []
  const greens: number[] = []
  const blues: number[] = []
  const left = box.x - toPx
  const top = box.y - toPx
  const right = box.x + box.width + toPx
  const bottom = box.y + box.height + toPx
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      if (x < 0 || y < 0 || x >= width || y >= height) continue
      if (chebyshevOutside(x, y, box) < fromPx || chebyshevOutside(x, y, box) > toPx) continue
      const index = (y * width + x) * 4
      reds.push(at(rgba, index))
      greens.push(at(rgba, index + 1))
      blues.push(at(rgba, index + 2))
    }
  }
  if (reds.length === 0) return { count: 0, stddevMax: Number.POSITIVE_INFINITY, mean: [0, 0, 0] }
  const mean: Rgb = [meanOf(reds), meanOf(greens), meanOf(blues)]
  return {
    count: reds.length,
    stddevMax: Math.max(stddev(reds, mean[0]), stddev(greens, mean[1]), stddev(blues, mean[2])),
    mean,
  }
}

/** Chebyshev distance from a pixel to the box. Zero when the pixel is inside. */
function chebyshevOutside(x: number, y: number, box: LogoPixelBox): number {
  let dx = 0
  if (x < box.x) dx = box.x - x
  else if (x >= box.x + box.width) dx = x - (box.x + box.width - 1)
  let dy = 0
  if (y < box.y) dy = box.y - y
  else if (y >= box.y + box.height) dy = y - (box.y + box.height - 1)
  if (dx === 0 && dy === 0) return 0
  return Math.max(dx, dy)
}

function meanOf(values: readonly number[]): number {
  let sum = 0
  for (const value of values) sum += value
  return sum / values.length
}

function stddev(values: readonly number[], mean: number): number {
  let sum = 0
  for (const value of values) {
    const delta = value - mean
    sum += delta * delta
  }
  return Math.sqrt(sum / values.length)
}

function fillCoons(output: Uint8Array, width: number, box: LogoPixelBox): void {
  const top = edgeRow(output, width, box.x, box.y, box.width, 1, 0)
  const bottom = edgeRow(output, width, box.x, box.y + box.height - 1, box.width, 1, 0)
  const left = edgeRow(output, width, box.x, box.y, box.height, 0, 1)
  const right = edgeRow(output, width, box.x + box.width - 1, box.y, box.height, 0, 1)
  for (let y = box.y; y < box.y + box.height; y += 1) {
    for (let x = box.x; x < box.x + box.width; x += 1) {
      const u = box.width === 1 ? 0 : (x - box.x) / (box.width - 1)
      const v = box.height === 1 ? 0 : (y - box.y) / (box.height - 1)
      const topLeftCorner = top[0] as Rgb
      const topRightCorner = top[top.length - 1] as Rgb
      const bottomLeftCorner = bottom[0] as Rgb
      const bottomRightCorner = bottom[bottom.length - 1] as Rgb
      const color = coons(
        sample(top, u), sample(bottom, u), sample(left, v), sample(right, v),
        topLeftCorner, topRightCorner, bottomLeftCorner, bottomRightCorner, u, v,
      )
      writeRgb(output, width, x, y, color)
    }
  }
}

function fillFeather(
  output: Uint8Array, source: Uint8Array, width: number, height: number, box: LogoPixelBox, far: Rgb,
): void {
  for (let y = box.y; y < box.y + box.height; y += 1) {
    for (let x = box.x; x < box.x + box.width; x += 1) {
      const inward = Math.min(x - box.x, box.x + box.width - 1 - x, y - box.y, box.y + box.height - 1 - y)
      const neighbor = outsideNeighbor(source, width, height, box, x, y)
      const t = Math.max(0, Math.min(1, inward / FEATHER_PX))
      writeRgb(output, width, x, y, [
        neighbor[0] * (1 - t) + far[0] * t,
        neighbor[1] * (1 - t) + far[1] * t,
        neighbor[2] * (1 - t) + far[2] * t,
      ])
    }
  }
}

async function fillLama(
  output: Uint8Array,
  source: Uint8Array,
  width: number,
  height: number,
  box: LogoPixelBox,
  inpaint: LogoCropInpainter,
  signal: AbortSignal,
): Promise<void> {
  const left = Math.max(0, box.x - box.width)
  const top = Math.max(0, box.y - box.height)
  const right = Math.min(width, box.x + box.width * 2)
  const bottom = Math.min(height, box.y + box.height * 2)
  const cropW = right - left
  const cropH = bottom - top
  const crop = new Uint8Array(cropW * cropH * 4)
  const mask = new Uint8Array(cropW * cropH)
  for (let y = 0; y < cropH; y += 1) {
    for (let x = 0; x < cropW; x += 1) {
      const sourceIndex = ((top + y) * width + (left + x)) * 4
      const targetIndex = (y * cropW + x) * 4
      crop[targetIndex] = at(source, sourceIndex)
      crop[targetIndex + 1] = at(source, sourceIndex + 1)
      crop[targetIndex + 2] = at(source, sourceIndex + 2)
      crop[targetIndex + 3] = 255
      const inside = left + x >= box.x && left + x < box.x + box.width && top + y >= box.y && top + y < box.y + box.height
      if (inside) mask[y * cropW + x] = 255
    }
  }
  const filled = await inpaint({ rgba: crop, width: cropW, height: cropH, mask }, signal)
  if (filled.length !== crop.length) {
    throw /* plain-error: fillLama throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: logo inpaint returned a different crop size')
  }
  const delta = ringDelta(crop, filled, cropW, cropH, {
    x: box.x - left, y: box.y - top, width: box.width, height: box.height,
  })
  for (let y = box.y; y < box.y + box.height; y += 1) {
    for (let x = box.x; x < box.x + box.width; x += 1) {
      const index = ((y - top) * cropW + (x - left)) * 4
      writeRgb(output, width, x, y, [
        at(filled, index) + delta[0],
        at(filled, index + 1) + delta[1],
        at(filled, index + 2) + delta[2],
      ])
    }
  }
}

function ringDelta(before: Uint8Array, after: Uint8Array, width: number, height: number, box: LogoPixelBox): Rgb {
  let count = 0
  const sum: [number, number, number] = [0, 0, 0]
  const left = box.x - INNER_RING_PX
  const top = box.y - INNER_RING_PX
  const right = box.x + box.width + INNER_RING_PX
  const bottom = box.y + box.height + INNER_RING_PX
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      if (x < 0 || y < 0 || x >= width || y >= height) continue
      if (chebyshevOutside(x, y, box) < 1 || chebyshevOutside(x, y, box) > INNER_RING_PX) continue
      const index = (y * width + x) * 4
      sum[0] += at(before, index) - at(after, index)
      sum[1] += at(before, index + 1) - at(after, index + 1)
      sum[2] += at(before, index + 2) - at(after, index + 2)
      count += 1
    }
  }
  if (count === 0) return [0, 0, 0]
  return [sum[0] / count, sum[1] / count, sum[2] / count]
}

function outsideNeighbor(
  source: Uint8Array, width: number, height: number, box: LogoPixelBox, x: number, y: number,
): Rgb {
  const toLeft = x - box.x
  const toRight = box.x + box.width - 1 - x
  const toTop = y - box.y
  const toBottom = box.y + box.height - 1 - y
  const nearest = Math.min(toLeft, toRight, toTop, toBottom)
  let nx = x
  let ny = y
  if (nearest === toLeft) nx = box.x - 1
  else if (nearest === toRight) nx = box.x + box.width
  else if (nearest === toTop) ny = box.y - 1
  else ny = box.y + box.height
  nx = Math.max(0, Math.min(width - 1, nx))
  ny = Math.max(0, Math.min(height - 1, ny))
  const index = (ny * width + nx) * 4
  return [at(source, index), at(source, index + 1), at(source, index + 2)]
}

function edgeRow(
  rgba: Uint8Array, width: number, x0: number, y0: number, length: number, stepX: number, stepY: number,
): Rgb[] {
  const colors: Rgb[] = []
  for (let index = 0; index < length; index += 1) {
    const pixel = ((y0 + index * stepY) * width + (x0 + index * stepX)) * 4
    colors.push([at(rgba, pixel), at(rgba, pixel + 1), at(rgba, pixel + 2)])
  }
  return colors
}

function sample(colors: readonly Rgb[], unit: number): Rgb {
  if (colors.length === 1) return colors[0] as Rgb
  const scaled = Math.max(0, Math.min(1, unit)) * (colors.length - 1)
  const index = Math.floor(scaled)
  const fraction = scaled - index
  const left = colors[index] as Rgb
  const right = colors[Math.min(colors.length - 1, index + 1)] as Rgb
  return [
    left[0] * (1 - fraction) + right[0] * fraction,
    left[1] * (1 - fraction) + right[1] * fraction,
    left[2] * (1 - fraction) + right[2] * fraction,
  ]
}

function coons(top: Rgb, bottom: Rgb, left: Rgb, right: Rgb, c00: Rgb, c10: Rgb, c01: Rgb, c11: Rgb, u: number, v: number): Rgb {
  const channel = (index: 0 | 1 | 2): number => {
    const ruled = (1 - v) * rgb(top, index) + v * rgb(bottom, index)
      + (1 - u) * rgb(left, index) + u * rgb(right, index)
    const corners = (1 - u) * (1 - v) * rgb(c00, index) + u * (1 - v) * rgb(c10, index)
      + (1 - u) * v * rgb(c01, index) + u * v * rgb(c11, index)
    return ruled - corners
  }
  return [channel(0), channel(1), channel(2)]
}

function writeRgb(rgba: Uint8Array, width: number, x: number, y: number, color: Rgb): void {
  const index = (y * width + x) * 4
  rgba[index] = clampChannel(color[0])
  rgba[index + 1] = clampChannel(color[1])
  rgba[index + 2] = clampChannel(color[2])
  rgba[index + 3] = 255
}

function at(values: Uint8Array, index: number): number {
  const value = values[index]
  if (value === undefined) throw /* plain-error: at throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: logo raster is shorter than its size')
  return value
}

function rgb(color: Rgb, index: 0 | 1 | 2): number {
  return color[index]
}

function clampChannel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)))
}
