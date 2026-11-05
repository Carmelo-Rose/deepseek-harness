/** Pixel comparison of a localized flat Logo against operator-approved references. */
import type { Buffer } from 'node:buffer'
import pixelmatch from 'pixelmatch'
import sharp from 'sharp'
import type { ComplianceBox } from './types.ts'

/** Explicit localization, image-quality and comparison limits. */
export interface LogoMatchSettings {
  /** Width used for uniformly scaled pattern comparisons. */
  readonly sampleWidth: number
  /**
   * Maximum normalized RGB distance from a Logo's dominant foreground color for a pixel to belong to it. The reference
   * color locates a Logo first; only when it finds no pixel nearby is the area's own foreground color used.
   */
  readonly colorTolerance: number
  /** Maximum normalized RGB distance between the located Logo's dominant color and the reference color. */
  readonly maxForegroundColorDistance: number
  /** Minimum height of a separate part, such as one letter, relative to the tallest part of a multi-part Logo. */
  readonly minPartHeightRatio: number
  /** Per-pixel perceptual color tolerance passed to pixelmatch. */
  readonly pixelThreshold: number
  /** Maximum fraction of changed pixels across the Logo or its silhouette. */
  readonly maxDifferenceRatio: number
  /** Side length of the local difference window in comparison pixels. */
  readonly localWindowSize: number
  /** Maximum changed-pixel fraction in any local window. */
  readonly maxLocalDifferenceRatio: number
  /** Search extension on each side, relative to the supplied region dimensions. */
  readonly searchPaddingRatio: number
  /** Minimum intersection-over-union of the compared rectangle and its supporting observation. */
  readonly minRegionOverlapRatio: number
  /** Minimum original-image width and height required for a readable Logo. */
  readonly minSourceWidth: number
  /** Maximum relative aspect-ratio change before comparison. */
  readonly maxAspectRatioError: number
  /** Maximum original-pixel adjustment of position and width after an initial mismatch. */
  readonly alignmentSearchPixels: number
  /** Maximum decoded pixels in a reference or one localization search. */
  readonly maxSearchPixels: number
}

/** Prepared reference pixels and its complete silhouette, including enclosed lettering. */
export interface LogoReference {
  readonly id: string
  readonly width: number
  readonly height: number
  readonly aspectRatio: number
  readonly data: Uint8Array
  readonly silhouette: Uint8Array
  readonly outline: Uint8Array
  readonly foregroundMask: Uint8Array
  readonly foreground: readonly [number, number, number]
  /** Separate foreground parts, such as the letters of a wordmark; one part is a single connected mark. */
  readonly parts: number
}

/** Measured differences after uniform scale normalization. */
export interface LogoDifference {
  readonly differenceRatio: number
  readonly localDifferenceRatio: number
  readonly outlineDifferenceRatio: number
  /** Dominant foreground color of the located Logo in original pixels. */
  readonly color: readonly [number, number, number]
  /** Normalized RGB distance between `color` and the reference foreground color. */
  readonly colorDistance: number
}

/** A match covers only the returned source rectangle; a non-match does not establish a policy violation. */
export type LogoComparisonResult =
  | ({ readonly kind: 'match'; readonly referenceId: string; readonly box: ComplianceBox } & LogoDifference)
  | ({ readonly kind: 'different'; readonly referenceId: string; readonly box: ComplianceBox } & LogoDifference)
  | { readonly kind: 'unreadable'; readonly reason: 'no-reference' | 'search-limit' | 'no-region' | 'ambiguous' | 'cropped' | 'too-small' }

interface Pixels { readonly data: Buffer; readonly width: number; readonly height: number }
interface Region extends ComplianceBox { readonly pixels: number }
interface NormalizedPixels extends Pixels {
  readonly silhouette: Uint8Array
  readonly outline: Uint8Array
  readonly foregroundMask: Uint8Array
  readonly color: readonly [number, number, number]
}

function dominantColor(data: Uint8Array): readonly [number, number, number] {
  const color = dominantOpaqueColor(data)
  if (color === undefined) throw new Error('Logo reference contains no opaque pixels')
  return color
}

