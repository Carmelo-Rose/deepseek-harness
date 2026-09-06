/**
 * Image2 model-switch rules. The UI shows two model names and one quality
 * control; these pure functions own what the quality becomes when the model
 * changes, so the chip menus stay declarative.
 */
import type { Image2HdSize, Image2ModelChoice, Image2ModelSelection } from '@deepseek-ai/dsh-image2-mode/types'

/**
 * Switch to another model, carrying the current quality across. Both models
 * accept standard and HD, so the quality and any HD size are preserved as-is.
 * @param current - the live selection.
 * @param model - the model the user picked.
 * @returns the next selection.
 */
export function image2SelectModel(
  current: Image2ModelSelection,
  model: Image2ModelChoice,
): Image2ModelSelection {
  if (current.quality === 'hd') return { model, quality: 'hd', size: current.size }
  return { model, quality: 'standard' }
}

/**
 * Switch the quality of the current model between standard and HD.
 * @param current - the live selection.
 * @param quality - `standard`, or the HD size.
 * @returns the next selection.
 */
export function image2SelectQuality(
  current: Image2ModelSelection,
  quality: 'standard' | Image2HdSize,
): Image2ModelSelection {
  if (quality !== 'standard') return { model: current.model, quality: 'hd', size: quality }
  return { model: current.model, quality: 'standard' }
}
