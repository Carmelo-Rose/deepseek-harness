/**
 * Category template bundle: prompts, fixed pages, and brand mark.
 * @module @deepseek-ai/dsh-experimental-product-pipeline/template
 */

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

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
    fixedSlots[id] = requireString(file, `fixedSlots.${id}`)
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
      ...typeof mark.asset === 'string' ? { asset: mark.asset } : {},
      ...typeof mark.text === 'string' ? { text: mark.text } : {},
      color: requireString(mark.color, 'brandMark.color'),
      fontSize: typeof mark.fontSize === 'number' ? mark.fontSize : 30,
    }
  }
  return {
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
  for (const [name, info] of Object.entries(manifest.files)) {
    const digest = createHash('sha256').update(await readFile(path.join(root, name))).digest('hex')
    if (digest !== info.sha256) throw new Error(`product-pipeline: template bundle corrupted: ${name}`)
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
    `【Photography】\n${CAMERA_STYLE}`,
  ].join('\n\n')
}
