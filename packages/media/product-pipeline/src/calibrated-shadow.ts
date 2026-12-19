/**
 * Calibrated-shadow v2 runtime pinned to `hat-ps-shadow-v2.5` (schema v3 mixed
 * adaptive + fixed white-point presets). Paths come from Config `shadowsDir`.
 * @module @deepseek-ai/dsh-product-pipeline/calibrated-shadow
 */

import { createHash } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { resolveProductAngle, type AngleSource, type ResolvedProductAngle } from './angle-resolve.ts'

/** WhiteField keep-shadow delivery before calibrated compose. */
export const WHITEFIELD_MAIN_IMAGE_VERSION = 'whitefield-v1' as const
/** Algorithm id recorded on a successful calibrated compose. */
export const CALIBRATED_SHADOW_MAIN_IMAGE_VERSION = 'calibrated-shadow-v2' as const
/** The only shadow preset this kernel loads. */
export const SHADOW_PRESET_VERSION = 'hat-ps-shadow-v2.5' as const
/** Registry pin for packaged `shadows/hat-ps-shadow-v2.5/manifest.json`. */
export const PINNED_SHADOW_MANIFEST_SHA256 = 'e4241f6813cbb0b1e5a5c05f0a8b428e2ac89325b926954063414255a6a51918'

/** BiRefNet matting model id pinned by the v2.5 package. */
export const BIREFNET_MODEL_ID = 'ZhengPeng7/BiRefNet_HR-matting'
/** BiRefNet model revision pinned by the v2.5 package. */
export const BIREFNET_MODEL_REVISION = '5d6b6f8adcb5b417c871b1d84ceaae9871355b7f'
/** BiRefNet weights SHA-256 pinned by the v2.5 package. */
export const BIREFNET_WEIGHTS_SHA256 = 'a5a4de698739ea5e0e8bbab28e1b293dde95092b87a442d566cbc585c53cef55'

const SHA256_PATTERN = /^[a-f0-9]{64}$/u
const SAFE_ID_PATTERN = /^[a-z0-9][a-z0-9.-]*$/u
const MASK_BOUNDS_THRESHOLD = 128

const uint8 = (buf: Uint8Array | number[], i: number): number => buf[i] as number
const f64 = (arr: Float64Array | number[], i: number): number => arr[i] as number
const i32 = (arr: Int32Array | number[], i: number): number => arr[i] as number
const num = (arr: Float64Array | Uint8Array | number[], i: number): number => arr[i] as number

/** Immutable v3 white-sample policy shared by every adaptive preset. */
export const ADAPTIVE_WHITE_SAMPLE_POLICY: AdaptiveWhiteSamplePolicy = Object.freeze({
  referencePatchSize: 31,
  minimumPatchPassRate: 0.95,
  minimumMaskDistance: 32,
  minimumEdgeDistance: 16,
  rgbMin: 220,
  rgbMax: 255,
  maxChannelSpread: 8,
  targetMean: 240,
  selectionOrder: Object.freeze([
    'patch-pass-rate-desc',
    'mask-distance-desc',
    'mean-distance-to-240-asc',
    'y-asc',
    'x-asc',
  ] as const),
  median: 'per-channel-median-of-valid-patch-pixels',
})

/** A point on the 800-reference canvas. */
export type ReferencePoint = { x: number; y: number }
/** An axis-aligned rectangle on the 800-reference canvas. */
export type ReferenceRect = { x: number; y: number; width: number; height: number }
/** A product box normalized to 0–1 canvas fractions. */
export type NormalizedBox = { left: number; top: number; width: number; height: number }

type CalibratedShadowPresetBase = {
  id: string
  angleSlot: number
  humanAngleLabel: string
  approved: boolean
  roi: ReferenceRect
}

/** Approved preset with a fixed white-point sample (slots 2/3). */
export type ScopedCalibratedShadowPreset = CalibratedShadowPresetBase & {
  approved: true
  whitePoint: ReferencePoint
  goldStandardIds: string[]
}

/** White-sample policy constants an adaptive preset must match exactly. */
export type AdaptiveWhiteSamplePolicy = {
  referencePatchSize: 31
  minimumPatchPassRate: 0.95
  minimumMaskDistance: number
  minimumEdgeDistance: number
  rgbMin: 220
  rgbMax: 255
  maxChannelSpread: 8
  targetMean: 240
  selectionOrder: readonly [
    'patch-pass-rate-desc',
    'mask-distance-desc',
    'mean-distance-to-240-asc',
    'y-asc',
    'x-asc',
  ]
  median: 'per-channel-median-of-valid-patch-pixels'
}

/** Approved preset that samples a white field from the ROI (slots 1/4). */
export type AdaptiveCalibratedShadowPreset = CalibratedShadowPresetBase & {
  goldStandardIds: string[]
  whiteSamplePolicy: AdaptiveWhiteSamplePolicy
  whitePoint?: never
}

/** One approved angle preset: fixed white-point or adaptive sampling. */
export type CalibratedShadowPreset = ScopedCalibratedShadowPreset | AdaptiveCalibratedShadowPreset

/** One locked regression PNG and its pinned hash. */
export type ShadowRegressionAsset = {
  id: string
  kind: 'input' | 'product' | 'mask' | 'shadow' | 'preview'
  file: string
  sha256: string
}

/** One Photoshop gold-standard crop gating compose output. */
export type ShadowGoldStandard = {
  id: string
  psdPath: string
  psdSha256: string
  layerNames: { product: string; shadow: string; background: string }
  productBox: NormalizedBox
}

/** Released schema v3 `hat-ps-shadow-v2.5` manifest contents. */
export type AdaptiveCalibratedShadowManifest = {
  schemaVersion: 3
  version: typeof SHADOW_PRESET_VERSION
  candidateOnly: false
  releaseState: 'approved'
  approved: true
  publicationAllowed: true
  canvas: { width: number; height: number }
  algorithm: {
    id: 'ps-levels-roi-v2-adaptive-white'
    levels: 'round(value*255/channelMedian)-clamp-255'
  }
  biRefNet: { modelId: string; revision: string; weightsSha256: string }
  gates: {
    whitePointMin: number
    whitePointMax: number
    whitePointMaxChannelSpread: number
    productBoxTolerance: number
    roiBoundaryMaxChannelJump: number
    detachedResidueMinArea: number
    residueThreshold: number
    legalShadowMaskNeighborhood: number
  }
  goldStandards: ShadowGoldStandard[]
  presets: CalibratedShadowPreset[]
  regressionAssets: ShadowRegressionAsset[]
}

/** The only loadable shadow manifest: released schema v3 v2.5. */
export type CalibratedShadowManifest = AdaptiveCalibratedShadowManifest

/** Verified bundle: manifest plus the resolved root and its canonical hash. */
export type LoadedCalibratedShadowBundle = CalibratedShadowManifest & {
  root: string
  manifestSha256: string
}

/** One frame passed into per-image shadow assignment. */
export type ShadowAssignmentFrame = {
  readonly masterPath: string
  readonly stem: string
  readonly originalName: string
  readonly manualAngleSlot?: number
}

/** One master's calibrated outcome: preset and slot, or a fallback reason. */
export type ShadowAngleAssignment = {
  angleSlot?: number
  presetId?: string
  fallbackReason?: string
  angleSource?: AngleSource
  detectedAngleLabel?: string
  angleConfidence?: number
}

