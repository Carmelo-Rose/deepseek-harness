/**
 * Image2 model-switch rules. The UI shows the model names and, per model, the
 * quality tiers its capability table exposes, plus an optional effort segment
 * for the models that take one; these pure functions own what the selection
 * becomes when the model, quality, or effort changes, clamping to a legal route
 * and carrying the optional `background` / `effort` axes across.
 */
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  Image2Effort, Image2HdSize, Image2ModelAxes, Image2ModelCapability, Image2ModelChoice,
  Image2ModelSelection,
} from '@deepseek-ai/dsh-image2-mode/types'
import { IMAGE2_MODEL_CAPABILITIES, IMAGE2_MODEL_DEFAULT_EFFORT, IMAGE2_MODEL_EFFORT_TIERS } from './constants.ts'

/**
 * GPT Image 2.6 and historical Nano Banana 3 1K results display as standard.
 * @param tier - `standard`, or an HD size.
 * @param t - the `image2` dictionary.
 * @param model - the model the tier belongs to.
 * @returns the localized tier label.
 */
export function image2QualityTierLabel(
  tier: 'standard' | Image2HdSize,
  t: TranslateNS<'image2'>,
  model: Image2ModelChoice,
): string {
  return tier === 'standard' || (tier === '1K' && (model === 'gpt-image-2.6' || model === 'nano-banana-3'))
    ? t('quality.standard')
    : t('quality.hd', { size: tier })
}

/**
 * `{model} · {quality}` label for one selection, from the shared locale keys.
 * Every surface that names a selection — the tile badge, the downgrade menu,
 * a history row — reads it from here, so they cannot drift apart.
 * @param selection - the selection to name.
 * @param t - the `image2` dictionary.
 * @returns the localized label.
 */
export function image2ModelLabel(selection: Image2ModelSelection, t: TranslateNS<'image2'>): string {
  const quality = image2QualityTierLabel(selection.quality === 'standard' ? 'standard' : selection.size, t, selection.model)
  return t('tile.modelBadge', { model: t(`model.${selection.model}`), quality })
}

/**
 * The optional axes to carry across a route change: `background` rides across
 * unconditionally, dropped only where the target cannot take it; `effort`
 * carries across when the target's own tier list still legalizes the current
 * value, otherwise falls back to the target's default tier (if it has one) —
 * a model with tiers of its own is never left without an effort to show.
 */
function axesFor(model: Image2ModelChoice, current: Image2ModelSelection): Image2ModelAxes {
  const tiers = IMAGE2_MODEL_EFFORT_TIERS[model]
  const carried = current.effort !== undefined && tiers.includes(current.effort) ? current.effort : undefined
  const effort = carried ?? IMAGE2_MODEL_DEFAULT_EFFORT[model]
  return {
    ...current.background === undefined ? {} : { background: current.background },
    ...effort === undefined ? {} : { effort },
  }
}

/**
 * The default selection for a model: standard when it supports standard, else
 * its first HD size. `current`'s optional axes ride across where legal.
 * @param model - the target model.
 * @param capability - its quality capability.
 * @param current - optional selection whose axes carry across.
 * @returns a legal selection for it.
 */
function defaultSelectionFor(
  model: Image2ModelChoice,
  capability: Image2ModelCapability,
  current?: Image2ModelSelection,
): Image2ModelSelection {
  const axes = current === undefined ? {} : axesFor(model, current)
  if (capability.supportsStandard) return { model, quality: 'standard', ...axes }
  const size = capability.hdSizes[0]
  /* v8 ignore next -- every HD-only model lists a non-empty hdSizes in the capability table */
  if (size === undefined) throw /* plain-error: defaultSelectionFor throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: model ${model} has no standard or HD size`)
  return { model, quality: 'hd', size, ...axes }
}

/**
 * Switch to another model, carrying the current quality across when the target
 * accepts it; otherwise clamp to the target's default. An HD size the target
 * does not offer falls back to that model's default, not a guessed size. The
 * optional `background` / `effort` axes carry across where the target takes them.
 * Switching into Nano Banana 3 starts with that model's default size and background.
 * @param current - the live selection.
 * @param model - the model the user picked.
 * @returns a legal selection for `model`.
 */
export function image2SelectModel(
  current: Image2ModelSelection,
  model: Image2ModelChoice,
): Image2ModelSelection {
  const capability = IMAGE2_MODEL_CAPABILITIES[model]
  if (model === 'nano-banana-3' && current.model !== model) return defaultSelectionFor(model, capability)
  if (current.quality === 'hd' && capability.hdSizes.includes(current.size)) {
    return { model, quality: 'hd', size: current.size, ...axesFor(model, current) }
  }
  return defaultSelectionFor(model, capability, current)
}

/**
 * Switch the quality of the current model, clamping a quality the model cannot
 * take to a legal one (a hidden row cannot be selected, so this defends the
 * carry across a model that only keeps the current size). The optional axes are
 * preserved.
 * @param current - the live selection.
 * @param quality - `standard`, or the HD size.
 * @returns a legal selection for the current model.
 */
export function image2SelectQuality(
  current: Image2ModelSelection,
  quality: 'standard' | Image2HdSize,
): Image2ModelSelection {
  const capability = IMAGE2_MODEL_CAPABILITIES[current.model]
  const axes = axesFor(current.model, current)
  if (quality === 'standard') {
    if (!capability.supportsStandard) return defaultSelectionFor(current.model, capability, current)
    return { model: current.model, quality: 'standard', ...axes }
  }
  if (capability.hdSizes.includes(quality)) {
    return { model: current.model, quality: 'hd', size: quality, ...axes }
  }
  return defaultSelectionFor(current.model, capability, current)
}

/**
 * Select a model that the transparency template already offers, at 4K.
 * @param current - the draft selection whose supported effort may be kept.
 * @param model - the target 4K model with transparent output.
 * @returns a transparent selection, reusing the current value if it agrees.
 */
export function image2SelectTransparentModel(
  current: Image2ModelSelection,
  model: Image2ModelChoice,
): Image2ModelSelection {
  const axes = axesFor(model, current)
  if (current.model === model && current.quality === 'hd' && current.size === '4K'
    && current.background === 'transparent' && current.effort === axes.effort) return current
  return { model, quality: 'hd', size: '4K', ...axes, background: 'transparent' }
}

/**
 * Set the compute-effort tier of the current model. `auto` is the menu's name
 * for "let the vendor decide", so it clears the field rather than storing it.
 * A tier the current model does not support leaves its selection unchanged.
 * @param current - the live selection.
 * @param tier - the tier the user picked.
 * @returns the route with its supported `effort` tier updated or cleared.
 */
export function image2SelectEffort(
  current: Image2ModelSelection,
  tier: Image2Effort,
): Image2ModelSelection {
  if (tier !== 'auto' && !IMAGE2_MODEL_EFFORT_TIERS[current.model].includes(tier)) return current
  const { effort: _drop, ...rest } = current
  return tier === 'auto' ? rest : { ...rest, effort: tier }
}
