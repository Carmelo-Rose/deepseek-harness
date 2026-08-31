/**
 * Per-frame product shoot angle resolution for calibrated-shadow v2.5.
 * @module @deepseek-ai/dsh-experimental-product-pipeline/angle-resolve
 */

import type { AngleVisionConfig } from './vision-angle.ts'
import { classifyProductAngleVision, resolveAngleVisionApiKey } from './vision-angle.ts'

/** How the angle slot was chosen for one main frame. */
export type AngleSource = 'manual' | 'filename' | 'vision' | 'unknown'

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
 * Slot 5/6 are reserved for future presets; see {@link isPendingShadowAngleSlot}.
 */
export const APPROVED_SHADOW_ANGLE_SLOTS = [1, 2, 3, 4] as const

/**
 * Slots 5/6 have no approved preset, gold standards, or regression assets yet.
 * Callers keep WhiteField V1 without recording `fallbackReason` until those ship.
 * @param angleSlot - frame angle slot to test.
 * @returns whether the slot still waits for its approved preset.
 */
export function isPendingShadowAngleSlot(angleSlot: number): boolean {
  return angleSlot === 5 || angleSlot === 6
}

// TODO(product-pipeline): 文件名/人工角度标注规范待业务确认；此处仅为临时解析器。
const LABEL_TO_SLOT = new Map<string, number>([
  ['主图斜视角', 1],
  ['左斜视角', 2],
  ['正面', 3],
  ['俯视', 4],
])

const FILENAME_SLOT_PATTERN = /(?:^|[_\-.])(?:slot|angle|a)-?([1-6])(?=$|[_\-.])/iu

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
    for (const [label, slot] of LABEL_TO_SLOT) {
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
 * Resolve one frame's angle: manual, filename, then optional Ark vision.
 * @param input - frame identity.
 * @param options - optional vision config, source bytes, and cancellation.
 * @returns resolved angle or a diagnostic fallback reason.
 */
export async function resolveProductAngleAsync(
  input: AngleResolveInput,
  options: {
    readonly vision?: AngleVisionConfig
    readonly imageBytes?: Buffer
    readonly mimeType?: string
    readonly signal?: AbortSignal
  } = {},
): Promise<ResolvedProductAngle> {
  const sync = resolveProductAngle(input)
  if (sync.angleSlot !== undefined) return sync

  const vision = options.vision
  const apiKey = vision !== undefined ? resolveAngleVisionApiKey(vision) : undefined
  if (vision?.enabled !== true || apiKey === undefined
    || options.imageBytes === undefined || options.mimeType === undefined) {
    return {
      source: 'unknown',
      fallbackReason: vision?.enabled === true && apiKey === undefined
        ? `product-pipeline: angle vision is enabled but ${vision.apiKeyEnv} is not set`
        : 'product-pipeline: product angle is unknown (no filename annotation and vision not configured)',
    }
  }

  return await classifyProductAngleVision(
    vision,
    apiKey,
    options.imageBytes,
    options.mimeType,
    options.signal ?? AbortSignal.timeout(vision.timeoutMs),
  )
}
