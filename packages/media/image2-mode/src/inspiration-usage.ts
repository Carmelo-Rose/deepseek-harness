/**
 * Tenant-side counts of Image2 inspiration-template generations.
 * The file sits beside `product_template_usage.json` in the json storage
 * directory and uses the Baoluo Console read schema, not the storage-domain
 * unit document.
 * @module @deepseek-ai/dsh-image2-mode/src/inspiration-usage
 */

import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { z } from 'zod'
import { IMAGE2_BUILTIN_INSPIRATION } from './inspiration-builtins.ts'
import type { Image2InspirationUse } from './types.ts'

/** Tenant-relative file name under the json storage directory. */
export const IMAGE_INSPIRATION_TEMPLATE_USAGE_FILE = 'image_inspiration_template_usage.json'

/** Sibling marker so a restart does not count the same history twice. */
export const IMAGE_INSPIRATION_TEMPLATE_USAGE_BACKFILL_FILE = 'image_inspiration_template_usage.backfill.json'

/** One counted template in the file Baoluo Console reads. */
export interface ImageInspirationTemplateUsageEntry {
  readonly id: string
  readonly origin: 'builtin' | 'saved'
  /** Display name when one is known. Empty when the name was not stored. */
  readonly name: string
  readonly count: number
  readonly updatedAt: string
}

/** Document at {@link IMAGE_INSPIRATION_TEMPLATE_USAGE_FILE}. */
export interface ImageInspirationTemplateUsageFile {
  readonly version: 1
  readonly entries: readonly ImageInspirationTemplateUsageEntry[]
}

/** Result of one startup history scan. */
export interface InspirationUsageBackfillReport {
  /** False when a previous scan already finished in this directory. */
  readonly ran: boolean
  readonly counted: number
  readonly skippedUnidentified: number
  readonly skippedNotDispatched: number
}

/** Fields a history snapshot needs for the dispatched-run check. */
export interface InspirationUsageSlotProbe {
  readonly status: string
  /** Absent on reference-model results; treated as attempt 0. */
  readonly attempt?: number
  readonly image?: unknown
  readonly taskId?: string
  readonly errorSource?: string
  readonly error?: string
}

/** One history row the backfill may count. */
export interface InspirationUsageHistoryJob {
  readonly prompt: string
  readonly inspiration?: Image2InspirationUse
  readonly snapshot: {
    readonly slots: readonly InspirationUsageSlotProbe[]
    readonly referenceModels?: readonly InspirationUsageSlotProbe[]
  }
}

/** One saved template whose prompt can identify a history row. */
export interface InspirationUsageSavedTemplate {
  readonly id: string
  readonly name: string
  readonly prompt: string
}

const entrySchema = z.object({
  id: z.string().min(1),
  origin: z.union([z.literal('builtin'), z.literal('saved')]),
  name: z.string(),
  count: z.number().int().positive(),
  updatedAt: z.iso.datetime(),
}).strict()

const fileSchema = z.object({
  version: z.literal(1),
  entries: z.array(entrySchema),
}).strict()

const markerSchema = z.object({
  version: z.literal(1),
}).strict()

/** Substring of quota refusals stored before `errorSource: 'quota'` existed. */
const LEGACY_QUOTA_MARK = '今日额度'

/**
 * Whether this checkpoint shows a generation that was sent to the kernel.
 * A quota refusal is `errorSource: 'quota'`, or an older row whose error
 * contains `今日额度` and has no vendor or local source. The current refusal
 * sentence is shared with vendor failures, so the sentence alone is not a refusal.
 * @param snapshot - slots and optional reference results from a history row.
 * @returns true when any slot or reference result left the quota-refusal checkpoint.
 */
export function inspirationSnapshotWasDispatched(snapshot: InspirationUsageHistoryJob['snapshot']): boolean {
  const probes = [...snapshot.slots, ...(snapshot.referenceModels ?? [])]
  return probes.some((probe) => {
    if (probe.image !== undefined || probe.taskId !== undefined) return true
    if (probe.errorSource === 'quota') return false
    if (probe.status !== 'failed' || (probe.attempt ?? 0) > 0) return true
    if (probe.errorSource !== undefined) return true
    return probe.error !== undefined && !probe.error.includes(LEGACY_QUOTA_MARK)
  })
}

