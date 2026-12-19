/**
 * Template-defined photographs through `ctx.imageGeneration` and deterministic detail-page composition.
 * @module @deepseek-ai/dsh-product-pipeline/images
 */

import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { renderParameterPage } from './parameter-page.ts'
import { prepareProductFonts, ProductFontError, renderProductSvg } from './product-font.ts'
import { EMPTY_PRODUCT_PARAMETERS, hasProductParameters, layoutProductParameters } from './parameters.ts'
import type { ProductParameters } from './types.ts'
import type { OverlayOptions } from 'sharp'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import type { ImageAttachmentRef, StoredImageAttachment } from '@deepseek-ai/dsh-attachment'
import type {
  ImageGenerationRequest,
  ImageGenerationRun,
  ImageGenerationRunOptions,
} from '@deepseek-ai/dsh-image-generation'
import { MAX_REFERENCE_IMAGES } from '@deepseek-ai/dsh-image-generation'
import { allocateModelSlots, cropToProduct, deltaE, measureColorPresence } from './classify.ts'
import type { RelativeBox, SourceClassification } from './classify.ts'
import { applyBrandMark, renderDetailPresentation, renderTiledDisplay } from './layouts.ts'
import type { PreparedArticleSource, SourceImage } from './prepare.ts'
import { runWithConcurrency } from './prepare.ts'
import type { ProductTemplate, ProductDetailSlot } from './template.ts'
import { buildModelPrompt, PRODUCT_DETAIL_MODEL } from './template.ts'
import { ProductPipelineStateFailure } from './job-state-error.ts'
import { TemplateReviewFailure } from './template-review.ts'
import { assertFixedPixels, assertOverlayPixels, parameterValueAreas } from './fixed-pixels.ts'
import type { ImageArea } from './fixed-pixels.ts'
import { masterReferenceFrame, nearestAspectRatio, padMasterReference, restoreMasterPage } from './reference-frame.ts'

export { nearestAspectRatio } from './reference-frame.ts'

/** Maximum product angles, in addition to an optional pose or person reference. */
const PRODUCT_REFERENCE_COUNT = 3
const COLOR_PRESENCE_DELTA_E = 20
const COLOR_PRESENCE_MIN_RATIO = 0.02

/** Slot id, width, height, and how the file is produced. */
export const DETAIL_SLOTS = [
  ['01', 790, 1243, 'model'], ['02', 790, 681, 'fixed'], ['03', 790, 1021, 'model'],
  ['04', 790, 1008, 'model'], ['05', 790, 1005, 'model'], ['06', 790, 1004, 'model'],
  ['07', 790, 1005, 'model'], ['08', 790, 1025, 'model'], ['09', 790, 688, 'fixed'],
  ['10', 790, 610, 'tiled'], ['11', 790, 1026, 'detail'],
] as const

/** One detail-page slot. */
export type DetailSlot = readonly [...ProductDetailSlot]

/** The seven paid model slots. */
export const MODEL_SLOTS: readonly DetailSlot[] = DETAIL_SLOTS.filter(slot => slot[3] === 'model')

/** Paid model-slot ids accepted by `onlySlots`. */
export const MODEL_SLOT_IDS: ReadonlySet<string> = new Set(MODEL_SLOTS.map(slot => slot[0]))

/** Consecutive generate/render attempts per detail page before listing it as failed. */
export const DETAIL_SLOT_ATTEMPTS = 3

/**
 * Narrow a retry to requested paid model slots, in template order.
 * @param onlySlots - optional paid slot ids; omitted or empty means every model slot.
 * @returns the selected model slots.
 */
export function selectModelSlots(onlySlots: readonly string[] | undefined): DetailSlot[] {
  if (onlySlots === undefined || onlySlots.length === 0) return [...MODEL_SLOTS]
  const wanted = new Set(onlySlots)
  return MODEL_SLOTS.filter(slot => wanted.has(slot[0]))
}

/**
 * Resolve page order from the bundle, retaining the legacy eleven-page template.
 * @param template - loaded bundle.
 * @returns ordered page definitions.
 */
export function templateSlots(template: ProductTemplate): readonly DetailSlot[] {
  return template.detail?.slots ?? DETAIL_SLOTS
}

/** File extension selected by the bundle's exact-pixel delivery format.
 * @param template - loaded detail bundle.
 * @returns the page file extension.
 */
