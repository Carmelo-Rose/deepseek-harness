/**
 * Private, versioned drafts for fixed-master detail templates.
 * Draft files stay outside the picker directory until every page is reviewed.
 * @module @deepseek-ai/dsh-product-pipeline/template-authoring
 */

import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { copyFile, cp, mkdir, readFile, readdir, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { z } from 'zod'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { buildModelPrompt, computeTemplateManifest, listProductTemplates, loadProductTemplate, PRODUCT_DETAIL_MODEL,
  validateTemplateBundle } from './template.ts'
import { nearestAspectRatio } from './images.ts'

const textSchema = z.object({ zh: z.string().trim().min(1), en: z.string().trim().min(1) }).strict()
const taxonSchema = z.object({
  id: z.string().regex(/^[a-z\d][a-z\d-]*$/u),
  zh: z.string().trim().min(1), en: z.string().trim().min(1),
  order: z.number().int().nonnegative(),
}).strict()
const rectSchema = z.object({
  left: z.number().int().nonnegative(), top: z.number().int().nonnegative(),
  width: z.number().int().positive(), height: z.number().int().positive(),
}).strict()
const reviewerChecksSchema = z.object({ pose: z.boolean(), edges: z.boolean(),
  text: z.boolean(), logo: z.boolean(), claims: z.boolean() }).strict()
const submitChecksSchema = z.object({ pageCount: z.literal(true), order: z.literal(true),
  dimensions: z.literal(true), textAndLogo: z.literal(true), replacementRegions: z.literal(true) }).strict()
const pageSchema = z.object({
  slot: z.string().regex(/^\d{2}$/u),
  framing: z.string().trim().min(1),
  lockedRects: z.array(rectSchema).max(100),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  sourceReady: z.boolean(),
  maskReady: z.boolean(),
  previewReady: z.boolean(),
  previewPromptSha256: z.string().regex(/^[a-f\d]{64}$/u).optional(),
  reviewAssetSha256: z.string().regex(/^[a-f\d]{64}$/u).optional(),
  review: z.enum(['pending', 'passed', 'failed']),
  reviewNote: z.string(),
  reviewerChecks: z.object({ pose: z.boolean(), edges: z.boolean(), text: z.boolean(), logo: z.boolean(), claims: z.boolean() }).optional(),
}).strict()
const draftSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.uuid(), workflowId: z.string().regex(/^managed-[a-z\d-]+$/u),
  replacesWorkflowId: z.string().regex(/^[a-z\d][a-z\d-]*$/u).optional(),
  revision: z.number().int().nonnegative(),
  status: z.enum(['editing', 'generating', 'review', 'published', 'interrupted']),
  name: textSchema, description: textSchema,
  brand: taxonSchema, category: taxonSchema,
  photography: z.string().trim().min(1),
  pages: z.array(pageSchema).min(1).max(99),
  sampleReady: z.boolean(), workbookReady: z.boolean(),
  workbookHints: z.array(z.string()),
  confirmedAt: z.number().optional(),
  paidSubmissions: z.number().int().nonnegative(),
  paidLimit: z.number().int().positive(),
  createdAt: z.number(), updatedAt: z.number(),
}).strict()

/** A rectangle kept pixel-identical to the submitted page. */
export type TemplateLockedRect = z.infer<typeof rectSchema>
/** One fixed-detail page and its review state. */
export type TemplateDraftPage = z.infer<typeof pageSchema>
/** Durable draft returned to business and internal reviewers. */
export type TemplateDraft = z.infer<typeof draftSchema>
/** Explicit inspection fields required before accepting one sample. */
export type TemplateReviewerChecks = NonNullable<TemplateDraftPage['reviewerChecks']>

/** Fields the business confirms before the first original is uploaded. */
export interface CreateTemplateDraft {
  readonly name: { readonly zh: string; readonly en: string }
  readonly description: { readonly zh: string; readonly en: string }
  readonly brand: { readonly id: string; readonly zh: string; readonly en: string; readonly order: number }
  readonly category: { readonly id: string; readonly zh: string; readonly en: string; readonly order: number }
  readonly photography: string
  readonly pageCount: number
  readonly replacesWorkflowId?: string
}

/** Edit the full, ordered page specification; uploaded pixels remain separate. */
export interface UpdateTemplateDraft {
  readonly id: string
  readonly expectedRevision: number
  readonly name: CreateTemplateDraft['name']
  readonly description: CreateTemplateDraft['description']
  readonly brand: CreateTemplateDraft['brand']
  readonly category: CreateTemplateDraft['category']
  readonly photography: string
  readonly pages: readonly {
    readonly slot: string
    readonly framing: string
    readonly lockedRects: readonly TemplateLockedRect[]
  }[]
}

/** Business checklist before internal mask correction and paid previews. */
export interface SubmitTemplateDraft {
  readonly id: string
  readonly expectedRevision: number
  readonly confirmed: {
    readonly pageCount: boolean
    readonly order: boolean
    readonly dimensions: boolean
    readonly textAndLogo: boolean
    readonly replacementRegions: boolean
  }
}

/** Configured filesystem roots and paid-preview ceiling. */
export interface TemplateAuthoringConfig {
  readonly draftsRoot: string
  readonly publishedRoot: string
  readonly maxPaidSubmissions: number
  readonly reviewerTokenEnv: string
}

