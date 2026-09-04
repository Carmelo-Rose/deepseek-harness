/**
 * Image2 model-switch rules. The UI shows three model names and one
 * quality control; these pure functions own what happens to the quality when
 * the model changes, so the chip menus stay declarative.
 */
import type {
  Image2HdSize, Image2ModelChoice, Image2ModelSelection, Image2StandardCapableModel,
} from '@deepseek-ai/dsh-image2-mode/types'

/** The resolution a Pro selection falls back to when nothing else is known. */
const DEFAULT_HD_SIZE: Image2HdSize = '1K'

/**
 * Whether the model offers a standard tier at all. Nano Banana Pro does not:
 * every Pro run is high definition.
 * @param model - the model being offered.
 * @returns whether the standard option is selectable.
 */
export function image2SupportsStandard(model: Image2ModelChoice): model is Image2StandardCapableModel {
  return model !== 'nano-banana-pro'
}

/**
 * Switch to another model, carrying as much of the current quality as that
 * model can express: GPT ⇄ Nano Banana 2 keep standard/HD as-is; moving to
 * Pro promotes standard to HD 1K and keeps an existing HD resolution; moving
 * off Pro keeps the HD resolution rather than silently dropping to standard.
 * @param current - the live selection.
 * @param model - the model the user picked.
 * @returns the next selection.
 */
export function image2SelectModel(
  current: Image2ModelSelection,
  model: Image2ModelChoice,
): Image2ModelSelection {
  if (current.quality === 'hd') return { model, quality: 'hd', size: current.size }
  if (!image2SupportsStandard(model)) return { model, quality: 'hd', size: DEFAULT_HD_SIZE }
  return { model, quality: 'standard' }
}

/**
 * Switch the quality of the current model. Asking a Pro selection for
 * standard is not expressible, so it stays high definition.
 * @param current - the live selection.
 * @param quality - `standard`, or one high-definition size.
 * @returns the next selection.
 */
export function image2SelectQuality(
  current: Image2ModelSelection,
  quality: 'standard' | Image2HdSize,
): Image2ModelSelection {
  if (quality !== 'standard') return { model: current.model, quality: 'hd', size: quality }
  const model = current.model
  if (!image2SupportsStandard(model)) return current
  return { model, quality: 'standard' }
}
