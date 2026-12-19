/**
 * Runtime auto-gold enrollment when compose fails only on product-box gate.
 * @module @deepseek-ai/dsh-product-pipeline/auto-gold
 */

import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  composeCalibratedShadowMain,
  measureProductBox,
  type CalibratedShadowPreset,
  type CalibratedShadowRenderResult,
  type LoadedCalibratedShadowBundle,
  type NormalizedBox,
  type ShadowGoldStandard,
} from './calibrated-shadow.ts'

/** Overlay file beside `manifest.json`; does not change the pinned manifest hash. */
export const AUTO_GOLD_OVERLAY_FILENAME = 'auto-gold-overlay.json'

const AUTO_GOLD_OVERLAY_SCHEMA_VERSION = 1

let overlayWriteLock: Promise<void> = Promise.resolve()

async function withOverlayWriteLock<T>(run: () => Promise<T>): Promise<T> {
  const previous = overlayWriteLock
  let release!: () => void
  overlayWriteLock = new Promise<void>((resolve) => { release = resolve })
  await previous.catch(() => { /* prior overlay write failure must not block the queue */ })
  try {
    return await run()
  } finally {
    release()
  }
}

/** One persisted auto-gold row. */
export interface AutoGoldOverlayEntry {
  readonly id: string
  readonly presetId: string
  readonly templateGoldId: string
  readonly sourceStem: string
  readonly productBox: NormalizedBox
  readonly enrolledAt: string
}

/** On-disk overlay merged after the pinned manifest loads. */
export interface AutoGoldOverlay {
  readonly schemaVersion: typeof AUTO_GOLD_OVERLAY_SCHEMA_VERSION
  readonly entries: readonly AutoGoldOverlayEntry[]
}

/**
 * Whether one parsed overlay document carries this schema version and entry list.
 * @param value - document parsed from the overlay file.
 * @returns true when the document may be used as an overlay.
 */
function isAutoGoldOverlay(value: unknown): value is AutoGoldOverlay {
  if (typeof value !== 'object' || value === null) return false
  const document = value as { schemaVersion?: unknown; entries?: unknown }
  return document.schemaVersion === AUTO_GOLD_OVERLAY_SCHEMA_VERSION && Array.isArray(document.entries)
}

/**
 * Whether a compose error is the product-box gold gate only.
 * @param message - error text from {@link composeCalibratedShadowMain}.
 * @returns true when auto-gold enrollment may apply.
 */
export function isProductBoxGoldFailure(message: string): boolean {
  return /商品框超出预设 .+ 的同角度金标准/u.test(message)
}

/**
 * Stable auto-gold id for one stem and angle slot.
 * @param stem - article stem without extension.
 * @param angleSlot - resolved angle slot 1–6.
 * @returns lowercase id safe for manifest gold ids.
 */
export function autoGoldIdForStem(stem: string, angleSlot: number): string {
  const normalized = stem.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '')
  const base = normalized.length > 0 ? normalized : 'frame'
  return `${base}-slot${angleSlot}`
}

/**
 * Load the optional auto-gold overlay; missing or empty files yield no entries.
 * @param shadowsDir - bundle root containing `manifest.json`.
 * @returns parsed overlay or an empty document.
 */