/** Prepared paid request; reserving it increments the durable usage counter. */
export interface TemplatePreviewRequest {
  readonly prompt: string
  readonly aspectRatio: ReturnType<typeof nearestAspectRatio>
  readonly referenceImages: readonly string[]
  readonly width: number
  readonly height: number
}

/** Supported workbook fields are suggestions until the structured form is submitted. */
export interface TemplateWorkbookPrefill {
  readonly hints: readonly string[]
  readonly fields: Readonly<Record<string, string>>
}

/** Extract labeled cells without making the workbook authoritative.
 * @param bytes - uploaded XLSX bytes.
 * @returns labeled suggestions and readable rows.
 */
export async function readTemplateWorkbook(bytes: Uint8Array): Promise<TemplateWorkbookPrefill> {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new TemplateAuthoringError('product-pipeline: workbook must be XLSX')
  const { default: ExcelJS } = await import('exceljs')
  const workbook = new ExcelJS.Workbook()
  const workbookBytes = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(workbookBytes).set(bytes)
  try { await workbook.xlsx.load(workbookBytes) }
  catch { throw new TemplateAuthoringError('product-pipeline: workbook is not a readable XLSX file') }
  const hints: string[] = []
  const fields: Record<string, string> = {}
  workbook.eachSheet((sheet) => {
    sheet.eachRow((row) => {
      const cells = row.values
      if (!Array.isArray(cells)) return
      const values = cells.slice(1).map(value => typeof value === 'string' || typeof value === 'number'
        ? String(value).trim() : '').filter(Boolean)
      if (values.length === 0) return
      hints.push(values.join(' | ').slice(0, 300))
      if (values.length >= 2 && values[0] !== undefined && values[1] !== undefined) fields[values[0]] = values[1]
    })
  })
  return { hints: hints.slice(0, 100), fields }
}

/** Business error that can be shown without exposing Host paths. */
export class TemplateAuthoringError extends Error {
  constructor(message: string, readonly status: 400 | 413 = 400) {
    super(message)
    this.name = 'TemplateAuthoringError'
  }
}

const draftId = (value: string): string => z.uuid().parse(value)
const slotId = (value: string): string => z.string().regex(/^\d{2}$/u).parse(value)

function requirePage(draft: TemplateDraft, slot: string): TemplateDraftPage {
  const page = draft.pages.find(item => item.slot === slotId(slot))
  if (page === undefined) throw new TemplateAuthoringError('product-pipeline: page does not belong to this draft')
  return page
}

function assertEditing(draft: TemplateDraft): void {
  if (draft.status !== 'editing' && draft.status !== 'review') {
    throw new TemplateAuthoringError('product-pipeline: template draft is not editable')
  }
}

function orderedPages(pages: UpdateTemplateDraft['pages']): void {
  if (pages.length < 1 || pages.length > 99 || pages.some((page, index) =>
    page.slot !== String(index + 1).padStart(2, '0'))) {
    throw new TemplateAuthoringError('product-pipeline: pages must be numbered consecutively from 01')
  }
}

/** Persistent draft store. Its published folders are immutable. */
export class TemplateAuthoringStore {
  private readonly tails = new Map<string, Promise<void>>()
  private readonly generating = new Set<string>()
  private activeTail: Promise<void> = Promise.resolve()

  constructor(readonly config: TemplateAuthoringConfig) {}

  /** Create an editable draft with a unique future workflow id.
   * @param input - initial catalog fields, page count, and optional predecessor.
   * @returns the private draft.
   */
  async create(input: CreateTemplateDraft): Promise<TemplateDraft> {
    const pageCount = z.number().int().min(1).max(99).parse(input.pageCount)
    if (input.replacesWorkflowId !== undefined) {
      if (!/^[a-z\d][a-z\d-]*$/u.test(input.replacesWorkflowId)) {
        throw new TemplateAuthoringError('product-pipeline: invalid predecessor template id')
      }
      const predecessorRoot = path.join(this.config.publishedRoot, input.replacesWorkflowId)
      await validateTemplateBundle(predecessorRoot, input.replacesWorkflowId, { allowHistoricalAcceptance: true })
      const predecessor = await loadProductTemplate(predecessorRoot)
      if (predecessor.detail?.taxonomy.brand.id !== input.brand.id
        || predecessor.detail.taxonomy.category.id !== input.category.id) {
        throw new TemplateAuthoringError('product-pipeline: successor must use the same brand and category shelf')
      }
    }
    const now = Date.now()
    const id = randomUUID()
    const draft = draftSchema.parse({
      schemaVersion: 1, id, workflowId: `managed-${id}`, revision: 0, status: 'editing',
      ...(input.replacesWorkflowId === undefined ? {} : { replacesWorkflowId: input.replacesWorkflowId }),
      name: textSchema.parse(input.name), description: textSchema.parse(input.description),
      brand: taxonSchema.parse(input.brand), category: taxonSchema.parse(input.category),
      photography: z.string().trim().min(1).parse(input.photography),
      pages: Array.from({ length: pageCount }, (_, index) => ({
        slot: String(index + 1).padStart(2, '0'), framing: '保持原页构图与商品姿态',
        lockedRects: [], sourceReady: false, maskReady: false, previewReady: false,
        review: 'pending', reviewNote: '',
      })),
      sampleReady: false, workbookReady: false, workbookHints: [],
      paidSubmissions: 0, paidLimit: this.config.maxPaidSubmissions,
      createdAt: now, updatedAt: now,
    })
    await this.checkShelfTaxonomy(draft)
    const folder = this.draftFolder(id)
    await mkdir(this.config.draftsRoot, { recursive: true, mode: 0o700 })
    const stage = path.join(this.config.draftsRoot, `.${id}-${randomUUID()}`)
    await mkdir(stage, { mode: 0o700 })
    try {
      await writeFileAtomic(path.join(stage, 'draft.json'), JSON.stringify(draft), { mode: 0o600 })
      await rename(stage, folder)
    } catch (error: unknown) {
      await rm(stage, { recursive: true, force: true })
      throw error
    }
    return draft
  }