export function detailImageExtension(template: ProductTemplate): '.jpg' | '.png' {
  return template.detail?.outputFormat === 'png' ? '.png' : '.jpg'
}

/**
 * Select pages for one frozen request, retaining blank parameter cards when the template requires them.
 * @param template - validated template.
 * @param parameters - the run's confirmed facts.
 * @returns pages in template order.
 */
export function activeTemplateSlots(template: ProductTemplate, parameters: ProductParameters | undefined): readonly DetailSlot[] {
  return templateSlots(template).filter(slot => slot[3] !== 'parameters'
    || template.detail?.parameterPage?.alwaysPresent === true || hasProductParameters(parameters))
}

/** Image-generation kernel as used by paid slots. */
export interface ImageSlotVendor {
  generate(request: ImageGenerationRequest, options?: ImageGenerationRunOptions): ImageGenerationRun
}

/** Attachment store used to read committed generation bytes. */
export interface ImageByteStore {
  readImage(ref: ImageAttachmentRef, signal?: AbortSignal): Promise<StoredImageAttachment>
}

/** One successful paid or composited slot. */
export interface ImageSlotRecord {
  readonly slot: string
  readonly attempts: number
  readonly qa: string
  readonly sha256: string
  readonly warning?: string
  readonly colorId?: string
  readonly colorRank?: number
  readonly colorPresence?: number
}

/** One paid-slot failure that did not drop the rest of the images branch. */
export interface FailedModelSlot {
  readonly slot: string
  readonly reason: string
}

/** Staging result of the images branch (no publish). */
export interface ImagesBranchResult {
  readonly records: ImageSlotRecord[]
  readonly failedSlots: FailedModelSlot[]
  readonly warnings: string[]
}

/**
 * Colourway rank per model slot id, always over the full seven-slot list.
 * @param colorCount - classified colourway count.
 * @returns slot id → rank.
 */
export function modelSlotColorRanks(colorCount: number): Map<string, number> {
  const allocation = allocateModelSlots(colorCount, MODEL_SLOTS.length)
  return new Map(MODEL_SLOTS.map((slot, index) => [slot[0], allocation[index] ?? 0] as const))
}

/**
 * Hero is the last of at most four crops; the grid is those four.
 * @param crops - ordered detail paths.
 * @returns hero path and grid paths.
 */
