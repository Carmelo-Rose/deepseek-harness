/**
 * Public request, value, failure, and session-event vocabulary for Image2.
 * Beyond the vocabulary itself this module carries only pure, dependency-free
 * helpers (`resolveImage2Model`, `isImage2ModelSelection`), so generated
 * Remote clients and the Web Conversation Node can consume it without
 * importing Host runtime code.
 * @module @deepseek-ai/dsh-image2-mode/types
 */

import type { EncodedImageAttachment, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { ImageGenerationErrorCode } from '@deepseek-ai/dsh-image-generation'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Opaque identity of one Image2 generation job. */
export type Image2JobId = Branded<'Image2JobId'>

/** Opaque identity of one committed panel split. */
export type Image2SplitId = Branded<'Image2SplitId'>

/** Aspect ratios the Image2 UI and Host Remote accept, in display order. */
export const IMAGE2_ASPECT_RATIOS = ['1:1', '3:4', '9:16', '4:3', '16:9'] as const

/** One accepted aspect-ratio tag. */
export type Image2AspectRatio = (typeof IMAGE2_ASPECT_RATIOS)[number]

/** Built-in template for the fixed MINISO wordmark. */
export const IMAGE2_MINISO_LOGO_TEMPLATE_ID = 'tpl-miniso-logo'

/** Built-in template for generating 4K images with a transparent background. */
export const IMAGE2_TRANSPARENT_TEMPLATE_ID = 'tpl-transparent'

/**
 * Prefill for Split layers, and the instruction used when a request omits one.
 * The composer shows this text; the Host wraps it with fixed PNG output rules.
 */
export const IMAGE2_LAYER_SPLIT_INSTRUCTION = '把这张图拆成三到五层。先是一张补全后的不透明背景，然后把主要前景主体、画面文字和装饰分成独立的透明图层，从后往前排列。相关的小元素放在同一层。保留文字、位置和大小。'

/** Snapshot marker for deterministic MINISO wordmark jobs. */
export const IMAGE2_MINISO_LOGO_OPERATION = 'miniso-logo'

/** Job marker for the fixed corner-logo removal operation. */
export const IMAGE2_REMOVE_LOGO_OPERATION = 'remove-logo'

/** One operation offered by the built-in batch logo template. */
export type Image2LogoOperation = typeof IMAGE2_MINISO_LOGO_OPERATION | typeof IMAGE2_REMOVE_LOGO_OPERATION

/**
 * Identify a logo job in a live or persisted Image2 snapshot.
 * @param value - the snapshot model or logo operation.
 * @returns whether it represents one of the fixed logo operations.
 */
export function isImage2LogoOperation(value: string | undefined): value is Image2LogoOperation {
  return value === IMAGE2_MINISO_LOGO_OPERATION || value === IMAGE2_REMOVE_LOGO_OPERATION
}

/** Official MINISO wordmark as a PNG data URL. */
export const IMAGE2_MINISO_LOGO_DATA_URL = 'data:image/png;base64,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'

/** Variant counts the Image2 UI and Host Remote accept. */
export const IMAGE2_VARIANT_COUNTS = [1, 2, 4, 6, 8] as const

/** One accepted parallel-slot count. */
export type Image2VariantCount = (typeof IMAGE2_VARIANT_COUNTS)[number]

/** Variant counts the in-workbench character desk accepts. */
export const IMAGE2_CHARACTER_VARIANT_COUNTS = [1, 2, 4] as const

/** One character-desk variant count. */
export type Image2CharacterVariantCount = (typeof IMAGE2_CHARACTER_VARIANT_COUNTS)[number]

/** Catalog the character desk can read. Portrait catalogs are not one of these. */
export type Image2CharacterCatalogKind = 'costume' | 'pose-standard' | 'pose-upper'

/** One catalog row the character desk can select. */
export interface Image2CharacterCatalogItem {
  /** Stable id from the catalog. */
  readonly id: string
  /** Display name. */
  readonly name: string
  /** Catalog group, such as a costume season or pose category. */
  readonly group: string
  /** Extra label, such as a pose angle. Empty when the catalog has none. */
  readonly detail: string
}

/** Costume and pose lists for the character desk. Portrait stays empty. */
export interface Image2CharacterCatalogValue {
  readonly costumes: readonly Image2CharacterCatalogItem[]
  readonly standardPoses: readonly Image2CharacterCatalogItem[]
  readonly upperPoses: readonly Image2CharacterCatalogItem[]
}

/** Request for one catalog image. */
export interface Image2CharacterReferenceRequest {
  readonly kind: Image2CharacterCatalogKind
  readonly id: string
}

/** One catalog image as a data URL. */
export interface Image2CharacterReferenceValue {
  readonly image: string
}

/** Generation request owned by the character desk. */
export interface Image2CharacterGenerateRequest {
  /** Prompt sent to the image kernel, 1..8000 characters. */
  readonly prompt: string
  /** Aspect ratio the image kernel already accepts. */
  readonly aspectRatio: Image2AspectRatio
  /** Result count. Only 1, 2, and 4. */
  readonly variants: Image2CharacterVariantCount
  /** Reference images as png, jpeg, or webp data URLs, at most 6. */
  readonly images: readonly string[]
}

/** Images returned to the character desk. */
export interface Image2CharacterGenerateValue {
  readonly images: readonly string[]
  /** Vendor model the kernel actually used. */
  readonly model: string
}

/** The character desk could not read a reference or finish generation. */
export interface Image2CharacterDeskFailure {
  readonly code: 'character-desk-failed'
  readonly message: string
}

/**
 * Slot count one recorded job ran with: an {@link Image2VariantCount}, or the
 * source-image count of an each-image edit, which may also be 3, 5, or 7.
 */
export type Image2SlotCount = Image2VariantCount | 3 | 5 | 7

/**
 * Model identities accepted in saved selections and entitlement policies.
 * Active selection uses {@link IMAGE2_ACTIVE_MODEL_CHOICES}. Vendor variants
 * are resolved by {@link resolveImage2Model}.
 */
export const IMAGE2_MODEL_CHOICES = [
  'gpt-image-2', 'gpt-image-2.5', 'gpt-image-2.5-sunburst', 'gpt-image-2.6',
  'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'nano-banana-2.1', 'nano-banana-3',
] as const

/** One current or historical Image2 model identity. */
export type Image2ModelChoice = (typeof IMAGE2_MODEL_CHOICES)[number]

/** Primary models available for new Image2 generations, in display order. */
export const IMAGE2_ACTIVE_MODEL_CHOICES: readonly Image2ModelChoice[] =
  IMAGE2_MODEL_CHOICES.filter(model => model !== 'gpt-image-2' && model !== 'gpt-image-2.6-flare')

const IMAGE2_REFERENCE_MODEL_CHOICES_V4 = [
  'gpt-image-2', 'gpt-image-2.5', 'gpt-image-2.6', 'nano-banana-fast', 'nano-banana-2-lite', 'nano-banana-2', 'nano-banana-2.1',
] as const

/** Reference ids accepted by snapshots and entitlements, including retired ids. */
export const IMAGE2_REFERENCE_MODEL_CHOICES = [...IMAGE2_REFERENCE_MODEL_CHOICES_V4, 'nano-banana-3'] as const

/** One reference id accepted in current or historical Image2 results. */
export type Image2ReferenceModelChoice = (typeof IMAGE2_REFERENCE_MODEL_CHOICES)[number]

/** Reference models available for new Image2 comparisons, in result order. */
export const IMAGE2_ACTIVE_REFERENCE_MODEL_CHOICES: readonly Image2ReferenceModelChoice[] =
  IMAGE2_REFERENCE_MODEL_CHOICES.filter(model => model !== 'gpt-image-2' && model !== 'nano-banana-2')

/**
 * Omit the primary from its reference comparison. GPT Image 2.6 Flare and
 * Sunburst omit the GPT Image 2.6 reference for their family.
 * @param primary - the job's primary model.
 * @returns the reference models this run can call.
 */
export function image2ReferenceChoices(primary: Image2ModelChoice): readonly Image2ReferenceModelChoice[] {
  const excluded = primary === 'gpt-image-2.6-flare' || primary === 'gpt-image-2.6-sunburst'
    ? 'gpt-image-2.6'
    : primary
  return IMAGE2_ACTIVE_REFERENCE_MODEL_CHOICES.filter(model => model !== excluded)
}

/**
 * Output sizes the Image2 HD tier accepts, in display order. `1K` is in this
 * shared list so an entitlement can grant it; a model may select it only when
 * its own {@link IMAGE2_MODEL_CAPABILITIES} entry lists it.
 */
export const IMAGE2_HD_SIZES = ['1K', '2K', '4K'] as const

/** One accepted high-definition output size. */
export type Image2HdSize = (typeof IMAGE2_HD_SIZES)[number]

/**
 * Size used by a reference model for generation and entitlement checks.
 * @param model - Current or historical reference model.
 * @returns The explicit size, or undefined for a vendor-default size.
 */
export function image2ReferenceSize(model: Image2ReferenceModelChoice): Image2HdSize | undefined {
  if (model === 'gpt-image-2.6') return '1K'
  if (model === 'nano-banana-2.1' || model === 'nano-banana-3') return '2K'
  if (model === 'nano-banana-2') return '4K'
  return undefined
}

/**
 * The quality tiers one model can take. `gpt-image-2` takes standard or 4K,
 * `gpt-image-2.5` is standard-only, `gpt-image-2.5-sunburst` is HD-only
 * (2K/4K), `gpt-image-2.6` is HD-only at 1K, `gpt-image-2.6-flare` and
 * `gpt-image-2.6-sunburst` are HD-only at 2K/4K (pixel-dimension routes, like
 * Sunburst; 1K is not a legal size for them), and `nano-banana-2.1` offers HD
 * 2K/4K, as does Nano Banana 3. Durable readers accept older Nano Banana
 * 2.1 standard and Nano Banana 3 1K selections.
 */
export interface Image2ModelCapability {
  /** True when standard quality is legal for this model. */
  readonly supportsStandard: boolean
  /** The HD sizes this model accepts; empty when it has no HD tier. */
  readonly hdSizes: readonly Image2HdSize[]
}

/** Per-model quality capabilities, mirroring {@link IMAGE2_MODEL_CHOICES} order. */
export const IMAGE2_MODEL_CAPABILITIES: Readonly<Record<Image2ModelChoice, Image2ModelCapability>> = {
  'gpt-image-2': { supportsStandard: true, hdSizes: ['4K'] },
  'gpt-image-2.5': { supportsStandard: true, hdSizes: [] },
  'gpt-image-2.5-sunburst': { supportsStandard: false, hdSizes: ['2K', '4K'] },
  'gpt-image-2.6': { supportsStandard: false, hdSizes: ['1K'] },
  'gpt-image-2.6-flare': { supportsStandard: false, hdSizes: ['2K', '4K'] },
  'gpt-image-2.6-sunburst': { supportsStandard: false, hdSizes: ['2K', '4K'] },
  'nano-banana-2.1': { supportsStandard: false, hdSizes: ['2K', '4K'] },
  'nano-banana-3': { supportsStandard: false, hdSizes: ['2K', '4K'] },
}

/**
 * Vendor compute-effort tiers, in menu order. This is the vendor's `quality`
 * request field — orthogonal to the `standard`/`hd` resolution tier above.
 * `auto` is the menu's name for "send nothing, let the vendor decide"; the
 * other tiers spend more model effort for more fidelity.
 */
export const IMAGE2_EFFORT_TIERS = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] as const