  /** Read one draft; interrupted paid work is reported without resubmitting it.
   * @param id - draft UUID.
   * @returns its durable state.
   */
  async get(id: string): Promise<TemplateDraft> {
    const raw = await readFile(path.join(this.draftFolder(id), 'draft.json'), 'utf8')
    const draft = draftSchema.parse(JSON.parse(raw))
    if (draft.id !== id) throw new TemplateAuthoringError('product-pipeline: draft identity mismatch')
    const effective = draft.paidLimit === this.config.maxPaidSubmissions ? draft
      : { ...draft, paidLimit: this.config.maxPaidSubmissions }
    return effective.status === 'generating' && !this.generating.has(id)
      ? { ...effective, status: 'interrupted' } : effective
  }

  /** List durable drafts newest first. Invalid or unrelated files are never treated as drafts.
   * @returns validated drafts.
   */
  async list(): Promise<TemplateDraft[]> {
    await mkdir(this.config.draftsRoot, { recursive: true, mode: 0o700 })
    const entries = await readdir(this.config.draftsRoot, { withFileTypes: true })
    const drafts = await Promise.all(entries.filter(entry => entry.isDirectory() && z.uuid().safeParse(entry.name).success)
      .map(entry => this.get(entry.name)))
    return drafts.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  /** Save the business-confirmed page order, wording, and locked regions.
   * @param input - full form values and expected revision.
   * @returns the changed draft with stale reviews cleared.
   */
  async update(input: UpdateTemplateDraft): Promise<TemplateDraft> {
    return await this.lock(input.id, async () => {
      const previous = await this.get(input.id)
      assertEditing(previous)
      if (previous.revision !== input.expectedRevision) throw new TemplateAuthoringError('product-pipeline: draft changed; reload before saving')
      orderedPages(input.pages)
      if (input.pages.length !== previous.pages.length) {
        throw new TemplateAuthoringError('product-pipeline: page count cannot change after draft creation')
      }
      const pages = input.pages.map((page, index) => {
        const current = previous.pages[index]
        if (current === undefined) throw new TemplateAuthoringError('product-pipeline: page order changed')
        const framing = z.string().trim().min(1).parse(page.framing)
        const lockedRects = z.array(rectSchema).max(100).parse(page.lockedRects)
        for (const rect of lockedRects) {
          if (current.width !== undefined && current.height !== undefined
            && (rect.left + rect.width > current.width || rect.top + rect.height > current.height)) {
            throw new TemplateAuthoringError('product-pipeline: locked region exceeds its page')
          }
        }
        const changed = framing !== current.framing || JSON.stringify(lockedRects) !== JSON.stringify(current.lockedRects)
        return { ...current, framing, lockedRects,
          ...(changed ? { maskReady: false, previewReady: false, previewPromptSha256: undefined,
            reviewAssetSha256: undefined,
            review: 'pending' as const, reviewNote: '', reviewerChecks: undefined } : {}),
        }
      })
      const metadataChanged = JSON.stringify([input.name, input.description, input.brand, input.category, input.photography])
        !== JSON.stringify([previous.name, previous.description, previous.brand, previous.category, previous.photography])
      const draft = draftSchema.parse({ ...previous,
        name: textSchema.parse(input.name), description: textSchema.parse(input.description),
        brand: taxonSchema.parse(input.brand), category: taxonSchema.parse(input.category),
        photography: z.string().trim().min(1).parse(input.photography),
        pages: metadataChanged ? pages.map(page => ({ ...page, previewReady: false, previewPromptSha256: undefined,
          reviewAssetSha256: undefined,
          review: 'pending' as const, reviewNote: '', reviewerChecks: undefined })) : pages,
        confirmedAt: undefined, status: 'editing', revision: previous.revision + 1, updatedAt: Date.now(),
      })
      await this.write(draft)
      return draft
    })
  }

  /** Save an uploaded original, sample product photograph, or workbook.
   * @param id - draft UUID.
   * @param kind - uploaded asset role.
   * @param bytes - asset bytes.
   * @param slot - page ID for an original.
   * @returns the draft with dependent previews invalidated.
   */
  async saveAsset(id: string, kind: 'source' | 'sample' | 'workbook', bytes: Uint8Array, slot?: string): Promise<TemplateDraft> {
    return await this.lock(id, async () => {
      const previous = await this.get(id)
      assertEditing(previous)
      if (bytes.byteLength === 0) throw new TemplateAuthoringError('product-pipeline: uploaded file is empty')
      const folder = this.draftFolder(id)
      let file: string
      let width: number | undefined
      let height: number | undefined
      let workbookHints: readonly string[] | undefined
      if (kind === 'workbook') {
        workbookHints = (await readTemplateWorkbook(bytes)).hints
        file = 'source.xlsx'
      } else {
        const normalized = await sharp(bytes).rotate().flatten({ background: '#ffffff' }).png().toBuffer().catch(() => {
          throw new TemplateAuthoringError('product-pipeline: image is not a readable JPG or PNG')
        })
        const meta = await sharp(normalized).metadata()
        width = meta.width
        height = meta.height
        bytes = normalized
        file = kind === 'sample' ? 'sample.png' : `source-${slotId(slot ?? '')}.png`
        if (kind === 'source') requirePage(previous, slot ?? '')
      }
      const pages = kind === 'workbook' ? previous.pages : previous.pages.map(page => kind === 'source' && page.slot !== slot
        ? page : { ...page, ...(kind === 'source' ? { width, height, sourceReady: true, maskReady: false } : {}),
          previewReady: false, previewPromptSha256: undefined, reviewAssetSha256: undefined,
          review: 'pending' as const, reviewNote: '', reviewerChecks: undefined })
      if (kind !== 'workbook') {
        const pendingPages = pages.map(page => kind === 'source' && page.slot === slot
          ? { ...page, sourceReady: false } : page)
        await this.write(draftSchema.parse({ ...previous, pages: pendingPages,
          sampleReady: kind === 'sample' ? false : previous.sampleReady,
          confirmedAt: undefined, status: 'editing', revision: previous.revision + 1, updatedAt: Date.now() }))
      }
      await writeFileAtomic(path.join(folder, file), bytes, { mode: 0o600 })
      const draft = draftSchema.parse({ ...previous, pages,
        sampleReady: kind === 'sample' ? true : previous.sampleReady,
        workbookReady: kind === 'workbook' ? true : previous.workbookReady,
        workbookHints: workbookHints ?? previous.workbookHints,
        confirmedAt: kind === 'workbook' ? previous.confirmedAt : undefined,
        status: kind === 'workbook' ? previous.status : 'editing',
        revision: previous.revision + (kind === 'workbook' ? 1 : 2), updatedAt: Date.now(),
      })
      await this.write(draft)
      return draft
    })
  }

  /** Record explicit business verification of the structured page list.
   * @param input - page checks and expected revision.
   * @returns the confirmed draft.
   */
  async submit(input: SubmitTemplateDraft): Promise<TemplateDraft> {
    return await this.lock(input.id, async () => {
      const previous = await this.get(input.id)
      assertEditing(previous)
      if (previous.revision !== input.expectedRevision) throw new TemplateAuthoringError('product-pipeline: draft changed; reload before submitting')
      submitChecksSchema.parse(input.confirmed)
      if (!previous.sampleReady || previous.pages.some(page =>
        !page.sourceReady || page.width === undefined || page.height === undefined)) {
        throw new TemplateAuthoringError('product-pipeline: every original page and sample product is required')
      }
      const draft = draftSchema.parse({ ...previous, confirmedAt: Date.now(),
        revision: previous.revision + 1, updatedAt: Date.now() })
      await this.write(draft)
      return draft
    })
  }

  /** Save a reviewed mask, then rebuild the neutral master and fixed overlay.
   * @param id - draft UUID.
   * @param slot - page ID.
   * @param bytes - lossless replacement mask.
   * @param reviewerToken - internal reviewer credential.
   * @returns the draft with this page's preview invalidated.
   */
  async saveMask(id: string, slot: string, bytes: Uint8Array, reviewerToken: string): Promise<TemplateDraft> {
    this.requireReviewer(reviewerToken)
    return await this.lock(id, async () => {
      const previous = await this.get(id)
      assertEditing(previous)
      const page = requirePage(previous, slot)
      if (previous.confirmedAt === undefined) throw new TemplateAuthoringError('product-pipeline: business must submit the page checklist first')
      if (!page.sourceReady || page.width === undefined || page.height === undefined) {
        throw new TemplateAuthoringError('product-pipeline: upload this page before editing its mask')
      }
      const folder = this.draftFolder(id)
      const source = await sharp(path.join(folder, `source-${slot}.png`)).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
      const maskMeta = await sharp(bytes).metadata().catch(() => {
        throw new TemplateAuthoringError('product-pipeline: mask is not a readable image')
      })
      if (maskMeta.width !== page.width || maskMeta.height !== page.height) {
        throw new TemplateAuthoringError(`product-pipeline: mask size differs from page ${slot}`)
      }
      const mask = await sharp(bytes).flatten({ background: '#000000' }).greyscale().raw().toBuffer()
      const rgba = Buffer.alloc(source.data.length)
      const neutral = await sharp(source.data, { raw: { width: page.width, height: page.height, channels: 4 } })
        .blur(Math.max(8, Math.round(Math.min(page.width, page.height) / 40))).raw().toBuffer()
      const lockedPixels = Buffer.alloc(page.width * page.height)
      for (const rect of page.lockedRects) {
        if (rect.left + rect.width > page.width || rect.top + rect.height > page.height) {
          throw new TemplateAuthoringError(`product-pipeline: fixed region exceeds page ${slot}`)
        }
        for (let y = rect.top; y < rect.top + rect.height; y += 1) {
          lockedPixels.fill(1, y * page.width + rect.left, y * page.width + rect.left + rect.width)
        }
      }
      let replacementPixels = 0
      for (let y = 0; y < page.height; y += 1) {
        for (let x = 0; x < page.width; x += 1) {
          const pixel: number = y * page.width + x
          const offset = pixel * 4
          const replace = lockedPixels[pixel] !== 1 && (mask[pixel] ?? 0) >= 128
          mask[pixel] = replace ? 255 : 0
          if (replace) replacementPixels += 1
          source.data.copy(rgba, offset, offset, offset + 3)
          rgba[offset + 3] = replace ? 0 : 255
          if (!replace) source.data.copy(neutral, offset, offset, offset + 4)
        }
      }
      if (replacementPixels < page.width * page.height * 0.005) {
        throw new TemplateAuthoringError('product-pipeline: replacement region is empty or too small')
      }
      const pending = draftSchema.parse({ ...previous, pages: previous.pages.map(item => item.slot === slot
        ? { ...item, maskReady: false, previewReady: false, previewPromptSha256: undefined,
          reviewAssetSha256: undefined,
          review: 'pending', reviewerChecks: undefined, reviewNote: '' } : item),
      status: 'editing', revision: previous.revision + 1, updatedAt: Date.now() })
      await this.write(pending)
      await Promise.all([
        writeFileAtomic(path.join(folder, `mask-${slot}.png`),
          await sharp(mask, { raw: { width: page.width, height: page.height, channels: 1 } }).png().toBuffer(), { mode: 0o600 }),
        writeFileAtomic(path.join(folder, `overlay-${slot}.png`),
          await sharp(rgba, { raw: { width: page.width, height: page.height, channels: 4 } }).png().toBuffer(), { mode: 0o600 }),
        writeFileAtomic(path.join(folder, `master-${slot}.jpg`),
          await sharp(neutral, { raw: { width: page.width, height: page.height, channels: 4 } })
            .flatten({ background: '#ffffff' }).greyscale().jpeg({ quality: 90 }).toBuffer(), { mode: 0o600 }),
      ])
      const pages = previous.pages.map(item => item.slot === slot
        ? { ...item, maskReady: true, previewReady: false, previewPromptSha256: undefined,
          reviewAssetSha256: undefined,
          review: 'pending' as const, reviewNote: '', reviewerChecks: undefined } : item)
      const draft = draftSchema.parse({ ...previous, pages, status: 'editing',
        revision: previous.revision + 2, updatedAt: Date.now() })
      await this.write(draft)
      return draft
    })
  }

  /** Mark one real preview passed or failed; a failure blocks publication.
   * @param id - draft UUID.
   * @param slot - page ID.
   * @param passed - visual acceptance decision.
   * @param note - review rationale or correction.
   * @param checks - pose, edge, text, logo, and claim checks.
   * @param reviewerToken - internal reviewer credential.
   * @returns the reviewed draft.
   */
  async review(
    id: string, slot: string, passed: boolean, note: string,
    checks: TemplateReviewerChecks, reviewerToken: string,
  ): Promise<TemplateDraft> {
    this.requireReviewer(reviewerToken)
    return await this.lock(id, async () => {
      const previous = await this.get(id)
      if (previous.status !== 'review') throw new TemplateAuthoringError('product-pipeline: preview is not ready for review')
      const page = requirePage(previous, slot)
      if (!page.previewReady) throw new TemplateAuthoringError('product-pipeline: page has no real preview')
      if (page.reviewAssetSha256 === undefined) throw new TemplateAuthoringError('product-pipeline: page assets were not verified')
      const parsedChecks = reviewerChecksSchema.parse(checks)
      if (passed && Object.values(parsedChecks).some(value => !value)) {
        throw new TemplateAuthoringError('product-pipeline: every visual check must pass')
      }
      const pages = previous.pages.map(item => item.slot === slot ? {
        ...item, review: passed ? 'passed' as const : 'failed' as const,
        reviewNote: z.string().max(1000).parse(note),
        reviewerChecks: parsedChecks,
      } : item)
      const draft = draftSchema.parse({ ...previous, pages, revision: previous.revision + 1, updatedAt: Date.now() })
      await this.write(draft)
      return draft
    })
  }

  /** Validate and atomically expose one immutable, fully reviewed bundle.
   * @param id - draft UUID.
   * @param reviewerToken - internal reviewer credential.
   * @returns the published draft; failure keeps it in review.
   */
  async publish(id: string, reviewerToken: string): Promise<TemplateDraft> {
    this.requireReviewer(reviewerToken)
    return await this.lock(id, async () => {
      const previous = await this.get(id)
      if (previous.status !== 'review' || previous.confirmedAt === undefined
        || previous.pages.some(page => page.review !== 'passed' || !page.previewReady)) {
        throw new TemplateAuthoringError('product-pipeline: every page needs a passed review before publication')
      }
      const folder = this.draftFolder(id)
      const source = path.join(folder, 'bundle')
      await this.buildBundle(previous)
      await validateTemplateBundle(source, previous.workflowId)
      await this.checkShelfTaxonomy(previous)
      const template = await loadProductTemplate(source)
      for (const page of previous.pages) {
        if (page.width === undefined || page.height === undefined) {
          throw new TemplateAuthoringError(`product-pipeline: page ${page.slot} has no dimensions`)
        }
        const prompt = buildModelPrompt(template, page.slot, 0, page.width, page.height)
        if (page.previewPromptSha256 !== createHash('sha256').update(prompt).digest('hex')) {
          throw new TemplateAuthoringError(`product-pipeline: page ${page.slot} needs a new sample after prompt changes`)
        }
        if (page.reviewAssetSha256 === undefined
          || page.reviewAssetSha256 !== await this.reviewDigest(id, page.slot)) {
          throw new TemplateAuthoringError(`product-pipeline: reviewed assets changed on page ${page.slot}`)
        }
      }
      await mkdir(this.config.publishedRoot, { recursive: true })
      const target = path.join(this.config.publishedRoot, previous.workflowId)
      try {
        await stat(target)
        throw new TemplateAuthoringError('product-pipeline: published template id already exists')
      } catch (error: unknown) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
      }
      const stage = path.join(this.config.publishedRoot, `.${previous.workflowId}-${randomUUID()}`)
      const draft = draftSchema.parse({ ...previous, status: 'published',
        revision: previous.revision + 1, updatedAt: Date.now() })
      let installed = false
      try {
        await cp(source, stage, { recursive: true, errorOnExist: true })
        await validateTemplateBundle(stage, previous.workflowId)
        await rename(stage, target)
        installed = true
        await this.write(draft)
        await this.activate(previous.workflowId)
      } catch (error: unknown) {
        await rm(stage, { recursive: true, force: true })
        if (installed) {
          const index = path.join(this.config.publishedRoot, '.managed-active.json')
          let active = false
          try {
            const entries: unknown = JSON.parse(await readFile(index, 'utf8'))
            active = z.array(z.string()).parse(entries).includes(previous.workflowId)
          } catch (readError: unknown) {
            if (!(readError instanceof Error && 'code' in readError
              && (readError.code === 'ENOENT' || readError.code === 'EISDIR'))) {
              throw new TemplateAuthoringError('product-pipeline: publication state is unknown; inspect the active index')
            }
          }
          if (active) return draft
          try { await rm(target, { recursive: true, force: true }) }
          catch { throw new TemplateAuthoringError('product-pipeline: publication rollback is incomplete; inspect the bundle') }
        }
        try { await this.write(previous) }
        catch { throw new TemplateAuthoringError('product-pipeline: publication rollback is incomplete; inspect the draft') }
        throw error
      }
      return draft
    })
  }