/** The average color of the most populated 16-level RGB bucket among opaque pixels; undefined without any. */
function dominantOpaqueColor(data: Uint8Array): readonly [number, number, number] | undefined {
  const buckets = new Map<number, { count: number; red: number; green: number; blue: number }>()
  for (let offset = 0; offset < data.length; offset += 4) {
    if (data[offset + 3] === 0) continue
    const red = data[offset] ?? 0, green = data[offset + 1] ?? 0, blue = data[offset + 2] ?? 0
    const key = (red >> 4) * 256 + (green >> 4) * 16 + (blue >> 4)
    const bucket = buckets.get(key) ?? { count: 0, red: 0, green: 0, blue: 0 }
    bucket.count++
    bucket.red += red; bucket.green += green; bucket.blue += blue
    buckets.set(key, bucket)
  }
  const bucket = [...buckets.values()].sort((left, right) => right.count - left.count)[0]
  return bucket === undefined ? undefined : [bucket.red / bucket.count, bucket.green / bucket.count, bucket.blue / bucket.count]
}

function foregroundMask(pixels: Pixels, color: readonly [number, number, number], tolerance: number): Uint8Array {
  const mask = new Uint8Array(pixels.width * pixels.height)
  const maximum = tolerance * tolerance * 3 * 255 * 255
  for (let index = 0; index < mask.length; index++) {
    const offset = index * 4
    const red = pixels.data.readUInt8(offset) - color[0]
    const green = pixels.data.readUInt8(offset + 1) - color[1]
    const blue = pixels.data.readUInt8(offset + 2) - color[2]
    if (pixels.data.readUInt8(offset + 3) !== 0 && red * red + green * green + blue * blue <= maximum) mask[index] = 1
  }
  return mask
}

function connectedRegions(mask: Uint8Array, width: number, height: number): Region[] {
  const visited = new Uint8Array(mask.length)
  const queue = new Int32Array(mask.length)
  const regions: Region[] = []
  for (let index = 0; index < mask.length; index++) {
    if (mask[index] === 0 || visited[index] !== 0) continue
    let read = 0, end = 1
    queue[0] = index; visited[index] = 1
    let left = width, top = height, right = 0, bottom = 0
    for (const current of queue) {
      if (read >= end) break
      read++
      const x = current % width, y = Math.floor(current / width)
      left = Math.min(left, x); right = Math.max(right, x)
      top = Math.min(top, y); bottom = Math.max(bottom, y)
      for (const adjacent of [x > 0 ? current - 1 : -1, x + 1 < width ? current + 1 : -1,
        y > 0 ? current - width : -1, y + 1 < height ? current + width : -1]) {
        if (adjacent < 0 || mask[adjacent] === 0 || visited[adjacent] !== 0) continue
        visited[adjacent] = 1; queue[end++] = adjacent
      }
    }
    regions.push({ x: left, y: top, width: right - left + 1, height: bottom - top + 1, pixels: end })
  }
  return regions
}

function enclosedSilhouette(mask: Uint8Array, width: number, height: number): Uint8Array {
  const outside = new Uint8Array(mask.length)
  const queue = new Int32Array(mask.length)
  let read = 0, end = 0
  const add = (index: number): void => {
    if (mask[index] !== 0 || outside[index] !== 0) return
    outside[index] = 1; queue[end++] = index
  }
  for (let x = 0; x < width; x++) { add(x); add((height - 1) * width + x) }
  for (let y = 0; y < height; y++) { add(y * width); add(y * width + width - 1) }
  for (const index of queue) {
    if (read >= end) break
    read++
    const x = index % width, y = Math.floor(index / width)
    if (x > 0) add(index - 1)
    if (x + 1 < width) add(index + 1)
    if (y > 0) add(index - width)
    if (y + 1 < height) add(index + width)
  }
  return outside.map(value => value === 0 ? 1 : 0)
}

function colorDistance(left: readonly [number, number, number], right: readonly [number, number, number]): number {
  return Math.hypot(left[0] - right[0], left[1] - right[1], left[2] - right[2]) / (Math.sqrt(3) * 255)
}

