/**
 * Recover colourways and macro crops from an unlabelled studio shoot.
 * Thresholds match the Workbench classifier; diagnostics are English.
 * @module @deepseek-ai/dsh-product-pipeline/classify
 */

import sharp from 'sharp'
import { forEachRgbPixel } from './rgb.ts'

/** Downscale target for measurement. */
const PROBE_WIDTH = 200
const PROBE_HEIGHT = 133

/** Macro crops occupy the frame edge; whole-article shots sit inside with margin. */
export const DETAIL_EDGE_RATIO_THRESHOLD = 0.1

/** Complete-linkage cutoff in CIE76 ΔE. */
export const COLOR_MERGE_DELTA_E = 12

/** Floor below which a frame holds no article (failed cutout / blank master). */
export const MIN_PRODUCT_COVERAGE = 0.005

const BACKGROUND_MAX_CHANNEL = 246
const BACKGROUND_MAX_CHROMA = 22

/** CIE L*a*b* triplet. */
export type Lab = readonly [L: number, a: number, b: number]

/** Product extent as a fraction of the frame. */
export interface RelativeBox {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** Mean colour, coverage, border occupancy, and box of one shot. */
export interface SourceMetric {
  readonly lab: Lab
  readonly coverage: number
  readonly edgeRatio: number
  readonly box: RelativeBox
}

/** One measured white-master path. */
export interface MeasuredSource {
  readonly path: string
  readonly metric: SourceMetric
}

/**
 * True when a frame is a whole-article shot used by 主图 and colour clustering.
 * @param metric - measured product extent and frame-edge occupancy.
 * @returns whether the shot is usable as a whole-article frame.
 */
export function isFullArticleShot(metric: SourceMetric): boolean {
  return metric.coverage >= MIN_PRODUCT_COVERAGE && metric.edgeRatio <= DETAIL_EDGE_RATIO_THRESHOLD
}

/** One colourway, hero first. */
export interface ColorGroup {
  readonly rank: number
  readonly lab: Lab
  readonly members: MeasuredSource[]
  readonly representative: MeasuredSource
}

/** Optional classifier flags. */
export interface ClassifyOptions {
  /** True when `x_`-named macros exist; they never reach the master set. */
  readonly hasNamedDetailShots?: boolean
}

/**
 * Catalogue SKU angle: the second standard frame, or the last when the shoot is short.
 * @param members - one colourway in shoot order.
 * @returns the representative frame.
 */
export function catalogueRepresentative(members: readonly MeasuredSource[]): MeasuredSource {
  const first = members[0]
  if (first === undefined) throw /* plain-error: catalogueRepresentative throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: colourway has no usable article angle')
  return members[Math.min(1, members.length - 1)] ?? first
}

/** Colourways, ordered detail crops, and human-facing warnings. */
export interface SourceClassification {
  readonly details: MeasuredSource[]
  readonly colors: ColorGroup[]
  readonly warnings: string[]
}

function srgbToLab(r: number, g: number, b: number): Lab {
  const linear = (channel: number): number => {
    const c = channel / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const [R, G, B] = [linear(r), linear(g), linear(b)]
  const x = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047
  const y = 0.2126 * R + 0.7152 * G + 0.0722 * B
  const z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883
  const f = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))]
}

/**
 * CIE76 ΔE between two Lab colours.
 * @param first - first colour.
 * @param second - second colour.
 * @returns Euclidean distance in Lab.
 */
export function deltaE(first: Lab, second: Lab): number {
  return Math.hypot(first[0] - second[0], first[1] - second[1], first[2] - second[2])
}

/**
 * Mean product colour, frame coverage and border occupancy of one white master.
 * @param file - path to a flattened JPEG/PNG master.
 * @returns the metric used by clustering and `isFullArticleShot`.
 */