  /** Assemble a draft-only bundle and reserve a real model call for one page.
   * @param id - draft UUID.
   * @param slot - page ID.
   * @returns prompt, references, and dimensions for one paid request.
   */
  async preparePreview(id: string, slot: string): Promise<TemplatePreviewRequest> {
    return await this.lock(id, async () => {
      const previous = await this.get(id)
      assertEditing(previous)
      if (previous.confirmedAt === undefined) throw new TemplateAuthoringError('product-pipeline: business must submit the page checklist first')
      if (!previous.sampleReady || previous.pages.some(page => !page.sourceReady || !page.maskReady)) {
        throw new TemplateAuthoringError('product-pipeline: upload every original, sample, and mask before preview')
      }
      if (previous.paidSubmissions >= previous.paidLimit) {
        throw new TemplateAuthoringError('product-pipeline: template preview paid-call limit reached')
      }
      const page = requirePage(previous, slot)
      if (page.width === undefined || page.height === undefined) throw new TemplateAuthoringError('product-pipeline: page size missing')
      await this.buildBundle(previous)
      const root = path.join(this.draftFolder(id), 'bundle')
      const template = await loadProductTemplate(root)
      const prompt = buildModelPrompt(template, slot, 0, page.width, page.height)
      const master = await sharp(await readFile(path.join(root, `master-${slot}.jpg`))).jpeg({ quality: 90 }).toBuffer()
      const sample = await sharp(await readFile(path.join(this.draftFolder(id), 'sample.png'))).jpeg({ quality: 90 }).toBuffer()
      const photo = (bytes: Buffer): string => `data:image/jpeg;base64,${bytes.toString('base64')}`
      const pages = previous.pages.map(item => item.slot === slot ? { ...item,
        previewPromptSha256: createHash('sha256').update(prompt).digest('hex'), previewReady: false,
        reviewAssetSha256: undefined,
        review: 'pending' as const, reviewerChecks: undefined, reviewNote: '' } : item)
      const updated = draftSchema.parse({ ...previous, pages, status: 'generating',
        paidSubmissions: previous.paidSubmissions + 1, revision: previous.revision + 1, updatedAt: Date.now() })
      await this.write(updated)
      this.generating.add(id)
      return { prompt,
        aspectRatio: nearestAspectRatio(page.width, page.height), referenceImages: [photo(master), photo(sample)],
        width: page.width, height: page.height }
    })
  }

