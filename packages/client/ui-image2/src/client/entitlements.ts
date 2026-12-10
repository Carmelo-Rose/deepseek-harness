/**
 * Client-side reading of the `entitlements` session projection for Image2: the
 * permitted primary/reference model, HD-size, and slot-count sets, plus the clamping a stored
 * selection needs when an account no longer permits what it last chose.
 *
 * The permitted sets are never hardcoded here — every value comes from the
 * projection, so a composition that narrows its entitlements changes this UI
 * without a client release.
 * @module @deepseek-ai/dsh-client-ui-image2/client/entitlements
 */

// Brings the `entitlements` key into SessionProjectionMap for this program;
// without it `useProjection('entitlements')` is not a known key.
import type {} from '@deepseek-ai/dsh-entitlement-policy/types'
import type {
  Image2HdSize, Image2ModelChoice, Image2ModelSelection, Image2ReferenceModelChoice, Image2VariantCount,
} from '@deepseek-ai/dsh-image2-mode/types'
import {
  IMAGE2_ACTIVE_REFERENCE_MODEL_CHOICES, IMAGE2_TRANSPARENT_MODEL,
  image2ReferenceChoices, image2ReferenceSize, image2SupportsBackground,
} from '@deepseek-ai/dsh-image2-mode/types'
import {
  IMAGE2_HD_SIZES, IMAGE2_MODEL_CAPABILITIES, IMAGE2_MODEL_CHOICES, IMAGE2_VARIANT_COUNTS,
  image2WithDefaultEffort,
} from './constants.ts'
import { image2SelectModel } from './models.ts'

/**
 * The wire view of the entitlements projection: permitted values per key,
 * stringified. Absent when no entitlement policy is composed, which every
 * reader treats as "unrestricted" rather than "nothing permitted".
 */
export type Image2EntitlementView = Readonly<Record<string, readonly string[]>> | undefined

/** The permitted Image2 vocabularies resolved for rendering. */
export interface Image2Entitlements {
  /** Models this account may run, in display order. */
  readonly models: readonly Image2ModelChoice[]
  /** Reference models this account may run, in result order. */
  readonly referenceModels: readonly Image2ReferenceModelChoice[]
  /** HD sizes it may ask for, in display order. */
  readonly hdSizes: readonly Image2HdSize[]
  /** Slot counts it may open, in display order. */
  readonly variants: readonly Image2VariantCount[]
}

/**
 * Narrow one vocabulary by the projection's permitted list for `key`. A key the
 * projection does not carry is unrestricted: either no policy is composed, or
 * the policy composed one but the consumer declaring it is not mounted, and in
 * both cases hiding every option would be a worse answer than showing them.
 * @param view - the projection's wire value, possibly absent.
 * @param key - the entitlement key to read.
 * @param vocabulary - the full vocabulary, in display order.
 * @returns the permitted members, in the same order.
 */
function narrow<T>(view: Image2EntitlementView, key: string, vocabulary: readonly T[]): readonly T[] {
  const permitted = view?.[key]
  if (permitted === undefined) return vocabulary
  return vocabulary.filter(member => permitted.includes(String(member)))
}

/**
 * Resolve every Image2 vocabulary against one projection value.
 * @param view - the entitlements projection's wire value, possibly absent.
 * @returns the permitted primary/reference models, HD sizes, and slot counts.
 */
export function image2EntitlementsOf(view: Image2EntitlementView): Image2Entitlements {
  const hdSizes = narrow(view, 'image2.hdSize', IMAGE2_HD_SIZES)
  const referenceModels = narrow(view, 'image2.referenceModel', IMAGE2_ACTIVE_REFERENCE_MODEL_CHOICES).filter((model) => {
    const size = image2ReferenceSize(model)
    return size === undefined || hdSizes.includes(size)
  })
  return {
    models: narrow(view, 'image2.model', IMAGE2_MODEL_CHOICES),
    referenceModels,
    hdSizes,
    variants: narrow(view, 'image2.variants', IMAGE2_VARIANT_COUNTS),
  }
}

/**
 * Limit the account's reference models to comparisons for this primary.
 * @param primary - the selected primary model.
 * @param entitlements - the permitted option sets.
 * @returns the runnable reference models, in result order.
 */