export async function measureProductImage(file: string): Promise<SourceMetric> {
  const { data, info } = await sharp(file)
    .resize(PROBE_WIDTH, PROBE_HEIGHT, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const { width, height, channels } = info
  let red = 0
  let green = 0
  let blue = 0
  let product = 0
  let edgeProduct = 0
  let edgeTotal = 0
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  forEachRgbPixel(data, width, height, channels, { left: 0, top: 0, right: width, bottom: height }, (x, y, r, g, b) => {
    const isProduct = Math.max(r, g, b) < BACKGROUND_MAX_CHANNEL
      || Math.max(r, g, b) - Math.min(r, g, b) > BACKGROUND_MAX_CHROMA
    if (x < 2 || y < 2 || x >= width - 2 || y >= height - 2) {
      edgeTotal += 1
      if (isProduct) edgeProduct += 1
    }
    if (isProduct) {
      red += r
      green += g
      blue += b
      product += 1
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
    }
  })
  const whole: RelativeBox = { left: 0, top: 0, width: 1, height: 1 }
  if (product === 0) return { lab: [100, 0, 0], coverage: 0, edgeRatio: 0, box: whole }
  return {
    lab: srgbToLab(red / product, green / product, blue / product),
    coverage: product / (width * height),
    edgeRatio: edgeTotal === 0 ? 0 : edgeProduct / edgeTotal,
    box: {
      left: minX / width,
      top: minY / height,
      width: (maxX - minX + 1) / width,
      height: (maxY - minY + 1) / height,
    },
  }
}

interface Cluster {
  indices: number[]
  lab: Lab
}

function centroid(items: readonly MeasuredSource[], indices: readonly number[]): Lab {
  const total = indices.reduce<[number, number, number]>((sum, index) => {
    const lab = items[index]?.metric.lab
    if (lab === undefined) return sum
    return [sum[0] + lab[0], sum[1] + lab[1], sum[2] + lab[2]]
  }, [0, 0, 0])
  return [total[0] / indices.length, total[1] / indices.length, total[2] / indices.length]
}

/**
 * Complete-linkage clustering so a gradual run cannot chain two colourways.
 * @param items - measured whole-article shots.
 * @param threshold - merge cutoff; defaults to {@link COLOR_MERGE_DELTA_E}.
 * @returns clusters with member indices into `items`.
 */
export function clusterByColor(
  items: readonly MeasuredSource[],
  threshold = COLOR_MERGE_DELTA_E,
): { indices: number[]; lab: Lab }[] {
  let clusters: Cluster[] = items.map((item, index) => ({ indices: [index], lab: item.metric.lab }))
  for (;;) {
    let best: { a: number; b: number; distance: number } | undefined
    for (let a = 0; a < clusters.length; a += 1) {
      const leftCluster = clusters[a]
      if (leftCluster === undefined) continue
      for (let b = a + 1; b < clusters.length; b += 1) {
        const rightCluster = clusters[b]
        if (rightCluster === undefined) continue
        let widest = 0
        for (const left of leftCluster.indices) {
          const leftItem = items[left]
          if (leftItem === undefined) continue
          for (const right of rightCluster.indices) {
            const rightItem = items[right]
            if (rightItem === undefined) continue
            widest = Math.max(widest, deltaE(leftItem.metric.lab, rightItem.metric.lab))
          }
        }
        if (widest <= threshold && (best === undefined || widest < best.distance)) {
          best = { a, b, distance: widest }
        }
      }
    }
    if (best === undefined) break
    const left = clusters[best.a]
    const right = clusters[best.b]
    if (left === undefined || right === undefined) break
    const merged = [...left.indices, ...right.indices].sort((x, y) => x - y)
    const skipA = best.a
    const skipB = best.b
    clusters = clusters.filter((_, index) => index !== skipA && index !== skipB)
    clusters.push({ indices: merged, lab: centroid(items, merged) })
  }
  return clusters.map(cluster => ({ indices: [...cluster.indices].sort((a, b) => a - b), lab: cluster.lab }))
}

/**
 * Recover colourways and macro crops from measured white masters.
 * @param measured - one metric per master path.
 * @param options - named-detail flag so warnings match what the run will publish.
 * @returns ranked colourways, ordered detail crops, and warnings.
 */
export function classifySources(
  measured: readonly MeasuredSource[],
  options: ClassifyOptions = {},
): SourceClassification {
  const warnings: string[] = []
  const blank = measured.filter(item => item.metric.coverage < MIN_PRODUCT_COVERAGE)
  if (blank.length > 0) {
    warnings.push(
      `${blank.length} white master(s) are nearly blank (likely a failed cutout) and were excluded from colour clustering`,
    )
  }
  const usable = measured.filter(item => item.metric.coverage >= MIN_PRODUCT_COVERAGE)
  const details = usable.filter(item => !isFullArticleShot(item.metric))
  const fullShots = usable.filter(item => isFullArticleShot(item.metric))
  if (fullShots.length === 0) {
    throw /* plain-error: classifySources throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: no usable whole-article shot in 原图; every frame is a macro crop or blank')
  }

  const clusters = clusterByColor(fullShots)
  const nearestCluster = (lab: Lab): number => {
    let nearest = 0
    let distance = Number.POSITIVE_INFINITY
    clusters.forEach((cluster, index) => {
      const candidate = deltaE(lab, cluster.lab)
      if (candidate < distance) {
        distance = candidate
        nearest = index
      }
    })
    return nearest
  }

  const detailVotes = new Map<number, number>()
  for (const detail of details) {
    const nearest = nearestCluster(detail.metric.lab)
    detailVotes.set(nearest, (detailVotes.get(nearest) ?? 0) + 1)
  }

  const ranked = clusters
    .map((cluster, index) => ({ ...cluster, index, votes: detailVotes.get(index) ?? 0 }))
    .sort((a, b) => b.votes - a.votes || b.indices.length - a.indices.length || a.lab[0] - b.lab[0])
  const rankByClusterIndex = new Map(ranked.map((cluster, rank) => [cluster.index, rank] as const))

  if (details.length === 0 && options.hasNamedDetailShots !== true) {
    warnings.push(
      'no macro crops in 原图; hero colour is the colourway with the most frames; detail layouts will use whole-article shots',
    )
  } else if (details.length === 0) {
    warnings.push(
      'hero colour is the colourway with the most frames (x_ named macros supply detail shots and are excluded from clustering)',
    )
  }
  const sizes = new Set(ranked.map(cluster => cluster.indices.length))
  if (sizes.size > 1) {
    warnings.push(
      `colourways have unequal frame counts (${ranked.map(cluster => cluster.indices.length).join('/')}); check for missing or discarded shots`,
    )
  }

  const detailRank = new Map(
    details.map(item => [item, rankByClusterIndex.get(nearestCluster(item.metric.lab)) ?? 0] as const),
  )
  const orderedDetails = [...details].sort((a, b) =>
    (detailRank.get(a) ?? 0) - (detailRank.get(b) ?? 0) || (b.metric.coverage - a.metric.coverage))

  return {
    details: orderedDetails,
    colors: ranked.map((cluster, rank) => {
      const members = cluster.indices.flatMap((index) => {
        const member = fullShots[index]
        return member === undefined ? [] : [member]
      })
      return { rank, lab: cluster.lab, members, representative: catalogueRepresentative(members) }
    }),
    warnings,
  }
}

/**
 * Crop a shot to the article plus padding, so letterboxing later does not shrink it.
 * @param file - raster path.
 * @param box - relative product extent.
 * @param padding - extra margin as a fraction of the frame.
 * @param options - request a lossless PNG intermediate when another encoder follows.
 * @returns the cropped raster.
 */
export async function cropToProduct(
  file: string,
  box: RelativeBox,
  padding = 0.04,
  options: { readonly lossless?: boolean } = {},
): Promise<Buffer> {
  const image = sharp(file)
  const { width, height } = await image.metadata()
  if (!width || !height) {
    throw /* plain-error: cropToProduct throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: cannot read image size: ${file}`)
  }
  const left = Math.max(0, Math.round((box.left - padding) * width))
  const top = Math.max(0, Math.round((box.top - padding) * height))
  const right = Math.min(width, Math.round((box.left + box.width + padding) * width))
  const bottom = Math.min(height, Math.round((box.top + box.height + padding) * height))
  const cropped = right - left < 8 || bottom - top < 8
    ? image : image.extract({ left, top, width: right - left, height: bottom - top })
  return options.lossless === true ? cropped.png().toBuffer() : cropped.toBuffer()
}

/**
 * Share of a generated frame within `tolerance` CIE76 ΔE of `target`.
 * @param file - generated slot path.
 * @param target - colourway Lab.
 * @param tolerance - ΔE cutoff.
 * @returns matched pixel ratio.
 */
export async function measureColorPresence(file: string, target: Lab, tolerance: number): Promise<number> {
  const { data, info } = await sharp(file)
    .resize(PROBE_WIDTH, PROBE_HEIGHT, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  let matched = 0
  forEachRgbPixel(data, info.width, info.height, info.channels, {
    left: 0,
    top: 0,
    right: info.width,
    bottom: info.height,
  }, (_x, _y, r, g, b) => {
    const lab = srgbToLab(r, g, b)
    if (deltaE(lab, target) <= tolerance) matched += 1
  })
  return matched / (info.width * info.height)
}

/**
 * Spread `slotCount` model slots across colourways; remainder goes to hero ranks.
 * @param colorCount - classified colourway count.
 * @param slotCount - paid model slot count.
 * @returns colour rank per slot index.
 */
export function allocateModelSlots(colorCount: number, slotCount: number): number[] {
  if (colorCount <= 1) return Array.from({ length: slotCount }, () => 0)
  const usable = Math.min(colorCount, slotCount)
  const base = Math.floor(slotCount / usable)
  const remainder = slotCount % usable
  const allocation: number[] = []
  for (let rank = 0; rank < usable; rank += 1) {
    const share = base + (rank < remainder ? 1 : 0)
    for (let n = 0; n < share; n += 1) allocation.push(rank)
  }
  return allocation
}

/**
 * Measure then classify a folder's white-master set.
 * @param masters - paths to flattened masters.
 * @param options - named-detail flag.
 * @returns the classification.
 */
export async function classifyProductSources(
  masters: readonly string[],
  options: ClassifyOptions = {},
): Promise<SourceClassification> {
  const measured = await Promise.all(
    masters.map(async file => ({ path: file, metric: await measureProductImage(file) })),
  )
  return classifySources(measured, options)
}