  /** Composite the fixed original pixels over one real model result.
   * @param id - draft UUID.
   * @param slot - page ID.
   * @param generated - model bytes, or null after an unknown or failed result.
   * @returns reviewable draft or interrupted draft.
   */
  async completePreview(id: string, slot: string, generated: Uint8Array | null): Promise<TemplateDraft> {
    return await this.lock(id, async () => {
      const previous = await this.get(id)
      if (previous.status !== 'generating') throw new TemplateAuthoringError('product-pipeline: no preview request is active')
      const page = requirePage(previous, slot)
      if (generated !== null && page.width !== undefined && page.height !== undefined) {
        const root = this.draftFolder(id)
        const composed = await sharp(generated).resize(page.width, page.height, { fit: 'cover' })
          .composite([{ input: await readFile(path.join(root, `overlay-${slot}.png`)) }]).png().toBuffer()
        await writeFileAtomic(path.join(root, `preview-${slot}.png`), composed, { mode: 0o600 })
        const original = await sharp(path.join(root, `source-${slot}.png`)).ensureAlpha().raw().toBuffer()
        const result = await sharp(composed).ensureAlpha().raw().toBuffer()
        const mask = await sharp(path.join(root, `mask-${slot}.png`)).greyscale().raw().toBuffer()
        for (let pixel = 0; pixel < mask.length; pixel += 1) {
          if (mask[pixel] !== 0) continue
          const offset = pixel * 4
          for (let channel = 0; channel < 4; channel += 1) {
            if (original[offset + channel] !== result[offset + channel]) {
              throw new TemplateAuthoringError(`product-pipeline: fixed pixels changed on page ${slot}`)
            }
          }
        }
      }
      const reviewAssetSha256 = generated === null ? undefined : await this.reviewDigest(id, slot)
      const pages = previous.pages.map(item => item.slot === slot ? { ...item,
        previewReady: generated !== null,
        reviewAssetSha256,
        review: 'pending' as const, reviewNote: '', reviewerChecks: undefined } : item)
      const draft = draftSchema.parse({ ...previous, pages, status: generated === null ? 'interrupted' : 'review',
        revision: previous.revision + 1, updatedAt: Date.now() })
      await this.write(draft)
      this.generating.delete(id)
      return draft
    })
  }

