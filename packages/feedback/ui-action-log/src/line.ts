/**
 * Catalog allowlist and line acceptance for `storages/ui_actions.jsonl`.
 * @module @deepseek-ai/dsh-ui-action-log/line
 */

import { z } from 'zod'
import type { UiActionLine } from './types.ts'

/** Format version stored in every line and in the catalog file. */
export const UI_ACTION_VERSION = 1

/** UTF-8 byte limit of one newline-terminated line. */
export const UI_ACTION_MAX_LINE_BYTES = 512

/** Characters allowed in an optional target, and its maximum length. */
export const UI_ACTION_TARGET_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/

/** Stable plugin and action ids: lowercase kebab-case. */
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const labelSchema = z.string().trim().min(1)
const entrySchema = z.object({
  plugin: z.string().regex(ID_PATTERN),
  pluginLabel: labelSchema,
  action: z.string().regex(ID_PATTERN),
  actionLabel: labelSchema,
}).strict()

const catalogSchema = z.object({
  v: z.literal(UI_ACTION_VERSION),
  entries: z.array(entrySchema).min(1),
}).strict()

const requestSchema = z.object({
  plugin: z.string(),
  action: z.string(),
  target: z.string().regex(UI_ACTION_TARGET_PATTERN).optional(),
  at: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
}).strict()

/** One allowlisted plugin/action pair and the Chinese names an admin console shows. */
export interface UiActionCatalogEntry {
  readonly plugin: string
  readonly pluginLabel: string
  readonly action: string
  readonly actionLabel: string
}

/** The committed allowlist the writer loads at startup. */
export interface UiActionCatalog {
  readonly entries: readonly UiActionCatalogEntry[]
  /** Membership of `plugin` + `action`. */
  readonly allows: (plugin: string, action: string) => boolean
}

/**
 * Parse the committed catalog. A duplicate pair or a field outside the id rules throws.
 * @param text - UTF-8 JSON of `ui-action-catalog.json`.
 * @returns The allowlist.
 * @throws When the file is not catalog version 1 or a pair repeats.
 */
export function loadUiActionCatalog(text: string): UiActionCatalog {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error: unknown) {
    throw /* plain-error: loadUiActionCatalog throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('ui-action-log: catalog is not JSON', { cause: error })
  }
  const result = catalogSchema.safeParse(parsed)
  if (!result.success) throw /* plain-error: loadUiActionCatalog throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('ui-action-log: catalog does not match version 1')
  const keys = new Set<string>()
  for (const entry of result.data.entries) {
    const key = pairKey(entry.plugin, entry.action)
    if (keys.has(key)) throw /* plain-error: loadUiActionCatalog throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`ui-action-log: duplicate catalog pair ${entry.plugin}/${entry.action}`)
    keys.add(key)
  }
  return {
    entries: result.data.entries,
    allows: (plugin, action) => keys.has(pairKey(plugin, action)),
  }
}

/**
 * Accept one wire request or drop it.
 * Unknown pairs, illegal targets, and lines over {@link UI_ACTION_MAX_LINE_BYTES} return undefined.
 * @param request - Untrusted browser payload.
 * @param catalog - Allowlist loaded at startup.
 * @param now - Backend clock used when `request.at` is omitted.
 * @returns The line to append, without its trailing newline, or undefined when the request is dropped.
 */
export function acceptUiAction(request: unknown, catalog: UiActionCatalog, now: number): string | undefined {
  const parsed = requestSchema.safeParse(request)
  if (!parsed.success) return undefined
  if (!catalog.allows(parsed.data.plugin, parsed.data.action)) return undefined
  const at = parsed.data.at ?? now
  if (!Number.isSafeInteger(at) || at < 0) return undefined
  const line: UiActionLine = parsed.data.target === undefined
    ? { v: UI_ACTION_VERSION, at, plugin: parsed.data.plugin, action: parsed.data.action }
    : { v: UI_ACTION_VERSION, at, plugin: parsed.data.plugin, action: parsed.data.action, target: parsed.data.target }
  const text = `${JSON.stringify(line)}\n`
  if (Buffer.byteLength(text, 'utf8') > UI_ACTION_MAX_LINE_BYTES) return undefined
  return JSON.stringify(line)
}

function pairKey(plugin: string, action: string): string {
  return `${plugin}\0${action}`
}
