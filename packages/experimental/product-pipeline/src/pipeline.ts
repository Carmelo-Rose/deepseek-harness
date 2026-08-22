/**
 * One folder: prepare, classify, WhiteField main V1, SKU field. No publish, no images.
 * @module @deepseek-ai/dsh-experimental-product-pipeline/pipeline
 */

import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import type { ComfyClient } from './comfyui.ts'
import type { CutoutClient } from './cutout.ts'
import { runMainBranch } from './main.ts'
import type { FailedMainFrame, MainRecord } from './main.ts'
import { prepareFolder } from './prepare.ts'
import { runSkuBranch } from './sku.ts'
import type { SkuRecord } from './sku.ts'

/** Staging result of prepare + main + SKU. */
export interface ProductPipelineResult {
  readonly relativePath: string
  readonly workflowId: string
  readonly stagingRoot: string
  readonly warnings: readonly string[]
  readonly mains: readonly MainRecord[]
  readonly failedMain: readonly FailedMainFrame[]
  readonly skus: readonly SkuRecord[]
}

/** Inputs after Config URLs have been resolved into HTTP clients. */
export interface ProductSetRun {
  readonly sourceFolder: string
  readonly relativePath: string
  readonly workflowId: string
  readonly onlyMain: readonly string[] | undefined
  readonly stagingRoot: string
  readonly comfy: ComfyClient
  readonly workflowsDir: string | undefined
  readonly cutout: CutoutClient
  readonly signal: AbortSignal
  readonly perFolderCutouts: number
}

/**
 * Cut out `原图/`, classify, write V1 mains and SKU squares into staging.
 * @param run - resolved folder, clients, and staging root.
 * @returns staging paths and warnings. Does not write `detailRoot`.
 */
export async function runProductSet(run: ProductSetRun): Promise<ProductPipelineResult> {
  const originalDir = path.join(run.sourceFolder, '原图')
  await mkdir(run.stagingRoot, { recursive: true })
  const prepared = await prepareFolder(
    originalDir,
    path.join(run.stagingRoot, 'masters'),
    run.relativePath,
    run.cutout,
    run.signal,
    run.perFolderCutouts,
  )
  const main = await runMainBranch(
    prepared.prepared,
    run.onlyMain,
    run.stagingRoot,
    run.comfy,
    run.workflowsDir,
    run.signal,
    run.perFolderCutouts,
  )
  const skus = await runSkuBranch(
    prepared.classification,
    prepared.prepared,
    run.stagingRoot,
    run.comfy,
    run.workflowsDir,
    run.cutout,
    run.relativePath,
    run.signal,
    run.perFolderCutouts,
  )
  return {
    relativePath: run.relativePath,
    workflowId: run.workflowId,
    stagingRoot: run.stagingRoot,
    warnings: prepared.classification.warnings,
    mains: main.records,
    failedMain: main.failedMain,
    skus,
  }
}