  /** Reopen an interrupted preview without charging another model call.
   * @param id - draft UUID.
   * @returns editable draft; the prior paid reservation remains counted.
   */
  async resumeEditing(id: string): Promise<TemplateDraft> {
    return await this.lock(id, async () => {
      const previous = await this.get(id)
      if (previous.status !== 'interrupted') throw new TemplateAuthoringError('product-pipeline: draft is not interrupted')
      const draft = draftSchema.parse({ ...previous, status: 'editing', revision: previous.revision + 1, updatedAt: Date.now() })
      await this.write(draft)
      return draft
    })
  }

  /** Restore an earlier immutable managed version to the visible shelf.
   * @param workflowId - retained published bundle ID.
   * @param reviewerToken - internal reviewer credential.
   */
  async rollback(workflowId: string, reviewerToken: string): Promise<void> {
    this.requireReviewer(reviewerToken)
    if (!/^managed-[a-f\d-]+$/u.test(workflowId)) throw new TemplateAuthoringError('product-pipeline: invalid managed template id')
    const root = path.join(this.config.publishedRoot, workflowId)
    await validateTemplateBundle(root, workflowId)
    await this.activate(workflowId)
  }

  /** Read a draft-owned file for an authenticated preview route.
   * @param id - draft UUID.
   * @param name - allowed draft asset filename.
   * @returns file bytes.
   */
  async asset(id: string, name: string): Promise<Buffer> {
    const allowed = /^(source|mask|overlay|master|preview)-\d{2}\.(png|jpg)$|^sample\.png$|^source\.xlsx$/u
    if (!allowed.test(name)) throw new TemplateAuthoringError('product-pipeline: invalid draft asset')
    await this.get(id)
    return await readFile(path.join(this.draftFolder(id), name))
  }