/** Calibrated compose output: PNG bytes, sampling, product box, and gate results. */
export type CalibratedShadowRenderResult = {
  image: Buffer
  sampledPoint: ReferencePoint
  sampledPointRgb: [number, number, number]
  sampledRgb: [number, number, number]
  sampledPatchPassRate: number
  sampledMaskDistance: number
  productBox: NormalizedBox
  qualityGates: {
    roiBoundary: { passed: boolean; maxChannelJump: number; limit: number }
    detachedBackgroundResidue: { passed: boolean; largestDetachedArea: number; minimumFailingArea: number }
    opaqueProductCore: { passed: boolean }
    outsideProductAndRoiWhite: { passed: boolean }
    outputOpaqueRgb: { passed: boolean }
  }
}

/** Actual processing route recorded on a written main. */
export type MainImageActualVersion =
  | typeof WHITEFIELD_MAIN_IMAGE_VERSION
  | typeof CALIBRATED_SHADOW_MAIN_IMAGE_VERSION
  | 'cloud-reference-v1'

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * Stable across Git LF/CRLF checkout conversion while still pinning JSON content.
 * @param bytes - raw manifest file bytes.
 * @returns hex SHA-256 of canonical `JSON.stringify` of the parsed value.
 */
export function calibratedShadowManifestSha256(bytes: Buffer): string {
  let value: unknown
  try { value = JSON.parse(bytes.toString('utf8')) }
  catch { throw /* plain-error: calibratedShadowManifestSha256 throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: shadow preset manifest is not valid JSON') }
  return sha256(Buffer.from(JSON.stringify(value), 'utf8'))
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function assertNormalizedBox(box: unknown, label: string): asserts box is NormalizedBox {
  if (!box || typeof box !== 'object') throw /* plain-error: assertNormalizedBox throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: ${label} is missing a product box`)
  const candidate = box as Partial<NormalizedBox>
  if (![candidate.left, candidate.top, candidate.width, candidate.height].every(isFiniteNumber)
    || (candidate.left as number) < 0 || (candidate.top as number) < 0
    || (candidate.width as number) <= 0 || (candidate.height as number) <= 0
    || (candidate.left as number) + (candidate.width as number) > 1.001
    || (candidate.top as number) + (candidate.height as number) > 1.001) {
    throw /* plain-error: assertNormalizedBox throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: ${label} product box is invalid`)
  }
}

function assertSafeAssetPath(file: unknown, label: string): asserts file is string {
  if (typeof file !== 'string' || !file || path.isAbsolute(file)) throw /* plain-error: assertSafeAssetPath throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: ${label} path is invalid`)
  const normalized = path.normalize(file)
  if (normalized === '..' || normalized.startsWith(`..${path.sep}`)) throw /* plain-error: assertSafeAssetPath throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: ${label} path escapes the bundle`)
}

type UncheckedManifest = {
  schemaVersion?: unknown
  version?: unknown
  candidateOnly?: unknown
  releaseState?: unknown
  approved?: unknown
  publicationAllowed?: unknown
  canvas?: { width?: unknown; height?: unknown }
  algorithm?: { id?: unknown; levels?: unknown }
  biRefNet?: { modelId?: unknown; revision?: unknown; weightsSha256?: unknown }
  gates?: Record<string, unknown>
  goldStandards?: unknown
  presets?: unknown
  regressionAssets?: unknown
}

/**
 * Parse and accept only the released schema v3 `hat-ps-shadow-v2.5` runtime package.
 * @param bytes - manifest JSON bytes.
 * @returns the typed manifest.
 */
export function parseCalibratedShadowManifest(bytes: Buffer): CalibratedShadowManifest {
  let value: unknown
  try { value = JSON.parse(bytes.toString('utf8')) }
  catch { throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: shadow preset manifest is not valid JSON') }
  if (!value || typeof value !== 'object') throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: shadow preset manifest is malformed')
  const manifest = value as UncheckedManifest
  if (manifest.schemaVersion !== 3 || manifest.version !== SHADOW_PRESET_VERSION) {
    throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: shadow preset must be hat-ps-shadow-v2.5 schema v3')
  }
  if (manifest.candidateOnly !== false || manifest.releaseState !== 'approved'
    || manifest.approved !== true || manifest.publicationAllowed !== true) {
    throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: schema v3 shadow preset must be explicitly approved for publication')
  }
  if (manifest.canvas?.width !== 800 || manifest.canvas.height !== 800) {
    throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: shadow preset canvas must be 800×800')
  }
  if (manifest.algorithm?.id !== 'ps-levels-roi-v2-adaptive-white'
    || manifest.algorithm.levels !== 'round(value*255/channelMedian)-clamp-255') {
    throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: shadow preset algorithm is invalid')
  }
  if (manifest.biRefNet?.modelId !== BIREFNET_MODEL_ID
    || manifest.biRefNet.revision !== BIREFNET_MODEL_REVISION
    || manifest.biRefNet.weightsSha256 !== BIREFNET_WEIGHTS_SHA256) {
    throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: shadow preset BiRefNet version or weights hash mismatch')
  }
  const gates = manifest.gates
  if (!gates || gates.whitePointMin !== 220 || gates.whitePointMax !== 255
    || gates.whitePointMaxChannelSpread !== 8 || gates.productBoxTolerance !== 0.05
    || gates.roiBoundaryMaxChannelJump !== 5 || gates.detachedResidueMinArea !== 64
    || gates.residueThreshold !== 2 || gates.legalShadowMaskNeighborhood !== 16) {
    throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: shadow preset gate parameters are invalid')
  }
  if (!Array.isArray(manifest.goldStandards) || manifest.goldStandards.length < 2) {
    throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: schema v3 shadow preset must include at least two gold standards')
  }
  const goldIds = new Set<string>()
  for (const gold of manifest.goldStandards as unknown[]) {
    if (!gold || typeof gold !== 'object' || !('id' in gold) || typeof gold.id !== 'string'
      || !SAFE_ID_PATTERN.test(gold.id) || goldIds.has(gold.id)) {
      throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: shadow gold-standard id is invalid or duplicated')
    }
    goldIds.add(gold.id)
    const g = gold as ShadowGoldStandard
    if (typeof g.psdPath !== 'string' || !g.psdPath || !SHA256_PATTERN.test(g.psdSha256)) {
      throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: shadow gold-standard source is invalid: ${g.id}`)
    }
    if ([g.layerNames.product, g.layerNames.shadow, g.layerNames.background]
      .some(name => typeof name !== 'string' || !name)) {
      throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: shadow gold-standard layer map is invalid: ${g.id}`)
    }
    assertNormalizedBox(g.productBox, `shadow gold standard ${g.id}`)
  }
  if (!Array.isArray(manifest.presets) || manifest.presets.length === 0) {
    throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: shadow preset package is empty')
  }
  const presetIds = new Set<string>()
  const slots = new Set<number>()
  const assignedGoldIds = new Set<string>()
  for (const rawPreset of manifest.presets as unknown[]) {
    if (!rawPreset || typeof rawPreset !== 'object' || !('id' in rawPreset) || typeof rawPreset.id !== 'string'
      || !SAFE_ID_PATTERN.test(rawPreset.id) || presetIds.has(rawPreset.id)) {
      throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: shadow preset id is invalid or duplicated')
    }
    const preset = rawPreset as CalibratedShadowPreset
    presetIds.add(preset.id)
    if (!Number.isInteger(preset.angleSlot) || preset.angleSlot < 1 || preset.angleSlot > 6 || slots.has(preset.angleSlot)) {
      throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: shadow preset angle slot is invalid or duplicated: ${preset.id}`)
    }
    slots.add(preset.angleSlot)
    if (!preset.approved || typeof preset.humanAngleLabel !== 'string' || !preset.humanAngleLabel) {
      throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: shadow preset is unapproved or missing a human angle label: ${preset.id}`)
    }
    const roi = preset.roi
    if (![roi.x, roi.y, roi.width, roi.height].every(isFiniteNumber)
      || ![roi.x, roi.y, roi.width, roi.height].every(Number.isInteger)
      || roi.x < 0 || roi.y < 0 || roi.width <= 0 || roi.height <= 0
      || roi.x >= 800 || roi.y >= 800 || roi.x + roi.width > 800 || roi.y + roi.height > 1600) {
      throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: shadow preset ROI is invalid: ${preset.id}`)
    }
    if ('whiteSamplePolicy' in preset) {
      const adaptive = preset as Partial<AdaptiveCalibratedShadowPreset> & { whitePoint?: unknown }
      if (adaptive.whitePoint // oxlint-disable-line typescript/no-unnecessary-condition
        || JSON.stringify(adaptive.whiteSamplePolicy) !== JSON.stringify(ADAPTIVE_WHITE_SAMPLE_POLICY)) {
        throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: schema v3 adaptive preset must use the immutable white-sample policy: ${preset.id}`)
      }
    } else {
      const fixed = preset as Partial<ScopedCalibratedShadowPreset> & { whiteSamplePolicy?: unknown }
      const point = fixed.whitePoint
      if (fixed.whiteSamplePolicy || !point || !Number.isInteger(point.x) || !Number.isInteger(point.y)
        || point.x < 0 || point.y < 0 || point.x >= 800 || point.y >= 800) {
        throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: shadow preset white-point sample is invalid: ${preset.id}`)
      }
    }
    const scopedGoldIds = preset.goldStandardIds
    if (!Array.isArray(scopedGoldIds) || scopedGoldIds.length < 2
      || scopedGoldIds.some(id => typeof id !== 'string' || !SAFE_ID_PATTERN.test(id))
      || new Set(scopedGoldIds).size !== scopedGoldIds.length) {
      throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: schema v3 preset must reference at least two distinct same-angle gold standards: ${preset.id}`)
    }
    const missingGoldIds = scopedGoldIds.filter(id => !goldIds.has(id))
    if (missingGoldIds.length > 0) {
      throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: shadow preset references missing gold standards: ${preset.id} -> ${missingGoldIds.join(', ')}`)
    }
    const overlappingGoldIds = scopedGoldIds.filter(id => assignedGoldIds.has(id))
    if (overlappingGoldIds.length > 0) {
      throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: one gold standard cannot attach to multiple angle presets: ${overlappingGoldIds.join(', ')}`)
    }
    scopedGoldIds.forEach(id => assignedGoldIds.add(id))
  }
  const unassignedGoldIds = [...goldIds].filter(id => !assignedGoldIds.has(id))
  if (unassignedGoldIds.length > 0) {
    throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: each gold standard must attach to exactly one angle preset: ${unassignedGoldIds.join(', ')}`)
  }
  if (!Array.isArray(manifest.regressionAssets) || manifest.regressionAssets.length === 0) {
    throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: shadow preset is missing regression assets')
  }
  const assetKindsById = new Map<string, ShadowRegressionAsset['kind']>()
  for (const rawAsset of manifest.regressionAssets as unknown[]) {
    if (!rawAsset || typeof rawAsset !== 'object' || !('id' in rawAsset) || typeof rawAsset.id !== 'string'
      || !SAFE_ID_PATTERN.test(rawAsset.id) || assetKindsById.has(rawAsset.id)) {
      throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: shadow regression asset id is invalid or duplicated')
    }
    const asset = rawAsset as ShadowRegressionAsset
    assetKindsById.set(asset.id, asset.kind)
    if (!['input', 'product', 'mask', 'shadow', 'preview'].includes(asset.kind)) {
      throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: shadow regression asset kind is invalid: ${asset.id}`)
    }
    assertSafeAssetPath(asset.file, `shadow regression asset ${asset.id}`)
    if (!SHA256_PATTERN.test(asset.sha256)) {
      throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: shadow regression asset hash is invalid: ${asset.id}`)
    }
  }
  const requiredAssetKinds = {
    input: 'input',
    product: 'product',
    'ps-mask': 'mask',
    'birefnet-mask': 'mask',
    shadow: 'shadow',
    preview: 'preview',
  } as const satisfies Record<string, ShadowRegressionAsset['kind']>
  const requiredAssetIds = new Set<string>()
  for (const gold of manifest.goldStandards as ShadowGoldStandard[]) {
    for (const [suffix, expectedKind] of Object.entries(requiredAssetKinds)) {
      const requiredId = `${gold.id}-${suffix}`
      requiredAssetIds.add(requiredId)
      const actualKind = assetKindsById.get(requiredId)
      if (!actualKind) throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: shadow gold standard is missing regression asset: ${requiredId}`)
      if (actualKind !== expectedKind) {
        throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: shadow gold-standard regression asset kind mismatch: ${requiredId}`)
      }
    }
  }
  if (assetKindsById.size !== requiredAssetIds.size
    || [...assetKindsById.keys()].some(assetId => !requiredAssetIds.has(assetId))) {
    throw /* plain-error: parseCalibratedShadowManifest throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: regression assets must cover exactly the six fixed files per gold standard')
  }
  return manifest as CalibratedShadowManifest
}

/**
 * Verify manifest pin and every regression PNG under `requestedRoot`.
 * @param requestedRoot - directory containing `manifest.json` and `regression/`.
 * @returns the loaded bundle.
 */
export async function validateCalibratedShadowBundle(requestedRoot: string): Promise<LoadedCalibratedShadowBundle> {
  const root = await realpath(requestedRoot)
  const manifestBytes = await readFile(path.join(root, 'manifest.json'))
  const manifestSha256 = calibratedShadowManifestSha256(manifestBytes)
  if (manifestSha256 !== PINNED_SHADOW_MANIFEST_SHA256) {
    throw /* plain-error: validateCalibratedShadowBundle throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: shadow preset manifest hash mismatch: ${SHADOW_PRESET_VERSION}`)
  }
  const manifest = parseCalibratedShadowManifest(manifestBytes)
  for (const asset of manifest.regressionAssets) {
    const candidate = path.resolve(root, asset.file)
    if (candidate !== root && !candidate.startsWith(`${root}${path.sep}`)) {
      throw /* plain-error: validateCalibratedShadowBundle throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: shadow regression asset path escapes the bundle: ${asset.id}`)
    }
    const actual = await realpath(candidate)
    if (actual !== root && !actual.startsWith(`${root}${path.sep}`)) {
      throw /* plain-error: validateCalibratedShadowBundle throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: shadow regression asset path escapes the bundle: ${asset.id}`)
    }
    if (sha256(await readFile(actual)) !== asset.sha256) {
      throw /* plain-error: validateCalibratedShadowBundle throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: shadow regression asset hash mismatch: ${asset.id}`)
    }
  }
  return { ...manifest, root, manifestSha256 }
}

/**
 * Load the pinned hat-ps-shadow-v2.5 package from Config `shadowsDir`.
 * @param shadowsDir - absolute bundle directory; never `process.cwd()`.
 * @returns the verified bundle.
 */
export async function loadCalibratedShadowBundle(shadowsDir: string): Promise<LoadedCalibratedShadowBundle> {
  if (shadowsDir.length === 0) throw /* plain-error: loadCalibratedShadowBundle throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: shadowsDir is not configured')
  return validateCalibratedShadowBundle(shadowsDir)
}

/**
 * Map one resolved angle to a shadow preset assignment.
 * @param resolved - output of {@link resolveProductAngle} or vision classification.
 * @param presets - approved presets from the loaded v2.5 bundle.
 * @returns preset id or a fallback reason.
 */
export function shadowAssignmentFromResolved(
  resolved: ResolvedProductAngle,
  presets: readonly CalibratedShadowPreset[],
): ShadowAngleAssignment {
  const bySlot = new Map(presets.filter(preset => preset.approved).map(preset => [preset.angleSlot, preset]))
  const shared = {
    angleSource: resolved.source,
    ...resolved.label === undefined ? {} : { detectedAngleLabel: resolved.label },
    ...resolved.confidence === undefined ? {} : { angleConfidence: resolved.confidence },
  }
  if (resolved.angleSlot === undefined) {
    return {
      ...shared,
      fallbackReason: resolved.fallbackReason
        ?? 'product-pipeline: product angle is unknown',
    }
  }
  const preset = bySlot.get(resolved.angleSlot)
  if (preset === undefined) {
    return {
      ...shared,
      angleSlot: resolved.angleSlot,
      fallbackReason: `product-pipeline: angle slot ${resolved.angleSlot} has no approved shadow preset`,
    }
  }
  return {
    ...shared,
    angleSlot: resolved.angleSlot,
    presetId: preset.id,
    detectedAngleLabel: resolved.label ?? preset.humanAngleLabel,
  }
}

/**
 * Assign an approved preset per main frame from resolved shoot angles.
 * @param frames - one entry per eligible main; colourway size is not an admission gate.
 * @param presets - approved presets from the loaded v2.5 bundle.
 * @returns master-path → slot/preset or a fallback reason.
 */
export function buildCalibratedShadowAssignments(
  frames: readonly ShadowAssignmentFrame[],
  presets: readonly CalibratedShadowPreset[],
): Map<string, ShadowAngleAssignment> {
  const assignments = new Map<string, ShadowAngleAssignment>()
  for (const frame of frames) {
    const resolved = resolveProductAngle({
      masterPath: frame.masterPath,
      stem: frame.stem,
      originalName: frame.originalName,
      ...(frame.manualAngleSlot !== undefined ? { manualAngleSlot: frame.manualAngleSlot } : {}),
    })
    assignments.set(frame.masterPath, shadowAssignmentFromResolved(resolved, presets))
  }
  return assignments
}

/**
 * Scale one 800-reference coordinate to any square delivery side.
 * @param value - coordinate on the 800 canvas.
 * @param side - delivery square side.
 * @returns the scaled integer coordinate.
 */
export function scaleReferenceCoordinate(value: number, side: number): number {
  if (!Number.isInteger(side) || side <= 0) throw /* plain-error: scaleReferenceCoordinate throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('主图边长非法')
  return Math.round((value * side) / 800)
}

/**
 * Scale an 800-reference ROI onto a square canvas and clip at the lower edge.
 * @param rect - ROI on the 800 canvas.
 * @param side - delivery square side.
 * @returns the scaled, clipped rectangle.
 */
export function scaleAndClipReferenceRect(rect: ReferenceRect, side: number): ReferenceRect {
  const x = scaleReferenceCoordinate(rect.x, side)
  const y = scaleReferenceCoordinate(rect.y, side)
  const right = Math.min(side, scaleReferenceCoordinate(rect.x + rect.width, side))
  const bottom = Math.min(side, scaleReferenceCoordinate(rect.y + rect.height, side))
  if (x < 0 || y < 0 || x >= side || y >= side || right <= x || bottom <= y) throw /* plain-error: scaleAndClipReferenceRect throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('阴影 ROI 缩放后完全越出画布')
  return { x, y, width: right - x, height: bottom - y }
}

/**
 * Photoshop positive-value Levels rounding used by the calibrated compositor.
 * @param value - input channel 0–255.
 * @param whitePoint - sampled white 1–255.
 * @returns the stretched channel clamped to 255.
 */
export function applyLevelsChannel(value: number, whitePoint: number): number {
  return Math.min(255, Math.round((value * 255) / whitePoint))
}

/**
 * Cap an adaptive white-field median to {@link AdaptiveWhiteSamplePolicy.targetMean} for Levels.
 * WhiteField V1 may deliver RGB 246–255; sampling those pixels is valid, but using 255 as the
 * Levels divisor is a no-op and leaves the frame looking like bare WhiteField V1.
 * @param medianRgb - per-channel median of the selected patch.
 * @param targetMean - immutable policy target (240).
 * @returns the white reference passed to {@link applyLevelsChannel}.
 */
export function levelsReferenceFromAdaptiveMedian(
  medianRgb: [number, number, number],
  targetMean: number,
): [number, number, number] {
  return [
    Math.min(medianRgb[0], targetMean),
    Math.min(medianRgb[1], targetMean),
    Math.min(medianRgb[2], targetMean),
  ]
}

function scaleOddReferenceSize(value: number, side: number): number {
  let scaled = Math.max(1, scaleReferenceCoordinate(value, side))
  if (scaled % 2 === 0) scaled += 1
  return scaled
}

function squaredDistanceTransform1d(values: Float64Array): Float64Array {
  const size = values.length
  const sites: number[] = []
  for (let index = 0; index < size; index += 1) {
    if (Number.isFinite(values[index])) sites.push(index)
  }
  const output = new Float64Array(size)
  if (!sites.length) {
    output.fill(Number.POSITIVE_INFINITY)
    return output
  }
  const envelope = new Int32Array(sites.length)
  const boundaries = new Float64Array(sites.length + 1)
  let last = 0
  envelope[0] = i32(sites, 0)
  boundaries[0] = Number.NEGATIVE_INFINITY
  boundaries[1] = Number.POSITIVE_INFINITY
  for (let siteIndex = 1; siteIndex < sites.length; siteIndex += 1) {
    const site = i32(sites, siteIndex)
    let previous = i32(envelope, last)
    let intersection = ((num(values, site) + site * site) - (num(values, previous) + previous * previous))
      / (2 * (site - previous))
    while (last > 0 && intersection <= f64(boundaries, last)) {
      last -= 1
      previous = i32(envelope, last)
      intersection = ((num(values, site) + site * site) - (num(values, previous) + previous * previous))
        / (2 * (site - previous))
    }
    last += 1
    envelope[last] = site
    boundaries[last] = intersection
    boundaries[last + 1] = Number.POSITIVE_INFINITY
  }
  let envelopeIndex = 0
  for (let coordinate = 0; coordinate < size; coordinate += 1) {
    while (f64(boundaries, envelopeIndex + 1) < coordinate) envelopeIndex += 1
    const site = i32(envelope, envelopeIndex)
    const delta = coordinate - site
    output[coordinate] = delta * delta + num(values, site)
  }
  return output
}

function productDistances(mask: Buffer, width: number, height: number, channels: number): Float64Array {
  const horizontal = new Float64Array(width * height)
  const row = new Float64Array(width)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) row[x] = uint8(mask, (y * width + x) * channels) > 0 ? 0 : Number.POSITIVE_INFINITY
    horizontal.set(squaredDistanceTransform1d(row), y * width)
  }
  const result = new Float64Array(width * height)
  const column = new Float64Array(height)
  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < height; y += 1) column[y] = f64(horizontal, y * width + x)
    const transformed = squaredDistanceTransform1d(column)
    for (let y = 0; y < height; y += 1) result[y * width + x] = Math.sqrt(f64(transformed, y))
  }
  return result
}

function integralMask(values: Uint8Array, width: number, height: number): Int32Array {
  const stride = width + 1
  const integral = new Int32Array(stride * (height + 1))
  for (let y = 0; y < height; y += 1) {
    let rowSum = 0
    for (let x = 0; x < width; x += 1) {
      rowSum += num(values, y * width + x)
      integral[(y + 1) * stride + x + 1] = i32(integral, y * stride + x + 1) + rowSum
    }
  }
  return integral
}

function integralRectSum(integral: Int32Array, width: number, left: number, top: number, right: number, bottom: number): number {
  const stride = width + 1
  return i32(integral, bottom * stride + right) - i32(integral, top * stride + right)
    - i32(integral, bottom * stride + left) + i32(integral, top * stride + left)
}

function medianByte(values: number[]): number {
  values.sort((first, second) => first - second)
  const middle = Math.floor(values.length / 2)
  return values.length % 2 === 1 ? num(values, middle) : Math.round((num(values, middle - 1) + num(values, middle)) / 2)
}

/** Adaptive white-field sample chosen inside a scaled ROI. */
export type AdaptiveWhiteSample = {
  point: ReferencePoint
  pointRgb: [number, number, number]
  medianRgb: [number, number, number]
  patchPassRate: number
  maskDistance: number
  patchSize: number
  validPixelCount: number
}

/**
 * Choose one deterministic ROI patch that passes the immutable v3 white-sample policy.
 * @param rgb - V1 RGB bytes.
 * @param rgbChannels - channel count of `rgb`.
 * @param mask - product matte bytes.
 * @param maskChannels - channel count of `mask`.
 * @param side - square side.
 * @param roi - scaled ROI.
 * @param policy - immutable adaptive policy.
 * @returns the selected point and per-channel medians.
 */
export function selectAdaptiveWhiteSample(
  rgb: Buffer,
  rgbChannels: number,
  mask: Buffer,
  maskChannels: number,
  side: number,
  roi: ReferenceRect,
  policy: AdaptiveWhiteSamplePolicy = ADAPTIVE_WHITE_SAMPLE_POLICY,
): AdaptiveWhiteSample {
  const patchSize = scaleOddReferenceSize(policy.referencePatchSize, side)
  const radius = Math.floor(patchSize / 2)
  const minimumMaskDistance = scaleReferenceCoordinate(policy.minimumMaskDistance, side)
  const minimumEdgeDistance = scaleReferenceCoordinate(policy.minimumEdgeDistance, side)
  const distances = productDistances(mask, side, side, maskChannels)
  const baseValid = new Uint8Array(side * side)
  const roiRight = roi.x + roi.width
  const roiBottom = roi.y + roi.height
  for (let y = roi.y; y < roiBottom; y += 1) {
    for (let x = roi.x; x < roiRight; x += 1) {
      const index = y * side + x
      const offset = index * rgbChannels
      const values = [uint8(rgb, offset), uint8(rgb, offset + 1), uint8(rgb, offset + 2)]
      const edgeDistance = Math.min(x - roi.x, roiRight - 1 - x, y - roi.y, roiBottom - 1 - y, x, side - 1 - x, y, side - 1 - y)
      if (mask[index * maskChannels] === 0 && f64(distances, index) >= minimumMaskDistance
        && edgeDistance >= minimumEdgeDistance
        && values.every(value => value >= policy.rgbMin && value <= policy.rgbMax)
        && Math.max(...values) - Math.min(...values) <= policy.maxChannelSpread) {
        baseValid[index] = 1
      }
    }
  }
  const integral = integralMask(baseValid, side, side)
  const patchArea = patchSize * patchSize
  let best: { x: number; y: number; validCount: number; maskDistance: number; meanDistance: number } | undefined
  for (let y = roi.y + minimumEdgeDistance; y < roiBottom - minimumEdgeDistance; y += 1) {
    for (let x = roi.x + minimumEdgeDistance; x < roiRight - minimumEdgeDistance; x += 1) {
      const index = y * side + x
      if (!baseValid[index]) continue
      const validCount = integralRectSum(integral, side, x - radius, y - radius, x + radius + 1, y + radius + 1)
      if (validCount / patchArea < policy.minimumPatchPassRate) continue
      const offset = index * rgbChannels
      const mean = (uint8(rgb, offset) + uint8(rgb, offset + 1) + uint8(rgb, offset + 2)) / 3
      const candidate = { x, y, validCount, maskDistance: f64(distances, index), meanDistance: Math.abs(mean - policy.targetMean) }
      if (!best || candidate.validCount > best.validCount
        || (candidate.validCount === best.validCount && candidate.maskDistance > best.maskDistance)
        || (candidate.validCount === best.validCount
          && candidate.maskDistance === best.maskDistance && candidate.meanDistance < best.meanDistance)
        || (candidate.validCount === best.validCount && candidate.maskDistance === best.maskDistance
          && candidate.meanDistance === best.meanDistance
          && (candidate.y < best.y || (candidate.y === best.y && candidate.x < best.x)))) {
        best = candidate
      }
    }
  }
  if (!best) throw /* plain-error: selectAdaptiveWhiteSample throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('自适应白场采样失败：ROI 内没有通过距离、边缘、RGB 和 31×31 稳定率门禁的区域')
  const channels: [number[], number[], number[]] = [[], [], []]
  for (let y = best.y - radius; y <= best.y + radius; y += 1) {
    for (let x = best.x - radius; x <= best.x + radius; x += 1) {
      if (!uint8(baseValid, y * side + x)) continue
      const offset = (y * side + x) * rgbChannels
      channels[0].push(uint8(rgb, offset)); channels[1].push(uint8(rgb, offset + 1)); channels[2].push(uint8(rgb, offset + 2))
    }
  }
  const pointOffset = (best.y * side + best.x) * rgbChannels
  return {
    point: { x: best.x, y: best.y },
    pointRgb: [uint8(rgb, pointOffset), uint8(rgb, pointOffset + 1), uint8(rgb, pointOffset + 2)],
    medianRgb: [medianByte(channels[0]), medianByte(channels[1]), medianByte(channels[2])],
    patchPassRate: best.validCount / patchArea,
    maskDistance: best.maskDistance,
    patchSize,
    validPixelCount: best.validCount,
  }
}

/**
 * Sample white from the top band when the preset ROI is too tight for adaptive search.
 * @param rgb - square RGB buffer.
 * @param rgbChannels - channel count.
 * @param mask - product matte.
 * @param maskChannels - mask channel count.
 * @param side - square side.
 * @param policy - adaptive policy with relaxed distance gates.
 * @returns adaptive sample from the upper canvas band.
 */
export function selectUpperBandWhiteSample(
  rgb: Buffer,
  rgbChannels: number,
  mask: Buffer,
  maskChannels: number,
  side: number,
  policy: AdaptiveWhiteSamplePolicy,
): AdaptiveWhiteSample {
  const bandHeight = Math.max(64, Math.floor(side * 0.28))
  return selectAdaptiveWhiteSample(
    rgb,
    rgbChannels,
    mask,
    maskChannels,
    side,
    { x: 0, y: 0, width: side, height: bandHeight },
    {
      ...policy,
      minimumMaskDistance: Math.min(policy.minimumMaskDistance, 16),
      minimumEdgeDistance: Math.min(policy.minimumEdgeDistance, 8),
    },
  )
}

function boxFromMask(data: Buffer, width: number, height: number, channels: number): NormalizedBox {
  let left = width; let top = height; let right = -1; let bottom = -1
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (uint8(data, (y * width + x) * channels) < MASK_BOUNDS_THRESHOLD) continue
      left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y)
    }
  }
  if (right < 0) throw /* plain-error: boxFromMask throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('BiRefNet 商品蒙版为空')
  return { left: left / width, top: top / height, width: (right - left + 1) / width, height: (bottom - top + 1) / height }
}

/**
 * Measure the normalized product box from a BiRefNet mask image.
 * @param maskImage - square matte PNG from cutout.
 * @returns normalized left/top/width/height in 0–1 canvas space.
 */
