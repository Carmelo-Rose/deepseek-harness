/**
 * Shared gold-regression export used by the `export-*-regression.ts` scripts.
 *
 * These bodies used to be copied into each script; they live here once so the
 * duplication gate stays clean.
 * @module packages/media/product-pipeline/scripts/regression.ts
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { requestCutoutBytes, resolveCutoutClient } from '../src/cutout.ts'
import { loadEnv } from './env.ts'
import { sha256 } from './shared.ts'

const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url))
loadEnv(path.join(repoRoot, '.env'))

/** Absolute path of the gold-regression PNG directory, created when missing. */
export const regressionDir = fileURLToPath(
  new URL('../shadows/hat-ps-shadow-v2.5/regression', import.meta.url),
)
mkdirSync(regressionDir, { recursive: true })

/** One gold standard to record into {@link regressionDir}. */
export interface RegressionEntry {
  /** Absolute path of the `v1` source PNG stored as the gold input. */
  readonly v1Path: string
  /** Gold id written into the regression directory, e.g. `329a9759-slot3`. */
  readonly goldId: string
  /** Stem used for the whitefield request filename. */
  readonly stem: string
  /** Request tag forwarded to the cutout gateway. */
  readonly requestTag: string
  /** Layer-file prefix the finished outputs are copied from. */
  readonly copyFrom: string
}

/** Suffixes of every recorded gold file, in print order. */
const GOLD_SUFFIXES = ['input', 'birefnet-mask', 'product', 'ps-mask', 'shadow', 'preview'] as const

/** Layer suffixes copied from {@link RegressionEntry.copyFrom}. */
const LAYER_SUFFIXES = ['product', 'ps-mask', 'shadow', 'preview'] as const

/**
 * Record one gold standard: store the `v1` input, request a fresh birefnet
 * mask, copy the finished layer outputs onto the gold id, then print the
 * SHA-256 of every recorded file.
 * @param entry - the gold standard to record.
 * @returns a promise that settles once every file is recorded and printed.
 */
export async function exportRegressionEntry(entry: RegressionEntry): Promise<void> {
  const v1 = readFileSync(entry.v1Path)
  writeFileSync(path.join(regressionDir, `${entry.goldId}-input.png`), v1)

  const client = resolveCutoutClient({
    gatewayUrl: process.env.TOOLBOX_GATEWAY_URL,
    token: process.env.TOOLBOX_TOKEN,
  })
  const mask = await requestCutoutBytes(
    client,
    v1,
    `${entry.stem}-whitefield-v1.png`,
    entry.requestTag,
    new AbortController().signal,
  )
  writeFileSync(path.join(regressionDir, `${entry.goldId}-birefnet-mask.png`), mask)

  for (const suffix of LAYER_SUFFIXES) {
    copyFileSync(
      path.join(regressionDir, `${entry.copyFrom}-${suffix}.png`),
      path.join(regressionDir, `${entry.goldId}-${suffix}.png`),
    )
  }

  for (const suffix of GOLD_SUFFIXES) {
    const file = `${entry.goldId}-${suffix}.png`
    console.log(file, sha256(readFileSync(path.join(regressionDir, file))))
  }
}