  /** Exact path of one private draft.
   * @param id - draft UUID.
   * @returns path inside the configured private root.
   */
  draftFolder(id: string): string {
    return path.join(this.config.draftsRoot, draftId(id))
  }

  private async write(draft: TemplateDraft): Promise<void> {
    await writeFileAtomic(path.join(this.draftFolder(draft.id), 'draft.json'), JSON.stringify(draft), { mode: 0o600 })
  }

  private async buildBundle(draft: TemplateDraft): Promise<void> {
    const root = path.join(this.draftFolder(draft.id), 'bundle')
    await rm(root, { recursive: true, force: true })
    await mkdir(root)
    for (const page of draft.pages) {
      await copyFile(path.join(this.draftFolder(draft.id), `source-${page.slot}.png`), path.join(root, `source-${page.slot}.png`))
      await copyFile(path.join(this.draftFolder(draft.id), `mask-${page.slot}.png`), path.join(root, `mask-${page.slot}.png`))
      await copyFile(path.join(this.draftFolder(draft.id), `master-${page.slot}.jpg`), path.join(root, `master-${page.slot}.jpg`))
      await copyFile(path.join(this.draftFolder(draft.id), `overlay-${page.slot}.png`), path.join(root, `overlay-${page.slot}.png`))
    }
    await sharp(path.join(this.draftFolder(draft.id), 'source-01.png')).jpeg({ quality: 85 })
      .toFile(path.join(root, 'preview.jpg'))
    const template = {
      version: draft.workflowId, supportedRanges: ['images'], category: draft.category.id,
      approvedModel: PRODUCT_DETAIL_MODEL,
      ...(draft.replacesWorkflowId === undefined ? {} : { replaces: draft.replacesWorkflowId }),
      categoryLabel: draft.category.zh, promptProductFacts: true,
      productLock: '只把参考图一的商品区域替换为参考图二的当前商品外观；参考图一的围法、轮廓、人物、背景、文字和 logo 保持原样。',
      framingRule: '固定母版局部修图。仅修改商品区域，保留姿态、边缘和光影。',
      negative: '不要改变构图、文字、logo、商品以外的像素；不要编造商品宣传内容。',
      looks: [{ id: 'A', text: draft.photography }],
      modelSlots: Object.fromEntries(draft.pages.map(page => [page.slot, {
        framing: page.framing, master: { asset: `master-${page.slot}.jpg`, role: 'pose' },
        photo: { left: 0, top: 0, width: page.width, height: page.height,
          background: '#ffffff', fit: 'cover', overlay: `overlay-${page.slot}.png` },
      }])),
      pages: { '10': { title: { chinese: '商品细节', english: 'DETAILS' } },
        '11': { title: { chinese: '商品展示', english: 'PRODUCT' },
          caption: { headline: '商品展示', english: 'PRODUCT', sub: '商品详情' } } },
      fixedSlots: {},
      detail: { name: draft.name, description: draft.description, release: 'stable', listed: true,
        outputFormat: 'png',
        taxonomy: { brand: draft.brand, category: draft.category }, order: 0, preview: 'preview.jpg',
        slots: draft.pages.map(page => [page.slot, page.width, page.height, 'model']),
        photography: draft.photography, frame: { margin: 0, background: '#ffffff' } },
    }
    await writeFileAtomic(path.join(root, 'template.json'), JSON.stringify(template), { mode: 0o600 })
    const parsed = await loadProductTemplate(root)
    const approvedPromptHashes = Object.fromEntries(draft.pages.map((page) => {
      if (page.width === undefined || page.height === undefined) {
        throw new TemplateAuthoringError(`product-pipeline: page ${page.slot} has no dimensions`)
      }
      return [page.slot,
        createHash('sha256').update(buildModelPrompt(parsed, page.slot, 0, page.width, page.height)).digest('hex')]
    }))
    await writeFileAtomic(path.join(root, 'template.json'), JSON.stringify({ ...template, approvedPromptHashes }), { mode: 0o600 })
    await writeFileAtomic(path.join(root, 'manifest.json'), JSON.stringify(await computeTemplateManifest(root)), { mode: 0o600 })
    await validateTemplateBundle(root, draft.workflowId)
  }

