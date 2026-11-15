/**
 * localStorage key for the per-session Image2 settings the mode store already writes.
 * Mode engagement itself lives in the composer tool-focus record.
 */
import {
  IMAGE2_ASPECT_RATIOS, IMAGE2_VARIANT_COUNTS, isImage2ModelSelection,
  type Image2AspectRatio, type Image2ModelSelection, type Image2VariantCount,
} from '@deepseek-ai/dsh-image2-mode/types'

/** Prefix of the v11 Image2 mode store. The store appends `.${sessionId}`. */
export const IMAGE2_PARAMS_STORAGE_PREFIX = 'dsh.image2.mode.v11'

/** Model, ratio, and count restored with the image-generation mode. */
export interface RememberedImage2Params {
  readonly model: Image2ModelSelection
  readonly aspectRatio: Image2AspectRatio
  readonly variants: Image2VariantCount
}

/**
 * Storage key for one session's Image2 settings.
 * @param scopeKey - session id. Omitted for the unscoped store.
 * @returns the localStorage key the mode store writes.
 */
export function image2ParamsStorageKey(scopeKey?: string): string {
  return scopeKey === undefined || scopeKey === ''
    ? IMAGE2_PARAMS_STORAGE_PREFIX
    : `${IMAGE2_PARAMS_STORAGE_PREFIX}.${scopeKey}`
}

/**
 * Read the model, ratio, and count saved for one session.
 * @param sessionId - session whose Image2 settings were persisted.
 * @returns those three fields, or undefined when storage has nothing usable.
 */
export function readRememberedImage2Params(sessionId: string): RememberedImage2Params | undefined {
  if (typeof localStorage === 'undefined') return undefined
  try {
    const raw = localStorage.getItem(image2ParamsStorageKey(sessionId))
    if (raw === null) return undefined
    return rememberedParams(JSON.parse(raw))
  } catch (error: unknown) {
    // Malformed JSON or unavailable storage has no usable settings.
    void error
    return undefined
  }
}

/** Narrow a persisted mode record to the fields a reload shows again. */
function rememberedParams(value: unknown): RememberedImage2Params | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  if (!('model' in value) || !('aspectRatio' in value) || !('variants' in value)) return undefined
  const { model, aspectRatio, variants } = value
  if (!isImage2ModelSelection(model) || !isAspectRatio(aspectRatio) || !isVariantCount(variants)) return undefined
  return { model, aspectRatio, variants }
}

/** @param value - candidate aspect-ratio tag. */
function isAspectRatio(value: unknown): value is Image2AspectRatio {
  return IMAGE2_ASPECT_RATIOS.some(ratio => ratio === value)
}

/** @param value - candidate variant count. */
function isVariantCount(value: unknown): value is Image2VariantCount {
  return IMAGE2_VARIANT_COUNTS.some(count => count === value)
}
