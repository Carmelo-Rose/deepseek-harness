/**
 * Operator display-name overrides for template cards and picker shelves.
 *
 * Template bundles are sha256-pinned by `manifest.json`, so a rename must never
 * edit a bundle. A separate document, written by the deployment's admin console,
 * maps ids to replacement Chinese names that are applied when the catalog is listed.
 * @module @deepseek-ai/dsh-product-pipeline/template-names
 */

import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import type { ProductTemplateChoice } from './types.ts'

/** One replacement label. Overrides cover Chinese only; English keeps the bundle's name. */
const zhName = z.object({ zh: z.string().trim().min(1) }).strict()

/** Lowercase taxon ids joined as `<brandId>/<categoryId>`, matching the bundle taxonomy id grammar. */
const SHELF_KEY = /^[a-z\d][a-z\d-]*\/[a-z\d][a-z\d-]*$/u

/**
 * Version 1 of the override document. Unknown fields are rejected so a misspelled
 * key surfaces as an error instead of a rename that silently never applies.
 */
const templateNamesFileSchema = z.object({
  version: z.literal(1),
  templates: z.record(z.string().min(1), zhName),
  shelves: z.record(z.string().regex(SHELF_KEY, 'shelf key must be <brandId>/<categoryId>'), zhName),
}).strict()

/** Validated overrides. Entries for templates or shelves absent from the catalog are ignored. */
export interface ProductTemplateNames {
  /** Replacement Chinese template names keyed by `workflowId`. */
  readonly templates: ReadonlyMap<string, string>
  /** Replacement Chinese shelf headings keyed by `<brandId>/<categoryId>`. */
  readonly shelves: ReadonlyMap<string, string>
}

/** Why the override document could not be used. */
export type ProductTemplateNamesFailureReason = 'unreadable' | 'not-json' | 'schema'

/**
 * The configured override document exists but cannot be applied. The catalog
 * request fails rather than silently listing the original names, so a broken
 * rename stays visible until an operator saves or removes the file.
 *
 * The file is never modified; template bundles and paid recovery images are unaffected.
 */
export class ProductTemplateNamesError extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /** Stable failure identity for handlers; never parse the message. */
  readonly code = 'template-names-invalid'

  /**
   * @param file - configured override document path.
   * @param reason - which stage rejected the document.
   * @param detail - the problem as reported by the filesystem, the JSON parser or the schema.
   * @param cause - filesystem, JSON or schema failure.
   */
  constructor(
    readonly file: string,
    readonly reason: ProductTemplateNamesFailureReason,
    detail: string,
    cause: unknown,
  ) {
    super(
      `product-pipeline: 模板名称文件 ${file} 无法使用（${detail}）。模板目录暂无法列出；请在管理台重新保存模板名称，或删除该文件以恢复模板原名称。`,
      { cause },
    )
    this.name = 'ProductTemplateNamesError'
  }
}

/** The empty override set returned when no document exists. */
const NO_OVERRIDES: ProductTemplateNames = { templates: new Map(), shelves: new Map() }

/**
 * Read the override document. Callers read it on every listing, never cache it,
 * so administrator edits apply without restarting the Host.
 * @param file - absolute path of the version 1 JSON document.
 * @returns validated overrides; a missing file means no overrides.
 * @throws {ProductTemplateNamesError} when the file is unreadable, not JSON, or violates the version 1 schema.
 */
export async function readTemplateNames(file: string): Promise<ProductTemplateNames> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return NO_OVERRIDES
    throw new ProductTemplateNamesError(file, 'unreadable', String(error), error)
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error: unknown) {
    throw new ProductTemplateNamesError(file, 'not-json', String(error), error)
  }
  const parsed = templateNamesFileSchema.safeParse(raw)
  if (!parsed.success) {
    const detail = parsed.error.issues.map(issue => `${issue.path.join('.') || '根'}：${issue.message}`).join('；')
    throw new ProductTemplateNamesError(file, 'schema', detail, parsed.error)
  }
  return {
    templates: new Map(Object.entries(parsed.data.templates).map(([id, name]) => [id, name.zh])),
    shelves: new Map(Object.entries(parsed.data.shelves).map(([key, name]) => [key, name.zh])),
  }
}

/**
 * Overlay display names on listed choices.
 *
 * A template override replaces `name.zh`. A shelf override sets `shelfName`
 * on every choice of that shelf; `brand` and `category` stay as the bundles
 * declared them, so the catalog's shelf consistency check and the picker's
 * shelf grouping keep keying on the original ids.
 * @param choices - verified catalog choices; not mutated.
 * @param names - validated overrides.
 * @returns choices in the same order, with unchanged choices passed through.
 */
export function applyTemplateNames(
  choices: readonly ProductTemplateChoice[],
  names: ProductTemplateNames,
): ProductTemplateChoice[] {
  return choices.map((choice) => {
    const template = names.templates.get(choice.workflowId)
    const shelf = names.shelves.get(`${choice.brand.id}/${choice.category.id}`)
    if (template === undefined && shelf === undefined) return choice
    return {
      ...choice,
      ...(template === undefined ? {} : { name: { ...choice.name, zh: template } }),
      ...(shelf === undefined ? {} : { shelfName: { zh: shelf } }),
    }
  })
}