/** One rectangle around the given parts; its pixel count is their combined foreground. */
function unionRegion(parts: readonly Region[]): Region | undefined {
  if (parts.length === 0) return undefined
  const left = Math.min(...parts.map(part => part.x)), top = Math.min(...parts.map(part => part.y))
  const right = Math.max(...parts.map(part => part.x + part.width)), bottom = Math.max(...parts.map(part => part.y + part.height))
  return { x: left, y: top, width: right - left, height: bottom - top, pixels: parts.reduce((total, part) => total + part.pixels, 0) }
}

/** Components tall enough to be a part of a multi-part Logo; shorter specks are noise. */
function logoParts(regions: readonly Region[], settings: LogoMatchSettings): Region[] {
  const tallest = Math.max(0, ...regions.map(region => region.height))
  return regions.filter(region => region.height >= tallest * settings.minPartHeightRatio)
}

function regionOverlapRatio(left: ComplianceBox, right: ComplianceBox): number {
  const width = Math.max(0, Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x))
  const height = Math.max(0, Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y))
  const intersection = width * height
  return intersection / (left.width * left.height + right.width * right.height - intersection)
}

/**
 * Dominant color of the opaque pixels that differ from the search area's background, the most common color on its
 * outer edge. Locates a flat Logo whose color is too far from the standard for `foregroundMask` to find it.
 */
function foregroundColor(pixels: Pixels, tolerance: number): readonly [number, number, number] | undefined {
  const edge = new Uint8Array(pixels.width * pixels.height * 4)
  for (let y = 0; y < pixels.height; y++) {
    for (let x = 0; x < pixels.width; x++) {
      if (x > 1 && y > 1 && x < pixels.width - 2 && y < pixels.height - 2) continue
      const offset = (y * pixels.width + x) * 4
      edge.set(pixels.data.subarray(offset, offset + 4), offset)
    }
  }
  // A transparent edge is itself the background, so every opaque pixel is foreground.
  const background = dominantOpaqueColor(edge)
  const different = new Uint8Array(pixels.data.length)
  for (let offset = 0; offset < pixels.data.length; offset += 4) {
    if (pixels.data.readUInt8(offset + 3) === 0) continue
    const apart = background === undefined || colorDistance(
      [pixels.data.readUInt8(offset), pixels.data.readUInt8(offset + 1), pixels.data.readUInt8(offset + 2)], background) > tolerance
    if (apart) different.set(pixels.data.subarray(offset, offset + 4), offset)
  }
  return dominantOpaqueColor(different)
}

/**
 * Crop `region`, keep the pixels near `maskColor` as the Logo, repaint them in `paintColor` and resample to the
 * reference size. The color measured before repainting is returned as `color`.
 */
async function normalized(
  pixels: Pixels, region: ComplianceBox, width: number, height: number,
  maskColor: readonly [number, number, number], paintColor: readonly [number, number, number], settings: LogoMatchSettings,
): Promise<NormalizedPixels> {
  const crop = await sharp(pixels.data, { raw: { width: pixels.width, height: pixels.height, channels: 4 } })
    .extract({ left: region.x, top: region.y, width: region.width, height: region.height }).raw().toBuffer()
  const source = { data: crop, width: region.width, height: region.height }
  const foreground = foregroundMask(source, maskColor, settings.colorTolerance)
  const masked = Uint8Array.from(crop)
  for (let index = 0; index < foreground.length; index++) {
    if (foreground[index] === 0) masked[index * 4 + 3] = 0
    // Shape comparison uses the reference color; the measured color is checked separately.
    else crop.set(paintColor.map(Math.round), index * 4)
  }
  const measured = foreground.includes(1) ? dominantColor(masked) : maskColor
  const alpha = new Uint8Array(region.width * region.height)
  for (let index = 0; index < alpha.length; index++) alpha[index] = crop[index * 4 + 3] === 0 ? 0 : 1
  const outline = enclosedSilhouette(foreground, source.width, source.height)
  const silhouette = alpha.includes(0) ? alpha : outline
  const data = await sharp(crop, { raw: { width: region.width, height: region.height, channels: 4 } })
    .removeAlpha().resize(width, height, { fit: 'contain', background: '#000000' }).ensureAlpha().raw().toBuffer()
  const resizedMask = await sharp(silhouette, { raw: { width: region.width, height: region.height, channels: 1 } })
    .resize(width, height, { fit: 'contain', kernel: 'nearest', background: '#000000' }).greyscale().raw().toBuffer()
  const resizedForeground = await sharp(foreground, { raw: { width: region.width, height: region.height, channels: 1 } })
    .resize(width, height, { fit: 'contain', kernel: 'nearest', background: '#000000' }).greyscale().raw().toBuffer()
  const resizedOutline = await sharp(outline, { raw: { width: region.width, height: region.height, channels: 1 } })
    .resize(width, height, { fit: 'contain', kernel: 'nearest', background: '#000000' }).greyscale().raw().toBuffer()
  return { data, width, height, silhouette: resizedMask, outline: resizedOutline, foregroundMask: resizedForeground, color: measured }
}

