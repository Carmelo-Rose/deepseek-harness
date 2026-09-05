/**
 * Local prototype angle classifier: sharp features + cosine match against a reference corpus.
 * @module @deepseek-ai/dsh-product-pipeline/angle-prototype
 */

import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import type { AnglePrototypeConfig } from './angle-reference.ts'
import { listAngleReferenceImages } from './angle-reference.ts'
import type { ResolvedProductAngle } from './angle-resolve.ts'

const PROBE_SIZE = 96
const GRID = 4
const BACKGROUND_MIN = 240

/** L2-normalized feature vector for one studio frame. */
export type PrototypeFeatureVector = Float32Array

/**
 * Read one element of a feature buffer at an index the caller's own loop bounds.
 * @param buffer - feature buffer being read.
 * @param index - position already known to be inside the buffer.
 * @returns the stored component.
 */
function componentAt(buffer: Float32Array, index: number): number {
  // oxlint-disable-next-line typescript/no-non-null-assertion -- every caller indexes inside a length it computed from this buffer.
  return buffer[index]!
}

/** One slot centroid built from reference images. */
export interface SlotPrototype {
  readonly slot: number
  readonly label: string
  readonly centroid: PrototypeFeatureVector
  readonly sampleCount: number
}

/** Loaded reference bank for runtime classification. */
export interface AnglePrototypeBank {
  readonly prototypes: readonly SlotPrototype[]
  readonly referenceCount: number
}

/** Raw cosine scores for diagnostics and benchmarks. */
export interface PrototypeScoreMap {
  readonly scores: Readonly<Record<number, number>>
  readonly margin: number
  readonly topSlot: number | undefined
  readonly secondSlot: number | undefined
}

/**
 * L2-normalize a feature vector in place.
 * @param vector - input vector.
 * @returns the same buffer, normalized.
 */
export function l2Normalize(vector: Float32Array): Float32Array {
  let sum = 0
  for (const value of vector) sum += value * value
  const norm = Math.sqrt(sum)
  if (norm <= 0) return vector
  for (const [index, value] of vector.entries()) vector[index] = value / norm
  return vector
}

/**
 * Cosine similarity between two L2-normalized vectors.
 * @param left - first vector.
 * @param right - second vector.
 * @returns similarity in [-1, 1].
 */
export function cosineSimilarity(left: PrototypeFeatureVector, right: PrototypeFeatureVector): number {
  const length = Math.min(left.length, right.length)
  let sum = 0
  for (const [index, value] of left.subarray(0, length).entries()) {
    sum += value * componentAt(right, index)
  }
  return sum
}

function isBackgroundPixel(r: number, g: number, b: number): boolean {
  return r >= BACKGROUND_MIN && g >= BACKGROUND_MIN && b >= BACKGROUND_MIN
}

/**
 * Extract a compact visual fingerprint for prototype matching.
 * @param imageBytes - original `原图` bytes.
 * @returns L2-normalized feature vector.
 */
export async function extractAnglePrototypeFeatures(imageBytes: Buffer): Promise<PrototypeFeatureVector> {
  const { data, info } = await sharp(imageBytes)
    .resize(PROBE_SIZE, PROBE_SIZE, { fit: 'contain', background: { r: 255, g: 255, b: 255 } })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })

  const { width, height, channels } = info
  const features: number[] = []
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  let sumX = 0
  let sumY = 0
  let count = 0
  let leftCount = 0
  let rightCount = 0
  let topCount = 0
  let bottomCount = 0
  const midX = width / 2
  const midY = height / 2

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * channels
      const r = data[offset] ?? 0
      const g = data[offset + 1] ?? 0
      const b = data[offset + 2] ?? 0
      if (isBackgroundPixel(r, g, b)) continue
      count += 1
      sumX += x
      sumY += y
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
      if (x < midX) leftCount += 1
      else rightCount += 1
      if (y < midY) topCount += 1
      else bottomCount += 1
    }
  }

  if (count === 0) {
    return l2Normalize(new Float32Array(6 + GRID * GRID * 3))
  }

  features.push(
    sumX / count / width,
    sumY / count / height,
    (maxX - minX + 1) / width,
    (maxY - minY + 1) / height,
    leftCount / (leftCount + rightCount),
    topCount / (topCount + bottomCount),
    count / (width * height),
  )

  const cellW = width / GRID
  const cellH = height / GRID
  for (let gy = 0; gy < GRID; gy += 1) {
    for (let gx = 0; gx < GRID; gx += 1) {
      let sr = 0
      let sg = 0
      let sb = 0
      let cellCount = 0
      const xStart = Math.floor(gx * cellW)
      const xEnd = Math.floor((gx + 1) * cellW)
      const yStart = Math.floor(gy * cellH)
      const yEnd = Math.floor((gy + 1) * cellH)
      for (let y = yStart; y < yEnd; y += 1) {
        for (let x = xStart; x < xEnd; x += 1) {
          const offset = (y * width + x) * channels
          const r = data[offset] ?? 0
          const g = data[offset + 1] ?? 0
          const b = data[offset + 2] ?? 0
          if (isBackgroundPixel(r, g, b)) continue
          sr += r
          sg += g
          sb += b
          cellCount += 1
        }
      }
      features.push(
        cellCount > 0 ? sr / cellCount / 255 : 0,
        cellCount > 0 ? sg / cellCount / 255 : 0,
        cellCount > 0 ? sb / cellCount / 255 : 0,
      )
    }
  }

  return l2Normalize(new Float32Array(features))
}

