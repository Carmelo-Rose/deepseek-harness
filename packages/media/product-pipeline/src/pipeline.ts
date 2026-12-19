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
import { colorCatalog, colorVersion, frozenColorFrames, photoColorFrames, photoColorId } from './colors.ts'
import { listSourceImages, partitionSources, type ProductPreparationCache, prepareFolder } from './prepare.ts'
import type { PrepareResult, SourceImage } from './prepare.ts'
import { CLOUD_MAIN_IMAGE_VERSION, runCloudMainBranch } from './cloud-main.ts'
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
  readonly colors?: import('./types.ts').ProductColors
  readonly onlySku?: number
  readonly redoFile?: string
  readonly colorCache?: ProductPreparationCache
  readonly colorTenant?: string
  readonly resolveColorCutout?: () => CutoutClient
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
 * Automatic cloud mains publish individually without local preparation. Global colour runs
 * share prepared frames and publish a complete angle set together when every frame succeeds.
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
          throw /* plain-error: localClients throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: the selected local branch requires ComfyUI and product_cutout clients')
        }
        return { comfy: run.comfy, cutout: run.cutout,
          ...(run.prototypeBank === undefined ? {} : { prototypeBank: run.prototypeBank }) }
      }) : run.resolveLocal()
      return local
    }
    let preparation: Promise<PrepareResult> | undefined
    const prepare = (): Promise<PrepareResult> => {
      preparation ??= (async () => {
        const root = path.join(run.stagingRoot, 'masters')
        const create = async () => prepareFolder(
          originalDir, root, run.relativePath,
          run.resolveColorCutout?.() ?? (await localClients()).cutout, run.signal, run.perFolderCutouts, scheduler,
        )
        if (run.colors && colorVersion(await listSourceImages(originalDir)) !== run.colors.version) {
          throw /* plain-error: prepare throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('原图已变化，请重新指定颜色')
        }
        const prepared = run.colors && run.colorCache
          ? await run.colorCache.get(JSON.stringify([run.colorTenant, originalDir, run.colors.version]), root, create)
          : await create()
        if (prepared.classification.colors.length === 0) {
          throw /* plain-error: prepare throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: no usable colourway; paid slots were not called')
        }
        return prepared
      })()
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
    const choices = run.colors
    const overrides = new Map(choices?.overrides.map(item => [item.target, item.color]))
    const keys = [...overrides.keys()]
    if (keys.some(key => (key.startsWith('main:') && !runMain) || (key.startsWith('images:') && !runImages)
      || (key.startsWith('sku:') && !runSku))) throw /* plain-error: runProductSet throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('指定颜色的图片不在本次生成范围内')
    const inventory = choices ? await listSourceImages(originalDir) : []
    if (choices && colorVersion(inventory) !== choices.version) throw /* plain-error: runProductSet throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('原图已变化，请重新指定颜色')
    const photos = new Map(inventory.map(source => [photoColorId(source), source]))
    const { article, details } = partitionSources(inventory)
    // Older queued jobs can still refer to a classified group instead of a photograph.
    const legacy = choices && (choices.primary || [...overrides.values()].some(id => !photos.has(id)))
    const catalog = legacy ? await colorCatalog(await prepare()) : undefined
    if (choices && catalog) {
      if (catalog.version !== choices.version) throw /* plain-error: skuStem throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('原图已变化，请重新指定颜色')
      if (choices.primary) catalog.resolve(choices.primary)
      for (const id of overrides.values()) catalog.resolve(id)
    }
    function skuStem(id: string): string {
      const source = photos.get(id) ?? catalog?.resolve(id).representative.source
      if (!source || !article.some(item => item.name === source.name)) throw /* plain-error: runProductSet throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('请选择整件商品实拍图')
      return source.stem
    }
    const mainFrames = runMain && choices && (choices.primary || keys.some(key => key.startsWith('main:')))
      ? await frozenColorFrames(run.stagingRoot, inventory, choices.version,
        () => Promise.resolve(catalog ? catalog.plan(choices, run.onlyMain) : photoColorFrames(article, overrides, photos, run.onlyMain)))
      : undefined
    if (mainFrames && !run.onlyMain?.length && [...overrides.keys()].some(key =>
      key.startsWith('main:') && !mainFrames.some(frame => 'main:' + frame.target.stem === key))) {
      throw /* plain-error: runProductSet throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('主图位置已变化，请重新指定颜色')
    }
    const replaceMainSet = Boolean(choices?.primary && !isTargetedRetry)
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
          const cloudFrames = run.mainBackend === 'cloud' ? mainFrames : mainFrames?.filter(frame => frame.color)
          const localFrames = mainFrames?.filter(frame => !frame.color)
          if (run.mainBackend === 'cloud' || cloudFrames?.length) {
            const cloudMain = run.cloudMain
            if (cloudMain === undefined) throw /* plain-error: runProductSet throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: cloud main dependencies are unavailable')
            let publicationTail = Promise.resolve()
            const main = await runCloudMainBranch({
              ...cloudMain, ...(cloudFrames ? { frames: cloudFrames } : {}), originalDir, stagingRoot: run.stagingRoot,
              onlyMain: run.onlyMain, signal: run.signal, deferPublication: replaceMainSet,
              includeUnbound: !choices?.primary && run.mainBackend === 'cloud',
              onRecord: async (record) => {
                const publication = publicationTail.then(async () => {
                  if (run.detailFolder !== undefined && !replaceMainSet) {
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
                          /* plain-error: runProductSet constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error(outcome.failed.map(item => item.reason).join('; ')),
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
          }
          if (run.mainBackend !== 'cloud' && (!localFrames || localFrames.length > 0)) {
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
              clients.prototypeBank, localFrames,
            )
            mains.push(...main.records)
            failedMain.push(...main.failedMain)
          }
          const pending = mains.filter(item => replaceMainSet || item.actualVersion !== CLOUD_MAIN_IMAGE_VERSION)
          if (!pending.length) return
          const detailFolder = run.detailFolder
          if (detailFolder !== undefined && mains.length > 0) {
            await timeStage('publish.main', { folderKey: run.relativePath }, async () => {
              await run.assertSourceVersion?.()
              const outcome = await publishWatermarkedCopies(
                path.join(run.stagingRoot, '主图'),
                path.join(detailFolder, '主图'),
                pending.map(item => item.fileName),
                replaceMainSet && !failedMain.length && pending.length === mainFrames?.length ? 'replace' : 'merge',
              )
              const reasons = new Map(outcome.failed.map(item => [item.fileName, item.reason]))
              for (const item of mains) {
                const reason = reasons.get(item.fileName)
                if (reason === undefined) continue
                failedMain.push({ stem: item.stem, name: item.fileName, reason })
              }
              const publishedNames = new Set(outcome.published)
              mains = mains.filter(item => !pending.includes(item) || publishedNames.has(item.fileName))
              if (outcome.published.length > 0) await run.onPublished?.('main', outcome.published)
              const store = run.cloudMain?.checkpoint
              if (replaceMainSet && store) for (const item of mains) {
                if (item.actualVersion !== CLOUD_MAIN_IMAGE_VERSION) continue
                const saved = await store.read(item.stem)
                if (saved?.state === 'written') await store.save({ ...saved, state: 'published' })
              }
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
            const redoColor = run.onlySku ? overrides.get(`sku:${run.onlySku}`) : undefined
            const variants = run.onlySku && redoColor
              ? { groups: [{ rank: run.onlySku - 1, representativeStem: skuStem(redoColor) }],
                excludedDetails: [] }
              : await resolveSkuVariantPlan(prepared.article, run.stagingRoot, run.resolveSkuVariants, run.signal)
            const groups = variants.groups.filter(group => !run.onlySku || group.rank + 1 === run.onlySku).map((group) => {
              const id = overrides.get(`sku:${group.rank + 1}`)
              return id ? { ...group, representativeStem: skuStem(id) } : group
            })
            if (!groups.length || [...overrides.keys()].some(key => key.startsWith('sku:')
              && !groups.some(group => key === `sku:${group.rank + 1}`))) throw /* plain-error: runProductSet throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('SKU 位置已变化，请重新选择')
            skus = await runSkuBranch(
              { ...variants, groups },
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
                run.onlySku ? 'merge' : 'replace',
              )
              const publishedNames = new Set(outcome.published)
              skus = skus.filter(item => publishedNames.has(item.fileName))
              if (outcome.published.length > 0) await run.onPublished?.('sku', outcome.published)
              if (outcome.failed.length > 0) {
                throw new AiWatermarkFailure(
                  outcome.failed.map(item => item.fileName),
                  /* plain-error: runProductSet constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error(outcome.failed.map(item => item.reason).join('; ')),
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
          if (template.version !== manifest.version) throw /* plain-error: runProductSet throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: template.json version does not match manifest')
          assertTemplateServesRange(template, run.workflowId, run.range)
          if (run.parameters !== undefined) {
            const page = template.detail?.slots.find(slot => slot[3] === 'parameters')
            if (page !== undefined) {
              const layout = layoutProductParameters(run.parameters, page[1], page[2],
                template.detail?.parameterPage?.alwaysPresent === true, template.detail?.parameterPage?.artwork?.layout)
              if (!layout.ok) throw /* plain-error: runProductSet throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: parameter ' + layout.field + ' exceeds page capacity')
            }
          }
          const pages = activeTemplateSlots(template, run.parameters)
          if (run.onlySlots?.some(id => !pages.some(slot => slot[0] === id && (template.detail !== undefined || slot[3] === 'model' || run.redoFile !== undefined)))) {
            throw /* plain-error: runProductSet throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: retry contains an unsupported template page')
          }
          const pageColors = new Map<string, { id: string; rank: number; source?: SourceImage }>()
          for (const [id, , , kind] of pages) {
            if (kind === 'fixed' || kind === 'parameters') continue
            const color = overrides.get('images:' + id) ?? (kind === 'model' || kind === 'detail' ? choices?.primary : undefined)
            if (!color) continue
            const source = photos.get(color)
            if (source) pageColors.set(id, { id: color, rank: 0, source })
            else if (catalog) pageColors.set(id, { id: color, rank: catalog.resolve(color).group.rank })
          }
          if ([...overrides.keys()].some(key => key.startsWith('images:') && !pageColors.has(key.slice(7)))) {
            throw /* plain-error: runProductSet throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('所选页面不支持指定颜色')
          }
          if (run.redoFile
            && run.redoFile !== `images/${path.basename(run.sourceFolder)}_${run.onlySlots?.[0]}${detailImageExtension(template)}`) throw /* plain-error: runProductSet throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('模板成品位置已变化')
          await run.onDetailsReady?.()
          // Replacing a person reference also replaces every portrait that used it.
          let onlySlots = run.onlySlots
          if (!run.redoFile && run.onlySlots !== undefined) {
            onlySlots = [...new Set([
              ...run.onlySlots,
              ...Object.entries(template.modelSlots).filter(([, slot]) =>
                slot.identityFrom !== undefined && run.onlySlots?.includes(slot.identityFrom)).map(([id]) => id),
            ])]
          }
          const direct = pageColors.size > 0 && pages.every(([id, , , kind]) => {
            const skipped = onlySlots !== undefined && !onlySlots.includes(id)
            if (skipped && (run.redoFile || kind === 'model')) return true
            if (kind === 'fixed' || kind === 'parameters') return true
            return (kind === 'model' || kind === 'detail') && pageColors.get(id)?.source !== undefined
          })
          const prepared: PrepareResult = direct
            ? { article, namedDetails: details, prepared: [], classification: { colors: [], details: [], warnings: [] }, warnings: [] }
            : await prepare()
          for (const [id, choice] of pageColors) {
            if (!choice.source) continue
            const item = prepared.prepared.find(frame => frame.source.name === choice.source?.name)
            const group = item && prepared.classification.colors.find(candidate =>
              candidate.members.some(member => member.path === item.master))
            if (group) pageColors.set(id, { ...choice, rank: group.rank })
          }
          const fingerprint = createHash('sha256')
            .update(await readFile(path.join(templateRoot, 'manifest.json')))
            .update(template.detail?.slots.some(slot => slot[3] === 'parameters') || template.promptProductFacts === true
              ? JSON.stringify(run.parameters ?? null) : '')
            .update(JSON.stringify([...prepared.article, ...prepared.namedDetails].map(source => [source.name, source.hash])))
            .digest('hex')
          let publication: Awaited<ReturnType<typeof openDetailPublication>> | undefined
          if (template.detail !== undefined && run.detailFolder !== undefined) {
            publication = await openDetailPublication({
              destination: run.detailFolder, workflowId: run.workflowId, fingerprint,
              baseName: path.basename(run.sourceFolder), slots: pages.map(slot => slot[0]),
              extension: detailImageExtension(template),
              pageColors: Object.fromEntries([...pageColors].map(([slot, choice]) => [slot, choice.id])),
              ...(run.redoFile ? { isolatedRoot: path.join(run.stagingRoot, 'redo') } : {}),
              allowInitialPartial: review !== undefined,
              identitySources: Object.fromEntries(Object.entries(template.modelSlots).flatMap(([id, slot]) =>
                slot.identityFrom === undefined ? [] : [[id, slot.identityFrom]])),
              ...(onlySlots === undefined ? {} : { onlySlots }),
            })
          }
          recoveryRoot = publication?.root
          const images = await timeStage('images', { folderKey: run.relativePath }, async () => await runImagesBranch({
            pageColors, isolated: Boolean(run.redoFile),
            classification: prepared.classification,
            prepared: prepared.prepared,
            namedDetails: prepared.namedDetails,
            ...(template.category === 'cap' ? { orderAutomaticDetails: async () => {
              if (run.cloudMain === undefined) throw new DetailOrderFailure('vision settings are unavailable')
              const byMaster = new Map(prepared.prepared.map(item => [item.master, item]))
              const candidates = prepared.classification.details.map((item) => {
                const source = byMaster.get(item.path)
                if (source === undefined) throw /* plain-error: runProductSet throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: detail master has no prepared source: ' + item.path)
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
                if (run.redoFile) slots = slots.filter(item => onlySlots?.includes(item.slot))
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
      throw /* plain-error: runProductSet throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: targeted retry selected no deliverable branch')
    }

    const failedBranches = await runPipelineBranches(branches)
    run.signal.throwIfAborted()
    if (failedBranches.length === branches.length) {
      throw /* plain-error: local failure; no coded HarnessError contract. */ new Error(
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