/**
 * Prepare a tightly cropped approved Logo, either one connected mark or separate letters of one wordmark; invalid
 * reference images reject configuration.
 * @param id - Operator-defined reference name.
 * @param bytes - Immutable reference image bytes.
 * @param settings - Explicit localization and comparison limits.
 * @param maxImagePixels - Decoder pixel admission limit.
 * @returns Normalized pixels and a foreground-derived silhouette.
 */
export async function prepareLogoReference(
  id: string, bytes: Uint8Array, settings: LogoMatchSettings, maxImagePixels: number,
): Promise<LogoReference> {
  const image = sharp(bytes, { limitInputPixels: Math.min(maxImagePixels, settings.maxSearchPixels) })
    .rotate().toColourspace('srgb').ensureAlpha()
  const { data, info } = await image.raw().toBuffer({ resolveWithObject: true })
  const pixels = { data, width: info.width, height: info.height }
  const foreground = dominantColor(data)
  const mask = foregroundMask(pixels, foreground, settings.colorTolerance)
  const parts = logoParts(connectedRegions(mask, info.width, info.height), settings)
  const region = unionRegion(parts)
  if (region === undefined || region.width < settings.minSourceWidth || region.height < settings.minSourceWidth) {
    throw new Error('Logo reference must contain one complete foreground region')
  }
  if (region.pixels === region.width * region.height) throw new Error('Logo reference contains no distinguishable pattern')
  const height = Math.round(settings.sampleWidth * region.height / region.width)
  if (settings.sampleWidth * height > settings.maxSearchPixels) throw new Error('Logo reference exceeds comparison pixel limit')
  const { color: _measured, ...result } = await normalized(pixels, region, settings.sampleWidth, height, foreground, foreground, settings)
  return { id, ...result, foreground, parts: parts.length, aspectRatio: region.width / region.height }
}

/** Foreground pixels with no counterpart within one pixel in the other mask, so resampling offsets of thin strokes are not changes. */
function unmatchedStrokes(reference: Uint8Array, candidate: Uint8Array, width: number, height: number): Uint8Array {
  const near = (mask: Uint8Array, x: number, y: number): boolean => {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy
        if (nx >= 0 && ny >= 0 && nx < width && ny < height && mask[ny * width + nx] !== 0) return true
      }
    }
    return false
  }
  const changed = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x
      if (reference[index] !== 0 && !near(candidate, x, y) || candidate[index] !== 0 && !near(reference, x, y)) changed[index] = 1
    }
  }
  return changed
}

function densestWindow(changed: Uint8Array, width: number, height: number, size: number): number {
  const sums = new Int32Array((width + 1) * (height + 1))
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      sums[(y + 1) * (width + 1) + x + 1] = (changed[y * width + x] ?? 0) + (sums[y * (width + 1) + x + 1] ?? 0)
        + (sums[(y + 1) * (width + 1) + x] ?? 0) - (sums[y * (width + 1) + x] ?? 0)
    }
  }
  let densest = 0
  for (let y = 0; y + size <= height; y++) {
    for (let x = 0; x + size <= width; x++) {
      const at = (row: number, column: number): number => sums[row * (width + 1) + column] ?? 0
      densest = Math.max(densest, at(y + size, x + size) - at(y, x + size) - at(y + size, x) + at(y, x))
    }
  }
  return densest
}

