/**
 * Independently settled cloud/local main, local SKU, and template detail branches.
 * @module @deepseek-ai/dsh-product-pipeline/pipeline
 */

import { mkdir, rm, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import type { ImageByteStore, ImageSlotVendor } from './images.ts'
import type ImageGenerationService from '@deepseek-ai/dsh-image-generation'
import type { TemplateReviewLedger } from './template-review.ts'
import { runImagesBranch, activeTemplateSlots, detailImageExtension } from './images.ts'
import { openDetailPublication } from './detail-publication.ts'
import type { ProductPipelineRange, ProductParameters } from './types.ts'
import type { FailedModelSlot, ImageSlotRecord } from './images.ts'
import type { ComfyClient } from './comfyui.ts'
import type { CutoutClient } from './cutout.ts'
import { runMainBranch } from './main.ts'
import type { FailedMainFrame, MainRecord } from './main.ts'
import { prepareFolder } from './prepare.ts'
import type { PrepareResult } from './prepare.ts'
import { runCloudMainBranch } from './cloud-main.ts'
import type { CloudMainRun } from './cloud-main.ts'
import { AiWatermarkFailure } from './ai-watermark.ts'
import { ProductFontError } from './product-font.ts'
import { publishWatermarkedCopies } from './publish.ts'
import type { CutoutScheduler } from './scheduler.ts'
import { passthroughScheduler } from './scheduler.ts'
import { restoreCompletedSku, runSkuBranch } from './sku.ts'
import type { SkuRecord } from './sku.ts'
import { resolveSkuVariantPlan } from './sku-plan.ts'
import type { SkuVariantResolver } from './sku-plan.ts'
import { assertTemplateServesRange, loadProductTemplate, validateTemplateBundle } from './template.ts'
import { layoutProductParameters } from './parameters.ts'
import { timeStage } from './timing.ts'
import type { AnglePrototypeBank } from './angle-prototype.ts'
import type { AnglePrototypeConfig } from './angle-reference.ts'
import type { AngleVisionConfig } from './vision-angle.ts'
import { ProductPipelineStateFailure } from './job-state-error.ts'
import { DetailOrderFailure, orderHatDetails } from './detail-order.ts'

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
  /**
   * Directory whose immediate image files are this run's inputs.
   * Omitted means `sourceFolder/原图`.
   */
  readonly originalsDir?: string
  readonly relativePath: string
  readonly workflowId: string
  readonly onlyMain: readonly string[] | undefined
  readonly retryMain: boolean
  readonly onlySlots: readonly string[] | undefined
  readonly stagingRoot: string
  /** Resolved route; legacy internal callers may omit it to exercise the local route. */
  readonly mainBackend?: 'cloud' | 'comfyui'
  readonly cloudMain?: CloudMainRun
  readonly comfy?: ComfyClient
  readonly workflowsDir: string
  readonly templatesDir: string
  readonly shadowsDir: string
  readonly cutout?: CutoutClient
  /** Local credentials and prototypes are resolved only inside a selected local branch. */
  readonly resolveLocal?: () => Promise<ProductPipelineLocalClients>
  /** Visual SKU classifier and recorder, resolved only when no saved SKU decision exists. */
  readonly resolveSkuVariants?: SkuVariantResolver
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
  /** Private Host review uses the same renderer with durable submission admission. */
  readonly templateReview?: {
    readonly workflowId: string
    readonly ledger: TemplateReviewLedger
    readonly vendor: Pick<ImageGenerationService, 'generate' | 'resume'>
  }
  readonly attachments?: ImageByteStore
  readonly detailFolder?: string
  /** Verify the job's entire frozen original set before any local branch replaces published output. */
  readonly assertSourceVersion?: () => Promise<void>
  /** Persist confirmed destination files only after their branch publication succeeds. */
  readonly onPublished?: (branch: PipelineBranchId, fileNames: readonly string[]) => Promise<void>
  /** Record detail usage only after the selected template and pages validate, before local preparation or generation. */
  readonly onDetailsReady?: () => Promise<void>
}