export function detailPageSources(crops: readonly string[]): { hero: string; grid: string[] } {
  const grid = crops.slice(0, 4)
  const hero = grid[grid.length - 1]
  if (hero === undefined) throw /* plain-error: detailPageSources throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: detail page has no crops')
  return { hero, grid }
}

async function readSelectedSource(source: SourceImage): Promise<Buffer> {
  const bytes = await readFile(source.path)
  if (createHash('sha256').update(bytes).digest('hex') !== source.hash) throw /* plain-error: readSelectedSource throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('指定原图已变化，请重新选择')
  return bytes
}

/**
 * Run paid slots then unpaid layouts into `stagingRoot/images`.
 * Each missing page is attempted up to DETAIL_SLOT_ATTEMPTS times in this run
 * before it is listed as failed. A photograph already read from the vendor is
 * reused when composition fails. `ProductFontError` stops those retries and
 * the remaining pages in the batch, so later pages do not start a paid request.
 * Private template review attempts each photograph once; local composition
 * still retries fetched bytes. `TemplateReviewFailure` stops later paid pages,
 * and durable-state failures reject the branch without retrying.
 * Authored local artwork pages and their text are rendered before paid slots;
 * invalid artwork or overflowing text rejects the branch before a paid call.
 * When a paid slot will run, packaged fonts are checked before its first request.
 * @param input - classification, prepared frames, template, and vendors.
 * @returns slot records; paid slot failures are listed. A font-resource failure before a paid call rejects the branch.
 */
export async function runImagesBranch(input: {
  readonly classification: SourceClassification
  readonly prepared: readonly PreparedArticleSource[]
  readonly namedDetails: readonly SourceImage[]
  readonly template: ProductTemplate
  readonly templateRoot: string
  readonly baseName: string
  readonly stagingRoot: string
  readonly imageGeneration: ImageSlotVendor
  readonly attachments: ImageByteStore
  readonly signal: AbortSignal
  readonly paidSlotConcurrency: number
  /** Private sampling attempts each photograph once; omitted or false retains ordinary generation retries. */
  readonly templateReview?: boolean
  readonly parameters?: ProductParameters
  /** Paid model slots to generate; omitted generates every paid slot plus unpaid pages. */
  readonly onlySlots?: readonly string[]
  readonly isolated?: boolean
  readonly pageColors?: ReadonlyMap<string, { id: string; rank: number; source?: SourceImage }>
  readonly completed?: readonly ImageSlotRecord[]
  readonly onRecord?: (record: ImageSlotRecord) => Promise<void>
  /** Resolve semantic ordering only for automatically detected detail crops; named x_ shots bypass it. */
  readonly orderAutomaticDetails?: () => Promise<readonly string[]>
}): Promise<ImagesBranchResult> {
  const { classification, signal } = input
  const allSlots = activeTemplateSlots(input.template, input.parameters)
  const parameterPage = allSlots.find(slot => slot[3] === 'parameters')
  if (parameterPage !== undefined) {
    const layout = layoutProductParameters(input.parameters ?? EMPTY_PRODUCT_PARAMETERS, parameterPage[1], parameterPage[2],
      input.template.detail?.parameterPage?.alwaysPresent === true, input.template.detail?.parameterPage?.artwork?.layout)
    if (!layout.ok) throw /* plain-error: runImagesBranch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: parameter ${layout.field} exceeds page capacity`)
  }
  const paid = allSlots.filter(slot => slot[3] === 'model')
  const distributed = paid.filter(slot => input.template.modelSlots[slot[0]]?.color !== 'hero')
  const allocation = allocateModelSlots(classification.colors.length, distributed.length)
  const slotColorRank = new Map(distributed.map((slot, index) => [slot[0], allocation[index] ?? 0]))
  const completed = new Map(input.completed?.map(record => [record.slot, record]))
  for (const [id, design] of Object.entries(input.template.modelSlots)) {
    if (!input.isolated && design.identityFrom !== undefined && !completed.has(design.identityFrom)) completed.delete(id)
  }
  const modelSlots = paid.filter(slot => !completed.has(slot[0])
    && (input.onlySlots === undefined || input.onlySlots.includes(slot[0])))
  const warnings: string[] = []
  const masterToOriginal = new Map(input.prepared.map(item => [item.master, item.source.path]))
  const byMaster = new Map(input.prepared.map(item => [item.master, item]))
  const tiledForegrounds = classification.colors.map((color) => {
    const item = byMaster.get(color.representative.path)
    if (item === undefined) {
      throw /* plain-error: runImagesBranch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: missing tiled-layout intermediates: ${color.representative.path}`)
    }
    return item.skuForeground
  })
  function layoutFor(slot: DetailSlot) {
    const choice = input.pageColors?.get(slot[0])
    if (!choice) return { classification, tiledForegrounds, details: input.namedDetails }
    const source = choice.source
    if (source !== undefined) {
      const selected = input.prepared.find(item => item.source.path === source.path)
      if (selected === undefined) {
        if (slot[3] === 'tiled' || slot[3] === 'care-tiled') {
          throw /* plain-error: layoutFor throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('指定的平铺素材必须是已处理的整件商品原图')
        }
        return { classification, tiledForegrounds: [], details: [source] }
      }
      const representative = { path: selected.master, metric: selected.metric }
      const color = classification.colors[choice.rank] ?? {
        rank: choice.rank, lab: selected.metric.lab, members: [representative], representative,
      }
      return { classification: { ...classification, colors: [{ ...color, representative }], details: [] },
        tiledForegrounds: [selected.skuForeground], details: [source] }
    }
    const color = classification.colors[choice.rank]
    const foreground = tiledForegrounds[choice.rank]
    if (!color || !foreground) throw /* plain-error: layoutFor throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('指定颜色素材不可用')
    const details = classification.details.filter(item => deltaE(item.metric.lab, color.lab) < COLOR_PRESENCE_DELTA_E
      && classification.colors.every(other => other === color || deltaE(item.metric.lab, other.lab) > deltaE(item.metric.lab, color.lab)))
    return { classification: { ...classification, colors: [color], details }, tiledForegrounds: [foreground], details: [] }
  }
  const detailStage = path.join(input.stagingRoot, 'images')
  const extension = detailImageExtension(input.template)
  await mkdir(detailStage, { recursive: true })
  const precomposed = new Set<string>()
  for (const slot of allSlots) {
    if (input.isolated && !input.onlySlots?.includes(slot[0])) continue
    const tiled = input.template.detail?.tiledPages?.[slot[0]]
    const artwork = input.template.detail?.parameterPage?.artwork
    let areas: ImageArea[] | undefined
    if (slot[3] === 'tiled' && tiled !== undefined) areas = [tiled.area]
    else if (slot[3] === 'parameters' && artwork !== undefined) areas = parameterValueAreas(artwork.layout, slot[1])
    if (areas === undefined || completed.has(slot[0])) continue
    signal.throwIfAborted()
    const output = path.join(detailStage, `${input.baseName}_${slot[0]}${extension}`)
    const layout = layoutFor(slot)
    await renderCompositedSlot(input.template, input.templateRoot, layout.classification, layout.details, slot,
      output, layout.tiledForegrounds, input.parameters, undefined)
    if (input.template.detail?.outputFormat === 'png') {
      await assertFixedPixels(await readFile(path.join(input.templateRoot, `source-${slot[0]}.png`)), await readFile(output), areas, slot[0])
    }
    precomposed.add(slot[0])
  }
  const records: ImageSlotRecord[] = [...completed.values()]
  const recordSuccess = async (record: ImageSlotRecord): Promise<void> => {
    const choice = input.pageColors?.get(record.slot)
    if (choice) record = { ...record, colorId: choice.id, colorRank: choice.rank }
    await input.onRecord?.(record)
    records.push(record)
  }
  const failedSlots: FailedModelSlot[] = []
  let fontStop: ProductFontError | undefined
  let reviewStop: TemplateReviewFailure | undefined
  const generateSlot = async (slot: DetailSlot): Promise<void> => {
    const stopped = fontStop ?? reviewStop
    if (stopped !== undefined) {
      failedSlots.push({ slot: slot[0], reason: stopped.message })
      return
    }
    const identityFrom = input.template.modelSlots[slot[0]]?.identityFrom
    if (identityFrom !== undefined && !records.some(record => record.slot === identityFrom)) {
      failedSlots.push({ slot: slot[0], reason: `person reference page ${identityFrom} is incomplete; retry it with this page` })
      return
    }
    let lastReason: string | undefined
    let photograph: FetchedPhotograph | undefined
    for (let attempt = 1; attempt <= DETAIL_SLOT_ATTEMPTS; attempt += 1) {
      if (signal.aborted) throw /* plain-error: generateSlot throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: aborted')
      try {
        const rank = input.pageColors?.get(slot[0])?.rank ?? slotColorRank.get(slot[0]) ?? 0
        const color = classification.colors[rank]
        const source = input.pageColors?.get(slot[0])?.source
        if (color === undefined && source === undefined) throw /* plain-error: generateSlot throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: colourway missing for model slot')
        const output = path.join(detailStage, `${input.baseName}_${slot[0]}${extension}`)
        if (photograph === undefined) {
          photograph = await requestModelPhotograph({
            template: input.template,
            templateRoot: input.templateRoot,
            rank,
            ...(color === undefined ? {} : { color }),
            classification,
            slot,
            signal,
            imageGeneration: input.imageGeneration,
            attachments: input.attachments,
            masterToOriginal,
            ...(source === undefined ? {} : { source }),
            ...(input.parameters === undefined ? {} : { parameters: input.parameters }),
            ...(identityFrom === undefined ? {} : { identityPath: path.join(detailStage, `${input.baseName}_${identityFrom}${extension}`) }),
          })
        }
        const record = await composeModelPhotograph({
          template: input.template,
          templateRoot: input.templateRoot,
          ...(source === undefined && color !== undefined ? { color } : {}),
          output,
          slot,
          photograph,
        })
        if (record.warning !== undefined) warnings.push(`${slot[0]}: ${record.warning}`)
        await recordSuccess({ ...record, slot: slot[0], colorRank: rank })
        return
      } catch (error: unknown) {
        if (error instanceof ProductPipelineStateFailure) throw error
        signal.throwIfAborted()
        lastReason = error instanceof Error ? error.message : String(error)
        if (error instanceof ProductFontError) {
          fontStop = error
          break
        }
        if (error instanceof TemplateReviewFailure) {
          reviewStop = error
          break
        }
        if (input.templateReview === true && photograph === undefined) break
      }
    }
    failedSlots.push({
      slot: slot[0],
      reason: fontStop?.message ?? lastReason ?? 'product-pipeline: model slot failed',
    })
  }
  if (modelSlots.length > 0) await prepareProductFonts()
  const identitySources = new Set(Object.values(input.template.modelSlots).flatMap(slot =>
    slot.identityFrom === undefined ? [] : [slot.identityFrom]))
  await runWithConcurrency(modelSlots.filter(slot => identitySources.has(slot[0])), input.paidSlotConcurrency, generateSlot)
  await runWithConcurrency(modelSlots.filter(slot => !identitySources.has(slot[0])), input.paidSlotConcurrency, generateSlot)
  let composited: DetailSlot[]
  if (input.isolated) {
    composited = allSlots.filter(item => item[3] !== 'model' && input.onlySlots?.includes(item[0]) && !completed.has(item[0]))
  } else if (input.template.detail === undefined && input.onlySlots !== undefined && input.onlySlots.length > 0) {
    composited = []
  } else {
    composited = allSlots.filter(item => item[3] !== 'model' && !completed.has(item[0]))
  }
  let orderedDetails: Promise<readonly string[]> | undefined
  for (const slot of composited) {
    if (fontStop !== undefined) {
      failedSlots.push({ slot: slot[0], reason: fontStop.message })
      continue
    }
    const output = path.join(detailStage, `${input.baseName}_${slot[0]}${extension}`)
    let lastReason: string | undefined
    let saved = false
    for (let attempt = 1; attempt <= DETAIL_SLOT_ATTEMPTS; attempt += 1) {
      if (signal.aborted) throw /* plain-error: runImagesBranch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: aborted')
      try {
        const layout = layoutFor(slot)
        const automatic = !input.pageColors?.has(slot[0])
        if (automatic && slot[3] === 'detail' && input.namedDetails.length === 0 && classification.details.length > 0) {
          orderedDetails ??= input.orderAutomaticDetails?.()
        }
        const selectedSource = input.pageColors?.get(slot[0])?.source
        if (slot[3] === 'detail' && selectedSource !== undefined) await readSelectedSource(selectedSource)
        if (!precomposed.has(slot[0])) await renderCompositedSlot(
          input.template,
          input.templateRoot,
          layout.classification,
          layout.details,
          slot,
          output,
          layout.tiledForegrounds,
          input.parameters,
          automatic && slot[3] === 'detail' ? await orderedDetails : undefined,
        )
        await recordSuccess({
          slot: slot[0],
          attempts: 0,
          qa: 'not-required',
          sha256: createHash('sha256').update(await readFile(output)).digest('hex'),
        })
        saved = true
        break
      } catch (error: unknown) {
        if (error instanceof ProductPipelineStateFailure) throw error
        signal.throwIfAborted()
        lastReason = error instanceof Error ? error.message : String(error)
        if (error instanceof ProductFontError) {
          fontStop = error
          break
        }
      }
    }
    if (!saved) {
      failedSlots.push({ slot: slot[0], reason: lastReason ?? 'product-pipeline: page failed' })
    }
  }
  for (const record of records) {
    const slot = allSlots.find(item => item[0] === record.slot)
    if (slot === undefined) continue
    const meta = await sharp(path.join(detailStage, `${input.baseName}_${record.slot}${extension}`)).metadata()
    if (meta.width !== slot[1] || meta.height !== slot[2]) {
      throw /* plain-error: runImagesBranch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: detail slot ${record.slot} failed size check`)
    }
    if (input.template.detail?.outputFormat === 'png') {
      if (meta.format !== 'png') throw /* plain-error: runImagesBranch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: lossless page ${record.slot} is not PNG`)
      const output = await readFile(path.join(detailStage, `${input.baseName}_${record.slot}${extension}`))
      if (slot[3] === 'model') {
        const overlay = input.template.modelSlots[slot[0]]?.photo?.overlay
        if (overlay === undefined) throw /* plain-error: runImagesBranch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: lossless page requires a fixed overlay')
        await assertOverlayPixels(output, await readFile(path.join(input.templateRoot, overlay)), slot[0])
      } else {
        const source = await readFile(path.join(input.templateRoot, `source-${slot[0]}.png`))
        const tiled = input.template.detail.tiledPages?.[slot[0]]
        const parameter = input.template.detail.parameterPage?.artwork
        if (slot[3] === 'tiled' && tiled !== undefined) {
          await assertFixedPixels(source, output, [tiled.area], slot[0])
        } else if (slot[3] === 'parameters' && parameter !== undefined) {
          await assertFixedPixels(source, output, parameterValueAreas(parameter.layout, slot[1]), slot[0])
        } else {
          throw /* plain-error: runImagesBranch throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: lossless page ${slot[0]} has no local artwork layout`)
        }
      }
    }
  }
  if (input.template.detail !== undefined) {
    for (const slot of allSlots) {
      if (!records.some(record => record.slot === slot[0]) && !failedSlots.some(failure => failure.slot === slot[0])) {
        failedSlots.push({ slot: slot[0], reason: 'page remains incomplete; include it in the next retry' })
      }
    }
  }
  records.sort((a, b) => allSlots.findIndex(slot => slot[0] === a.slot) - allSlots.findIndex(slot => slot[0] === b.slot))
  return { records, failedSlots, warnings }
}

/** Vendor bytes kept for composition retries of the same page. */
interface FetchedPhotograph {
  readonly data: Buffer
  readonly attempt: number
}

async function requestModelPhotograph(input: {
  readonly template: ProductTemplate
  readonly templateRoot: string
  readonly color?: SourceClassification['colors'][number]
  readonly rank: number
  readonly classification: SourceClassification
  readonly slot: DetailSlot
  readonly signal: AbortSignal
  readonly imageGeneration: ImageSlotVendor
  readonly attachments: ImageByteStore
  readonly masterToOriginal: ReadonlyMap<string, string>
  readonly source?: SourceImage
  readonly parameters?: ProductParameters
  readonly identityPath?: string
}): Promise<FetchedPhotograph> {
  const design = input.template.modelSlots[input.slot[0]]
  const photo = design?.photo
  const width = photo?.width ?? input.slot[1]
  const height = photo?.height ?? input.slot[2]
  const basePrompt = buildModelPrompt(
    input.template,
    input.slot[0],
    input.rank,
    width,
    height,
    input.parameters,
  )
  const prompt = input.source === undefined ? basePrompt : [
    '【Selected product photograph · highest priority】\nUse only the explicitly selected product photograph for the article. Its visible colour, pattern, texture, construction and marks are authoritative. Preserve its colour exactly. Any person or master reference controls only the person or framing, never the product colour. The look instructions below govern styling only.',
    basePrompt,
  ].join('\n\n')
  const productSources = input.color?.members.slice(0, PRODUCT_REFERENCE_COUNT) ?? []
  if (input.source === undefined && productSources.length < 1) throw /* plain-error: requestModelPhotograph throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: model slot is missing product references')
  const macroSources = input.source === undefined && design?.person === false ? input.classification.details.filter((detail) => {
    const nearest = input.classification.colors.reduce((first, second) =>
      deltaE(detail.metric.lab, first.lab) <= deltaE(detail.metric.lab, second.lab) ? first : second)
    return nearest.rank === input.rank
  }) : []
  let masterPaths: string[]
  if (input.identityPath !== undefined) {
    masterPaths = [input.identityPath]
  } else if (design?.master !== undefined) {
    masterPaths = [path.join(input.templateRoot, design.master.asset)]
  } else {
    masterPaths = []
  }
  const referenceSources: { file: string; box?: RelativeBox }[] = [
    ...masterPaths.map(file => ({ file })),
    ...(input.source === undefined ? [...productSources, ...macroSources].map(member => ({
      file: input.masterToOriginal.get(member.path) ?? member.path,
      ...(design?.cropProductReferences === true ? { box: member.metric.box } : {}),
    })) : [{ file: input.source.path }]),
  ]
  const references = await Promise.all(referenceSources.slice(0, MAX_REFERENCE_IMAGES).map(async ({ file, box }, index) => {
    let bytes: Buffer
    if (input.source?.path === file) bytes = await readSelectedSource(input.source)
    else if (box === undefined) bytes = await readFile(file)
    else bytes = await cropToProduct(file, box, undefined, { lossless: true })
    if (index === 0 && design?.master?.padToAspectRatio === true) {
      bytes = await padMasterReference(bytes, masterReferenceFrame(width, height, nearestAspectRatio(width, height)))
    }
    const jpeg = await sharp(bytes).jpeg({ quality: 90 }).toBuffer()
    return `data:image/jpeg;base64,${jpeg.toString('base64')}`
  }))
  const run = input.imageGeneration.generate({
    prompt,
    aspectRatio: nearestAspectRatio(width, height),
    variants: 1,
    referenceImages: references,
    model: PRODUCT_DETAIL_MODEL,
  }, { signal: input.signal })
  const snapshot = await run.result
  const slotState = snapshot.slots[0]
  const image = slotState?.image
  if (slotState?.status !== 'succeeded' || image === undefined) {
    throw /* plain-error: requestModelPhotograph throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: model slot ${input.slot[0]} failed: ${slotState?.error ?? 'no image'}`)
  }
  const stored = await input.attachments.readImage(image, input.signal)
  return { data: Buffer.from(stored.data), attempt: slotState.attempt }
}

async function composeModelPhotograph(input: {
  readonly template: ProductTemplate
  readonly templateRoot: string
  readonly color?: SourceClassification['colors'][number]
  readonly output: string
  readonly slot: DetailSlot
  readonly photograph: FetchedPhotograph
}): Promise<Omit<ImageSlotRecord, 'slot' | 'colorRank'>> {
  const design = input.template.modelSlots[input.slot[0]]
  const photo = design?.photo
  const width = photo?.width ?? input.slot[1]
  const height = photo?.height ?? input.slot[2]
  const photograph = design?.master?.padToAspectRatio === true
    ? await restoreMasterPage(input.photograph.data, masterReferenceFrame(width, height, nearestAspectRatio(width, height)))
    : input.photograph.data
  const margin = input.template.detail?.frame.margin ?? 0
  if (photo === undefined) {
    const framed = await sharp(photograph)
      .resize(input.slot[1] - margin * 2, input.slot[2] - margin * 2, { fit: 'cover', position: 'centre' })
      .extend({ top: margin, bottom: margin, left: margin, right: margin,
        background: input.template.detail?.frame.background ?? '#ffffff' })
      .jpeg({ quality: 95 })
      .toBuffer()
    await writeFileAtomic(input.output, framed, { mode: 0o644 })
  } else {
    const placed = await sharp(photograph)
      .resize(width, height, { fit: photo.fit ?? 'contain', background: photo.background }).toBuffer()
    const overlays: OverlayOptions[] = [{ input: placed, left: photo.left, top: photo.top }]
    if (photo.overlay !== undefined) {
      const overlayFile = await readFile(path.join(input.templateRoot, photo.overlay))
      const overlay = photo.overlay.toLowerCase().endsWith('.svg') ? await renderProductSvg(overlayFile) : overlayFile
      const metadata = await sharp(overlay).metadata()
      if (metadata.width !== input.slot[1] || metadata.height !== input.slot[2]) {
        throw /* plain-error: composeModelPhotograph throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: overlay size differs from page ${input.slot[0]}`)
      }
      overlays.push({ input: overlay, left: 0, top: 0 })
    }
    const image = sharp({ create: { width: input.slot[1], height: input.slot[2], channels: 3, background: photo.background } })
      .composite(overlays)
    const composed = input.template.detail?.outputFormat === 'png'
      ? await image.png().toBuffer() : await image.jpeg({ quality: 95 }).toBuffer()
    if (input.template.detail?.outputFormat === 'png') {
      if (photo.overlay === undefined) throw /* plain-error: composeModelPhotograph throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: lossless page requires a fixed overlay')
      const fixed = await sharp(path.join(input.templateRoot, photo.overlay)).ensureAlpha().raw().toBuffer()
      const rendered = await sharp(composed).ensureAlpha().raw().toBuffer()
      for (let pixel = 0; pixel < input.slot[1] * input.slot[2]; pixel += 1) {
        const offset = pixel * 4
        if (fixed[offset + 3] !== 255) continue
        if (fixed[offset] !== rendered[offset] || fixed[offset + 1] !== rendered[offset + 1]
          || fixed[offset + 2] !== rendered[offset + 2]) {
          throw /* plain-error: composeModelPhotograph throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: fixed pixels changed on page ${input.slot[0]}`)
        }
      }
    }
    await writeFileAtomic(input.output, composed, { mode: 0o644 })
  }
  let warning: string | undefined
  if (input.template.brandMark?.slots.includes(input.slot[0])) {
    try {
      await applyBrandMark(input.output, input.template.brandMark, input.templateRoot)
    } catch (error: unknown) {
      if (input.template.detail !== undefined) throw error
      warning = `brand mark overlay failed: ${error instanceof Error ? error.message : String(error)}`
    }
  }
  const presence = input.color === undefined ? undefined : await measureColorPresence(input.output, input.color.lab, COLOR_PRESENCE_DELTA_E)
  if (presence !== undefined && presence < COLOR_PRESENCE_MIN_RATIO) {
    warning = `almost no product colour in frame (${(presence * 100).toFixed(1)}%); colourway may have been swapped — review`
  }
  const bytes = await readFile(input.output)
  return {
    attempts: input.photograph.attempt,
    qa: warning === undefined ? 'passed' : 'warning',
    ...(warning === undefined ? {} : { warning }),
    ...(presence === undefined ? {} : { colorPresence: Math.round(presence * 1000) / 1000 }),
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }
}

async function renderCompositedSlot(
  template: ProductTemplate,
  templateRoot: string,
  classification: SourceClassification,
  detailShots: readonly SourceImage[],
  slot: DetailSlot,
  output: string,
  tiledForegrounds: readonly Buffer[],
  parameters: ProductParameters | undefined,
  orderedDetails: readonly string[] | undefined,
): Promise<void> {
  const [id, width, height, kind] = slot
  if (kind === 'parameters') {
    const keepEmptyRows = template.detail?.parameterPage?.alwaysPresent === true
    if (parameters === undefined && !keepEmptyRows) throw /* plain-error: renderCompositedSlot throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: missing parameter snapshot')
    const artwork = template.detail?.parameterPage?.artwork
    await renderParameterPage(parameters ?? EMPTY_PRODUCT_PARAMETERS, width, height, output, keepEmptyRows,
      artwork === undefined ? undefined : { background: await readFile(path.join(templateRoot, artwork.asset)), layout: artwork.layout },
      template.detail?.outputFormat ?? 'jpeg')
    return
  }
  if (kind === 'fixed') {
    const asset = template.fixedSlots[id]
    if (asset === undefined) throw /* plain-error: renderCompositedSlot throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: template is missing fixed page ${id}`)
    const bytes = await readFile(path.join(templateRoot, asset))
    await writeFileAtomic(output, bytes, { mode: 0o644 })
    return
  }
  if (kind === 'tiled') {
    const layout = template.detail?.tiledPages?.[id]
    await renderTiledDisplay(
      classification.colors.map(color => color.representative),
      output,
      width,
      height,
      template.pages['10'].title,
      tiledForegrounds,
      layout === undefined ? undefined : { ...layout, artwork: await readFile(path.join(templateRoot, layout.artwork)),
        outputFormat: template.detail?.outputFormat ?? 'jpeg' },
    )
    return
  }
  if (kind === 'care-tiled') {
    const design = template.detail
    if (design === undefined) throw /* plain-error: renderCompositedSlot throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: care-tiled requires a detail design')
    if (design.careAsset === undefined || design.careHeight === undefined) {
      throw /* plain-error: renderCompositedSlot throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: care-tiled requires a care asset and height')
    }
    const tiled = `${output}.tiled.jpg`
    await renderTiledDisplay(
      classification.colors.map(color => color.representative), tiled, width, height - design.careHeight,
      template.pages['10'].title, tiledForegrounds,
    )
    const care = await sharp(path.join(templateRoot, design.careAsset)).resize(width, design.careHeight).toBuffer()
    const composed = await sharp({ create: { width, height, channels: 3, background: '#ffffff' } })
      .composite([{ input: care, left: 0, top: 0 }, { input: tiled, left: 0, top: design.careHeight }])
      .jpeg({ quality: 95 }).toBuffer()
    await writeFileAtomic(output, composed, { mode: 0o644 })
    // output is already written; a locked scratch file (common over an SMB share right
    // after sharp reads it) must not fail a page that otherwise succeeded.
    await rm(tiled, { force: true }).catch(() => {})
    return
  }
  const firstColor = classification.colors[0]
  if (firstColor === undefined && detailShots.length === 0) throw /* plain-error: renderCompositedSlot throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: no colourway for detail page')
  const fallback = classification.details.length > 0 ? classification.details : firstColor?.members ?? []
  const crops = detailShots.length > 0
    ? detailShots.map(shot => shot.path)
    : orderedDetails ?? fallback.map(item => item.path)
  const { hero, grid } = detailPageSources(crops)
  await renderDetailPresentation(
    hero,
    grid,
    output,
    width,
    height,
    template.pages['11'].title,
    template.pages['11'].caption,
  )
}