/** One compute-effort tier. */
export type Image2Effort = (typeof IMAGE2_EFFORT_TIERS)[number]

/** The only `background` treatment the vendor takes: a transparent alpha canvas. */
export type Image2Background = 'transparent'

/**
 * Models whose vendor route takes a user-chosen `effort` tier; the chip hides
 * the effort flyout for every other model. Vendor-confirmed: plain
 * `gpt-image-2` and `gpt-image-2.5` only take vendor-default effort; neither
 * exposes an effort choice. `gpt-image-2.6` has no confirmed effort tiers, so
 * it stays off this list. The 2.6 Flare and Sunburst routes take
 * `auto`/`low`/`medium`/`high` (vendor doc, 2026-11-08).
 */
export const IMAGE2_EFFORT_MODELS: readonly Image2ModelChoice[] = [
  'gpt-image-2.5-sunburst', 'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst',
]

/**
 * Per-model legal effort tiers for the ones in {@link IMAGE2_EFFORT_MODELS};
 * every other model takes none. Vendor-confirmed subset of
 * {@link IMAGE2_EFFORT_TIERS} — 2.5 sunburst has no `auto` (its vendor route
 * requires an explicit tier; the UI's "no tier chosen yet" state simply sends
 * none, which the vendor defaults itself). The 2.6 Flare and Sunburst routes
 * stop at `high`: they take no `xhigh` or `max`.
 */