/** Local processing dependencies; resolving them must not precede a cloud branch. */
export interface ProductPipelineLocalClients {
  readonly comfy: ComfyClient
  readonly cutout: CutoutClient
  readonly prototypeBank?: AnglePrototypeBank
}

/**
 * Run the three deliverable branches at once; ordinary failures are recorded alone.
 * Durable-state failures stop settlement after all active branches become quiescent.
 * @param branches - named work.
 * @returns failures in declaration order.
 */
export async function runPipelineBranches(
  branches: readonly { id: PipelineBranchId; run: () => Promise<void> }[],
): Promise<PipelineBranchFailure[]> {
  const failures = new Map<PipelineBranchId, string>()
  const settled = await Promise.allSettled(branches.map(async ({ id, run }) => {
    try {
      await run()
    } catch (error: unknown) {
      if (error instanceof ProductPipelineStateFailure) throw error
      failures.set(id, error instanceof Error ? error.message : String(error))
    }
  }))
  for (const result of settled) if (result.status === 'rejected') throw result.reason
  return branches.flatMap(({ id }) => {
    const reason = failures.get(id)
    return reason === undefined ? [] : [{ branch: id, reason }]
  })
}

/**
 * Start selected branches independently and publish each completed cloud main immediately.
 * Local preparation is shared lazily by local branches; its failure never blocks cloud mains.
 * @param run - resolved folder, clients, staging, and optional publish root.
 * @returns staging and publish records.
 */