/** Letter shapes of a multi-part wordmark; color is measured separately and the background is not compared. */
function wordmarkDifferences(reference: LogoReference, candidate: NormalizedPixels, settings: LogoMatchSettings): LogoDifference {
  const count = (mask: Uint8Array): number => mask.reduce((total, value) => total + (value === 0 ? 0 : 1), 0)
  const strokes = unmatchedStrokes(reference.foregroundMask, candidate.foregroundMask, reference.width, reference.height)
  const outline = unmatchedStrokes(reference.outline, candidate.outline, reference.width, reference.height)
  const area = count(reference.foregroundMask)
  const localWindowSize = Math.min(settings.localWindowSize, reference.width, reference.height)
  return { differenceRatio: count(strokes) / area, outlineDifferenceRatio: count(outline) / area,
    localDifferenceRatio: densestWindow(strokes, reference.width, reference.height, localWindowSize) / (localWindowSize * localWindowSize),
    color: candidate.color, colorDistance: colorDistance(candidate.color, reference.foreground) }
}

function differences(reference: LogoReference, candidate: NormalizedPixels, settings: LogoMatchSettings): LogoDifference {
  if (reference.parts > 1) return wordmarkDifferences(reference, candidate, settings)
  const color = candidate.color
  const ignoreMask = reference.silhouette.map(value => value === 0 ? 1 : 0)
  const area = reference.silhouette.reduce((count, value) => count + (value === 0 ? 0 : 1), 0)
  const referenceData = Uint8Array.from(reference.data)
  const candidateData = Uint8Array.from(candidate.data)
  for (let index = 0; index < ignoreMask.length; index++) {
    if (reference.silhouette[index] !== 0 || reference.outline[index] === 0) continue
    ignoreMask[index] = 0
    const value = candidate.foregroundMask[index] === 0 ? 255 : 0
    for (let channel = 0; channel < 3; channel++) {
      referenceData[index * 4 + channel] = 255
      candidateData[index * 4 + channel] = value
    }
    referenceData[index * 4 + 3] = 255; candidateData[index * 4 + 3] = 255
  }
  const options = { threshold: settings.pixelThreshold, includeAA: false, checkerboard: false, ignoreMask }
  const differenceRatio = pixelmatch(referenceData, candidateData, undefined, reference.width, reference.height, options) / area
  const localWindowSize = Math.min(settings.localWindowSize, reference.width, reference.height)
  const localDifferenceRatio = pixelmatch(referenceData, candidateData, undefined, reference.width, reference.height,
    { ...options, windowSize: localWindowSize }) / (localWindowSize * localWindowSize)
  let changedOutline = 0
  for (let index = 0; index < reference.silhouette.length; index++) {
    if ((reference.outline[index] !== 0) !== (candidate.outline[index] !== 0)) changedOutline++
  }
  return { differenceRatio, localDifferenceRatio, outlineDifferenceRatio: changedOutline / area,
    color, colorDistance: colorDistance(color, reference.foreground) }
}

/**
 * Refine a supported Logo region and compare its pixels with approved references.
 * @param image - Original material bytes; decoder failures reject the operation.
 * @param candidateBox - Approximate original-image region supported by a recorded Logo observation.
 * @param references - Prepared approved Logos; an empty list returns unreadable.
 * @param settings - Explicit localization and comparison limits.
 * @param maxImagePixels - Decoder pixel admission limit.
 * @returns Measured match, measured difference, or a reason comparison could not finish.
 */