export async function loadAutoGoldOverlay(shadowsDir: string): Promise<AutoGoldOverlay> {
  const overlayPath = path.join(shadowsDir, AUTO_GOLD_OVERLAY_FILENAME)
  try {
    const bytes = await readFile(overlayPath)
    // The file is a durable boundary: validate the parsed document itself
    // instead of trusting a cast, so a stale or hand-edited overlay is refused.
    const parsed: unknown = JSON.parse(bytes.toString('utf8'))
    if (!isAutoGoldOverlay(parsed)) {
      throw /* plain-error: loadAutoGoldOverlay throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: auto-gold overlay schema is invalid')
    }
    return parsed
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return { schemaVersion: AUTO_GOLD_OVERLAY_SCHEMA_VERSION, entries: [] }
    }
    if (error instanceof Error && error.message.includes('auto-gold overlay schema')) throw error
    return { schemaVersion: AUTO_GOLD_OVERLAY_SCHEMA_VERSION, entries: [] }
  }
}

/**
 * Persist the auto-gold overlay next to the shadow manifest.
 * @param shadowsDir - bundle root.
 * @param overlay - entries to write.
 */
export async function saveAutoGoldOverlay(shadowsDir: string, overlay: AutoGoldOverlay): Promise<void> {
  const overlayPath = path.join(shadowsDir, AUTO_GOLD_OVERLAY_FILENAME)
  await writeFile(overlayPath, `${JSON.stringify(overlay, null, 2)}\n`, 'utf8')
}

/**
 * Merge overlay gold standards into a validated bundle (in-memory only).
 * @param bundle - pinned manifest bundle.
 * @param overlay - persisted auto-gold rows.
 * @returns bundle with extra gold ids attached to their presets.
 */
export function mergeAutoGoldOverlay(
  bundle: LoadedCalibratedShadowBundle,
  overlay: AutoGoldOverlay,
): LoadedCalibratedShadowBundle {
  if (overlay.entries.length === 0) return bundle

  const overlayGoldById = new Map<string, ShadowGoldStandard>()
  for (const entry of overlay.entries) {
    const template = bundle.goldStandards.find(gold => gold.id === entry.templateGoldId)
    if (template === undefined) continue
    overlayGoldById.set(entry.id, {
      id: entry.id,
      psdPath: template.psdPath,
      psdSha256: template.psdSha256,
      layerNames: { ...template.layerNames },
      productBox: { ...entry.productBox },
    })
  }
  if (overlayGoldById.size === 0) return bundle

  const overlayIds = new Set(overlayGoldById.keys())
  const goldStandards = [
    ...bundle.goldStandards.filter(gold => !overlayIds.has(gold.id)),
    ...overlayGoldById.values(),
  ]
  const presets = bundle.presets.map((preset) => {
    const extraIds = overlay.entries
      .filter(entry => entry.presetId === preset.id)
      .map(entry => entry.id)
    if (extraIds.length === 0) return preset
    const mergedIds = [...preset.goldStandardIds]
    for (const id of extraIds) {
      if (!mergedIds.includes(id)) mergedIds.push(id)
    }
    return { ...preset, goldStandardIds: mergedIds }
  })
  return { ...bundle, goldStandards, presets }
}

/**
 * Register one measured product box and merge it into the bundle.
 * @param shadowsDir - bundle root for overlay persistence.
 * @param bundle - current loaded bundle.
 * @param stem - article stem for the enrolling frame.
 * @param preset - approved preset that rejected the box.
 * @param productBox - normalized box from BiRefNet on this frame.
 * @returns updated bundle including the new gold standard.
 */
export async function enrollAutoGold(
  shadowsDir: string,
  bundle: LoadedCalibratedShadowBundle,
  stem: string,
  preset: CalibratedShadowPreset,
  productBox: NormalizedBox,
): Promise<LoadedCalibratedShadowBundle> {
  return withOverlayWriteLock(async () => {
    const id = autoGoldIdForStem(stem, preset.angleSlot)
    const templateGoldId = preset.goldStandardIds[0]
    if (templateGoldId === undefined) {
      throw /* plain-error: enrollAutoGold throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: preset ${preset.id} has no template gold for auto-gold`)
    }
    const overlay = await loadAutoGoldOverlay(shadowsDir)
    const enrolledAt = new Date().toISOString()
    const withoutId = overlay.entries.filter(entry => entry.id !== id)
    const next: AutoGoldOverlay = {
      schemaVersion: AUTO_GOLD_OVERLAY_SCHEMA_VERSION,
      entries: [
        ...withoutId,
        { id, presetId: preset.id, templateGoldId, sourceStem: stem, productBox, enrolledAt },
      ],
    }
    await saveAutoGoldOverlay(shadowsDir, next)
    return mergeAutoGoldOverlay(bundle, next)
  })
}

/**
 * Compose V2.5 and, on product-box gold failure only, enroll auto-gold then retry once.
 * @param shadowsDir - bundle root for overlay persistence.
 * @param bundle - loaded shadow bundle (may gain gold standards).
 * @param v1Image - WhiteField V1 PNG bytes.
 * @param maskImage - BiRefNet mask bytes.
 * @param preset - approved preset for this frame.
 * @param stem - article stem without extension.
 * @returns render result and possibly updated bundle.
 */
export async function composeCalibratedShadowMainWithAutoGold(
  shadowsDir: string,
  bundle: LoadedCalibratedShadowBundle,
  v1Image: Buffer,
  maskImage: Buffer,
  preset: CalibratedShadowPreset,
  stem: string,
): Promise<{ bundle: LoadedCalibratedShadowBundle; result: CalibratedShadowRenderResult }> {
  try {
    const result = await composeCalibratedShadowMain(v1Image, maskImage, bundle, preset)
    return { bundle, result }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    if (!isProductBoxGoldFailure(message)) throw error
    const productBox = await measureProductBox(maskImage)
    await enrollAutoGold(shadowsDir, bundle, stem, preset, productBox)
    const reloaded = await loadCalibratedShadowBundleWithAutoGold(shadowsDir)
    const result = await composeCalibratedShadowMain(v1Image, maskImage, reloaded, preset)
    return { bundle: reloaded, result }
  }
}

/**
 * Load the pinned shadow bundle and merge any persisted auto-gold overlay.
 * @param shadowsDir - absolute bundle directory.
 * @returns verified bundle with runtime gold extensions.
 */
export async function loadCalibratedShadowBundleWithAutoGold(
  shadowsDir: string,
): Promise<LoadedCalibratedShadowBundle> {
  const { validateCalibratedShadowBundle } = await import('./calibrated-shadow.ts')
  const bundle = await validateCalibratedShadowBundle(shadowsDir)
  const overlay = await loadAutoGoldOverlay(shadowsDir)
  return mergeAutoGoldOverlay(bundle, overlay)
}
