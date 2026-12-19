/**
 * Shared environment and image-analysis helpers for product-pipeline scripts.
 * @module packages/media/product-pipeline/scripts/shared.ts
 */
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import {
  composeCalibratedShadowMain,
  scaleAndClipReferenceRect,
  type CalibratedShadowPreset,
  type LoadedCalibratedShadowBundle,
  type NormalizedBox,
} from '../src/calibrated-shadow.ts'
import { loadEnv } from './env.ts'

/**
 * Hex SHA-256 of a buffer, used to key the recorded gold regressions.
 * @param bytes - bytes to hash.
 * @returns lowercase hex digest.
 */
export const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

/**
 * Content type for an image extension the vision endpoints accept.
 * @param ext - extension including the leading dot; case-insensitive.
 * @returns the MIME type, defaulting to `image/jpeg` for anything else.
 */
export function mimeForExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.png': return 'image/png'
    case '.webp': return 'image/webp'
    default: return 'image/jpeg'
  }
}

/**
 * Bounding box of the opaque region of a square single-channel mask.
 *
 * Callers that treat an empty mask as an error check `width <= 0`; returning the
 * degenerate box instead of throwing lets both call styles share this helper.
 * @param data - raw mask bytes.
 * @param side - mask edge length in pixels.
 * @param channels - bytes per pixel in `data`.
 * @returns the normalized box, degenerate when no pixel passes the threshold.
 */
export function boxFromMask(data: Buffer, side: number, channels: number): NormalizedBox {
  let left = side
  let top = side
  let right = -1
  let bottom = -1
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      if ((data[(y * side + x) * channels] ?? 0) < 128) continue
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x)
      bottom = Math.max(bottom, y)
    }
  }
  return {
    left: left / side,
    top: top / side,
    width: (right - left + 1) / side,
    height: (bottom - top + 1) / side,
  }
}

/**
 * Load the repository `.env` while preserving variables already in the process.
 * @param moduleUrl - importing script's `import.meta.url`.
 * @returns nothing.
 */
export function loadRepoEnv(moduleUrl: string): void {
  const repoRoot = fileURLToPath(new URL('../../../..', moduleUrl))
  loadEnv(path.join(repoRoot, '.env'))
}

/**
 * Read the deployment paths required by product-pipeline script runs.
 * @returns the configured source, detail, ComfyUI, and Toolbox roots.
 */
export function requireProductPipelineEnvironment(): {
  sourceRoot: string
  detailRoot: string
  comfyUrl: string
  gatewayUrl: string
} {
  const sourceRoot = process.env.PRODUCT_SOURCE_ROOT
  const detailRoot = process.env.PRODUCT_DETAIL_ROOT
  const comfyUrl = process.env.COMFYUI_URL
  const gatewayUrl = process.env.TOOLBOX_GATEWAY_URL
  if (sourceRoot === undefined || detailRoot === undefined || comfyUrl === undefined || gatewayUrl === undefined) {
    console.error('missing PRODUCT_SOURCE_ROOT / PRODUCT_DETAIL_ROOT / COMFYUI_URL / TOOLBOX_GATEWAY_URL')
    process.exit(2)
  }
  return { sourceRoot, detailRoot, comfyUrl, gatewayUrl }
}

/**
 * Decode the RGB source and cutout mask used by the calibrated-main diagnostics.
 * @param v1 - WhiteField V1 main image bytes.
 * @param mask - corresponding cutout image bytes.
 * @param preset - calibrated preset whose ROI is measured.
 * @returns image channels, normalized product box, and clipped ROI.
 */
export async function readMainGateInputs(
  v1: Buffer,
  mask: Buffer,
  preset: CalibratedShadowPreset,
): Promise<{
  side: number
  rgb: Buffer
  rgbChannels: number
  maskRaw: Buffer
  maskChannels: number
  productBox: NormalizedBox
  roi: { x: number; y: number; width: number; height: number }
}> {
  const side = 800
  const [{ data: rgb, info: rgbInfo }, { data: maskRaw, info: maskInfo }] = await Promise.all([
    sharp(v1).removeAlpha().raw().toBuffer({ resolveWithObject: true }),
    sharp(mask).toColorspace('b-w').raw().toBuffer({ resolveWithObject: true }),
  ])
  return {
    side,
    rgb,
    rgbChannels: rgbInfo.channels,
    maskRaw,
    maskChannels: maskInfo.channels,
    productBox: boxFromMask(maskRaw, side, maskInfo.channels),
    roi: scaleAndClipReferenceRect(preset.roi, side),
  }
}

/**
 * Compare one measured product box with the gold standards linked by a preset.
 * @param productBox - measured normalized bounds.
 * @param preset - calibrated preset selecting gold standards.
 * @param bundle - verified shadow bundle supplying gold boxes and tolerance.
 * @returns comparison rows in preset gold-standard order.
 */
export function compareGoldStandardBoxes(
  productBox: NormalizedBox,
  preset: CalibratedShadowPreset,
  bundle: LoadedCalibratedShadowBundle,
): Array<{
  goldId: string
  goldBox: NormalizedBox
  delta: NormalizedBox
  withinTolerance: boolean
}> {
  const goldIds = new Set(preset.goldStandardIds)
  return bundle.goldStandards
    .filter(gold => goldIds.has(gold.id))
    .map((gold) => {
      const delta = {
        left: productBox.left - gold.productBox.left,
        top: productBox.top - gold.productBox.top,
        width: productBox.width - gold.productBox.width,
        height: productBox.height - gold.productBox.height,
      }
      const tolerance = bundle.gates.productBoxTolerance
      return {
        goldId: gold.id,
        goldBox: gold.productBox,
        delta,
        withinTolerance: (Object.keys(delta) as (keyof NormalizedBox)[])
          .every(key => Math.abs(delta[key]) <= tolerance),
      }
    })
}

/**
 * Run the production calibrated compose and capture its diagnostic result.
 * @param v1 - WhiteField V1 main image bytes.
 * @param mask - corresponding cutout image bytes.
 * @param bundle - verified shadow bundle.
 * @param preset - selected shadow preset.
 * @returns the result and fallback reason used by diagnostic output.
 */
export async function diagnoseMainCompose(
  v1: Buffer,
  mask: Buffer,
  bundle: LoadedCalibratedShadowBundle,
  preset: CalibratedShadowPreset,
): Promise<{ status: 'ok'; reason: 'calibrated-shadow-v2' } | { status: 'failed'; reason: string }> {
  try {
    await composeCalibratedShadowMain(v1, mask, bundle, preset)
    return { status: 'ok', reason: 'calibrated-shadow-v2' }
  } catch (error: unknown) {
    return { status: 'failed', reason: error instanceof Error ? error.message : String(error) }
  }
}