export async function measureProductBox(maskImage: Buffer): Promise<NormalizedBox> {
  const { data: mask, info } = await sharp(maskImage).toColorspace('b-w').raw().toBuffer({ resolveWithObject: true })
  const side = info.width
  if (!side || info.height !== side) throw /* plain-error: measureProductBox throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('BiRefNet 蒙版不是方图')
  return boxFromMask(mask, side, side, info.channels)
}

function boxMatchesGold(box: NormalizedBox, gold: NormalizedBox, tolerance: number): boolean {
  return (Object.keys(box) as (keyof NormalizedBox)[]).every(key => Math.abs(box[key] - gold[key]) <= tolerance)
}

function resolveBundlePreset(
  bundle: LoadedCalibratedShadowBundle,
  requested: CalibratedShadowPreset,
): CalibratedShadowPreset {
  const preset = bundle.presets.find(candidate => (
    candidate.id === requested.id && candidate.angleSlot === requested.angleSlot
  ))
  if (!preset) throw /* plain-error: resolveBundlePreset throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`阴影预设不属于当前固定包：${requested.id} / slot ${requested.angleSlot}`)
  return preset
}

function goldStandardsForPreset(
  bundle: LoadedCalibratedShadowBundle,
  preset: CalibratedShadowPreset,
): ShadowGoldStandard[] {
  const scopedPreset = bundle.presets.find(candidate => (
    candidate.id === preset.id && candidate.angleSlot === preset.angleSlot
  ))
  if (!scopedPreset) throw /* plain-error: goldStandardsForPreset throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: shadow preset is not in the pinned package: ${preset.id}`)
  const scopedIds = new Set(scopedPreset.goldStandardIds)
  const standards = bundle.goldStandards.filter(gold => scopedIds.has(gold.id))
  if (standards.length !== scopedIds.size) throw /* plain-error: goldStandardsForPreset throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`阴影预设的同角度金标准不完整：${preset.id}`)
  return standards
}

function roiBoundaryMaxChannelJump(
  output: Buffer,
  outputChannels: number,
  mask: Buffer,
  maskChannels: number,
  side: number,
  roi: ReferenceRect,
): number {
  let maximum = 0
  const compare = (firstX: number, firstY: number, secondX: number, secondY: number): void => {
    const firstIndex = firstY * side + firstX
    const secondIndex = secondY * side + secondX
    if (mask[firstIndex * maskChannels] !== 0 || mask[secondIndex * maskChannels] !== 0) return
    const firstOffset = firstIndex * outputChannels
    const secondOffset = secondIndex * outputChannels
    for (let channel = 0; channel < 3; channel += 1) {
      maximum = Math.max(maximum, Math.abs(uint8(output, firstOffset + channel) - uint8(output, secondOffset + channel)))
    }
  }
  const right = roi.x + roi.width
  const bottom = roi.y + roi.height
  if (roi.y > 0) for (let x = roi.x; x < right; x += 1) compare(x, roi.y - 1, x, roi.y)
  if (bottom < side) for (let x = roi.x; x < right; x += 1) compare(x, bottom - 1, x, bottom)
  if (roi.x > 0) for (let y = roi.y; y < bottom; y += 1) compare(roi.x - 1, y, roi.x, y)
  if (right < side) for (let y = roi.y; y < bottom; y += 1) compare(right - 1, y, right, y)
  return maximum
}

function makeIsResidue(
  mask: Buffer, maskChannels: number, output: Buffer, outputChannels: number, residueThreshold: number,
): (index: number) => boolean {
  return (index: number): boolean => {
    if (mask[index * maskChannels] !== 0) return false
    const offset = index * outputChannels
    return 255 - Math.min(uint8(output, offset), uint8(output, offset + 1), uint8(output, offset + 2)) >= residueThreshold
  }
}

/**
 * Visit 8-connected background residue components and report their product proximity.
 * @param output - rendered RGB image.
 * @param outputChannels - channel count of `output`.
 * @param mask - product matte.
 * @param maskChannels - channel count of `mask`.
 * @param side - square image side.
 * @param residueThreshold - minimum distance from white to count as residue.
 * @param legalNeighborhood - product-distance that counts as contact shadow.
 * @param visit - receives the reusable queue, component size, and proximity result.
 */
function visitResidueComponents(
  output: Buffer,
  outputChannels: number,
  mask: Buffer,
  maskChannels: number,
  side: number,
  residueThreshold: number,
  legalNeighborhood: number,
  visit: (indices: Int32Array, size: number, touchesProductNeighborhood: boolean) => void,
): void {
  const distances = productDistances(mask, side, side, maskChannels)
  const visited = new Uint8Array(side * side)
  const queue = new Int32Array(side * side)
  const isResidue = makeIsResidue(mask, maskChannels, output, outputChannels, residueThreshold)
  for (let start = 0; start < side * side; start += 1) {
    if (visited[start] || !isResidue(start)) continue
    let head = 0; let tail = 1; let touchesProductNeighborhood = false
    queue[0] = start
    visited[start] = 1
    while (head < tail) {
      const index = i32(queue, head); head += 1
      if (f64(distances, index) <= legalNeighborhood) touchesProductNeighborhood = true
      const x = index % side
      const y = Math.floor(index / side)
      for (let deltaY = -1; deltaY <= 1; deltaY += 1) {
        for (let deltaX = -1; deltaX <= 1; deltaX += 1) {
          if (deltaX === 0 && deltaY === 0) continue
          const nextX = x + deltaX; const nextY = y + deltaY
          if (nextX < 0 || nextY < 0 || nextX >= side || nextY >= side) continue
          const next = nextY * side + nextX
          if (!visited[next] && isResidue(next)) {
            visited[next] = 1
            queue[tail] = next
            tail += 1
          }
        }
      }
    }
    visit(queue, tail, touchesProductNeighborhood)
  }
}

function largestDetachedResidue(
  output: Buffer,
  outputChannels: number,
  mask: Buffer,
  maskChannels: number,
  side: number,
  residueThreshold: number,
  legalNeighborhood: number,
): number {
  let largest = 0
  visitResidueComponents(
    output, outputChannels, mask, maskChannels, side, residueThreshold, legalNeighborhood,
    (_indices, size, touchesProductNeighborhood) => {
      if (!touchesProductNeighborhood) largest = Math.max(largest, size)
    },
  )
  return largest
}

/**
 * Turn already-failing detached background components pure white.
 * The v3 gate policy supplies the threshold, minimum area, and product
 * neighborhood. Components touching it retain their bytes; the quality gate
 * is evaluated again afterward.
 * @param output - RGB output mutated in place.
 * @param outputChannels - channel count of `output`.
 * @param mask - product matte.
 * @param maskChannels - channel count of `mask`.
 * @param side - square side.
 * @param residueThreshold - minimum distance from white to count as residue.
 * @param minimumArea - smallest component that is purified.
 * @param legalNeighborhood - product-distance that still counts as contact shadow.
 * @returns purified pixel and component counts.
 */
export function purifyDetachedBackgroundResidue(
  output: Buffer,
  outputChannels: number,
  mask: Buffer,
  maskChannels: number,
  side: number,
  residueThreshold: number,
  minimumArea: number,
  legalNeighborhood: number,
): { purifiedPixelCount: number; purifiedComponentCount: number } {
  let purifiedPixelCount = 0
  let purifiedComponentCount = 0
  visitResidueComponents(
    output, outputChannels, mask, maskChannels, side, residueThreshold, legalNeighborhood,
    (indices, size, touchesProductNeighborhood) => {
      if (touchesProductNeighborhood || size < minimumArea) return
      purifiedComponentCount += 1
      purifiedPixelCount += size
      for (let position = 0; position < size; position += 1) {
        const offset = i32(indices, position) * outputChannels
        output[offset] = 255
        output[offset + 1] = 255
        output[offset + 2] = 255
      }
    },
  )
  return { purifiedPixelCount, purifiedComponentCount }
}

function formatCalibratedShadowQualityGateFailure(
  qualityGates: CalibratedShadowRenderResult['qualityGates'],
  failedQualityGates: readonly string[],
): string {
  return failedQualityGates.map((name) => {
    if (name === 'roiBoundary') {
      const gate = qualityGates.roiBoundary
      return `roiBoundary(maxJump=${gate.maxChannelJump},limit=${gate.limit})`
    }
    if (name === 'detachedBackgroundResidue') {
      const gate = qualityGates.detachedBackgroundResidue
      return `detachedBackgroundResidue(area=${gate.largestDetachedArea},limit=${gate.minimumFailingArea})`
    }
    return name
  }).join(', ')
}

/** Compose output including gate metrics even when quality gates fail. */
export type CalibratedShadowProbeResult = CalibratedShadowRenderResult & {
  readonly levelsRgb: [number, number, number]
  readonly roi: ReferenceRect
  readonly failedQualityGates: readonly string[]
}

/**
 * Run calibrated compose and return gate metrics without throwing on quality-gate failure.
 * @param v1Image - WhiteField V1 PNG bytes.
 * @param maskImage - BiRefNet matte bytes.
 * @param bundle - pinned v2.5 bundle.
 * @param preset - approved preset for this angle slot.
 * @returns render measurements; pre-gate errors still throw.
 */
export async function probeCalibratedShadowMain(
  v1Image: Buffer,
  maskImage: Buffer,
  bundle: LoadedCalibratedShadowBundle,
  preset: CalibratedShadowPreset,
): Promise<CalibratedShadowProbeResult> {
  return await renderCalibratedShadowMain(v1Image, maskImage, bundle, preset)
}

/**
 * Compose one calibrated main from a WhiteField V1 square and a BiRefNet matte.
 * Adaptive slots sample a ROI patch; fixed slots use the preset white point.
 * @param v1Image - 800×800 (or scaled square) WhiteField PNG bytes.
 * @param maskImage - matching product matte.
 * @param bundle - pinned v2.5 bundle.
 * @param preset - approved preset for this angle slot.
 * @returns composed PNG bytes and gate measurements.
 */
export async function composeCalibratedShadowMain(
  v1Image: Buffer,
  maskImage: Buffer,
  bundle: LoadedCalibratedShadowBundle,
  preset: CalibratedShadowPreset,
): Promise<CalibratedShadowRenderResult> {
  const probed = await renderCalibratedShadowMain(v1Image, maskImage, bundle, preset)
  if (probed.failedQualityGates.length > 0) {
    throw /* plain-error: composeCalibratedShadowMain throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`calibrated 阴影质量门失败：${formatCalibratedShadowQualityGateFailure(probed.qualityGates, probed.failedQualityGates)}`)
  }
  const { levelsRgb: _levelsRgb, roi: _roi, failedQualityGates: _failed, ...result } = probed
  return result
}

async function renderCalibratedShadowMain(
  v1Image: Buffer,
  maskImage: Buffer,
  bundle: LoadedCalibratedShadowBundle,
  preset: CalibratedShadowPreset,
  options: { readonly whiteSampleBand?: 'preset-roi' | 'upper' } = {},
): Promise<CalibratedShadowProbeResult> {
  const activePreset = resolveBundlePreset(bundle, preset)
  const [imageMeta, maskMeta] = await Promise.all([sharp(v1Image).metadata(), sharp(maskImage).metadata()])
  const side = imageMeta.width
  if (!side || imageMeta.height !== side) throw /* plain-error: renderCalibratedShadowMain throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('V1 主图不是方图')
  if (maskMeta.width !== side || maskMeta.height !== side) throw /* plain-error: renderCalibratedShadowMain throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('BiRefNet 蒙版尺寸与 V1 主图不符')
  const [{ data: rgb, info: rgbInfo }, { data: mask, info: maskInfo }] = await Promise.all([
    sharp(v1Image).removeAlpha().toColorspace('srgb').raw().toBuffer({ resolveWithObject: true }),
    sharp(maskImage).toColorspace('b-w').raw().toBuffer({ resolveWithObject: true }),
  ])
  if (rgbInfo.channels < 3) throw /* plain-error: renderCalibratedShadowMain throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('V1 主图没有 RGB 通道')
  const { whitePointMin, whitePointMax, whitePointMaxChannelSpread, productBoxTolerance } = bundle.gates
  const roi = scaleAndClipReferenceRect(activePreset.roi, side)
  let sampledPoint: ReferencePoint
  let sampledPointRgb: [number, number, number]
  let sampledRgb: [number, number, number]
  let sampledPatchPassRate: number
  let sampledMaskDistance: number
  let levelsRgb: [number, number, number]
  const adaptiveSampling = 'whiteSamplePolicy' in activePreset
  if (adaptiveSampling) {
    let adaptive: AdaptiveWhiteSample
    if (options.whiteSampleBand === 'upper') {
      adaptive = selectUpperBandWhiteSample(
        rgb,
        rgbInfo.channels,
        mask,
        maskInfo.channels,
        side,
        activePreset.whiteSamplePolicy,
      )
    } else {
      try {
        adaptive = selectAdaptiveWhiteSample(
          rgb,
          rgbInfo.channels,
          mask,
          maskInfo.channels,
          side,
          roi,
          activePreset.whiteSamplePolicy,
        )
      } catch (error: unknown) {
        if (!(error instanceof Error) || !error.message.includes('自适应白场采样失败')) throw error
        adaptive = selectUpperBandWhiteSample(
          rgb,
          rgbInfo.channels,
          mask,
          maskInfo.channels,
          side,
          activePreset.whiteSamplePolicy,
        )
      }
    }
    sampledPoint = adaptive.point
    sampledPointRgb = adaptive.pointRgb
    sampledRgb = adaptive.medianRgb
    sampledPatchPassRate = adaptive.patchPassRate
    sampledMaskDistance = adaptive.maskDistance
    levelsRgb = levelsReferenceFromAdaptiveMedian(adaptive.medianRgb, activePreset.whiteSamplePolicy.targetMean)
  } else {
    const sampleX = scaleReferenceCoordinate(activePreset.whitePoint.x, side)
    const sampleY = scaleReferenceCoordinate(activePreset.whitePoint.y, side)
    if (sampleX >= side || sampleY >= side) throw /* plain-error: renderCalibratedShadowMain throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('白场采样点缩放后越出画布')
    const sampleOffset = (sampleY * side + sampleX) * rgbInfo.channels
    sampledPoint = { x: sampleX, y: sampleY }
    sampledRgb = [uint8(rgb, sampleOffset), uint8(rgb, sampleOffset + 1), uint8(rgb, sampleOffset + 2)]
    sampledPointRgb = sampledRgb
    sampledPatchPassRate = 1
    sampledMaskDistance = 0
    if (sampledRgb.some(value => value < whitePointMin || value > whitePointMax)
      || Math.max(...sampledRgb) - Math.min(...sampledRgb) > whitePointMaxChannelSpread) {
      throw /* plain-error: renderCalibratedShadowMain throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`白场采样未通过门禁：RGB ${sampledRgb.join('/')}`)
    }
    const maskSample = uint8(mask, (sampleY * side + sampleX) * maskInfo.channels)
    if (maskSample !== 0) throw /* plain-error: renderCalibratedShadowMain throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`白场采样点落入商品蒙版：alpha ${maskSample}`)
    levelsRgb = sampledRgb
  }
  const productBox = boxFromMask(mask, side, side, maskInfo.channels)
  const presetGoldStandards = goldStandardsForPreset(bundle, activePreset)
  if (!presetGoldStandards.some(gold => boxMatchesGold(productBox, gold.productBox, productBoxTolerance))) {
    throw /* plain-error: renderCalibratedShadowMain throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`商品框超出预设 ${activePreset.id} 的同角度金标准 ±${productBoxTolerance * 100}% 容差`)
  }
  const plate = Buffer.alloc(roi.width * roi.height * 3)
  for (let y = 0; y < roi.height; y += 1) {
    for (let x = 0; x < roi.width; x += 1) {
      const inputOffset = ((roi.y + y) * side + roi.x + x) * rgbInfo.channels
      const outputOffset = (y * roi.width + x) * 3
      plate[outputOffset] = applyLevelsChannel(uint8(rgb, inputOffset), levelsRgb[0])
      plate[outputOffset + 1] = applyLevelsChannel(uint8(rgb, inputOffset + 1), levelsRgb[1])
      plate[outputOffset + 2] = applyLevelsChannel(uint8(rgb, inputOffset + 2), levelsRgb[2])
    }
  }
  const alpha = Buffer.alloc(side * side)
  for (let index = 0; index < alpha.length; index += 1) alpha[index] = uint8(mask, index * maskInfo.channels)
  const output = Buffer.alloc(side * side * 3, 255)
  const roiTopFeatherRows = adaptiveSampling ? 3 : 0
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      const index = y * side + x
      const outputOffset = index * 3
      const inputOffset = index * rgbInfo.channels
      const insideRoi = x >= roi.x && x < roi.x + roi.width && y >= roi.y && y < roi.y + roi.height
      const plateOffset = insideRoi ? ((y - roi.y) * roi.width + x - roi.x) * 3 : -1
      const maskValue = uint8(alpha, index)
      for (let channel = 0; channel < 3; channel += 1) {
        let backgroundValue = insideRoi ? uint8(plate, plateOffset + channel) : 255
        if (insideRoi && maskValue === 0 && roiTopFeatherRows > 0) {
          const rowInRoi = y - roi.y
          if (rowInRoi < roiTopFeatherRows) {
            const blend = rowInRoi / roiTopFeatherRows
            backgroundValue = Math.round(backgroundValue * blend + 255 * (1 - blend))
          }
        }
        output[outputOffset + channel] = Math.round(
          (uint8(rgb, inputOffset + channel) * maskValue + backgroundValue * (255 - maskValue)) / 255,
        )
      }
    }
  }
  const outputInfo = { width: side, height: side, channels: 3 as const }
  const boundaryLimit = adaptiveSampling ? bundle.gates.roiBoundaryMaxChannelJump : 255
  const maximumBoundaryJump = adaptiveSampling
    ? roiBoundaryMaxChannelJump(output, outputInfo.channels, mask, maskInfo.channels, side, roi) : 0
  if (adaptiveSampling) {
    purifyDetachedBackgroundResidue(
      output,
      outputInfo.channels,
      mask,
      maskInfo.channels,
      side,
      bundle.gates.residueThreshold,
      bundle.gates.detachedResidueMinArea,
      scaleReferenceCoordinate(bundle.gates.legalShadowMaskNeighborhood, side),
    )
  }
  const image = await sharp(output, { raw: outputInfo }).removeAlpha().png().toBuffer()
  const metadata = await sharp(image).metadata()
  const outputOpaqueRgbPassed = !metadata.hasAlpha
  let opaqueProductCorePassed = true
  let outsideProductAndRoiWhitePassed = true
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      const index = y * side + x
      const outputOffset = index * outputInfo.channels
      const inputOffset = index * rgbInfo.channels
      if (alpha[index] === 255
        && (output[outputOffset] !== rgb[inputOffset]
          || output[outputOffset + 1] !== rgb[inputOffset + 1]
          || output[outputOffset + 2] !== rgb[inputOffset + 2])) {
        opaqueProductCorePassed = false
      }
      const outsideRoi = x < roi.x || x >= roi.x + roi.width || y < roi.y || y >= roi.y + roi.height
      if (alpha[index] === 0 && outsideRoi
        && (output[outputOffset] !== 255 || output[outputOffset + 1] !== 255 || output[outputOffset + 2] !== 255)) {
        outsideProductAndRoiWhitePassed = false
      }
    }
  }
  const detachedMinimumArea = adaptiveSampling ? bundle.gates.detachedResidueMinArea : Number.MAX_SAFE_INTEGER
  const largestDetachedArea = adaptiveSampling
    ? largestDetachedResidue(
      output,
      outputInfo.channels,
      mask,
      maskInfo.channels,
      side,
      bundle.gates.residueThreshold,
      scaleReferenceCoordinate(bundle.gates.legalShadowMaskNeighborhood, side),
    ) : 0
  const qualityGates: CalibratedShadowRenderResult['qualityGates'] = {
    roiBoundary: { passed: maximumBoundaryJump <= boundaryLimit, maxChannelJump: maximumBoundaryJump, limit: boundaryLimit },
    detachedBackgroundResidue: {
      passed: largestDetachedArea < detachedMinimumArea,
      largestDetachedArea,
      minimumFailingArea: detachedMinimumArea,
    },
    opaqueProductCore: { passed: opaqueProductCorePassed },
    outsideProductAndRoiWhite: { passed: outsideProductAndRoiWhitePassed },
    outputOpaqueRgb: { passed: outputOpaqueRgbPassed },
  }
  const failedQualityGates = Object.entries(qualityGates).filter(([, value]) => !value.passed).map(([name]) => name)
  if (failedQualityGates.length === 1 && failedQualityGates[0] === 'roiBoundary'
    && adaptiveSampling && options.whiteSampleBand !== 'upper') {
    return renderCalibratedShadowMain(v1Image, maskImage, bundle, preset, { whiteSampleBand: 'upper' })
  }
  return {
    image,
    sampledPoint,
    sampledPointRgb,
    sampledRgb,
    sampledPatchPassRate,
    sampledMaskDistance,
    productBox,
    qualityGates,
    levelsRgb,
    roi,
    failedQualityGates,
  }
}
