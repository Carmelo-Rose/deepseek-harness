/**
 * Category template bundle: prompts, fixed pages, and brand mark.
 * @module @deepseek-ai/dsh-product-pipeline/template
 */

import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import type { ProductTemplateChoice } from './types.ts'

const fileName = z.string().min(1).refine(value => !/[\\/]/u.test(value) && !value.includes('..'))
const titleText = z.object({ zh: z.string().min(1), en: z.string().min(1) })
const detailSchema = z.object({
  name: titleText,
  description: titleText,
  preview: fileName,
  slots: z.array(z.tuple([
    z.string().regex(/^\d{2}$/u), z.number().int().positive(), z.number().int().positive(),
    z.enum(['model', 'fixed', 'tiled', 'care-tiled', 'detail']),
  ])).min(1),
  photography: z.string().min(1),
  frame: z.object({ margin: z.number().int().nonnegative(), background: z.string().regex(/^#[\da-f]{6}$/iu) }),
  careAsset: fileName,
  careHeight: z.number().int().positive(),
})

/** Template-owned page order, geometry, and presentation. */
export type ProductDetailDesign = z.infer<typeof detailSchema>

/** A detail page's id, pixel size, and renderer. */
export type ProductDetailSlot = ProductDetailDesign['slots'][number]

/** Title band copy. */
export interface PageTitle {
  readonly chinese: string
  readonly english: string
}

/** Hero overlay copy on slot 11. */
export interface HeroCaption {
  readonly headline: string
  readonly english: string
  readonly sub: string
}

/** Optional wordmark stamped after generation. */
export interface TemplateBrandMark {
  readonly slots: readonly string[]
  readonly asset?: string
  readonly text?: string
  readonly color: string
  readonly fontSize: number
}

/** Parsed category template. */
export interface ProductTemplate {
  readonly detail?: ProductDetailDesign
  readonly version: string
  readonly category: string
  readonly categoryLabel: string
  readonly productLock: string
  readonly framingRule: string
  readonly negative: string
  readonly looks: readonly { readonly id: string; readonly text: string }[]
  readonly modelSlots: Readonly<Record<string, { readonly framing: string }>>
  readonly pages: {
    readonly '10': { readonly title: PageTitle }
    readonly '11': { readonly title: PageTitle; readonly caption: HeroCaption }
  }
  readonly fixedSlots: Readonly<Record<string, string>>
  readonly brandMark?: TemplateBrandMark
}

/** Manifest of hashed bundle files. */
export interface TemplateManifest {
  readonly version: string
  readonly files: Readonly<Record<string, { readonly sha256: string; readonly kind: string }>>
}

const CAMERA_STYLE =
  'Hasselblad X2D 100C, medium-format photography, 80mm f2.8, native colour profile, natural low-saturation commercial portrait / still life'

function requireString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`product-pipeline: template field ${label} is missing`)
  }
  return value
}

function requireTitle(value: unknown, label: string): PageTitle {
  if (value === null || typeof value !== 'object') {
    throw new Error(`product-pipeline: template field ${label} is missing`)
  }
  const record = value as Record<string, unknown>
  return { chinese: requireString(record.chinese, `${label}.chinese`), english: requireString(record.english, `${label}.english`) }
}

/**
 * Load and validate `template.json` under `root`.
 * @param root - template bundle directory.
 * @returns the parsed template.
 */