export function image2PermittedReferenceChoices(
  primary: Image2ModelChoice,
  entitlements: Image2Entitlements,
): readonly Image2ReferenceModelChoice[] {
  return image2ReferenceChoices(primary).filter(model => entitlements.referenceModels.includes(model))
}

/**
 * Whether one stored selection is still runnable under these entitlements.
 * @param selection - the selection the store holds.
 * @param entitlements - the permitted vocabularies.
 * @returns true when the model is permitted and, for an HD route, both the model and the account accept that size.
 */
export function isImage2SelectionPermitted(
  selection: Image2ModelSelection,
  entitlements: Image2Entitlements,
): boolean {
  if (!entitlements.models.includes(selection.model)) return false
  if (selection.model === 'nano-banana-2.1' && selection.quality === 'standard') return false
  if (selection.quality !== 'hd') return true
  return IMAGE2_MODEL_CAPABILITIES[selection.model].hdSizes.includes(selection.size)
    && entitlements.hdSizes.includes(selection.size)
}

/**
 * Primary models offered by the transparency template. Its default Nano Banana
 * 3 route is available under the template's own authorization.
 * @param entitlements - the account's ordinary model and resolution grants.
 * @returns the default first, followed by permitted 4K transparent alternatives.
 */
export function image2TransparentModelChoices(entitlements: Image2Entitlements): readonly Image2ModelChoice[] {
  return [
    IMAGE2_TRANSPARENT_MODEL.model,
    ...entitlements.models.filter((model) => {
      if (model === IMAGE2_TRANSPARENT_MODEL.model) return false
      const candidate = { model, quality: 'hd', size: '4K' } as const
      return isImage2SelectionPermitted(candidate, entitlements) && image2SupportsBackground(candidate)
    }),
  ]
}

/**
 * Select a model at a route the current account may run. A model switch may
 * retain a size that the account cannot use, or default to one it cannot use;
 * choose that model's first permitted size before falling back to another
 * permitted model.
 * @param current - the live selection.
 * @param model - the requested model.
 * @param entitlements - the permitted vocabularies.
 * @returns a permitted selection, or the current selection when none exists.
 */
export function image2SelectPermittedModel(
  current: Image2ModelSelection,
  model: Image2ModelChoice,
  entitlements: Image2Entitlements,
): Image2ModelSelection {
  if (!entitlements.models.includes(model)) return current
  const selection = image2SelectModel(current, model)
  if (isImage2SelectionPermitted(selection, entitlements)) return selection
  const size = IMAGE2_MODEL_CAPABILITIES[model].hdSizes.find(candidate => entitlements.hdSizes.includes(candidate))
  if (size !== undefined && selection.quality === 'hd') return { ...selection, size }
  return image2FallbackSelection(entitlements) ?? current
}

/**
 * The selection to fall back to when the stored one is no longer permitted:
 * the first permitted model, at standard quality when it takes one, otherwise
 * at its first permitted HD size, completed with that model's product default
 * effort tier. Mirrors the Host's own default narrowing, so the composer opens
 * on the selection the Host would have resolved anyway.
 * @param entitlements - the permitted vocabularies.
 * @returns the fallback selection, or `undefined` when nothing is runnable.
 */
export function image2FallbackSelection(entitlements: Image2Entitlements): Image2ModelSelection | undefined {
  for (const model of entitlements.models) {
    const capability = IMAGE2_MODEL_CAPABILITIES[model]
    if (capability.supportsStandard) return image2WithDefaultEffort({ model, quality: 'standard' })
    const size = capability.hdSizes.find(candidate => entitlements.hdSizes.includes(candidate))
    if (size !== undefined) return image2WithDefaultEffort({ model, quality: 'hd', size })
  }
  return undefined
}

/**
 * The slot count to fall back to when the stored one is no longer permitted:
 * the largest permitted count at or below it, else the smallest permitted one,
 * so a downgraded account lands on the closest count it may still run.
 * @param variants - the count the store holds.
 * @param entitlements - the permitted vocabularies.
 * @returns the clamped count, or `undefined` when nothing is permitted.
 */
export function image2ClampVariants(
  variants: Image2VariantCount,
  entitlements: Image2Entitlements,
): Image2VariantCount | undefined {
  if (entitlements.variants.includes(variants)) return variants
  const atOrBelow = entitlements.variants.filter(count => count < variants)
  return atOrBelow.length > 0 ? atOrBelow[atOrBelow.length - 1] : entitlements.variants[0]
}
