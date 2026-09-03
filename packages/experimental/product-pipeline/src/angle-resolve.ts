/**
 * Per-frame product shoot angle resolution for calibrated-shadow v2.5.
 * @module @deepseek-ai/dsh-experimental-product-pipeline/angle-resolve
 */

import type { AnglePrototypeConfig } from './angle-reference.ts'
import {
  classifyProductAnglePrototype,
  extractAnglePrototypeFeatures,
  scorePrototypeMatch,
  type AnglePrototypeBank,
  type PrototypeScoreMap,
} from './angle-prototype.ts'
import type { AngleVisionConfig } from './vision-angle.ts'
import {
  classifyProductAngleSlot12Vision,
  classifyProductAngleSlot56Vision,
  classifyProductAngleVision,
  resolveAngleVisionApiKey,
} from './vision-angle.ts'

/** How the angle slot was chosen for one main frame. */
export type AngleSource = 'manual' | 'filename' | 'prototype' | 'vision' | 'unknown'

/** Inputs for one white-master main frame. */
export interface AngleResolveInput {
  readonly masterPath: string
  readonly stem: string
  readonly originalName: string
  readonly manualAngleSlot?: number
}

/** Resolved angle for one frame before preset lookup. */
export interface ResolvedProductAngle {
  readonly angleSlot?: number
  readonly source: AngleSource
  readonly label?: string
  readonly confidence?: number
  readonly fallbackReason?: string
}

/**
 * Slots with approved presets and gold standards in `hat-ps-shadow-v2.5`.
 */
export const APPROVED_SHADOW_ANGLE_SLOTS = [1, 2, 3, 4, 5, 6] as const

// TODO(product-pipeline): 文件名/人工角度标注规范待业务确认；此处仅为临时解析器。
const LABEL_TO_SLOT = new Map<string, number>([
  ['主图斜视角', 1],
  ['左斜视角', 2],
  ['正面', 3],
  ['俯视', 4],
  ['右侧主图斜视角', 5],
  ['右斜视角', 6],
])

const FILENAME_SLOT_PATTERN = /(?:^|[_\-.])(?:slot|angle|a)-?([1-6])(?=$|[_\-.])/iu

// `右侧主图斜视角` contains `主图斜视角`; match longer labels first so slot 5 is reachable.
const LABELS_LONGEST_FIRST = [...LABEL_TO_SLOT.entries()].sort(([a], [b]) => b.length - a.length)

/**
 * Parse a provisional angle slot from stem or original filename tokens.
 * @param stem - article stem without extension.
 * @param originalName - basename from `原图/`.
 * @returns slot and label when a token matches; otherwise `undefined`.
 */
export function parseAngleFromFilename(
  stem: string,
  originalName: string,
): { readonly slot: number; readonly label: string } | undefined {
  for (const text of [stem, pathBasename(originalName)]) {
    for (const [label, slot] of LABELS_LONGEST_FIRST) {
      if (text.includes(label)) return { slot, label }
    }
    const match = FILENAME_SLOT_PATTERN.exec(text)
    if (match !== null) {
      const slot = Number(match[1])
      if (Number.isInteger(slot) && slot >= 1 && slot <= 6) {
        const manifestLabel = [...LABEL_TO_SLOT.entries()].find(([, value]) => value === slot)?.[0]
        return { slot, label: manifestLabel ?? `slot-${slot}` }
      }
    }
  }
  return undefined
}

function pathBasename(file: string): string {
  const slash = Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\'))
  const base = slash >= 0 ? file.slice(slash + 1) : file
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(0, dot) : base
}

function isValidAngleSlot(value: number | undefined): value is number {
  return value !== undefined && Number.isInteger(value) && value >= 1 && value <= 6
}

function isSlot12Dispute(scored: PrototypeScoreMap): boolean {
  return (scored.topSlot === 1 && scored.secondSlot === 2)
    || (scored.topSlot === 2 && scored.secondSlot === 1)
}

function slot12ScoresClose(scored: PrototypeScoreMap, epsilon = 0.05): boolean {
  const slot1 = scored.scores[1]
  const slot2 = scored.scores[2]
  if (slot1 === undefined || slot2 === undefined) return false
  return Math.abs(slot1 - slot2) <= epsilon
}

function isSlot56Dispute(scored: PrototypeScoreMap): boolean {
  return (scored.topSlot === 5 && scored.secondSlot === 6)
    || (scored.topSlot === 6 && scored.secondSlot === 5)
}

function slot56ScoresClose(scored: PrototypeScoreMap, epsilon = 0.05): boolean {
  const slot5 = scored.scores[5]
  const slot6 = scored.scores[6]
  if (slot5 === undefined || slot6 === undefined) return false
  return Math.abs(slot5 - slot6) <= epsilon
}

/**
 * Resolve one frame's angle from manual override or filename tokens only.
 * @param input - master path, names, and optional manual slot.
 * @returns resolved slot when annotated; otherwise `source: unknown` without calling Ark.
 */
