/** Browser-safe reader for the logo-removal publication snapshot shared by the host route and the conversation card. */
import type { LogoRemovalPublication, LogoRemovalPublicationItem } from './types.ts'

const VERDICTS = ['has-logo', 'needs-confirm', 'no-logo', 'ignored'] as const
const STATUSES = ['pending', 'queued', 'processing', 'done', 'failed', 'skipped'] as const
const PHASES = ['draft', 'running', 'done'] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && allowed.some(item => item === value)
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/**
 * Read an auto-submit or status JSON body into the conversation snapshot.
 * @param payload - parsed `{ ok, value }` body.
 * @returns the snapshot, or undefined when the body is not that snapshot.
 */
export function readLogoRemovalPublication(payload: unknown): LogoRemovalPublication | undefined {
  if (!isRecord(payload) || !isRecord(payload.value)) return undefined
  const value = payload.value
  if (typeof value.id !== 'string' || value.id.length === 0 || !isOneOf(value.phase, PHASES)) return undefined
  if (typeof value.outputDir !== 'string' || value.outputDir.length === 0) return undefined
  if (!finiteNumber(value.processCount) || !finiteNumber(value.estimateMinutes) || !finiteNumber(value.completedCount)
    || !finiteNumber(value.totalCount) || !finiteNumber(value.remainingMinutes) || !finiteNumber(value.concurrency)
    || !finiteNumber(value.secondsPerImage) || !Array.isArray(value.items)) return undefined
  const items: LogoRemovalPublicationItem[] = []
  for (const item of value.items) {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.ignored !== 'boolean') return undefined
    if (!isOneOf(item.verdict, VERDICTS) || !isOneOf(item.status, STATUSES)) return undefined
    if (item.error !== undefined && typeof item.error !== 'string') return undefined
    items.push({
      id: item.id, name: item.name, verdict: item.verdict, status: item.status, ignored: item.ignored,
      ...(typeof item.error === 'string' ? { error: item.error } : {}),
    })
  }
  return {
    id: value.id, phase: value.phase, outputDir: value.outputDir, processCount: value.processCount,
    estimateMinutes: value.estimateMinutes, completedCount: value.completedCount, totalCount: value.totalCount,
    remainingMinutes: value.remainingMinutes, concurrency: value.concurrency, secondsPerImage: value.secondsPerImage,
    items,
  }
}