export const IMAGE2_MODEL_EFFORT_TIERS: Readonly<Record<Image2ModelChoice, readonly Image2Effort[]>> = {
  'gpt-image-2': [],
  'gpt-image-2.5': [],
  'gpt-image-2.5-sunburst': ['low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-image-2.6': [],
  'gpt-image-2.6-flare': ['auto', 'low', 'medium', 'high'],
  'gpt-image-2.6-sunburst': ['auto', 'low', 'medium', 'high'],
  'nano-banana-2.1': [],
  'nano-banana-3': [],
}

/**
 * The effort tier a selection starts on when nothing named one — a product
 * default, not a vendor requirement (the vendor tolerates the field being
 * absent). Sunburst is the one route that takes no `auto`, so every selection
 * this Host materializes for it must carry a tier the chip can show. Mirrors
 * `IMAGE2_MODEL_DEFAULT_EFFORT` in the Web client.
 */
export const IMAGE2_MODEL_DEFAULT_EFFORT: Readonly<Partial<Record<Image2ModelChoice, Image2Effort>>> = {
  'gpt-image-2.5-sunburst': 'high',
}

/**
 * Complete a selection with the product default effort tier. A selection that
 * already named one is returned as-is, and a model with no default is returned
 * unchanged too, so this never invents an axis for a route that takes none.
 * Every materialization path (an omitted wire selection, an entitlement-narrowed
 * default) runs through here, which is why a sunburst row never records a
 * selection without a tier while {@link resolveImage2Model} still forwards the
 * axes it is given verbatim.
 * @param selection - the selection to complete.
 * @returns the same selection, or a frozen copy carrying the default tier.
 */
export function withDefaultImage2Effort(selection: Image2ModelSelection): Image2ModelSelection {
  if (selection.effort !== undefined) return selection
  const effort = IMAGE2_MODEL_DEFAULT_EFFORT[selection.model]
  return effort === undefined ? selection : Object.freeze({ ...selection, effort })
}

/**
 * Vendor reference list for one slot when the job stored per-slot masters
 * at the front of `references`.
 * @param references - admitted images: `slotMasterCount` masters, then product photos.
 * @param slotMasterCount - leading master count; omit to reuse the whole list.
 * @param index - zero-based slot, equal to the master index when masters are set.
 * @returns the images that slot sends: one master plus every product photo.
 */
export function image2SlotReferences(
  references: readonly ImageAttachmentRef[],
  slotMasterCount: number | undefined,
  index: number,
): readonly ImageAttachmentRef[] {
  if (slotMasterCount === undefined) return references
  const master = references[index]
  if (master === undefined) {
    throw /* plain-error: image2SlotReferences throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: slot ${String(index)} has no master among ${String(slotMasterCount)} leading masters`)
  }
  return [master, ...references.slice(slotMasterCount)]
}

/** Vendor routes that accept a transparent background. */
const IMAGE2_BACKGROUND_VENDOR_MODELS: ReadonlySet<string> = new Set([
  'gpt-image-2-vip', 'gpt-image-2.5-sunburst', 'nano-banana-3',
])

/**
 * Optional axes layered on any model + quality route. `background` omitted means
 * an opaque scene; `effort` omitted (or `auto`) sends no vendor `quality` field.
 */
export interface Image2ModelAxes {
  readonly background?: Image2Background
  readonly effort?: Image2Effort
}

/**
 * One model + quality selection plus the optional {@link Image2ModelAxes}.
 * Legality of the model/quality/size route is enforced by
 * {@link isImage2ModelSelection} at every wire boundary; the axes are validated
 * there by value only (support is model-dependent and provisional).
 */
export type Image2ModelSelection =
  | ({ readonly model: Image2ModelChoice; readonly quality: 'standard' } & Image2ModelAxes)
  | ({ readonly model: Image2ModelChoice; readonly quality: 'hd'; readonly size: Image2HdSize } & Image2ModelAxes)

/** Model-selection values retained in the original Image2 job-event fields. */
export type Image2JobEventModelV1 =
  | ({ readonly model: 'gpt-image-2.5' | 'gpt-image-2.5-sunburst'; readonly quality: 'standard' } & Image2ModelAxes)
  | ({ readonly model: 'gpt-image-2.5' | 'gpt-image-2.5-sunburst'; readonly quality: 'hd'; readonly size: Image2HdSize } & Image2ModelAxes)

/** Model choices accepted by `modelV2`. Nano Banana 2.1 uses `modelV3`. */
type Image2JobEventModelChoiceV2 = 'gpt-image-2' | 'gpt-image-2.5' | 'gpt-image-2.5-sunburst'

/** Model-selection values retained in `modelV2`. */
export type Image2JobEventModelV2 =
  | ({ readonly model: Image2JobEventModelChoiceV2; readonly quality: 'standard' } & Image2ModelAxes)
  | ({ readonly model: Image2JobEventModelChoiceV2; readonly quality: 'hd'; readonly size: Image2HdSize } & Image2ModelAxes)

/** Model-selection values stored in `modelV3`. */
export type Image2JobEventModelV3 =
  | ({ readonly model: 'nano-banana-2.1'; readonly quality: 'standard' } & Image2ModelAxes)
  | ({ readonly model: 'nano-banana-2.1'; readonly quality: 'hd'; readonly size: Image2HdSize } & Image2ModelAxes)

/** Model-selection values stored in `modelV4`. */
export type Image2JobEventModelV4 =
  | ({ readonly model: 'gpt-image-2.6'; readonly quality: 'standard' } & Image2ModelAxes)
  | ({ readonly model: 'gpt-image-2.6'; readonly quality: 'hd'; readonly size: Image2HdSize } & Image2ModelAxes)

/** Model choices stored in `modelV5`: the GPT Image 2.6 Flare and Sunburst routes. */
type Image2JobEventModelChoiceV5 = 'gpt-image-2.6-flare' | 'gpt-image-2.6-sunburst'

/** Model-selection values stored in `modelV5`. */
export type Image2JobEventModelV5 =
  | ({ readonly model: Image2JobEventModelChoiceV5; readonly quality: 'standard' } & Image2ModelAxes)
  | ({ readonly model: Image2JobEventModelChoiceV5; readonly quality: 'hd'; readonly size: Image2HdSize } & Image2ModelAxes)

/** Nano Banana 3 selections stored in `modelV6`. */
export type Image2JobEventModelV6 =
  { readonly model: 'nano-banana-3'; readonly quality: 'hd'; readonly size: Image2HdSize } & Image2ModelAxes

/** The Image2 default is GPT Image 2.5 at standard quality. */
export const IMAGE2_DEFAULT_MODEL: Image2ModelSelection = Object.freeze({
  model: 'gpt-image-2.5',
  quality: 'standard',
})

/** Default Nano Banana 3 route for the transparent-background template. */
export const IMAGE2_TRANSPARENT_MODEL = Object.freeze({
  model: 'nano-banana-3',
  quality: 'hd',
  size: '4K',
  background: 'transparent',
} as const satisfies Image2ModelSelection)

/** One selection resolved to the vendor call it makes. */
export interface Image2ResolvedModel {
  /** Vendor model id actually sent. */
  readonly model: string
  /** Vendor `imageSize`, present only for a high-definition selection. */
  readonly imageSize?: Image2HdSize
  /** Vendor `quality` field, present only when the selection named a non-`auto` effort tier. */
  readonly quality?: Image2Effort
  /** Vendor `background` field, present only when the selection asked for a transparent canvas. */
  readonly background?: Image2Background
}

/** Vendor model id for one UI model at standard quality; absent when it has none. */
const IMAGE2_STANDARD_VENDOR: Readonly<Record<Image2ModelChoice, string | undefined>> = {
  'gpt-image-2': 'gpt-image-2',
  'gpt-image-2.5': 'gpt-image-2.5',
  'gpt-image-2.5-sunburst': undefined,
  'gpt-image-2.6': undefined,
  'gpt-image-2.6-flare': undefined,
  'gpt-image-2.6-sunburst': undefined,
  'nano-banana-2.1': 'nano-banana-2.1',
  'nano-banana-3': undefined,
}

/** Vendor model id for one UI model at HD quality; absent when it has none. */
const IMAGE2_HD_VENDOR: Readonly<Record<Image2ModelChoice, string | undefined>> = {
  'gpt-image-2': 'gpt-image-2-vip',
  'gpt-image-2.5': undefined,
  'gpt-image-2.5-sunburst': 'gpt-image-2.5-sunburst',
  'gpt-image-2.6': 'gpt-image-2.6',
  'gpt-image-2.6-flare': 'gpt-image-2.6-flare',
  'gpt-image-2.6-sunburst': 'gpt-image-2.6-sunburst',
  'nano-banana-2.1': 'nano-banana-2.1',
  'nano-banana-3': 'nano-banana-3',
}

/**
 * Resolve one UI selection to the vendor model and optional output size.
 * The selection is already known legal — {@link isImage2ModelSelection} runs at
 * every wire boundary — so a quality the model cannot take is a programmer
 * error here and fails loud instead of silently picking a fallback vendor.
 * @param selection - the UI model + quality pair.
 * @returns the vendor model id and, for HD selections, the output size.
 */
export function resolveImage2Model(selection: Image2ModelSelection): Image2ResolvedModel {
  const axes = {
    ...selection.effort === undefined || selection.effort === 'auto' ? {} : { quality: selection.effort },
    ...selection.background === undefined ? {} : { background: selection.background },
  }
  if (selection.quality === 'standard') {
    const model = IMAGE2_STANDARD_VENDOR[selection.model]
    if (model === undefined) {
      throw /* plain-error: resolveImage2Model throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: model ${selection.model} has no standard vendor model`)
    }
    return Object.freeze({ model, ...axes })
  }
  const model = IMAGE2_HD_VENDOR[selection.model]
  if (model === undefined) {
    throw /* plain-error: resolveImage2Model throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: model ${selection.model} has no HD vendor model`)
  }
  const vipDefault = model === 'gpt-image-2-vip' && axes.quality === undefined
    ? { quality: 'medium' as const }
    : {}
  return Object.freeze({ model, imageSize: selection.size, ...axes, ...vipDefault })
}

/**
 * Whether the vendor model this selection resolves to accepts an `effort`
 * tier. The chip shows the effort segment only when true.
 * @param selection - the current model selection.
 * @returns true for a model in {@link IMAGE2_EFFORT_MODELS}.
 */
export function image2SupportsEffort(selection: Image2ModelSelection): boolean {
  return (IMAGE2_EFFORT_MODELS as readonly string[]).includes(selection.model)
}

/**
 * Whether the vendor model this selection resolves to accepts
 * `background: 'transparent'`. The transparent-background template targets a
 * route that satisfies this.
 * @param selection - the current model selection.
 * @returns true when the resolved vendor model is background-capable.
 */
export function image2SupportsBackground(selection: Image2ModelSelection): boolean {
  try {
    return IMAGE2_BACKGROUND_VENDOR_MODELS.has(resolveImage2Model(selection).model)
  } catch {
    return false
  }
}

/**
 * Validate one selection arriving over the wire; the discriminated union is a
 * compile-time guarantee only, so the Remote boundary re-checks it against the
 * per-model capability table.
 * @param selection - candidate selection.
 * @returns whether the pair is one of the legal model/quality/size routes.
 */
export function isImage2ModelSelection(selection: unknown): selection is Image2ModelSelection {
  return isImage2SelectionRoute(selection, false)
}

/**
 * Validate a durable selection, including retired models and resolution tiers.
 * @param selection - candidate stored selection.
 * @returns whether a history row, template, or event may carry it.
 */
export function isImage2StoredModelSelection(selection: unknown): selection is Image2ModelSelection {
  return isImage2SelectionRoute(selection, true)
}

function isImage2SelectionRoute(selection: unknown, acceptLegacy: boolean): selection is Image2ModelSelection {
  if (typeof selection !== 'object' || selection === null) return false
  const { model, quality, size, background, effort } = selection as Record<string, unknown>
  const models = acceptLegacy ? IMAGE2_MODEL_CHOICES : IMAGE2_ACTIVE_MODEL_CHOICES
  if (typeof model !== 'string' || !models.some(choice => choice === model)) return false
  // The optional axes are validated by value only — support is model-dependent
  // and the capability lists are provisional, so the wire stays permissive.
  if (background !== undefined && background !== 'transparent') return false
  if (effort !== undefined
    && (typeof effort !== 'string' || !(IMAGE2_EFFORT_TIERS as readonly string[]).includes(effort))) return false
  const capability = IMAGE2_MODEL_CAPABILITIES[model as Image2ModelChoice]
  if (quality === 'standard') {
    return (capability.supportsStandard || (acceptLegacy && model === 'nano-banana-2.1')) && size === undefined
  }
  if (quality !== 'hd') return false
  return (acceptLegacy && model === 'nano-banana-3' && size === '1K')
    || (typeof size === 'string' && (capability.hdSizes as readonly string[]).includes(size))
}

/**
 * Move retired selections to a current model or resolution for a new run.
 * The GPT Image 2 VIP replacement preserves size and transparency.
 * @param selection - selection from a current request or durable record.
 * @returns the selection permitted for a new generation.
 */
export function image2SelectionForNewRun(selection: Image2ModelSelection): Image2ModelSelection {
  if (selection.model === 'gpt-image-2') {
    if (selection.quality === 'standard') return IMAGE2_DEFAULT_MODEL
    const { effort, ...route } = selection
    return withDefaultImage2Effort({
      ...route,
      model: 'gpt-image-2.5-sunburst',
      ...effort === undefined || effort === 'auto' ? {} : { effort },
    })
  }
  if (selection.model === 'gpt-image-2.6-flare') {
    return { ...selection, model: 'gpt-image-2.6-sunburst' }
  }
  if (selection.model === 'nano-banana-2.1' && selection.quality === 'standard') {
    return { ...selection, quality: 'hd', size: '2K' }
  }
  if (selection.model === 'nano-banana-3' && selection.quality === 'hd' && selection.size === '1K') {
    return { ...selection, quality: 'hd', size: '2K' }
  }
  return selection
}

/** Live state of one variant slot, identical to the kernel snapshot field. */
export interface Image2JobSlot {
  /** Zero-based slot position. */
  readonly index: number
  /** `generating` while the first attempt runs, `retrying` on later attempts. */
  readonly status: 'generating' | 'retrying' | 'succeeded' | 'failed'
  /** Attempt number the slot is on; 0 before the first attempt starts. */
  readonly attempt: number
  /** Durable reference to the committed result image on success. */
  readonly image?: ImageAttachmentRef
  /** Last failure reason of this slot. */
  readonly error?: string
  /**
   * `vendor` or `local` for a kernel failure. `quota` marks a daily-quota
   * refusal. Session events omit `quota`; it carries no limit and no balance.
   */
  readonly errorSource?: 'vendor' | 'local' | 'quota'
  /** The vendor's own raw rejection text, present only when its response body carried one. */
  readonly errorDetail?: string
  /** Machine-readable outcome used to distinguish unknown acceptance from a confirmed failure. */
  readonly errorCode?: ImageGenerationErrorCode
  /** Stable identity for idempotent metering across task recovery. */
  readonly meteringId?: string
  /** Whether this output was submitted under an entitlement policy. */
  readonly meteringRequired?: boolean
  /**
   * The model + quality selection that produced this slot, present only when
   * it differs from the job's own {@link Image2JobSnapshot.model} — i.e. after
   * a `retrySlot` call that overrode the model (a downgrade retry). Absent
   * slots are understood to have used the job's own model.
   */
  readonly model?: Image2ModelSelection
  /**
   * Vendor async task id. It is retained on unconfirmed or failed tasks for
   * recovery and omitted after the result image is saved.
   */
  readonly taskId?: string
}

/** Whole-run checkpoint carried on every `image2/job-*` event. */
export interface Image2JobSnapshot {
  /** Every slot, in index order. */
  readonly slots: readonly Image2JobSlot[]
  /** Terminal slot count with a committed image. */
  readonly succeeded: number
  /** Terminal slot count without an image. */
  readonly failed: number
  /** True once soft cancellation was requested. */
  readonly stopped: boolean
  /** Model sent to the vendor, or the fixed-logo operation marker. */
  readonly model: string
  /** Vendor output size actually sent, present only for high-definition runs. */
  readonly imageSize?: Image2HdSize
  /** One independent result per requested reference model; absent on older and ordinary runs. */
  readonly referenceModels?: readonly Image2ReferenceModelResult[]
}

/**
 * Slot stored on an Image2 session event. Model generations stay on their
 * original fields. `errorSource: 'quota'` is omitted so the event keeps
 * `vendor` | `local`.
 */
export type Image2JobEventSlot = Omit<Image2JobSlot, 'model' | 'errorSource' | 'errorCode' | 'meteringId' | 'meteringRequired'> & {
  readonly errorSource?: 'vendor' | 'local'
  readonly model?: Image2JobEventModelV1
  readonly modelV2?: Image2JobEventModelV2
  readonly modelV3?: Image2JobEventModelV3
  readonly modelV4?: Image2JobEventModelV4
  readonly modelV5?: Image2JobEventModelV5
  readonly modelV6?: Image2JobEventModelV6
}

/** Image2 job checkpoint stored in the Session log. */
export type Image2JobEventSnapshot = Omit<Image2JobSnapshot, 'slots' | 'referenceModels'> & {
  readonly slots: readonly Image2JobEventSlot[]
  /** Original reference choices, retained for older readers. */
  readonly referenceModels?: readonly Image2ReferenceModelResultV1[]
  /** Reference results including GPT Image 2.5 and excluding Nano Banana 2.1. */
  readonly referenceModelsV2?: readonly Image2ReferenceModelResultV2[]
  /** Reference results including Nano Banana 2.1 and excluding GPT Image 2.6. */
  readonly referenceModelsV3?: readonly Image2ReferenceModelResultV3[]
  /** Reference results including GPT Image 2.6 and excluding Nano Banana 3. */
  readonly referenceModelsV4?: readonly Image2ReferenceModelResultV4[]
  /** Full results when the comparison includes Nano Banana 3. */
  readonly referenceModelsV5?: readonly Image2ReferenceModelEventResult[]
}

/** Reference-model ids accepted by `referenceModelsV2`. */
type Image2ReferenceModelChoiceV2 =
  | 'gpt-image-2'
  | 'gpt-image-2.5'
  | 'nano-banana-fast'
  | 'nano-banana-2-lite'
  | 'nano-banana-2'

/** Reference-model ids accepted by the original `referenceModels` field. */
type Image2ReferenceModelChoiceV1 = Exclude<Image2ReferenceModelChoiceV2, 'gpt-image-2.5'>

/** Reference result on a session event. `quota` is omitted, as on job slots. */
type Image2ReferenceModelEventResult = Omit<Image2ReferenceModelResult, 'errorSource' | 'errorCode' | 'meteringId' | 'meteringRequired'> & {
  readonly errorSource?: 'vendor' | 'local'
}

/** Reference result models accepted by the original persisted field. */
type Image2ReferenceModelResultV1 = Omit<Image2ReferenceModelEventResult, 'model'> & {
  readonly model: Image2ReferenceModelChoiceV1
}

/** Reference result models accepted by `referenceModelsV2`. */
type Image2ReferenceModelResultV2 = Omit<Image2ReferenceModelEventResult, 'model'> & {
  readonly model: Image2ReferenceModelChoiceV2
}

/** Reference-model ids accepted by `referenceModelsV3`. */
type Image2ReferenceModelChoiceV3 =
  | 'gpt-image-2'
  | 'gpt-image-2.5'
  | 'nano-banana-fast'
  | 'nano-banana-2-lite'
  | 'nano-banana-2'
  | 'nano-banana-2.1'

/** Reference result models accepted by `referenceModelsV3`. */
type Image2ReferenceModelResultV3 = Omit<Image2ReferenceModelEventResult, 'model'> & {
  readonly model: Image2ReferenceModelChoiceV3
}

type Image2ReferenceModelChoiceV4 = (typeof IMAGE2_REFERENCE_MODEL_CHOICES_V4)[number]

type Image2ReferenceModelResultV4 = Omit<Image2ReferenceModelEventResult, 'model'> & {
  readonly model: Image2ReferenceModelChoiceV4
}

/** Independent state and committed image for one hidden reference model. */
export interface Image2ReferenceModelResult {
  readonly model: Image2ReferenceModelChoice
  readonly status: 'generating' | 'succeeded' | 'failed'
  readonly image?: ImageAttachmentRef
  readonly error?: string
  /** `vendor` or `local` for a kernel failure. `quota` marks a daily-quota refusal and is omitted from session events. */
  readonly errorSource?: 'vendor' | 'local' | 'quota'
  readonly errorDetail?: string
  /** Machine-readable outcome when the result did not settle. */
  readonly errorCode?: ImageGenerationErrorCode
  /** Stable identity for idempotent metering across task recovery. */
  readonly meteringId?: string
  /** Whether this output was submitted under an entitlement policy. */
  readonly meteringRequired?: boolean
  /** Vendor async task id; see {@link Image2JobSlot.taskId}. */
  readonly taskId?: string
}

/** Payload of an Image2 job event as stored in the Session log. */
export interface Image2JobEventData {
  /** Stable job identity; every event of one run carries the same value. */
  readonly jobId: Image2JobId
  /** Prompt the user wrote, as the task card and history show it. */
  readonly prompt: string
  /**
   * Prompt actually sent to the vendor: `@主体` chips compiled to
   * `参考图N（名称）` plus the numbering note. Absent on events written
   * before compiled prompts existed, and whenever it equals `prompt`.
   */
  readonly generationPrompt?: string
  /** Original model choices; absent when a later `modelV*` field carries the selection. */
  readonly model?: Image2JobEventModelV1
  /** GPT Image 2 selections. The literal set stays the three models from before Nano Banana 2.1. */
  readonly modelV2?: Image2JobEventModelV2
  /** Nano Banana 2.1 selections. */
  readonly modelV3?: Image2JobEventModelV3
  /** GPT Image 2.6 selections. Older readers ignore this optional field. */
  readonly modelV4?: Image2JobEventModelV4
  /** GPT Image 2.6 Flare and Sunburst selections. Older readers ignore this optional field. */
  readonly modelV5?: Image2JobEventModelV5
  /** Nano Banana 3 selections. Older readers ignore this optional field. */
  readonly modelV6?: Image2JobEventModelV6
  /** Whether this run also called the reference models from {@link image2ReferenceChoices}. */
  readonly includeReferenceModels?: boolean
  /** Requested subset supported by older readers. Absence means all applicable models. */
  readonly referenceModels?: readonly Image2ReferenceModelChoiceV4[]
  /** Full requested subset when it includes Nano Banana 3. */
  readonly referenceModelsV2?: readonly Image2ReferenceModelChoice[]
  /** Aspect ratio used for this run. */
  readonly aspectRatio: Image2AspectRatio
  /** Slot count used for this run. */
  readonly variants: Image2SlotCount
  /**
   * Present when each slot edited its own source image: slot `i` sent only
   * reference `i`, and `variants` is the source count. Older events omit it.
   */
  readonly eachImage?: true
  /** Whole snapshot at this event, so a window of only later events can still build a Node. */
  readonly snapshot: Image2JobEventSnapshot
}

/** Current Image2 job-event value with the persisted model fields normalized. */
export interface Image2JobEventValue extends Omit<Image2JobEventData,
  'model' | 'modelV2' | 'modelV3' | 'modelV4' | 'modelV5' | 'modelV6' | 'referenceModels' | 'referenceModelsV2' | 'snapshot'
> {
  readonly model?: Image2ModelSelection
  readonly referenceModels?: readonly Image2ReferenceModelChoice[]
  readonly snapshot: Image2JobSnapshot
}

/**
 * Encode current Image2 job state while retaining the original event fields.
 * GPT Image 2 uses `modelV2`. Nano Banana 2.1 uses `modelV3`. GPT Image 2.6
 * uses `modelV4`. GPT Image 2.6 Flare and Sunburst use `modelV5`. Nano Banana 3
 * uses `modelV6`. GPT Image 2.5 and Sunburst keep using `model`.
 * @param value - current job data and checkpoint.
 * @returns an immutable Session-event payload.
 */
export function image2JobEventDataOf(value: Image2JobEventValue): Image2JobEventData {
  const { model, snapshot, referenceModels: requestedReferences, ...fields } = value
  const { referenceModels, ...snapshotFields } = snapshot
  const legacyRequest = requestedReferences?.filter(isReferenceChoiceV4)
  const slots = snapshot.slots.map((slot) => {
    const {
      model: slotModel, errorSource, errorCode, meteringId: _meteringId, meteringRequired: _meteringRequired, taskId,
      ...slotFields
    } = slot
    return Object.freeze({
      ...slotFields,
      ...taskId === undefined || errorCode === 'vendor-task-failed' || errorCode === 'vendor-task-violation' ? {} : { taskId },
      ...errorSource === undefined || errorSource === 'quota' ? {} : { errorSource },
      ...jobEventModelFields(slotModel),
    })
  })
  return Object.freeze({
    ...fields,
    ...jobEventModelFields(model),
    ...legacyRequest === undefined ? {} : { referenceModels: legacyRequest },
    ...requestedReferences !== undefined && legacyRequest?.length !== requestedReferences.length
      ? { referenceModelsV2: requestedReferences } : {},
    snapshot: Object.freeze({
      ...snapshotFields,
      ...jobEventReferenceFields(referenceModels),
      slots: Object.freeze(slots),
    }),
  })
}

/**
 * Read either the original or extended Image2 model fields from a Session event.
 * @param data - persisted Image2 event payload.
 * @returns current job data for rendering and restart recovery.
 */
export function image2JobEventValueOf(data: Image2JobEventData): Image2JobEventValue {
  const {
    model, modelV2, modelV3, modelV4, modelV5, modelV6, snapshot,
    referenceModels: legacyRequest, referenceModelsV2: requestedReferences, ...fields
  } = data
  const { referenceModels, referenceModelsV2, referenceModelsV3, referenceModelsV4, referenceModelsV5, ...snapshotFields } = snapshot
  const slots = snapshot.slots.map((slot) => {
    const {
      model: slotModel, modelV2: slotModelV2, modelV3: slotModelV3, modelV4: slotModelV4, modelV5: slotModelV5, modelV6: slotModelV6,
      ...slotFields
    } = slot
    const selection = image2ModelSelectionOf(slotModelV6)
      ?? image2ModelSelectionOf(slotModelV5)
      ?? image2ModelSelectionOf(slotModelV4)
      ?? image2ModelSelectionOf(slotModelV3)
      ?? image2ModelSelectionOf(slotModelV2)
      ?? image2ModelSelectionOf(slotModel)
    return Object.freeze({ ...slotFields, ...selection === undefined ? {} : { model: selection } })
  })
  const selection = image2ModelSelectionOf(modelV6)
    ?? image2ModelSelectionOf(modelV5)
    ?? image2ModelSelectionOf(modelV4)
    ?? image2ModelSelectionOf(modelV3)
    ?? image2ModelSelectionOf(modelV2)
    ?? image2ModelSelectionOf(model)
  const references = referenceModelsV5 ?? referenceModelsV4 ?? referenceModelsV3 ?? referenceModelsV2 ?? referenceModels
  const requested = requestedReferences ?? legacyRequest
  return Object.freeze({
    ...fields,
    ...selection === undefined ? {} : { model: selection },
    ...requested === undefined ? {} : { referenceModels: requested },
    snapshot: Object.freeze({
      ...snapshotFields,
      ...references === undefined ? {} : { referenceModels: references },
      slots: Object.freeze(slots),
    }),
  })
}

/** Drop `errorSource: 'quota'` so a session event stays within `vendor` | `local`. */
function eventReferenceOf(result: Image2ReferenceModelResult): Image2ReferenceModelEventResult {
  const { errorSource, errorCode, meteringId: _meteringId, meteringRequired: _meteringRequired, taskId, ...fields } = result
  const rest = { ...fields, ...taskId === undefined || errorCode === 'vendor-task-failed' || errorCode === 'vendor-task-violation' ? {} : { taskId } }
  if (errorSource === undefined || errorSource === 'quota') return Object.freeze(rest)
  return Object.freeze({ ...rest, errorSource })
}

function isReferenceChoiceV4(model: Image2ReferenceModelChoice): model is Image2ReferenceModelChoiceV4 {
  return model !== 'nano-banana-3'
}

function isReferenceResultV4(result: Image2ReferenceModelEventResult): result is Image2ReferenceModelResultV4 {
  return isReferenceChoiceV4(result.model)
}

/** True when one reference result still fits the original `referenceModels` field. */
function isReferenceResultV1(result: Image2ReferenceModelResultV4): result is Image2ReferenceModelResultV1 {
  return result.model !== 'gpt-image-2.5'
    && result.model !== 'nano-banana-2.1'
    && result.model !== 'gpt-image-2.6'
}

/** True when one reference result still fits `referenceModelsV2`. */
function isReferenceResultV2(result: Image2ReferenceModelResultV4): result is Image2ReferenceModelResultV2 {
  return result.model !== 'nano-banana-2.1' && result.model !== 'gpt-image-2.6'
}

/** True when one reference result still fits `referenceModelsV3`. */
function isReferenceResultV3(result: Image2ReferenceModelResultV4): result is Image2ReferenceModelResultV3 {
  return result.model !== 'gpt-image-2.6'
}

/** Keep the oldest field that supports the known results for earlier readers. */
function legacyJobEventReferenceFields(
  results: readonly Image2ReferenceModelResultV4[],
): Pick<Image2JobEventSnapshot, 'referenceModels' | 'referenceModelsV2' | 'referenceModelsV3' | 'referenceModelsV4'> {
  if (results.every(isReferenceResultV1)) return { referenceModels: results }
  if (results.every(isReferenceResultV2)) return { referenceModelsV2: results }
  if (results.every(isReferenceResultV3)) return { referenceModelsV3: results }
  return { referenceModelsV4: results }
}

function jobEventReferenceFields(
  referenceModels: readonly Image2ReferenceModelResult[] | undefined,
): Pick<Image2JobEventSnapshot, 'referenceModels' | 'referenceModelsV2' | 'referenceModelsV3' | 'referenceModelsV4' | 'referenceModelsV5'> {
  if (referenceModels === undefined) return {}
  const results = referenceModels.map(eventReferenceOf)
  const legacy = results.filter(isReferenceResultV4)
  const fields = legacyJobEventReferenceFields(legacy)
  return legacy.length === results.length ? fields : { ...fields, referenceModelsV5: results }
}

/** True when this selection is stored in `modelV6`. */
function isJobEventModelV6(selection: Image2ModelSelection): selection is Image2JobEventModelV6 {
  return selection.model === 'nano-banana-3' && selection.quality === 'hd'
}

/** True when this selection is stored in `modelV5`. */
function isJobEventModelV5(selection: Image2ModelSelection): selection is Image2JobEventModelV5 {
  return selection.model === 'gpt-image-2.6-flare' || selection.model === 'gpt-image-2.6-sunburst'
}

/** True when this selection is stored in `modelV4`. */
function isJobEventModelV4(selection: Image2ModelSelection): selection is Image2JobEventModelV4 {
  return selection.model === 'gpt-image-2.6'
}

/** True when this selection is stored in `modelV3`. */
function isJobEventModelV3(selection: Image2ModelSelection): selection is Image2JobEventModelV3 {
  return selection.model === 'nano-banana-2.1'
}

/** True when this selection is the GPT Image 2 value stored in `modelV2`. */
function isJobEventModelGptImage2(selection: Image2ModelSelection): selection is Image2JobEventModelV2 {
  return selection.model === 'gpt-image-2'
}

/** True when this selection still fits the original `model` field. */
function isJobEventModelV1(selection: Image2ModelSelection): selection is Image2JobEventModelV1 {
  return selection.model === 'gpt-image-2.5' || selection.model === 'gpt-image-2.5-sunburst'
}

/**
 * Select the event field whose literal set holds this selection.
 */
function jobEventModelFields(
  selection: Image2ModelSelection | undefined,
): {
  readonly model?: Image2JobEventModelV1
  readonly modelV2?: Image2JobEventModelV2
  readonly modelV3?: Image2JobEventModelV3
  readonly modelV4?: Image2JobEventModelV4
  readonly modelV5?: Image2JobEventModelV5
  readonly modelV6?: Image2JobEventModelV6
} {
  if (selection === undefined) return {}
  if (isJobEventModelV6(selection)) return { modelV6: selection }
  if (isJobEventModelV5(selection)) return { modelV5: selection }
  if (isJobEventModelV4(selection)) return { modelV4: selection }
  if (isJobEventModelV3(selection)) return { modelV3: selection }
  if (isJobEventModelGptImage2(selection)) return { modelV2: selection }
  if (isJobEventModelV1(selection)) return { model: selection }
  throw /* plain-error: jobEventModelFields throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: model ${selection.model} has no session-event field`)
}

/** Keep model selections from durable Session fields, including older Nano Banana 2.1 standard events. */
function image2ModelSelectionOf(selection: unknown): Image2ModelSelection | undefined {
  return isImage2StoredModelSelection(selection) ? selection : undefined
}

/**
 * One panel rectangle, in pixels of the image it was measured on. A collage is
 * split into these: the separator bands themselves are not part of any box, so
 * cutting them out leaves no gutter on a panel's edge.
 */
export interface Image2PanelBox {
  /** Distance from the left edge of the source image, in pixels. */
  readonly left: number
  /** Distance from the top edge of the source image, in pixels. */
  readonly top: number
  /** Panel width in pixels; at least 1. */
  readonly width: number
  /** Panel height in pixels; at least 1. */
  readonly height: number
}

/** Payload of the committed-split event. */
export interface Image2SplitEventData {
  /** Stable identity of this split. */
  readonly splitId: Image2SplitId
  /** The collage the panels were cut from. */
  readonly source: ImageAttachmentRef
  /** Boxes the cut used, in the source image's pixel space, in panel order. */
  readonly boxes: readonly Image2PanelBox[]
  /** Committed panels, in the same order as `boxes`. */
  readonly panels: readonly ImageAttachmentRef[]
}

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * Opens one Image2 generation job with its initial all-generating snapshot.
     * @param data - branded job id, request echo, and the first checkpoint.
     */
    'image2/job-start': Image2JobEventData
    /**
     * Records a replayable checkpoint after a slot change.
     * @param data - branded job id, request echo, and the latest checkpoint.
     */
    'image2/job-progress': Image2JobEventData
    /**
     * Closes one Image2 generation job with its terminal snapshot.
     * @param data - branded job id, request echo, and the final checkpoint.
     */
    'image2/job-end': Image2JobEventData
    /**
     * Records one committed panel split of an already-stored image.
     * @param data - branded split id, the source collage, and the cut panels.
     */
    'image2/split': Image2SplitEventData
    /**
     * Records a completed semantic decomposition of one source image.
     * @param data - source and committed layers in back-to-front order.
     */
    'image2/layers': Image2LayerSplit
    /** A layer attempt started or ended without a committed stack. */
    'image2/layer-task': Image2LayerTask
  }
}

/** One reference image: a wire upload or an already-admitted attachment. */
export type Image2GenerateImage = EncodedImageAttachment | ImageAttachmentRef

/** One image to decompose in the current Session. */
export interface Image2LayerSplitRequest {
  /** Resolve after the start is recorded. Later results arrive through the Session. */
  readonly returnOnStart?: boolean
  /** Compare with the last failed attempt before retrying in place. */
  readonly retry?: { readonly splitId: Image2SplitId; readonly attempt: number }
  readonly sessionId: SessionId
  readonly image: Image2GenerateImage
  /**
   * What to extract. Omitted uses {@link IMAGE2_LAYER_SPLIT_INSTRUCTION}.
   * A blank string is rejected. Retries ignore this field and reuse the recorded task.
   */
  readonly instruction?: string
}

/** Current non-success state of a split. The first attempt anchors its conversation card. */
export interface Image2LayerTask {
  readonly splitId: Image2SplitId
  readonly source: ImageAttachmentRef
  readonly attempt: number
  readonly status: 'running' | 'failed' | 'interrupted'
  readonly message?: string
  /**
   * Instruction sent for this attempt. Absent on splits recorded before wrapping.
   * A retry without this field resubmits the legacy English vendor prompt.
   */
  readonly instruction?: string
}

/** A durable stack of aligned image attachments. Index zero is the background. */
export interface Image2LayerSplit {
  /** Absent on historical standalone results. */
  readonly attempt?: number
  readonly splitId: Image2SplitId
  readonly source: ImageAttachmentRef
  readonly layers: readonly ImageAttachmentRef[]
  readonly provider: 'grsai' | 'google'
}

interface Image2LayerSplitFailure {
  /** The conversation already owns this failure and its retry action. */
  readonly recorded?: boolean
  readonly code: 'layer-split-failed'
  readonly message: string
}

/** A start receipt when requested, a completed stack, or a rejected operation. */
export type Image2LayerSplitResult = Image2Success<Image2LayerSplit | Image2LayerTask> | Image2Rejected<
  Image2SessionNotFound | Image2LayerSplitFailure
>

/** Start one Image2 generation in a live Session. */
export interface Image2GenerateRequest {
  /** Live Session that receives `image2/job-*` events. */
  readonly sessionId: SessionId
  /** Prompt the user wrote, 1..8000 characters, not blank; kept for display. */
  readonly prompt: string
  /**
   * Prompt actually sent to the vendor, 1..8000 characters. Omit when it is
   * identical to `prompt`; the UI supplies it whenever `@主体` chips were
   * compiled into reference numbering.
   */
  readonly generationPrompt?: string
  /** Model + quality selection; omitted requests fall back to {@link IMAGE2_DEFAULT_MODEL}. */
  readonly model?: Image2ModelSelection
  /** Target aspect ratio. The UI defaults to `9:16` before calling. */
  readonly aspectRatio: Image2AspectRatio
  /** Parallel result slots; the fixed-logo template uses its source image count instead. */
  readonly variants: Image2VariantCount
  /** Also call {@link image2ReferenceChoices} once each. Omitted means off. */
  readonly includeReferenceModels?: boolean
  /** Optional subset; an empty list explicitly requests no reference runs. */
  readonly referenceModels?: readonly Image2ReferenceModelChoice[]
  /** Return the opening snapshot after the first job is created; the Host continues the run. Defaults to false. */
  readonly returnOnStart?: boolean
  /**
   * Leading images in `images` / history `references` that are per-slot
   * masters. When set, it must equal `variants`; slot `i` uses
   * `references[i]` plus every image after the masters. Omit to send the
   * whole list to every slot.
   */
  readonly slotMasterCount?: Image2VariantCount
  /**
   * Reference images in order; at most 6 after admission, or `slotMasterCount + 5` with masters.
   * The logo template uses the attachment store limit.
   */
  readonly images?: readonly Image2GenerateImage[]
  /**
   * Inspiration template the composer had selected when this generate was sent.
   * Absent when the run was not tied to a template. Preview sends omit it.
   */
  readonly inspiration?: Image2InspirationUse
  /** Operation of the built-in logo template. Omission adds the fixed wordmark. */
  readonly logoOperation?: Image2LogoOperation
}

/** Identity of the inspiration template a dispatched Image2 generate carried. */
export interface Image2InspirationUse {
  /** Stable template id: a built-in card id or a saved template id. */
  readonly id: string
  /** `builtin` for a card shipped in this build; `saved` for a tenant template. */
  readonly origin: 'builtin' | 'saved'
  /** Display name when the sender knew one. Omitted when it did not. */
  readonly name?: string
}

/** Successful generate value: job id and opening or terminal snapshot, according to the request. */
export interface Image2GenerateValue {
  readonly jobId: Image2JobId
  readonly snapshot: Image2JobSnapshot
}

/** Re-run one slot of an already-settled Image2 job, in place. */
export interface Image2RetrySlotRequest {
  /** Live Session that receives the follow-up `image2/job-*` events. */
  readonly sessionId: SessionId
  /** Job whose history row and Conversation Node the retry updates. */
  readonly jobId: Image2JobId
  /** Zero-based slot position to re-run. */
  readonly index: number
  /**
   * Model + quality override for this one re-run (a downgrade retry away from
   * an unstable model). Omit to replay the job's own `model`. An unconfirmed
   * accepted task is collected using its original model regardless of override.
   */
  readonly model?: Image2ModelSelection
}

/**
 * Re-run one already-recorded job as a new job. The prompt, compiled prompt,
 * references, model, aspect ratio, and slot count all come from that job's
 * history row, never from the composer, so a re-roll repeats exactly the run
 * the reader is looking at. The results land on their own Conversation Node:
 * the original job keeps its images.
 */
export interface Image2RegenerateRequest {
  /** Live Session that receives the new job's events. */
  readonly sessionId: SessionId
  /** Job whose recorded parameters the new run replays. */
  readonly jobId: Image2JobId
}

/** Soft-cancel one in-flight Image2 job. */
export interface Image2CancelRequest {
  /** Session that owns the live job. */
  readonly sessionId: SessionId
  /** Job to soft-stop. */
  readonly jobId: Image2JobId
}

/** Acknowledgement that cancel was delivered or the job was already absent. */
export interface Image2CancelValue {
  /** True when a live run accepted the soft stop. */
  readonly cancelled: boolean
}

/** Measure one already-stored image for the panels a collage carries. */
export interface Image2DetectPanelsRequest {
  /** Live Session that owns the image; splitting never crosses Sessions. */
  readonly sessionId: SessionId
  /** The stored collage to measure. */
  readonly image: ImageAttachmentRef
}

/** Proposed panels of one collage. */
export interface Image2DetectPanelsValue {
  /**
   * Boxes in the source image's pixel space, in reading order. Empty when the
   * picture carries no separator the reader drew — a plain photograph, or a
   * layout this detection will not guess at. Empty is an answer, not a failure.
   */
  readonly boxes: readonly Image2PanelBox[]
}

/** Edge finishes a template's master sets come in: tasselled fringe, or a fringe-free edge. */
export const IMAGE2_EDGE_STYLES = ['fringe', 'plain'] as const

/** One edge finish a scarf or shawl master set shows. */
export type Image2EdgeStyle = (typeof IMAGE2_EDGE_STYLES)[number]

/** Cut confirmed panels out of one already-stored image. */
export interface Image2SplitPanelsRequest {
  /** Live Session that receives the `image2/split` event. */
  readonly sessionId: SessionId
  /** The stored collage to cut. */
  readonly image: ImageAttachmentRef
  /**
   * Boxes to cut, in the source image's pixel space and in panel order:
   * 1..16 boxes, each at least one pixel and wholly inside the image. The
   * caller confirms what detection proposed, so the cut is never a guess.
   */
  readonly boxes: readonly Image2PanelBox[]
}

/** Committed panels of one split. */
export interface Image2SplitPanelsValue {
  /** Identity of this split, shared with its session event. */
  readonly splitId: Image2SplitId
  /** Committed panels, in the requested box order. */
  readonly panels: readonly ImageAttachmentRef[]
}

/** Read workspace-level Image2 history. Empty: history is not Session-scoped. */
export type Image2ListRequest = Record<string, never>

/** One persisted history row. */
export interface Image2HistoryItem {
  readonly jobId: Image2JobId
  /** Host-assigned creation time in Unix epoch milliseconds. */
  readonly createdAt: number
  /** Session the run was started from; subject pickers read only their own session's rows. */
  readonly sessionId: SessionId
  /** A committed history checkpoint still needs to be published to its session. */
  readonly needsSessionSync?: true
  /** Whether this job was admitted while entitlement metering was mounted; absent on older rows. */
  readonly meteringRequired?: boolean
  /** Prompt the user wrote; the history list shows this one. */
  readonly prompt: string
  /** Prompt actually sent to the vendor; a single-slot retry replays exactly this. */
  readonly generationPrompt: string
  /** Model + quality selection this run used; a retry replays exactly this. */
  readonly model: Image2ModelSelection
  readonly aspectRatio: Image2AspectRatio
  readonly variants: Image2SlotCount
  /** Whether regeneration should repeat the reference-model calls. Omitted on older rows. */
  readonly includeReferenceModels?: boolean
  /** Subset recorded for regeneration; absent on older rows means all applicable models. */
  readonly referenceModels?: readonly Image2ReferenceModelChoice[]
  readonly snapshot: Image2JobSnapshot
  /** Reference images admitted for this run, when any were supplied. */
  readonly references: readonly ImageAttachmentRef[]
  /**
   * Leading master count in {@link references} when this run mapped one
   * master per slot. Omit on rows that sent the whole list to every slot.
   */
  readonly slotMasterCount?: Image2VariantCount
  /**
   * Inspiration template this run carried, when the composer sent one.
   * Older rows omit it. Regeneration repeats it.
   */
  readonly inspiration?: Image2InspirationUse
  /**
   * Present when each slot edited its own source image: slot `i` sends only
   * reference `i`, and `variants` is the source count. Regeneration and slot
   * retry keep that mapping. Older rows omit it.
   */
  readonly eachImage?: true
  readonly favorite: boolean
}

/** History list, newest first. */
export interface Image2ListValue {
  readonly items: readonly Image2HistoryItem[]
}

/** Toggle the favorite flag on one history row. */
export interface Image2SetFavoriteRequest {
  readonly jobId: Image2JobId
  readonly favorite: boolean
}

/** Delete one history row. Absence is successful. */
export interface Image2DeleteRequest {
  readonly jobId: Image2JobId
}

/** Idempotent deletion acknowledgement. */
export interface Image2DeleteValue {
  readonly absent: true
}

/** Opaque identity of one saved inspiration template. */
export type Image2SavedTemplateId = Branded<'Image2SavedTemplateId'>

/** Longest title a saved template may carry. */
export const IMAGE2_TEMPLATE_TITLE_MAX = 40

/**
 * One inspiration template a reader saved from a prompt that already produced
 * images. It carries the settings that run reproduces — the prompt itself and,
 * when the reader chose to keep them, the model and aspect ratio — plus the
 * generated picture that makes the card recognizable. Built-in templates live
 * in the Web client's code and never appear in this table.
 */
export interface Image2SavedTemplate {
  readonly id: Image2SavedTemplateId
  /** Host-assigned creation time in Unix epoch milliseconds. */
  readonly createdAt: number
  /** Card title the reader gave it, 1..{@link IMAGE2_TEMPLATE_TITLE_MAX} characters. */
  readonly title: string
  /** Prompt the template applies to the composer draft. */
  readonly prompt: string
  /** Model + quality the template forces when applied; absent keeps the composer's own. */
  readonly model?: Image2ModelSelection
  /** Aspect ratio the template forces when applied; absent keeps the composer's own. */
  readonly aspectRatio?: Image2AspectRatio
  /** Already-stored generated image shown as the card thumbnail. */
  readonly thumbnail?: ImageAttachmentRef
}

/**
 * Reader-arranged order of the template track, holding both built-in template
 * ids (owned by the Web client) and {@link Image2SavedTemplateId}s. The Host
 * stores the arrangement without interpreting it. The Web client draws
 * `tpl-split-layers`, `tpl-transparent`, and `tpl-miniso-logo` before this
 * list, skips an id it no longer knows, and shows a template this list omits
 * after the ones it names. Empty until the reader drags a card.
 */
export interface Image2TemplateOrder {
  readonly ids: readonly string[]
}

/** Read the saved templates and the reader's card arrangement. Empty: templates are workspace-level. */
export type Image2ListTemplatesRequest = Record<string, never>

/** Saved templates, newest first, plus the reader's arrangement. */
export interface Image2ListTemplatesValue {
  readonly items: readonly Image2SavedTemplate[]
  readonly order: Image2TemplateOrder
  /** Present when the Host can run the removal mode of the batch logo template. */
  readonly logoRemovalAvailable?: boolean
}

/** Save one new inspiration template. */
export interface Image2SaveTemplateRequest {
  /** Card title, 1..{@link IMAGE2_TEMPLATE_TITLE_MAX} characters after trimming. */
  readonly title: string
  /** Prompt to apply, 1..8000 characters, not blank. */
  readonly prompt: string
  /** Model + quality to force when this template is applied. */
  readonly model?: Image2ModelSelection
  /** Aspect ratio to force when this template is applied. */
  readonly aspectRatio?: Image2AspectRatio
  /** Already-stored generated image to show as the card thumbnail. */
  readonly thumbnail?: ImageAttachmentRef
}

/** Rename one saved template. */
export interface Image2RenameTemplateRequest {
  readonly id: Image2SavedTemplateId
  /** New card title, 1..{@link IMAGE2_TEMPLATE_TITLE_MAX} characters after trimming. */
  readonly title: string
}

/** Delete one saved template. Absence is successful. */
export interface Image2DeleteTemplateRequest {
  readonly id: Image2SavedTemplateId
}

/** Replace the reader's card arrangement wholesale. */
export interface Image2SetTemplateOrderRequest {
  /** Template ids in display order; unknown ids are stored as given. */
  readonly ids: readonly string[]
}

/** No saved template matches the requested id. */
export interface Image2TemplateNotFound {
  readonly code: 'template-not-found'
  readonly id: Image2SavedTemplateId
}

/** No live Session exists for the requested id. */
export interface Image2SessionNotFound {
  readonly code: 'session-not-found'
  readonly sessionId: SessionId
}

/** No live or history job matches the requested id. */
export interface Image2JobNotFound {
  readonly code: 'job-not-found'
  readonly jobId: Image2JobId
}

/** The job exists but carries no slot at the requested position. */
export interface Image2SlotNotFound {
  readonly code: 'slot-not-found'
  readonly jobId: Image2JobId
  readonly index: number
}

/** Failures shared by the public Image2 operations. */
export type Image2Failure =
  | Image2SessionNotFound
  | Image2JobNotFound
  | Image2SlotNotFound
  | Image2TemplateNotFound
  | Image2LayerSplitFailure
  | Image2CharacterDeskFailure

/** Successful public operation result. */
export interface Image2Success<T> {
  readonly ok: true
  readonly value: T
}

/** Rejected public operation result with a stable business failure. */
export interface Image2Rejected<E extends Image2Failure> {
  readonly ok: false
  readonly error: E
}

/** Result returned by the character-desk catalog read. */
export type Image2CharacterCatalogResult =
  | Image2Success<Image2CharacterCatalogValue>
  | Image2Rejected<Image2CharacterDeskFailure>

/** Result returned by one character-desk reference read. */
export type Image2CharacterReferenceResult =
  | Image2Success<Image2CharacterReferenceValue>
  | Image2Rejected<Image2CharacterDeskFailure>

/** Result returned by character-desk generation. */
export type Image2CharacterGenerateResult =
  | Image2Success<Image2CharacterGenerateValue>
  | Image2Rejected<Image2CharacterDeskFailure>

/** Result returned by the Image2 `generate` operation. */
export type Image2GenerateResult =
  | Image2Success<Image2GenerateValue>
  | Image2Rejected<Image2SessionNotFound>

/**
 * Result returned by the Image2 `retrySlot` operation: the whole job snapshot
 * after the re-run was merged back into it.
 */
export type Image2RetrySlotResult =
  | Image2Success<Image2GenerateValue>
  | Image2Rejected<Image2SessionNotFound | Image2JobNotFound | Image2SlotNotFound>

/** Result returned by the Image2 `regenerate` operation: the new job and its terminal snapshot. */
export type Image2RegenerateResult =
  | Image2Success<Image2GenerateValue>
  | Image2Rejected<Image2SessionNotFound | Image2JobNotFound>

/** Result returned by the Image2 `cancel` operation. */
export type Image2CancelResult =
  | Image2Success<Image2CancelValue>
  | Image2Rejected<Image2SessionNotFound>

/** Result returned by the Image2 `list` operation. */
export type Image2ListResult = Image2Success<Image2ListValue>

/** Result returned by the Image2 `setFavorite` operation. */
export type Image2SetFavoriteResult =
  | Image2Success<Image2HistoryItem>
  | Image2Rejected<Image2JobNotFound>

/** Result returned by the Image2 `delete` operation. */
export type Image2DeleteResult = Image2Success<Image2DeleteValue>

/** Result returned by the Image2 `listTemplates` operation. */
export type Image2ListTemplatesResult = Image2Success<Image2ListTemplatesValue>

/** Result returned by the Image2 `saveTemplate` operation. */
export type Image2SaveTemplateResult = Image2Success<Image2SavedTemplate>

/** Result returned by the Image2 `renameTemplate` operation. */
export type Image2RenameTemplateResult =
  | Image2Success<Image2SavedTemplate>
  | Image2Rejected<Image2TemplateNotFound>

/** Result returned by the Image2 `deleteTemplate` operation. */
export type Image2DeleteTemplateResult = Image2Success<Image2DeleteValue>

/** Result returned by the Image2 `setTemplateOrder` operation. */
export type Image2SetTemplateOrderResult = Image2Success<Image2TemplateOrder>

/** Result returned by the Image2 `detectPanels` operation. */
export type Image2DetectPanelsResult =
  | Image2Success<Image2DetectPanelsValue>
  | Image2Rejected<Image2SessionNotFound>

/** Result returned by the Image2 `splitPanels` operation. */
export type Image2SplitPanelsResult =
  | Image2Success<Image2SplitPanelsValue>
  | Image2Rejected<Image2SessionNotFound>

declare module '@deepseek-ai/dsh-entitlement-policy/types' {
  interface EntitlementMap {
    /** Which of the Image2 models this composition may run. */
    'image2.model': Image2ModelChoice
    /** Which hidden reference models an Image2 comparison may call. */
    'image2.referenceModel': Image2ReferenceModelChoice
    /** Which high-definition output sizes it may ask for. */
    'image2.hdSize': Image2HdSize
    /** How many parallel slots one generation may open. */
    'image2.variants': Image2VariantCount
  }
}