export async function runProductSet(run: ProductSetRun): Promise<ProductPipelineResult> {
  return await timeStage('run', { folderKey: run.relativePath, detail: run.workflowId }, async () => {
    const originalDir = run.originalsDir ?? path.join(run.sourceFolder, '原图')
    await mkdir(run.stagingRoot, { recursive: true })
    const scheduler = run.scheduler ?? passthroughScheduler
    let local: Promise<ProductPipelineLocalClients> | undefined
    const localClients = (): Promise<ProductPipelineLocalClients> => {
      local ??= run.resolveLocal === undefined ? Promise.resolve().then(() => {
        if (run.comfy === undefined || run.cutout === undefined) {
          throw new Error('product-pipeline: the selected local branch requires ComfyUI and product_cutout clients')
        }
        return { comfy: run.comfy, cutout: run.cutout,
          ...(run.prototypeBank === undefined ? {} : { prototypeBank: run.prototypeBank }) }
      }) : run.resolveLocal()
      return local
    }
    let preparation: Promise<PrepareResult> | undefined
    const prepare = (): Promise<PrepareResult> => {
      preparation ??= localClients().then(async ({ cutout }) => {
        const prepared = await prepareFolder(
          originalDir, path.join(run.stagingRoot, 'masters'), run.relativePath,
          cutout, run.signal, run.perFolderCutouts, scheduler,
        )
        if (prepared.classification.colors.length === 0) {
          throw new Error('product-pipeline: no usable colourway; paid slots were not called')
        }
        return prepared
      })
      return preparation
    }
    const hasOnlySlots = run.onlySlots !== undefined && run.onlySlots.length > 0
    const hasOnlyMain = run.onlyMain !== undefined && run.onlyMain.length > 0
    const retryMain = run.retryMain || hasOnlyMain
    const isTargetedRetry = hasOnlySlots || retryMain
    const runMain = run.range !== 'images' && run.range !== 'sku' && (!isTargetedRetry || retryMain)
    const runSku = run.range !== 'images' && run.range !== 'main' && !isTargetedRetry
    const runImages = run.paidSlotsEnabled && run.imageGeneration !== undefined && run.attachments !== undefined
      && run.range !== 'main-sku' && run.range !== 'main' && run.range !== 'sku' && (!isTargetedRetry || hasOnlySlots)
    let recoveryRoot: string | undefined

    let mains: MainRecord[] = []
    let failedMain: FailedMainFrame[] = []
    let skus: SkuRecord[] = []
    let slots: ImageSlotRecord[] = []
    let failedSlots: FailedModelSlot[] = []
    let imageWarnings: readonly string[] = []
    let mainWarnings: readonly string[] = []

    const branches: { id: PipelineBranchId; run: () => Promise<void> }[] = []
    if (runMain) {
      branches.push({
        id: 'main',
        run: async () => {
          if (run.mainBackend === 'cloud') {
            const cloudMain = run.cloudMain
            if (cloudMain === undefined) throw new Error('product-pipeline: cloud main dependencies are unavailable')
            let publicationTail = Promise.resolve()
            const main = await runCloudMainBranch({
              ...cloudMain, originalDir, stagingRoot: run.stagingRoot,
              onlyMain: run.onlyMain, signal: run.signal,
              onRecord: async (record) => {
                const publication = publicationTail.then(async () => {
                  if (run.detailFolder !== undefined) {
                    await run.assertSourceVersion?.()
                    try {
                      const outcome = await publishWatermarkedCopies(
                        path.join(run.stagingRoot, '主图'),
                        path.join(run.detailFolder, '主图'),
                        [record.fileName],
                        'merge',
                      )
                      if (outcome.failed.length > 0) {
                        throw new AiWatermarkFailure(
                          outcome.failed.map(item => item.fileName),
                          new Error(outcome.failed.map(item => item.reason).join('; ')),
                        )
                      }
                      await run.onPublished?.('main', outcome.published)
                    } catch (error: unknown) {
                      if (error instanceof ProductPipelineStateFailure) throw error
                      if (error instanceof AiWatermarkFailure || error instanceof ProductFontError) throw error
                      throw new ProductPipelineStateFailure('cloud delivery for ' + record.fileName
                        + '; its generated attachment and staging file are retained', error)
                    }
                  }
                  await cloudMain.onRecord?.(record)
                })
                publicationTail = publication.then(() => {}, () => {})
                await publication
              },
            })
            mains = main.records
            failedMain = main.failedMain
            mainWarnings = main.warnings
            return
          }
          const [prepared, clients] = await Promise.all([prepare(), localClients()])
          const main = await runMainBranch(
            prepared.prepared,
            prepared.classification,
            run.onlyMain,
            run.stagingRoot,
            clients.comfy,
            run.workflowsDir,
            run.shadowsDir,
            clients.cutout,
            run.relativePath,
            run.signal,
            run.perFolderCutouts,
            scheduler,
            run.angleVision,
            run.anglePrototype,
            clients.prototypeBank,
          )
          mains = [...main.records]
          failedMain = [...main.failedMain]
          const detailFolder = run.detailFolder
          if (detailFolder !== undefined && mains.length > 0) {
            await timeStage('publish.main', { folderKey: run.relativePath }, async () => {
              await run.assertSourceVersion?.()
              const outcome = await publishWatermarkedCopies(
                path.join(run.stagingRoot, '主图'),
                path.join(detailFolder, '主图'),
                mains.map(item => item.fileName),
                'merge',
              )
              const reasons = new Map(outcome.failed.map(item => [item.fileName, item.reason]))
              for (const item of mains) {
                const reason = reasons.get(item.fileName)
                if (reason === undefined) continue
                failedMain.push({ stem: item.stem, name: item.fileName, reason })
              }
              const publishedNames = new Set(outcome.published)
              mains = mains.filter(item => publishedNames.has(item.fileName))
              if (outcome.published.length > 0) await run.onPublished?.('main', outcome.published)
            })
          }
        },
      })
    }
    if (runSku) {
      branches.push({
        id: 'sku',
        run: async () => {
          const recovered = await restoreCompletedSku(run.stagingRoot, originalDir, run.signal)
          if (recovered !== undefined) skus = recovered
          else {
            const [prepared, clients] = await Promise.all([prepare(), localClients()])
            const variants = await resolveSkuVariantPlan(prepared.article, run.stagingRoot, run.resolveSkuVariants, run.signal)
            skus = await runSkuBranch(
              variants,
              prepared.prepared,
              prepared.article,
              run.stagingRoot,
              clients.comfy,
              run.workflowsDir,
              clients.cutout,
              run.relativePath,
              run.signal,
              run.perFolderCutouts,
              scheduler,
            )
          }
          const detailFolder = run.detailFolder
          if (detailFolder !== undefined && skus.length > 0) {
            await timeStage('publish.sku', { folderKey: run.relativePath }, async () => {
              await run.assertSourceVersion?.()
              const outcome = await publishWatermarkedCopies(
                path.join(run.stagingRoot, 'SKU'),
                path.join(detailFolder, 'SKU'),
                skus.map(item => item.fileName),
                'replace',
              )
              const publishedNames = new Set(outcome.published)
              skus = skus.filter(item => publishedNames.has(item.fileName))
              if (outcome.published.length > 0) await run.onPublished?.('sku', outcome.published)
              if (outcome.failed.length > 0) {
                throw new AiWatermarkFailure(
                  outcome.failed.map(item => item.fileName),
                  new Error(outcome.failed.map(item => item.reason).join('; ')),
                )
              }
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
          const review = run.templateReview?.workflowId === run.workflowId ? run.templateReview : undefined
          const templateRoot = path.join(run.templatesDir, run.workflowId)
          const manifest = await validateTemplateBundle(templateRoot, run.workflowId, { allowCandidate: review !== undefined })
          const template = await loadProductTemplate(templateRoot)
          if (template.version !== manifest.version) throw new Error('product-pipeline: template.json version does not match manifest')
          assertTemplateServesRange(template, run.workflowId, run.range)
          if (run.parameters !== undefined) {
            const page = template.detail?.slots.find(slot => slot[3] === 'parameters')
            if (page !== undefined) {
              const layout = layoutProductParameters(run.parameters, page[1], page[2],
                template.detail?.parameterPage?.alwaysPresent === true, template.detail?.parameterPage?.artwork?.layout)
              if (!layout.ok) throw new Error('product-pipeline: parameter ' + layout.field + ' exceeds page capacity')
            }
          }
          const pages = activeTemplateSlots(template, run.parameters)
          if (run.onlySlots?.some(id => !pages.some(slot => slot[0] === id && (template.detail !== undefined || slot[3] === 'model')))) {
            throw new Error('product-pipeline: retry contains an unsupported template page')
          }
          await run.onDetailsReady?.()
          const prepared = await prepare()
          // Replacing a person reference also replaces every portrait that used it.
          const onlySlots = run.onlySlots === undefined ? undefined : [...new Set([
            ...run.onlySlots,
            ...Object.entries(template.modelSlots).filter(([, slot]) =>
              slot.identityFrom !== undefined && run.onlySlots?.includes(slot.identityFrom)).map(([id]) => id),
          ])]
          const fingerprint = createHash('sha256')
            .update(await readFile(path.join(templateRoot, 'manifest.json')))
            .update(template.detail?.slots.some(slot => slot[3] === 'parameters') || template.promptProductFacts === true
              ? JSON.stringify(run.parameters ?? null) : '')
            .update(JSON.stringify([...prepared.article, ...prepared.namedDetails].map(source => [source.name, source.hash])))
            .digest('hex')
          const publication = template.detail === undefined || run.detailFolder === undefined ? undefined
            : await openDetailPublication({
              destination: run.detailFolder, workflowId: run.workflowId, fingerprint,
              baseName: path.basename(run.sourceFolder), slots: pages.map(slot => slot[0]),
              extension: detailImageExtension(template),
              allowInitialPartial: review !== undefined,
              identitySources: Object.fromEntries(Object.entries(template.modelSlots).flatMap(([id, slot]) =>
                slot.identityFrom === undefined ? [] : [[id, slot.identityFrom]])),
              ...(onlySlots === undefined ? {} : { onlySlots }),
            })
          recoveryRoot = publication?.root
          const images = await timeStage('images', { folderKey: run.relativePath }, async () => await runImagesBranch({
            classification: prepared.classification,
            prepared: prepared.prepared,
            namedDetails: prepared.namedDetails,
            ...(template.category === 'cap' ? { orderAutomaticDetails: async () => {
              if (run.cloudMain === undefined) throw new DetailOrderFailure('vision settings are unavailable')
              const byMaster = new Map(prepared.prepared.map(item => [item.master, item]))
              const candidates = prepared.classification.details.map((item) => {
                const source = byMaster.get(item.path)
                if (source === undefined) throw new Error('product-pipeline: detail master has no prepared source: ' + item.path)
                return source
              })
              return await orderHatDetails(candidates, run.cloudMain, run.signal)
            } } : {}),
            template,
            templateRoot,
            ...(run.parameters === undefined ? {} : { parameters: run.parameters }),
            baseName: path.basename(run.sourceFolder),
            stagingRoot: publication?.root ?? run.stagingRoot,
            imageGeneration: review === undefined ? imageGeneration : review.ledger.vendor(review.vendor, {
              workflowId: run.workflowId,
              manifestHash: createHash('sha256').update(await readFile(path.join(templateRoot, 'manifest.json'))).digest('hex'),
              sourceHashes: [...prepared.article, ...prepared.namedDetails].map(source => source.hash),
            }),
            attachments,
            signal: run.signal,
            paidSlotConcurrency: review === undefined ? run.paidSlotConcurrency : 1,
            templateReview: review !== undefined,
            ...(onlySlots === undefined ? {} : { onlySlots }),
            ...(publication === undefined ? {} : { completed: publication.completed, onRecord: publication.save }),
          }))
          slots = [...images.records]
          failedSlots = [...images.failedSlots]
          imageWarnings = images.warnings
          const detailFolder = run.detailFolder
          const imageName = (slot: string): string =>
            `${path.basename(run.sourceFolder)}_${slot}${detailImageExtension(template)}`
          if (publication !== undefined) {
            await run.assertSourceVersion?.()
            try {
              if (await publication.publish(slots)) {
                recoveryRoot = undefined
                await run.onPublished?.('images', slots.map(item => imageName(item.slot)))
              }
            } catch (error: unknown) {
              if (!(error instanceof AiWatermarkFailure)) throw error
              const failed = new Set(error.fileNames)
              const reason = error.message
              failedSlots = [
                ...failedSlots,
                ...slots.filter(item => failed.has(imageName(item.slot))).map(item => ({ slot: item.slot, reason })),
              ]
              slots = slots.filter(item => !failed.has(imageName(item.slot)))
            }
          } else if (detailFolder !== undefined && slots.length > 0) {
            await timeStage('publish.images', { folderKey: run.relativePath }, async () => {
              await run.assertSourceVersion?.()
              const outcome = await publishWatermarkedCopies(
                path.join(run.stagingRoot, 'images'),
                path.join(detailFolder, 'images'),
                slots.map(item => imageName(item.slot)),
                'merge',
              )
              const reasons = new Map(outcome.failed.map(item => [item.fileName, item.reason]))
              failedSlots = [
                ...failedSlots,
                ...slots.flatMap((item) => {
                  const reason = reasons.get(imageName(item.slot))
                  return reason === undefined ? [] : [{ slot: item.slot, reason }]
                }),
              ]
              const publishedNames = new Set(outcome.published)
              slots = slots.filter(item => publishedNames.has(imageName(item.slot)))
              if (outcome.published.length > 0) await run.onPublished?.('images', outcome.published)
            })
          }
        },
      })
    }

    if (branches.length === 0) {
      throw new Error('product-pipeline: targeted retry selected no deliverable branch')
    }

    const failedBranches = await runPipelineBranches(branches)
    run.signal.throwIfAborted()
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
        ...(preparation === undefined ? [] : await preparation.then(
          result => [...result.warnings, ...result.classification.warnings], () => [])),
        ...mainWarnings,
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