export async function compareLogo(
  image: Uint8Array, candidateBox: ComplianceBox, references: readonly LogoReference[],
  settings: LogoMatchSettings, maxImagePixels: number,
): Promise<LogoComparisonResult> {
  if (references.length === 0) return { kind: 'unreadable', reason: 'no-reference' }
  const pipeline = sharp(image, { limitInputPixels: maxImagePixels })
  const metadata = await pipeline.metadata()
  const rotated = metadata.orientation !== undefined && metadata.orientation >= 5
  const width = rotated ? metadata.height : metadata.width
  const height = rotated ? metadata.width : metadata.height
  if (!width || !height) return { kind: 'unreadable', reason: 'no-region' }
  const left = Math.max(0, Math.floor(candidateBox.x - candidateBox.width * settings.searchPaddingRatio))
  const top = Math.max(0, Math.floor(candidateBox.y - candidateBox.height * settings.searchPaddingRatio))
  const right = Math.min(width, Math.ceil(candidateBox.x + candidateBox.width * (1 + settings.searchPaddingRatio)))
  const bottom = Math.min(height, Math.ceil(candidateBox.y + candidateBox.height * (1 + settings.searchPaddingRatio)))
  if (right <= left || bottom <= top) return { kind: 'unreadable', reason: 'no-region' }
  if ((right - left) * (bottom - top) > settings.maxSearchPixels) return { kind: 'unreadable', reason: 'search-limit' }
  const { data, info } = await pipeline.rotate().extract({ left, top, width: right - left, height: bottom - top })
    .toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const pixels = { data, width: info.width, height: info.height }
  let best: Extract<LogoComparisonResult, { kind: 'different' }> | undefined
  let unreadable: Extract<LogoComparisonResult, { kind: 'unreadable' }>['reason'] = 'no-region'
  for (const reference of references) {
    const near = (color: readonly [number, number, number]): Region[] =>
      connectedRegions(foregroundMask(pixels, color, settings.colorTolerance), info.width, info.height)
        .filter(region => regionOverlapRatio({ ...region, x: region.x + left, y: region.y + top }, candidateBox) > 0)
    let maskColor = reference.foreground
    let regions = near(maskColor)
    // A Logo recolored beyond the tolerance has no pixel in the standard color; locate it by its own color instead.
    // Such a Logo is reported only when its shapes match the standard, so the color change is measured, never assumed.
    const recolored = regions.length === 0 ? foregroundColor(pixels, settings.colorTolerance) : undefined
    if (recolored !== undefined && colorDistance(recolored, reference.foreground) > settings.colorTolerance) {
      maskColor = recolored
      regions = near(maskColor)
    }
    const recoloredSearch = maskColor !== reference.foreground
    // A multi-part reference is located as the rectangle around its parts; a single-part one must stay one connected mark.
    const located = reference.parts === 1 ? regions : [unionRegion(logoParts(regions, settings))].filter(region => region !== undefined)
    const readable = located.filter(region => region.width >= settings.minSourceWidth && region.height >= settings.minSourceWidth)
    if (readable.length > 1) { unreadable = 'ambiguous'; continue }
    const region = readable[0]
    if (region === undefined) { if (regions.length > 0) unreadable = 'too-small'; continue }
    if (region.x === 0 || region.y === 0 || region.x + region.width === info.width || region.y + region.height === info.height) {
      unreadable = 'cropped'; continue
    }
    const ratioError = Math.abs(region.width / region.height / reference.aspectRatio - 1)
    if (ratioError > settings.maxAspectRatioError) continue
    const candidates: ComplianceBox[] = [region]
    const radius = settings.alignmentSearchPixels
    for (let widthDelta = -radius; widthDelta <= radius; widthDelta++) {
      const candidateWidth = region.width + widthDelta
      const candidateHeight = Math.round(candidateWidth / reference.aspectRatio)
      for (let xDelta = -radius; xDelta <= radius; xDelta++) for (let yDelta = -radius; yDelta <= radius; yDelta++) {
        const x = region.x + xDelta, y = region.y + yDelta
        if (x < 0 || y < 0 || x + candidateWidth > info.width || y + candidateHeight > info.height) continue
        candidates.push({ x, y, width: candidateWidth, height: candidateHeight })
      }
    }
    for (const selected of candidates) {
      const selectedBox = { x: selected.x + left, y: selected.y + top, width: selected.width, height: selected.height }
      if (regionOverlapRatio(selectedBox, candidateBox) < settings.minRegionOverlapRatio) continue
      const candidate = await normalized(pixels, selected, reference.width, reference.height, maskColor, reference.foreground, settings)
      const metrics = differences(reference, candidate, settings)
      if (metrics.differenceRatio <= settings.maxDifferenceRatio && metrics.outlineDifferenceRatio <= settings.maxDifferenceRatio
        && metrics.localDifferenceRatio <= settings.maxLocalDifferenceRatio) {
        return { kind: 'match', referenceId: reference.id, box: selectedBox, ...metrics }
      }
      if (recoloredSearch) continue
      if (best === undefined || metrics.differenceRatio < best.differenceRatio) {
        best = { kind: 'different', referenceId: reference.id, box: selectedBox, ...metrics }
      }
    }
  }
  return best ?? { kind: 'unreadable', reason: unreadable }
}
