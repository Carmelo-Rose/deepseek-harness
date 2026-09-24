/**
 * Replay-stable view model for the Dewu sourcing result panel.
 *
 * Host job output keeps a model-readable body and appends a trailing HTML
 * comment with the structured rows. This module extracts and narrows that
 * comment so a malformed historical result falls back to plain text.
 * @module @deepseek-ai/dsh-experimental-ui-dewu-sourcing/client/result-card-model
 */

import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'

/** Wire status buckets rendered by the result panel. */
export type DewuResultRowStatus = 'ok' | 'dup' | 'error'

/** One offer row the panel can safely render. */
export interface DewuResultRow {
  /** Stable offer id. */
  readonly id: string
  /** Absolute main-image path when present. */
  readonly thumb?: string
  /** Offer title. */
  readonly title: string
  /** Panel status bucket. */
  readonly status: DewuResultRowStatus
  /** Canonical 1688 detail URL. */
  readonly url: string
  /** Failure remark for `error` rows (no `reason：` prefix). */
  readonly reason?: string
}

/** Structured envelope parsed from the job-output trailer. */
export interface DewuResultMeta {
  /** Discriminator. */
  readonly kind: 'dewu-sourcing-results'
  /** Wall-clock duration in milliseconds. */
  readonly elapsedMs: number
  /** Absolute report.csv path. */
  readonly reportPath: string
  /** Per-status counts. */
  readonly counts: {
    readonly ok: number
    readonly dup: number
    readonly error: number
  }
  /** Every concluded offer in screening order. */
  readonly rows: readonly DewuResultRow[]
}

/** Lifecycle + display model for one `job_output` call. */
export interface DewuResultCardModel {
  /** Call lifecycle derived from the durable call slice. */
  readonly state: 'running' | 'ready' | 'error' | 'fallback'
  /** Parsed structured result when the trailer is well formed. */
  readonly result: DewuResultMeta | null
  /** Raw result text retained for error / non-dewu / malformed states. */
  readonly fallbackText: string | null
}

const META_PREFIX = '<!--dsh-dewu-result:'
const META_SUFFIX = '-->'

type CallBlock = ToolCallViewProps['block']

/** Return a plain object record, excluding arrays and null. */
function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

/** Narrow one panel status token. */
function statusOf(value: unknown): DewuResultRowStatus | null {
  return value === 'ok' || value === 'dup' || value === 'error' ? value : null
}

/** Narrow one projected offer row. */
function rowOf(value: unknown): DewuResultRow | null {
  const body = record(value)
  if (body === null) return null
  if (typeof body.id !== 'string' || body.id.trim() === '') return null
  if (typeof body.title !== 'string') return null
  if (typeof body.url !== 'string' || body.url.trim() === '') return null
  const status = statusOf(body.status)
  if (status === null) return null
  return {
    id: body.id.trim(),
    title: body.title,
    status,
    url: body.url.trim(),
    ...typeof body.thumb === 'string' && body.thumb.trim() !== '' ? { thumb: body.thumb.trim() } : {},
    ...typeof body.reason === 'string' && body.reason.trim() !== '' ? { reason: body.reason.trim() } : {},
  }
}

/**
 * Narrow one JSON envelope into panel meta.
 * @param value - parsed JSON from the trailing HTML comment.
 * @returns panel meta, or null when the envelope is not a Dewu result.
 */
export function parseDewuResultMeta(value: unknown): DewuResultMeta | null {
  const body = record(value)
  if (body === null || body.kind !== 'dewu-sourcing-results') return null
  if (typeof body.elapsedMs !== 'number' || !Number.isFinite(body.elapsedMs) || body.elapsedMs < 0) return null
  if (typeof body.reportPath !== 'string' || body.reportPath.trim() === '') return null
  const counts = record(body.counts)
  if (counts === null) return null
  for (const key of ['ok', 'dup', 'error'] as const) {
    const n = counts[key]
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) return null
  }
  if (!Array.isArray(body.rows)) return null
  const rows: DewuResultRow[] = []
  for (const entry of body.rows) {
    const parsed = rowOf(entry)
    if (parsed !== null) rows.push(parsed)
  }
  return {
    kind: 'dewu-sourcing-results',
    elapsedMs: Math.round(body.elapsedMs),
    reportPath: body.reportPath.trim(),
    counts: {
      ok: counts.ok as number,
      dup: counts.dup as number,
      error: counts.error as number,
    },
    rows,
  }
}

/**
 * Extract the structured trailer from job-output text.
 * @param text - full tool result text.
 * @returns panel meta, or null when the trailer is missing or malformed.
 */
export function parseDewuResultMetaFromText(text: string): DewuResultMeta | null {
  const start = text.lastIndexOf(META_PREFIX)
  if (start < 0) return null
  const jsonStart = start + META_PREFIX.length
  const end = text.indexOf(META_SUFFIX, jsonStart)
  if (end < 0) return null
  const raw = text.slice(jsonStart, end)
  try {
    return parseDewuResultMeta(JSON.parse(raw) as unknown)
  } catch {
    return null
  }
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
 * Derive a result-card state from one frozen tool-call slice.
 * @param block - running call or settled result node.
 * @returns a safe card model with raw-text fallback where needed.
 */
export function dewuResultCardModel(block: CallBlock): DewuResultCardModel {
  if (!('kind' in block)) return { state: 'running', result: null, fallbackText: null }
  const fallbackText = resultText(block)
  if (block.isError) return { state: 'error', result: null, fallbackText }
  const result = fallbackText === null ? null : parseDewuResultMetaFromText(fallbackText)
  return result === null
    ? { state: 'fallback', result: null, fallbackText }
    : { state: 'ready', result, fallbackText: null }
}