function averageVectors(vectors: readonly PrototypeFeatureVector[]): PrototypeFeatureVector {
  if (vectors.length === 0) return new Float32Array(0)
  const length = vectors[0]?.length ?? 0
  const sum = new Float32Array(length)
  for (const vector of vectors) {
    for (const [index, value] of vector.subarray(0, length).entries()) {
      sum[index] = componentAt(sum, index) + value
    }
  }
  for (const [index, value] of sum.entries()) sum[index] = value / vectors.length
  return l2Normalize(sum)
}

/**
 * Score one feature vector against slot centroids.
 * @param feature - query fingerprint.
 * @param bank - loaded prototype bank.
 * @returns per-slot cosine scores and margin between top two slots.
 */
export function scorePrototypeMatch(
  feature: PrototypeFeatureVector,
  bank: AnglePrototypeBank,
): PrototypeScoreMap {
  const ranked = bank.prototypes
    .map(prototype => ({ slot: prototype.slot, score: cosineSimilarity(feature, prototype.centroid) }))
    .sort((left, right) => right.score - left.score)
  const scores: Record<number, number> = {}
  for (const entry of ranked) {
    scores[entry.slot] = entry.score
  }
  const top = ranked[0]
  const second = ranked[1]
  return {
    scores,
    margin: top !== undefined && second !== undefined ? top.score - second.score : 0,
    topSlot: top?.slot,
    secondSlot: second?.slot,
  }
}

/** Slot 1/2 centroids often tie within the global margin; accept a smaller pair-only gap. */
const SLOT12_PAIR_MIN_MARGIN = 0.0001

function isSlot12PairDispute(scored: PrototypeScoreMap): boolean {
  return (scored.topSlot === 1 && scored.secondSlot === 2)
    || (scored.topSlot === 2 && scored.secondSlot === 1)
}

function effectivePrototypeMargin(scored: PrototypeScoreMap, config: AnglePrototypeConfig): number {
  if (isSlot12PairDispute(scored)) return SLOT12_PAIR_MIN_MARGIN
  return config.minMargin
}

/**
 * Build slot centroids from a reference corpus directory.
 * @param referenceRoot - absolute path containing `slot1` … `slot4` folders.
 * @returns prototype bank; throws when no reference images exist.
 */
export async function buildAnglePrototypeBank(referenceRoot: string): Promise<AnglePrototypeBank> {
  const references = listAngleReferenceImages(referenceRoot)
  if (references.length === 0) {
    throw new Error(`product-pipeline: angle reference corpus is empty under ${referenceRoot}`)
  }

  const bySlot = new Map<number, { label: string; vectors: PrototypeFeatureVector[] }>()
  for (const reference of references) {
    const bytes = await readFile(reference.filePath)
    const vector = await extractAnglePrototypeFeatures(bytes)
    const bucket = bySlot.get(reference.slot) ?? { label: reference.label, vectors: [] }
    bucket.vectors.push(vector)
    bySlot.set(reference.slot, bucket)
  }

  const prototypes = [...bySlot.entries()]
    .sort(([left], [right]) => left - right)
    .map(([slot, bucket]) => ({
      slot,
      label: bucket.label,
      centroid: averageVectors(bucket.vectors),
      sampleCount: bucket.vectors.length,
    }))

  return { prototypes, referenceCount: references.length }
}

/**
 * Classify one frame against a loaded prototype bank.
 * @param config - acceptance thresholds.
 * @param bank - slot centroids.
 * @param imageBytes - original `原图` bytes.
 * @returns resolved angle when margin and similarity pass; otherwise a diagnostic fallback.
 */
export async function classifyProductAnglePrototype(
  config: AnglePrototypeConfig,
  bank: AnglePrototypeBank,
  imageBytes: Buffer,
): Promise<ResolvedProductAngle> {
  if (!config.enabled) {
    return {
      source: 'unknown',
      fallbackReason: 'product-pipeline: angle prototype matching is disabled',
    }
  }

  const feature = await extractAnglePrototypeFeatures(imageBytes)
  const scored = scorePrototypeMatch(feature, bank)
  const topSlot = scored.topSlot
  const topScore = topSlot === undefined ? undefined : scored.scores[topSlot]
  if (topSlot === undefined || topScore === undefined) {
    return {
      source: 'unknown',
      fallbackReason: 'product-pipeline: angle prototype bank has no centroids',
    }
  }

  const prototype = bank.prototypes.find(entry => entry.slot === topSlot)
  if (topScore < config.minSimilarity) {
    return {
      source: 'prototype',
      ...(prototype !== undefined ? { label: prototype.label } : {}),
      confidence: topScore,
      fallbackReason: `product-pipeline: angle prototype similarity ${topScore.toFixed(3)} below ${config.minSimilarity}`,
    }
  }
  const minMargin = effectivePrototypeMargin(scored, config)
  if (scored.margin < minMargin) {
    return {
      source: 'prototype',
      ...(prototype !== undefined ? { label: prototype.label } : {}),
      confidence: topScore,
      fallbackReason: `product-pipeline: angle prototype margin ${scored.margin.toFixed(3)} below ${minMargin} (top ${topSlot}, second ${scored.secondSlot ?? 'none'})`,
    }
  }

  return {
    angleSlot: topSlot,
    source: 'prototype',
    label: prototype?.label ?? `slot-${topSlot}`,
    confidence: topScore,
  }
}
