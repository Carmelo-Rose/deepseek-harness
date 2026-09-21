/**
 * Replay-stable view model for the `alibaba_catalog` category-selection card.
 *
 * The Host tool persists the category list on `tool/result.meta`. This module
 * narrows that record before the card offers a follow-up action, so a malformed
 * historical result remains readable through its text fallback.
 * @module @deepseek-ai/dsh-experimental-ui-dewu-sourcing/client/catalog-card-model
 */

import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'

/** One category that the follow-up card can safely offer. */
export interface DewuCatalogCategory {
  /** Category name sent back through the normal conversation path. */
  readonly name: string
  /** Offer count, when the catalog returned one. */
  readonly count?: number
}

/** One validated catalog result ready for category selection. */
export interface DewuCatalogSelection {
  /** Canonical 1688 source URL used in the normal follow-up message. */
  readonly url: string
  /** Result-order category choices. */
  readonly categories: readonly DewuCatalogCategory[]
}

/** Lifecycle and safe display data for one `alibaba_catalog` call. */
export interface DewuCatalogCardModel {
  /** Call lifecycle derived from the durable call slice. */
  readonly state: 'running' | 'ready' | 'error' | 'fallback'
  /** Parsed category data, available only for a successful category result. */
  readonly selection: DewuCatalogSelection | null
  /** Raw result text retained for error and metadata-fallback states. */
  readonly fallbackText: string | null
}

type CallBlock = ToolCallViewProps['block']

/** Return a plain object record, excluding arrays and null. */
function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

/** Canonicalize one 1688 HTTPS URL retained in a persisted tool result. */
function sourceUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  const host = url.hostname.toLowerCase()
  if (url.protocol !== 'https:' || (host !== '1688.com' && !host.endsWith('.1688.com'))) return null
  url.hash = ''
  return url.toString()
}

/** Narrow one category while allowing a missing or invalid informational count. */
function category(value: unknown): DewuCatalogCategory | null {
  const body = record(value)
  if (body === null || typeof body.name !== 'string') return null
  const name = body.name.trim()
  if (name === '') return null
  const count = typeof body.count === 'number' && Number.isInteger(body.count) && body.count >= 0
    ? body.count
    : undefined
  return { name, ...count === undefined ? {} : { count } }
}

/**
 * Narrow persisted category metadata into choices the card may submit.
 * @param meta - unvalidated `tool/result.meta` value.
 * @returns category choices, or null when the result is not a category list.
 */
export function parseDewuCatalogSelection(meta: unknown): DewuCatalogSelection | null {
  const envelope = record(meta)
  const sourcing = envelope === null ? null : record(envelope.dewuSourcing)
  if (sourcing === null || sourcing.kind !== 'categories') return null
  const url = sourceUrl(sourcing.url)
  if (url === null || !Array.isArray(sourcing.categories)) return null
  const categories: DewuCatalogCategory[] = []
  const names = new Set<string>()
  for (const value of sourcing.categories) {
    const parsed = category(value)
    if (parsed === null || names.has(parsed.name)) continue
    names.add(parsed.name)
    categories.push(parsed)
  }
  return { url, categories }
}

/** Flatten settled result blocks through the generic tool-row fallback contract. */
function resultText(block: CallBlock): string | null {
  if (!('kind' in block)) return null
  const parts: string[] = []
  for (const item of block.content) {
    parts.push(item.type === 'text' ? item.text : JSON.stringify(item, null, 2))
  }
  if (parts.length === 0 && block.error !== undefined) parts.push(`${block.error.name}: ${block.error.code}`)
  return parts.join('\n') || null
}

/**
 * Derive a category card state from one frozen tool-call slice.
 * @param block - running call or settled result node.
 * @returns a safe card model with raw-text fallback where needed.
 */
export function dewuCatalogCardModel(block: CallBlock): DewuCatalogCardModel {
  if (!('kind' in block)) return { state: 'running', selection: null, fallbackText: null }
  const fallbackText = resultText(block)
  if (block.isError) return { state: 'error', selection: null, fallbackText }
  const selection = parseDewuCatalogSelection(block.meta)
  return selection === null
    ? { state: 'fallback', selection: null, fallbackText }
    : { state: 'ready', selection, fallbackText: null }
}