export function resolveProductAngle(input: AngleResolveInput): ResolvedProductAngle {
  if (isValidAngleSlot(input.manualAngleSlot)) {
    return {
      angleSlot: input.manualAngleSlot,
      source: 'manual',
      confidence: 1,
      label: `manual-slot-${input.manualAngleSlot}`,
    }
  }
  const fromFilename = parseAngleFromFilename(input.stem, input.originalName)
  if (fromFilename !== undefined) {
    return {
      angleSlot: fromFilename.slot,
      source: 'filename',
      confidence: 1,
      label: fromFilename.label,
    }
  }
  return { source: 'unknown' }
}

/**
 * Resolve one frame's angle: manual, filename, local prototype, then optional Ark vision.
 * @param input - frame identity.
 * @param options - optional prototype bank, vision config, source bytes, and cancellation.
 * @returns resolved angle or a diagnostic fallback reason.
 */
export async function resolveProductAngleAsync(
  input: AngleResolveInput,
  options: {
    readonly prototype?: {
      readonly config: AnglePrototypeConfig
      readonly bank: AnglePrototypeBank
    }
    readonly vision?: AngleVisionConfig
    readonly imageBytes?: Buffer
    readonly mimeType?: string
    readonly signal?: AbortSignal
  } = {},
): Promise<ResolvedProductAngle> {
  const sync = resolveProductAngle(input)
  if (sync.angleSlot !== undefined) return sync

  let prototypeAttempt: ResolvedProductAngle | undefined
  let prototypeScores: PrototypeScoreMap | undefined
  if (options.prototype?.config.enabled === true
    && options.imageBytes !== undefined) {
    prototypeScores = scorePrototypeMatch(
      await extractAnglePrototypeFeatures(options.imageBytes),
      options.prototype.bank,
    )
    prototypeAttempt = await classifyProductAnglePrototype(
      options.prototype.config,
      options.prototype.bank,
      options.imageBytes,
    )
    if (prototypeAttempt.angleSlot !== undefined) return prototypeAttempt
  }

  const vision = options.vision
  const apiKey = vision !== undefined ? resolveAngleVisionApiKey(vision) : undefined
  const signal = options.signal
  const imageBytes = options.imageBytes
  const mimeType = options.mimeType

  if (vision?.enabled === true && apiKey !== undefined
    && imageBytes !== undefined && mimeType !== undefined) {
    if (prototypeScores !== undefined && isSlot12Dispute(prototypeScores)) {
      const slot12 = await classifyProductAngleSlot12Vision(
        vision,
        apiKey,
        imageBytes,
        mimeType,
        signal ?? AbortSignal.timeout(vision.timeoutMs),
      )
      if (slot12.angleSlot !== undefined) return slot12
    }
    if (prototypeScores !== undefined && isSlot56Dispute(prototypeScores)) {
      const slot56 = await classifyProductAngleSlot56Vision(
        vision,
        apiKey,
        imageBytes,
        mimeType,
        signal ?? AbortSignal.timeout(vision.timeoutMs),
      )
      if (slot56.angleSlot !== undefined) return slot56
    }

    const visionResult = await classifyProductAngleVision(
      vision,
      apiKey,
      imageBytes,
      mimeType,
      signal ?? AbortSignal.timeout(vision.timeoutMs),
    )
    if (visionResult.angleSlot !== undefined) {
      if (visionResult.angleSlot === 1 && prototypeScores !== undefined
        && isSlot12Dispute(prototypeScores) && slot12ScoresClose(prototypeScores)) {
        const slot12 = await classifyProductAngleSlot12Vision(
          vision,
          apiKey,
          imageBytes,
          mimeType,
          signal ?? AbortSignal.timeout(vision.timeoutMs),
        )
        if (slot12.angleSlot !== undefined) return slot12
      }
      if ((visionResult.angleSlot === 5 || visionResult.angleSlot === 6) && prototypeScores !== undefined
        && isSlot56Dispute(prototypeScores) && slot56ScoresClose(prototypeScores)) {
        const slot56 = await classifyProductAngleSlot56Vision(
          vision,
          apiKey,
          imageBytes,
          mimeType,
          signal ?? AbortSignal.timeout(vision.timeoutMs),
        )
        if (slot56.angleSlot !== undefined) return slot56
      }
      return visionResult
    }
    return {
      source: 'unknown',
      fallbackReason: visionResult.fallbackReason
        ?? prototypeAttempt?.fallbackReason
        ?? 'product-pipeline: product angle could not be resolved',
    }
  }

  if (vision?.enabled === true && apiKey === undefined) {
    return {
      source: 'unknown',
      fallbackReason: `product-pipeline: angle vision is enabled but ${vision.apiKeyEnv} is not set`,
    }
  }

  return {
    source: 'unknown',
    fallbackReason: prototypeAttempt?.fallbackReason
      ?? 'product-pipeline: product angle is unknown (no filename annotation and angle classifiers not configured)',
  }
}
