/**
 * On-disk angle reference corpus (`slot1`–`slot6` folders) for prototype matching.
 * @module @deepseek-ai/dsh-product-pipeline/angle-reference
 */

import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { APPROVED_SHADOW_ANGLE_SLOTS } from './angle-resolve.ts'

/**
 * Subdirectory name for one approved angle slot under {@link AnglePrototypeConfig.referenceRoot}.
 * @param slot - approved angle slot number (`slot1`–`slot6`).
 * @returns subdirectory name, e.g. `slot5`.
 */
export const ANGLE_REFERENCE_SLOT_DIR = (slot: number): string => `slot${slot}`

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp'])

/** Runtime knobs for local prototype angle matching. */
export interface AnglePrototypeConfig {
  readonly enabled: boolean
  readonly referenceRoot: string | undefined
  readonly minMargin: number
  readonly minSimilarity: number
}

/** Default minimum top1−top2 cosine margin before Ark vision is consulted. */
export const DEFAULT_ANGLE_PROTOTYPE_MIN_MARGIN = 0.02
/** Default minimum cosine similarity to accept a prototype match. */
export const DEFAULT_ANGLE_PROTOTYPE_MIN_SIMILARITY = 0.75

/** Prototype config that skips local reference matching. */
export const DISABLED_ANGLE_PROTOTYPE_CONFIG: AnglePrototypeConfig = {
  enabled: false,
  referenceRoot: undefined,
  minMargin: DEFAULT_ANGLE_PROTOTYPE_MIN_MARGIN,
  minSimilarity: DEFAULT_ANGLE_PROTOTYPE_MIN_SIMILARITY,
}

const SLOT_LABELS: Readonly<Record<number, string>> = {
  1: '主图斜视角',
  2: '左斜视角',
  3: '正面',
  4: '俯视',
  5: '右侧主图斜视角',
  6: '右斜视角',
}

/** One labelled reference image on disk. */
export interface AngleReferenceImage {
  readonly slot: number
  readonly label: string
  readonly filePath: string
  readonly fileName: string
}

/**
 * List every image under `referenceRoot/slot1` … `slot6`.
 * @param referenceRoot - absolute path to the reference corpus (e.g. `…/测试222`).
 * @returns labelled paths sorted by slot then file name.
 */
export function listAngleReferenceImages(referenceRoot: string): AngleReferenceImage[] {
  const images: AngleReferenceImage[] = []
  for (const slot of APPROVED_SHADOW_ANGLE_SLOTS) {
    const dir = path.join(referenceRoot, ANGLE_REFERENCE_SLOT_DIR(slot))
    if (!existsSync(dir)) continue
    const label = SLOT_LABELS[slot] ?? `slot-${slot}`
    for (const name of readdirSync(dir).sort((a, b) => a.localeCompare(b, 'zh-CN'))) {
      if (!IMAGE_EXT.has(path.extname(name).toLowerCase())) continue
      images.push({
        slot,
        label,
        filePath: path.join(dir, name),
        fileName: name,
      })
    }
  }
  return images
}

/** Cordis plugin config fields backed by `PRODUCT_ANGLE_REFERENCE_*` env vars. */
export interface AnglePrototypePluginConfigFromEnv {
  anglePrototypeEnabled: boolean
  angleReferenceRoot?: string
  anglePrototypeMinMargin?: number
  anglePrototypeMinSimilarity?: number
}

/**
 * Read angle-prototype plugin overrides from the process environment.
 * @returns fields suitable for `ProductPipeline` plugin config.
 */
export function readAnglePrototypePluginConfigFromEnv(): AnglePrototypePluginConfigFromEnv {
  const enabled = process.env.PRODUCT_ANGLE_PROTOTYPE_ENABLED !== 'false'
  const referenceRoot = process.env.PRODUCT_ANGLE_REFERENCE_ROOT
  const marginRaw = process.env.PRODUCT_ANGLE_PROTOTYPE_MIN_MARGIN
  const similarityRaw = process.env.PRODUCT_ANGLE_PROTOTYPE_MIN_SIMILARITY
  const minMargin = marginRaw !== undefined && marginRaw.length > 0 ? Number(marginRaw) : undefined
  const minSimilarity = similarityRaw !== undefined && similarityRaw.length > 0
    ? Number(similarityRaw)
    : undefined
  return {
    anglePrototypeEnabled: enabled,
    ...(referenceRoot !== undefined && referenceRoot.length > 0
      ? { angleReferenceRoot: referenceRoot }
      : {}),
    ...(minMargin !== undefined && Number.isFinite(minMargin) && minMargin >= 0
      ? { anglePrototypeMinMargin: minMargin }
      : {}),
    ...(minSimilarity !== undefined && Number.isFinite(minSimilarity) && minSimilarity >= 0
      ? { anglePrototypeMinSimilarity: minSimilarity }
      : {}),
  }
}

/**
 * Resolve plugin env/config fields into runtime prototype config.
 * @param fields - cordis config or env-backed overrides.
 * @returns enabled config when `referenceRoot` is set; otherwise disabled.
 */
export function resolveAnglePrototypeConfig(fields: {
  readonly anglePrototypeEnabled?: boolean | undefined
  readonly angleReferenceRoot?: string | undefined
  readonly anglePrototypeMinMargin?: number | undefined
  readonly anglePrototypeMinSimilarity?: number | undefined
}): AnglePrototypeConfig {
  const referenceRoot = fields.angleReferenceRoot
  const enabled = fields.anglePrototypeEnabled !== false
    && referenceRoot !== undefined
    && referenceRoot.length > 0
  if (!enabled) return DISABLED_ANGLE_PROTOTYPE_CONFIG
  return {
    enabled: true,
    referenceRoot,
    minMargin: fields.anglePrototypeMinMargin ?? DEFAULT_ANGLE_PROTOTYPE_MIN_MARGIN,
    minSimilarity: fields.anglePrototypeMinSimilarity ?? DEFAULT_ANGLE_PROTOTYPE_MIN_SIMILARITY,
  }
}
