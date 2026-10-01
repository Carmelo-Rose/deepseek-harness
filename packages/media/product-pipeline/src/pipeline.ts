/**
 * One folder: prepare, classify, calibrated main, SKU, images, optional publish.
 * @module @deepseek-ai/dsh-product-pipeline/pipeline
 */

import { mkdir, rm, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import type { ImageByteStore, ImageSlotVendor } from './images.ts'
import { runImagesBranch, activeTemplateSlots } from './images.ts'
import { openDetailPublication } from './detail-publication.ts'
import type { ProductPipelineRange, ProductParameters } from './types.ts'
import type { FailedModelSlot, ImageSlotRecord } from './images.ts'
import type { ComfyClient } from './comfyui.ts'
import type { CutoutClient } from './cutout.ts'
import { runMainBranch } from './main.ts'
import type { FailedMainFrame, MainRecord } from './main.ts'
import { prepareFolder } from './prepare.ts'
import { atomicPublish, publishNamedFiles } from './publish.ts'
import type { CutoutScheduler } from './scheduler.ts'
import { passthroughScheduler } from './scheduler.ts'
import { runSkuBranch } from './sku.ts'
import type { SkuRecord } from './sku.ts'
import { loadProductTemplate, validateTemplateBundle } from './template.ts'
import { timeStage } from './timing.ts'
import type { AnglePrototypeBank } from './angle-prototype.ts'
import type { AnglePrototypeConfig } from './angle-reference.ts'
import type { AngleVisionConfig } from './vision-angle.ts'

/** One independently settled deliverable branch. */
export type PipelineBranchId = 'main' | 'sku' | 'images'

/** Branch-level failure that did not drop the other published directories. */
export interface PipelineBranchFailure {
  readonly branch: PipelineBranchId
  readonly reason: string
}

/** Staging plus publish result. */
export interface ProductPipelineResult {
  readonly range?: ProductPipelineRange
  readonly recoveryRoot?: string
  readonly relativePath: string
  readonly workflowId: string
  readonly stagingRoot: string
  readonly publishedRoot?: string
  readonly warnings: readonly string[]
  readonly mains: readonly MainRecord[]
  readonly failedMain: readonly FailedMainFrame[]
  readonly skus: readonly SkuRecord[]
  readonly slots: readonly ImageSlotRecord[]
  readonly failedSlots: readonly FailedModelSlot[]
  readonly failedBranches: readonly PipelineBranchFailure[]
}

/** Inputs after Config URLs have been resolved into HTTP clients. */
export interface ProductSetRun {
  readonly parameters?: ProductParameters
  readonly range?: ProductPipelineRange
  readonly sourceFolder: string
  readonly relativePath: string
  readonly workflowId: string
  readonly onlyMain: readonly string[] | undefined
  readonly retryMain: boolean
  readonly onlySlots: readonly string[] | undefined
  readonly stagingRoot: string
  readonly comfy: ComfyClient
  readonly workflowsDir: string
  readonly templatesDir: string
  readonly shadowsDir: string
  readonly cutout: CutoutClient
  readonly signal: AbortSignal
  readonly perFolderCutouts: number
  readonly paidSlotConcurrency: number
  /** Paid detail slots enabled; false skips the images branch even when a vendor is mounted. */
  readonly paidSlotsEnabled: boolean
  readonly angleVision: AngleVisionConfig
  readonly anglePrototype: AnglePrototypeConfig
  readonly prototypeBank?: AnglePrototypeBank
  readonly scheduler?: CutoutScheduler
  readonly imageGeneration?: ImageSlotVendor
  readonly attachments?: ImageByteStore
  readonly detailFolder?: string
}

/**
 * Run the three deliverable branches at once; each failure is recorded alone.
 * @param branches - named work.
 * @returns failures in declaration order.
 */
export async function runPipelineBranches(
  branches: readonly { id: PipelineBranchId; run: () => Promise<void> }[],
): Promise<PipelineBranchFailure[]> {
  const failures = new Map<PipelineBranchId, string>()
  await Promise.all(branches.map(async ({ id, run }) => {
    try {
      await run()
    } catch (error: unknown) {
      failures.set(id, error instanceof Error ? error.message : String(error))
    }
  }))
  return branches.flatMap(({ id }) => {
    const reason = failures.get(id)
    return reason === undefined ? [] : [{ branch: id, reason }]
  })
}

/**
 * Cut out `原图/`, classify, write mains, SKU, and images; publish when `detailFolder` is set.
 * @param run - resolved folder, clients, staging, and optional publish root.
 * @returns staging and publish records.
 */
export async function runProductSet(run: ProductSetRun): Promise<ProductPipelineResult> {
  return await timeStage('run', { folderKey: run.relativePath, detail: run.workflowId }, async () => {
    const originalDir = path.join(run.sourceFolder, '原图')
    await mkdir(run.stagingRoot, { recursive: true })
    const scheduler = run.scheduler ?? passthroughScheduler
    const prepared = await prepareFolder(
      originalDir,
      path.join(run.stagingRoot, 'masters'),
      run.relativePath,
      run.cutout,
      run.signal,
      run.perFolderCutouts,
      scheduler,
    )
    if (prepared.classification.colors.length === 0) {
      throw new Error('product-pipeline: no usable colourway; paid slots were not called')
    }
    const hasOnlySlots = run.onlySlots !== undefined && run.onlySlots.length > 0
    const hasOnlyMain = run.onlyMain !== undefined && run.onlyMain.length > 0
    const retryMain = run.retryMain || hasOnlyMain
    const isTargetedRetry = hasOnlySlots || retryMain
    const runMain = run.range !== 'images' && (!isTargetedRetry || retryMain)
    const runSku = run.range !== 'images' && !isTargetedRetry
    const runImages = run.paidSlotsEnabled && run.imageGeneration !== undefined && run.attachments !== undefined
      && run.range !== 'main-sku' && (!isTargetedRetry || hasOnlySlots)
    let recoveryRoot: string | undefined

    let mains: MainRecord[] = []
    let failedMain: FailedMainFrame[] = []
    let skus: SkuRecord[] = []
    let slots: ImageSlotRecord[] = []
    let failedSlots: FailedModelSlot[] = []
    let imageWarnings: readonly string[] = []

    const branches: { id: PipelineBranchId; run: () => Promise<void> }[] = []
    if (runMain) {
      branches.push({
        id: 'main',
        run: async () => {
          const main = await runMainBranch(
            prepared.prepared,
            prepared.classification,
            run.onlyMain,
            run.stagingRoot,
            run.comfy,
            run.workflowsDir,
            run.shadowsDir,
            run.cutout,
            run.relativePath,
            run.signal,
            run.perFolderCutouts,
            scheduler,
            run.angleVision,
            run.anglePrototype,
            run.prototypeBank,
          )
          mains = [...main.records]
          failedMain = [...main.failedMain]
          const detailFolder = run.detailFolder
          if (detailFolder !== undefined && mains.length > 0) {
            await timeStage('publish.main', { folderKey: run.relativePath }, async () => {
              await publishNamedFiles(
                path.join(run.stagingRoot, '主图'),
                path.join(detailFolder, '主图'),
                new Set(mains.map(item => item.fileName)),
              )
            })
          }
        },
      })
    }
    if (runSku) {
      branches.push({
        id: 'sku',
        run: async () => {
          skus = await runSkuBranch(
            prepared.classification,
            prepared.prepared,
            run.stagingRoot,
            run.comfy,
            run.workflowsDir,
            run.cutout,
            run.relativePath,
            run.signal,
            run.perFolderCutouts,
            scheduler,
          )
          const detailFolder = run.detailFolder
          if (detailFolder !== undefined && skus.length > 0) {
            await timeStage('publish.sku', { folderKey: run.relativePath }, async () => {
              await atomicPublish(path.join(run.stagingRoot, 'SKU'), path.join(detailFolder, 'SKU'))
            })
          }
        },
      })
    }
    if (runImages) {
      const imageGeneration = run.imageGeneration
      const attachments = run.attachments
      branches.push({
        id: 'images',
        run: async () => {
          const templateRoot = path.join(run.templatesDir, run.workflowId)
          const manifest = await validateTemplateBundle(templateRoot, run.workflowId)
          const template = await loadProductTemplate(templateRoot)
          if (template.version !== manifest.version) throw new Error('product-pipeline: template.json version does not match manifest')
          const pages = activeTemplateSlots(template, run.parameters)
          if (run.onlySlots?.some(id => !pages.some(slot => slot[0] === id && (template.detail !== undefined || slot[3] === 'model')))) {
            throw new Error('product-pipeline: retry contains an unsupported template page')
          }
          // Replacing a person reference also replaces every portrait that used it.
          const onlySlots = run.onlySlots === undefined ? undefined : [...new Set([
            ...run.onlySlots,
            ...Object.entries(template.modelSlots).filter(([, slot]) =>
              slot.identityFrom !== undefined && run.onlySlots?.includes(slot.identityFrom)).map(([id]) => id),
          ])]
          const fingerprint = createHash('sha256')
            .update(await readFile(path.join(templateRoot, 'manifest.json')))
            .update(template.detail?.slots.some(slot => slot[3] === 'parameters') ? JSON.stringify(run.parameters ?? null) : '')
            .update(JSON.stringify([...prepared.article, ...prepared.namedDetails].map(source => [source.name, source.hash])))
            .digest('hex')
          const publication = template.detail === undefined || run.detailFolder === undefined ? undefined
            : await openDetailPublication({
              destination: run.detailFolder, workflowId: run.workflowId, fingerprint,
              baseName: path.basename(run.sourceFolder), slots: pages.map(slot => slot[0]),
              identitySources: Object.fromEntries(Object.entries(template.modelSlots).flatMap(([id, slot]) =>
                slot.identityFrom === undefined ? [] : [[id, slot.identityFrom]])),
              ...(onlySlots === undefined ? {} : { onlySlots }),
            })
          recoveryRoot = publication?.root
          const images = await timeStage('images', { folderKey: run.relativePath }, async () => await runImagesBranch({
            classification: prepared.classification,
            prepared: prepared.prepared,
            namedDetails: prepared.namedDetails,
            template,
            templateRoot,
            ...(run.parameters === undefined ? {} : { parameters: run.parameters }),
            baseName: path.basename(run.sourceFolder),
            stagingRoot: publication?.root ?? run.stagingRoot,
            imageGeneration,
            attachments,
            signal: run.signal,
            paidSlotConcurrency: run.paidSlotConcurrency,
            ...(onlySlots === undefined ? {} : { onlySlots }),
            ...(publication === undefined ? {} : { completed: publication.completed, onRecord: publication.save }),
          }))
          slots = [...images.records]
          failedSlots = [...images.failedSlots]
          imageWarnings = images.warnings
          const detailFolder = run.detailFolder
          if (publication !== undefined) {
            if (await publication.publish(slots)) recoveryRoot = undefined
          } else if (detailFolder !== undefined && slots.length > 0) {
            await timeStage('publish.images', { folderKey: run.relativePath }, async () => {
              await publishNamedFiles(
                path.join(run.stagingRoot, 'images'),
                path.join(detailFolder, 'images'),
                new Set(slots.map(item => `${path.basename(run.sourceFolder)}_${item.slot}.jpg`)),
              )
            })
          }
        },
      })
    }

    if (branches.length === 0) {
      throw new Error('product-pipeline: targeted retry selected no deliverable branch')
    }

    const failedBranches = await runPipelineBranches(branches)
    if (run.signal.aborted) throw new Error('product-pipeline: aborted')
    if (failedBranches.length === branches.length) {
      throw new Error(
        `product-pipeline: every deliverable branch failed: ${failedBranches.map(item => `${item.branch}(${item.reason})`).join('; ')}`,
      )
    }

    await rm(path.join(run.stagingRoot, 'masters'), { recursive: true, force: true })

    return {
      ...(run.range === undefined ? {} : { range: run.range }),
      ...(recoveryRoot === undefined ? {} : { recoveryRoot }),
      relativePath: run.relativePath,
      workflowId: run.workflowId,
      stagingRoot: run.stagingRoot,
      ...run.detailFolder === undefined ? {} : { publishedRoot: run.detailFolder },
      warnings: [
        ...prepared.classification.warnings,
        ...imageWarnings,
        ...failedMain.map(item => `main ${item.name} failed: ${item.reason}`),
        ...failedBranches.map(item => `${item.branch} failed; other directories still published: ${item.reason}`),
      ],
      mains,
      failedMain,
      skus,
      slots,
      failedSlots,
      failedBranches,
    }
  })
}