export async function loadProductTemplate(root: string): Promise<ProductTemplate> {
  const raw: unknown = JSON.parse(await readFile(path.join(root, 'template.json'), 'utf8'))
  if (raw === null || typeof raw !== 'object') throw new Error('product-pipeline: template.json is not an object')
  const data = raw as Record<string, unknown>
  const detail = data.detail === undefined ? undefined : detailSchema.parse(data.detail)
  if (detail !== undefined && new Set(detail.slots.map(slot => slot[0])).size !== detail.slots.length) {
    throw new Error('product-pipeline: duplicate detail slot id')
  }
  const looksRaw = data.looks
  if (!Array.isArray(looksRaw) || looksRaw.length === 0) {
    throw new Error('product-pipeline: template looks are missing')
  }
  const looks = looksRaw.map((look, index) => {
    if (look === null || typeof look !== 'object') throw new Error(`product-pipeline: template look ${index} is invalid`)
    const row = look as Record<string, unknown>
    return { id: requireString(row.id, `looks[${index}].id`), text: requireString(row.text, `looks[${index}].text`) }
  })
  const modelSlotsRaw = data.modelSlots
  if (modelSlotsRaw === null || typeof modelSlotsRaw !== 'object') {
    throw new Error('product-pipeline: template modelSlots are missing')
  }
  const modelSlots: Record<string, { framing: string }> = {}
  for (const [id, slot] of Object.entries(modelSlotsRaw)) {
    if (slot === null || typeof slot !== 'object') throw new Error(`product-pipeline: template slot ${id} is invalid`)
    modelSlots[id] = { framing: requireString((slot as Record<string, unknown>).framing, `modelSlots.${id}.framing`) }
  }
  const pagesRaw = data.pages
  if (pagesRaw === null || typeof pagesRaw !== 'object') throw new Error('product-pipeline: template pages are missing')
  const pages = pagesRaw as Record<string, unknown>
  const page10 = pages['10']
  const page11 = pages['11']
  if (page10 === null || typeof page10 !== 'object' || page11 === null || typeof page11 !== 'object') {
    throw new Error('product-pipeline: template pages 10/11 are missing')
  }
  const page11Record = page11 as Record<string, unknown>
  const captionRaw = page11Record.caption
  if (captionRaw === null || typeof captionRaw !== 'object') {
    throw new Error('product-pipeline: template page 11 caption is missing')
  }
  const captionRecord = captionRaw as Record<string, unknown>
  const fixedRaw = data.fixedSlots
  if (fixedRaw === null || typeof fixedRaw !== 'object') throw new Error('product-pipeline: template fixedSlots are missing')
  const fixedSlots: Record<string, string> = {}
  for (const [id, file] of Object.entries(fixedRaw)) {
    fixedSlots[id] = fileName.parse(requireString(file, `fixedSlots.${id}`))
  }
  let brandMark: TemplateBrandMark | undefined
  if (data.brandMark !== undefined) {
    if (data.brandMark === null || typeof data.brandMark !== 'object') {
      throw new Error('product-pipeline: template brandMark is invalid')
    }
    const mark = data.brandMark as Record<string, unknown>
    const slots = mark.slots
    if (!Array.isArray(slots) || slots.some(slot => typeof slot !== 'string')) {
      throw new Error('product-pipeline: template brandMark.slots is invalid')
    }
    brandMark = {
      slots: slots as string[],
      ...typeof mark.asset === 'string' ? { asset: fileName.parse(mark.asset) } : {},
      ...typeof mark.text === 'string' ? { text: mark.text } : {},
      color: requireString(mark.color, 'brandMark.color'),
      fontSize: typeof mark.fontSize === 'number' ? mark.fontSize : 30,
    }
  }
  return {
    ...(detail === undefined ? {} : { detail }),
    version: requireString(data.version, 'version'),
    category: requireString(data.category, 'category'),
    categoryLabel: requireString(data.categoryLabel, 'categoryLabel'),
    productLock: requireString(data.productLock, 'productLock'),
    framingRule: requireString(data.framingRule, 'framingRule'),
    negative: requireString(data.negative, 'negative'),
    looks,
    modelSlots,
    pages: {
      '10': { title: requireTitle((page10 as Record<string, unknown>).title, 'pages.10.title') },
      '11': {
        title: requireTitle(page11Record.title, 'pages.11.title'),
        caption: {
          headline: requireString(captionRecord.headline, 'pages.11.caption.headline'),
          english: requireString(captionRecord.english, 'pages.11.caption.english'),
          sub: requireString(captionRecord.sub, 'pages.11.caption.sub'),
        },
      },
    },
    fixedSlots,
    ...brandMark === undefined ? {} : { brandMark },
  }
}

/**
 * Hash-verify the bundle and require `manifest.version === workflowId`.
 * @param root - template bundle directory.
 * @param workflowId - requested bundle id.
 * @returns the verified manifest.
 */