/** Template identity a dispatched generate adds to the usage file. */
export interface InspirationDispatchCount {
  readonly id: string
  readonly origin: 'builtin' | 'saved'
  readonly name: string
}

/**
 * Decide whether one operation counts. Preview, slot retry, and a generate
 * that never reaches the kernel do not. A generate that does counts once.
 * @param input - operation kind, whether the kernel generate was reached, and the carried template.
 * @returns the entry to increment, or undefined when this operation does not count.
 */
export function inspirationDispatchUse(input: {
  readonly kind: 'generate' | 'preview' | 'retry-slot'
  readonly dispatched: boolean
  readonly template?: Image2InspirationUse
}): InspirationDispatchCount | undefined {
  if (input.kind !== 'generate' || !input.dispatched || input.template === undefined) return undefined
  return {
    id: input.template.id,
    origin: input.template.origin,
    name: input.template.name ?? '',
  }
}

/**
 * Directory of the json storage backend, where unit files and this usage file live.
 * @param storage - the storage hub, when the composition mounted one.
 * @returns the backend directory.
 */
export function jsonStorageRoot(storage: {
  readonly backend: { get(name: string): { readonly root?: string } }
} | undefined): string {
  if (storage === undefined) throw /* plain-error: jsonStorageRoot throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: inspiration template usage requires storage')
  let backend: { readonly root?: string }
  try {
    backend = storage.backend.get('json')
  } catch (error) {
    throw /* plain-error: jsonStorageRoot throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: inspiration template usage requires the json storage backend', { cause: error })
  }
  if (backend.root === undefined || backend.root === '') {
    throw /* plain-error: jsonStorageRoot throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('image2: json storage backend has no directory root')
  }
  return backend.root
}

/**
 * Add one dispatched use. The caller has already decided this generate was sent.
 * @param directory - json storage directory for this tenant.
 * @param use - template identity, origin, and display name (empty when unknown).
 * @param now - clock for `updatedAt`. Defaults to the current UTC instant.
 * @returns the updated document.
 */
export async function recordInspirationTemplateUse(
  directory: string,
  use: { readonly id: string; readonly origin: 'builtin' | 'saved'; readonly name: string },
  now: () => string = () => new Date().toISOString(),
): Promise<ImageInspirationTemplateUsageFile> {
  return mutateUsage(directory, (current) => {
    const file = increment(current, use, now())
    return { file, report: file }
  })
}

/**
 * Count identifiable history once. A later call in the same directory does nothing.
 * @param input - storage directory, history rows, and saved templates.
 * @returns how many rows were counted and why the rest were skipped.
 */
export async function backfillInspirationTemplateUsage(input: {
  readonly directory: string
  readonly jobs: readonly InspirationUsageHistoryJob[]
  readonly saved: readonly InspirationUsageSavedTemplate[]
  readonly now?: () => string
}): Promise<InspirationUsageBackfillReport> {
  const now = input.now ?? (() => new Date().toISOString())
  return mutateUsage(input.directory, (current, markerPresent): {
    readonly file: ImageInspirationTemplateUsageFile
    readonly report: InspirationUsageBackfillReport
  } => {
    if (markerPresent) {
      return {
        file: current,
        report: { ran: false, counted: 0, skippedUnidentified: 0, skippedNotDispatched: 0 },
      }
    }
    const built = backfillEntries(input.jobs, input.saved, now())
    return {
      file: { version: 1, entries: built.entries },
      report: {
        ran: true,
        counted: built.counted,
        skippedUnidentified: built.skippedUnidentified,
        skippedNotDispatched: built.skippedNotDispatched,
      },
    }
  })
}

function backfillEntries(
  jobs: readonly InspirationUsageHistoryJob[],
  saved: readonly InspirationUsageSavedTemplate[],
  updatedAt: string,
): {
  entries: ImageInspirationTemplateUsageEntry[]
  counted: number
  skippedUnidentified: number
  skippedNotDispatched: number
} {
  const entries: ImageInspirationTemplateUsageEntry[] = []
  let counted = 0
  let skippedUnidentified = 0
  let skippedNotDispatched = 0
  for (const job of jobs) {
    const identified = job.inspiration ?? identifyPrompt(job.prompt, saved)
    if (identified === undefined) {
      skippedUnidentified += 1
      continue
    }
    if (!inspirationSnapshotWasDispatched(job.snapshot)) {
      skippedNotDispatched += 1
      continue
    }
    counted += 1
    const use = {
      id: identified.id,
      origin: identified.origin,
      name: identified.name ?? '',
    }
    const next = increment({ version: 1, entries }, use, updatedAt)
    entries.splice(0, entries.length, ...next.entries)
  }
  return { entries, counted, skippedUnidentified, skippedNotDispatched }
}

function identifyPrompt(
  prompt: string,
  saved: readonly InspirationUsageSavedTemplate[],
): Image2InspirationUse | undefined {
  const matches: Image2InspirationUse[] = []
  for (const builtin of IMAGE2_BUILTIN_INSPIRATION) {
    if (builtin.prompt !== '' && builtin.prompt === prompt) matches.push({ id: builtin.id, origin: 'builtin', name: builtin.name })
  }
  for (const template of saved) {
    if (template.prompt === prompt) matches.push({ id: template.id, origin: 'saved', name: template.name })
  }
  return matches.length === 1 ? matches[0] : undefined
}

function increment(
  current: ImageInspirationTemplateUsageFile,
  use: { readonly id: string; readonly origin: 'builtin' | 'saved'; readonly name: string },
  updatedAt: string,
): ImageInspirationTemplateUsageFile {
  const entries = current.entries.map(entry => ({ ...entry }))
  const index = entries.findIndex(entry => entry.id === use.id && entry.origin === use.origin)
  const previous = index === -1 ? undefined : entries[index]
  const name = use.name !== '' ? use.name : previous?.name ?? ''
  const next = {
    id: use.id,
    origin: use.origin,
    name,
    count: (previous?.count ?? 0) + 1,
    updatedAt,
  }
  if (index === -1) entries.push(next)
  else entries[index] = next
  entries.sort((left, right) => left.origin.localeCompare(right.origin) || left.id.localeCompare(right.id))
  return { version: 1, entries }
}

async function mutateUsage<T>(
  directory: string,
  change: (current: ImageInspirationTemplateUsageFile, markerPresent: boolean) => {
    readonly file: ImageInspirationTemplateUsageFile
    readonly report: T
  },
): Promise<T> {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const path = join(directory, IMAGE_INSPIRATION_TEMPLATE_USAGE_FILE)
  const markerPath = join(directory, IMAGE_INSPIRATION_TEMPLATE_USAGE_BACKFILL_FILE)
  return withFileLock(path, async () => {
    const current = await readUsage(path)
    const markerPresent = await readMarker(markerPath)
    const changed = change(current, markerPresent)
    await writeJson(path, changed.file)
    if (!markerPresent) await writeJson(markerPath, { version: 1 })
    return changed.report
  })
}

async function readUsage(path: string): Promise<ImageInspirationTemplateUsageFile> {
  const text = await readOptional(path)
  if (text === undefined) return { version: 1, entries: [] }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw /* plain-error: readUsage throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: ${IMAGE_INSPIRATION_TEMPLATE_USAGE_FILE} is not valid JSON`, { cause: error })
  }
  const result = fileSchema.safeParse(parsed)
  if (!result.success) {
    throw /* plain-error: readUsage throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: ${IMAGE_INSPIRATION_TEMPLATE_USAGE_FILE} does not match version 1`)
  }
  return result.data
}

async function readMarker(path: string): Promise<boolean> {
  const text = await readOptional(path)
  if (text === undefined) return false
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw /* plain-error: readMarker throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: ${IMAGE_INSPIRATION_TEMPLATE_USAGE_BACKFILL_FILE} is not valid JSON`, { cause: error })
  }
  if (!markerSchema.safeParse(parsed).success) {
    throw /* plain-error: readMarker throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`image2: ${IMAGE_INSPIRATION_TEMPLATE_USAGE_BACKFILL_FILE} does not match version 1`)
  }
  return true
}

async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFileAtomic(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, dirMode: 0o700 })
}