  private async reviewDigest(id: string, slot: string): Promise<string> {
    const folder = this.draftFolder(id)
    const hash = createHash('sha256')
    for (const name of ['sample.png', `source-${slot}.png`, `mask-${slot}.png`,
      `overlay-${slot}.png`, `master-${slot}.jpg`, `preview-${slot}.png`]) {
      hash.update(name).update('\0').update(await readFile(path.join(folder, name)))
    }
    return hash.digest('hex')
  }

  private async activate(workflowId: string): Promise<void> {
    const previous = this.activeTail
    let release: (() => void) | undefined
    const current = new Promise<void>((resolve) => { release = resolve })
    this.activeTail = previous.then(() => current)
    await previous
    try {
      const file = path.join(this.config.publishedRoot, '.managed-active.json')
      let active: string[] = []
      try { active = z.array(z.string().regex(/^managed-[a-f\d-]+$/u)).parse(JSON.parse(await readFile(file, 'utf8'))) }
      catch (error: unknown) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
      }
      const kept: string[] = []
      for (const id of active) {
        if (id === workflowId || await this.inLineage(id, workflowId)
          || await this.inLineage(workflowId, id)) continue
        kept.push(id)
      }
      await writeFileAtomic(file, JSON.stringify([...kept, workflowId]), { mode: 0o600 })
    } finally {
      release?.()
    }
  }

  private async inLineage(descendant: string, ancestor: string): Promise<boolean> {
    const seen = new Set<string>()
    let current: string | undefined = descendant
    while (current !== undefined && !seen.has(current)) {
      if (current === ancestor) return true
      seen.add(current)
      current = (await loadProductTemplate(path.join(this.config.publishedRoot, current))).replaces
    }
    return false
  }

  private async checkShelfTaxonomy(draft: TemplateDraft): Promise<void> {
    let choices
    try { choices = await listProductTemplates(this.config.publishedRoot) }
    catch (error: unknown) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return
      throw error
    }
    for (const choice of choices) {
      if (choice.brand.id === draft.brand.id && (choice.brand.zh !== draft.brand.zh
        || choice.brand.en !== draft.brand.en || choice.brand.order !== draft.brand.order)) {
        throw new TemplateAuthoringError('product-pipeline: brand shelf labels or order disagree with published templates')
      }
      if (choice.category.id === draft.category.id && (choice.category.zh !== draft.category.zh
        || choice.category.en !== draft.category.en || choice.category.order !== draft.category.order)) {
        throw new TemplateAuthoringError('product-pipeline: category shelf labels or order disagree with published templates')
      }
    }
  }

  private requireReviewer(provided: string): void {
    const secret = process.env[this.config.reviewerTokenEnv]
    if (secret === undefined || secret === '' || provided === '') {
      throw new TemplateAuthoringError('product-pipeline: template reviewer authorization is unavailable')
    }
    const expected = createHash('sha256').update(secret).digest()
    const actual = createHash('sha256').update(provided).digest()
    if (!timingSafeEqual(expected, actual)) throw new TemplateAuthoringError('product-pipeline: reviewer authorization failed')
  }

  private async lock<T>(id: string, work: () => Promise<T>): Promise<T> {
    draftId(id)
    const previous = this.tails.get(id) ?? Promise.resolve()
    let release: (() => void) | undefined
    const tail = new Promise<void>((resolve) => { release = resolve })
    const chained = previous.then(() => tail)
    this.tails.set(id, chained)
    await previous
    try {
      return await work()
    } finally {
      release?.()
      if (this.tails.get(id) === chained) this.tails.delete(id)
    }
  }
}