export async function validateTemplateBundle(root: string, workflowId: string): Promise<TemplateManifest> {
  const raw: unknown = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'))
  if (raw === null || typeof raw !== 'object') throw new Error('product-pipeline: manifest.json is not an object')
  const data = raw as Record<string, unknown>
  const version = requireString(data.version, 'manifest.version')
  const filesRaw = data.files
  if (filesRaw === null || typeof filesRaw !== 'object') throw new Error('product-pipeline: manifest.files is missing')
  const files: Record<string, { sha256: string; kind: string }> = {}
  for (const [name, info] of Object.entries(filesRaw)) {
    fileName.parse(name)
    if (info === null || typeof info !== 'object') throw new Error(`product-pipeline: manifest file ${name} is invalid`)
    const row = info as Record<string, unknown>
    files[name] = {
      sha256: requireString(row.sha256, `files.${name}.sha256`),
      kind: requireString(row.kind, `files.${name}.kind`),
    }
  }
  const manifest: TemplateManifest = { version, files }
  if (manifest.version !== workflowId) {
    throw new Error('product-pipeline: template bundle version does not match workflowId')
  }
  if (manifest.files['template.json'] === undefined) throw new Error('product-pipeline: manifest must hash template.json')
  for (const [name, info] of Object.entries(manifest.files)) {
    const digest = createHash('sha256').update(await readFile(path.join(root, name))).digest('hex')
    if (digest !== info.sha256) throw new Error(`product-pipeline: template bundle corrupted: ${name}`)
  }
  const template = await loadProductTemplate(root)
  if (template.version !== workflowId) throw new Error('product-pipeline: template version does not match workflowId')
  const assets = [...Object.values(template.fixedSlots)]
  if (template.brandMark?.asset !== undefined) assets.push(template.brandMark.asset)
  if (template.detail !== undefined) {
    assets.push(template.detail.preview, template.detail.careAsset)
    for (const [id, width, height, kind] of template.detail.slots) {
      if (kind === 'model' && template.modelSlots[id] === undefined) throw new Error(`product-pipeline: missing framing for ${id}`)
      if (kind === 'fixed' && template.fixedSlots[id] === undefined) throw new Error(`product-pipeline: missing fixed asset for ${id}`)
      if (kind === 'care-tiled' && height <= template.detail.careHeight) throw new Error('product-pipeline: care page leaves no tiled area')
      if (Math.min(width, height) <= template.detail.frame.margin * 2) throw new Error('product-pipeline: frame consumes image area')
    }
  }
  for (const asset of assets) {
    if (manifest.files[asset] === undefined) throw new Error(`product-pipeline: unverified template asset ${asset}`)
  }
  return manifest
}

/**
 * Assemble one paid-slot prompt. No identity-reference clauses (no model pair).
 * @param template - loaded category template.
 * @param slotId - two-digit slot id.
 * @param colorRank - colourway rank selecting the look.
 * @param width - target width.
 * @param height - target height.
 * @returns the prompt sent to `ctx.imageGeneration`.
 */
export function buildModelPrompt(
  template: ProductTemplate,
  slotId: string,
  colorRank: number,
  width: number,
  height: number,
): string {
  const slot = template.modelSlots[slotId]
  if (slot === undefined) throw new Error(`product-pipeline: template is missing framing for slot ${slotId}`)
  const look = template.looks[colorRank % template.looks.length]
  if (look === undefined) throw new Error('product-pipeline: template has no looks')
  return [
    'You will receive numbered reference images. Product references start at image 1.',
    `【Product fidelity · highest priority】\nImage 1 and later images are multiple angles of the same article and are the only authority for its appearance.\n${template.productLock}`,
    `【Look】\n${look.text}`,
    `【Framing】\n${template.framingRule}${slot.framing} Output ratio ${width}:${height}. Pose and camera obey this section only.`,
    `【Do not】\n${template.negative}`,
    `【Photography】\n${template.detail?.photography ?? CAMERA_STYLE}`,
  ].join('\n\n')
}

/**
 * Read verified, discoverable templates and their packaged preview images.
 * @param root - configured template directory.
 * @returns choices in directory-name order; legacy bundles stay callable but hidden.
 */
export async function listProductTemplates(root: string): Promise<ProductTemplateChoice[]> {
  const entries = await readdir(root, { withFileTypes: true })
  const choices: ProductTemplateChoice[] = []
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const folder = path.join(root, entry.name)
    await validateTemplateBundle(folder, entry.name)
    const template = await loadProductTemplate(folder)
    const design = template.detail
    if (design === undefined) continue
    choices.push({
      workflowId: entry.name,
      name: design.name,
      description: design.description,
      preview: `data:image/jpeg;base64,${(await readFile(path.join(folder, design.preview))).toString('base64')}`,
      paidCount: design.slots.filter(slot => slot[3] === 'model').length,
      informationCount: design.slots.filter(slot => slot[3] !== 'model').length,
    })
  }
  return choices
}
