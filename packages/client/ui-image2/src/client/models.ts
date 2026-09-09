/**
 * Image2 model-switch rules. The UI shows five model names and, per model, the
 * quality tiers its capability table exposes; these pure functions own what the
 * selection becomes when the model or quality changes, clamping to a legal
 * route so the chip menus stay declarative.
 */
import type { Image2HdSize, Image2ModelCapability, Image2ModelChoice, Image2ModelSelection } from '@deepseek-ai/dsh-image2-mode/types'
import { IMAGE2_MODEL_CAPABILITIES } from './constants.ts'

/**
 * The default selection for a model: standard when it supports standard, else
 * its first HD size.
 * @param model - the target model.
 * @param capability - its quality capability.
 * @returns a legal selection for it.
 */
function defaultSelectionFor(
  model: Image2ModelChoice,
  capability: Image2ModelCapability,
): Image2ModelSelection {
  if (capability.supportsStandard) return { model, quality: 'standard' }
  const size = capability.hdSizes[0]
  /* v8 ignore next -- every HD-only model lists a non-empty hdSizes in the capability table */
  if (size === undefined) throw new Error(`image2: model ${model} has no standard or HD size`)
  return { model, quality: 'hd', size }
}

/**
 * Switch to another model, carrying the current quality across when the target
 * accepts it; otherwise clamp to the target's default. An HD size the target
 * does not offer falls back to that model's default, not a guessed size.
 * @param current - the live selection.
 * @param model - the model the user picked.
 * @returns a legal selection for `model`.
 */
export function image2SelectModel(
  current: Image2ModelSelection,
  model: Image2ModelChoice,
): Image2ModelSelection {
  const capability = IMAGE2_MODEL_CAPABILITIES[model]
  if (current.quality === 'hd' && (capability.hdSizes as readonly Image2HdSize[]).includes(current.size)) {
    return { model, quality: 'hd', size: current.size }
  }
  return defaultSelectionFor(model, capability)
}

/**
 * Switch the quality of the current model, clamping a quality the model cannot
 * take to a legal one (a hidden row cannot be selected, so this defends the
 * carry across a model that only keeps the current size).
 * @param current - the live selection.
 * @param quality - `standard`, or the HD size.
 * @returns a legal selection for the current model.
 */
export function image2SelectQuality(
  current: Image2ModelSelection,
  quality: 'standard' | Image2HdSize,
): Image2ModelSelection {
  const capability = IMAGE2_MODEL_CAPABILITIES[current.model]
  if (quality === 'standard') {
    if (!capability.supportsStandard) return defaultSelectionFor(current.model, capability)
    return { model: current.model, quality: 'standard' }
  }
  if ((capability.hdSizes as readonly Image2HdSize[]).includes(quality)) {
    return { model: current.model, quality: 'hd', size: quality }
  }
  return defaultSelectionFor(current.model, capability)
}
