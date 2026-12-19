/**
 * Recoverable detail generations, separated from the currently published images.
 * @module @deepseek-ai/dsh-product-pipeline/detail-publication
 */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { z } from 'zod'
import { AiWatermarkFailure, applyAiWatermark } from './ai-watermark.ts'
import type { ImageSlotRecord } from './images.ts'
import { ProductPipelineStateFailure } from './job-state-error.ts'
import { ProductFontError } from './product-font.ts'
import { atomicPublish, publishNamedFiles } from './publish.ts'

const execFileAsync = promisify(execFile)

/**
 * Mark a file or directory hidden in Explorer. A leading dot only hides it on
 * POSIX; on Windows it otherwise sits in the operator's delivery folder
 * looking like a stray artifact. Best-effort: visibility is not worth failing
 * a run over.
 * @param target - file or directory to hide.
 */
async function hideOnWindows(target: string): Promise<void> {
  if (process.platform !== 'win32') return
  await execFileAsync('attrib', ['+h', target]).catch(() => {})
}

const recordSchema = z.object({
  slot: z.string().regex(/^\d{2}$/u), attempts: z.number(), qa: z.string(), sha256: z.string(),
  colorId: z.string().optional(), warning: z.string().optional(), colorRank: z.number().optional(), colorPresence: z.number().optional(),
})
const identitySchema = z.object({
  workflowId: z.string(), fingerprint: z.string(), records: z.array(recordSchema).optional(),
})

/**
 * Mark one recovery page. A font failure stops the set; any other failure is
 * recorded and that page is left out of the publish copy.
 * @param file - deliverable file name.
 * @param bytes - unwatermarked page bytes.
 * @param failures - pages that could not be marked.
 * @returns marked bytes, or undefined when this page failed and the set must not publish.
 */
async function markedPage(
  file: string,
  bytes: Buffer,
  failures: AiWatermarkFailure[],
): Promise<Buffer | undefined> {
  try {
    return await applyAiWatermark(bytes)
  } catch (error: unknown) {
    if (error instanceof ProductFontError) throw error
    const cause = error instanceof AiWatermarkFailure ? error.cause ?? error : error
    failures.push(new AiWatermarkFailure([file], cause))
    return undefined
  }
}

async function readOptional(file: string): Promise<Buffer | undefined> {
  try {
    return await readFile(file)
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  }
}

/** Durable workspace for one template/source combination. */
export interface DetailPublication {
  readonly root: string
  readonly completed: readonly ImageSlotRecord[]
  /** Persist the record only after its image file exists; reject as a fatal state failure if the write fails. */
  save(this: void, record: ImageSlotRecord): Promise<void>
  /** Publish only a complete set and preserve recovery data if publication fails. */
  publish(records: readonly ImageSlotRecord[]): Promise<boolean>
}

/**
 * Open a recoverable set; targeted retries require the same template and sources.
 * @param input - contained product destination, immutable template/source digest, and expected slots.
 * @returns a workspace and its verified completed records.
 */
export async function openDetailPublication(input: {
  readonly destination: string
  readonly workflowId: string
  readonly fingerprint: string
  readonly baseName: string
  readonly extension?: '.jpg' | '.png'
  readonly slots: readonly string[]
  readonly onlySlots?: readonly string[]
  readonly pageColors?: Readonly<Record<string, string>>
  /** Job-private recovery for a single published page. */
  readonly isolatedRoot?: string
  /** Allow a first targeted review set without published metadata; omitted or false requires a matching published set. */
  readonly allowInitialPartial?: boolean
  /** Dependent page to person-source page; invalidate dependents when that source is lost. */
  readonly identitySources?: Readonly<Record<string, string>>
}): Promise<DetailPublication> {
  const { destination, workflowId, fingerprint, baseName, slots, onlySlots } = input
  const extension = input.extension ?? '.jpg'
  if (!/^[\w-]+$/u.test(workflowId) || path.basename(baseName) !== baseName || slots.some(slot => !/^\d{2}$/u.test(slot))) {
    throw /* plain-error: openDetailPublication throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: invalid recovery file name')
  }
  const root = input.isolatedRoot ?? path.join(destination, '.dsh-images', workflowId)
  const identity = { workflowId, fingerprint }
  const stateFile = path.join(root, 'identity.json')
  const previous = await readOptional(stateFile)
  const pending = previous === undefined ? undefined : identitySchema.parse(JSON.parse(previous.toString()))
  const samePending = pending?.workflowId === workflowId && pending.fingerprint === fingerprint
  if (pending !== undefined && !samePending && onlySlots !== undefined) {
    throw /* plain-error: openDetailPublication throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: sources or template changed; generate a complete images set')
  }
  if (!samePending) {
    // The caller owns an isolated job directory or a validated template directory.
    await rm(root, { recursive: true, force: true })
    await mkdir(path.join(root, 'images'), { recursive: true })
    if (onlySlots !== undefined) {
      const published = await readOptional(path.join(destination, 'images', '.dsh-template.json'))
      if (published === undefined) {
        if (input.allowInitialPartial !== true) throw /* plain-error: openDetailPublication throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: no matching published template; generate a complete images set')
      } else {
        const source = identitySchema.parse(JSON.parse(published.toString()))
        if (source.workflowId !== workflowId || source.fingerprint !== fingerprint) {
          throw /* plain-error: openDetailPublication throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: retry template differs from published images; generate a complete images set')
        }
        for (const slot of slots.filter(id => !onlySlots.includes(id))) {
          const file = `${baseName}_${slot}${extension}`
          const bytes = await readFile(path.join(destination, 'images', file))
          await writeFileAtomic(path.join(root, 'images', file), bytes, { mode: 0o644 })
          const saved = source.records?.find(record => record.slot === slot)
          const sha256 = createHash('sha256').update(bytes).digest('hex')
          if (saved && saved.sha256 !== sha256) throw /* plain-error: openDetailPublication throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('已发布详情页发生变化，请核对成品')
          const record = saved ?? { slot, attempts: 0, qa: 'retained', sha256 }
          await writeFileAtomic(path.join(root, `${slot}.json`), JSON.stringify(record), { mode: 0o644 })
        }
      }
    }
    await writeFileAtomic(stateFile, JSON.stringify(identity), { mode: 0o644 })
  }
  await hideOnWindows(path.join(destination, '.dsh-images'))
  await hideOnWindows(root)
  const completed: ImageSlotRecord[] = []
  for (const slot of slots) {
    const raw = await readOptional(path.join(root, `${slot}.json`))
    if (raw === undefined) continue
    const parsed = recordSchema.safeParse(JSON.parse(raw.toString()))
    if (!parsed.success || parsed.data.slot !== slot) throw /* plain-error: openDetailPublication throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`product-pipeline: invalid recovery record ${slot}`)
    const bytes = await readOptional(path.join(root, 'images', `${baseName}_${slot}${extension}`))
    if (bytes !== undefined && createHash('sha256').update(bytes).digest('hex') === parsed.data.sha256) {
      const { slot: id, attempts, qa, sha256, warning, colorRank, colorPresence, colorId } = parsed.data
      if ((!onlySlots || onlySlots.includes(slot)) && colorId !== input.pageColors?.[slot]) continue
      completed.push({ slot: id, attempts, qa, sha256,
        ...(colorId ? { colorId } : {}),
        ...(warning === undefined ? {} : { warning }),
        ...(colorRank === undefined ? {} : { colorRank }),
        ...(colorPresence === undefined ? {} : { colorPresence }),
      })
    }
  }
  for (const [dependent, source] of Object.entries(input.isolatedRoot ? {} : input.identitySources ?? {})) {
    if (completed.some(record => record.slot === source)) continue
    const index = completed.findIndex(record => record.slot === dependent)
    if (index < 0) continue
    await rm(path.join(root, `${dependent}.json`), { force: true })
    completed.splice(index, 1)
  }
  if (input.isolatedRoot && slots.some(slot => !onlySlots?.includes(slot) && !completed.some(item => item.slot === slot))) {
    throw /* plain-error: openDetailPublication throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('保留页面不完整，请核对已发布成品')
  }
  return {
    root,
    completed,
    async save(record) {
      try {
        await writeFileAtomic(path.join(root, `${record.slot}.json`), JSON.stringify(record), { mode: 0o644 })
      } catch (error) {
        throw new ProductPipelineStateFailure(`detail page ${record.slot} recovery record`, error)
      }
    },
    async publish(records) {
      if (!slots.every(slot => records.some(record => record.slot === slot))) return false
      const stage = path.join(root, 'publish')
      await rm(stage, { recursive: true, force: true })
      await mkdir(stage, { recursive: true })
      const failures: AiWatermarkFailure[] = []
      const publishedRecords: ImageSlotRecord[] = []
      try {
        for (const slot of slots) {
          const file = `${baseName}_${slot}${extension}`
          const source = path.join(root, 'images', file)
          const bytes = await readFile(source)
          const publishedPath = path.join(destination, 'images', file)
          const existing = await readOptional(publishedPath)
          if (input.isolatedRoot && !onlySlots?.includes(slot) && !existing?.equals(bytes)) {
            throw /* plain-error: publish throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('成品已更新，停止替换以保留其他页面')
          }
          // A retained page copied back from the published folder is already marked.
          const marked = existing !== undefined && existing.equals(bytes) ? bytes : await markedPage(file, bytes, failures)
          if (marked === undefined) continue
          const record = records.find(item => item.slot === slot)
          if (record) publishedRecords.push({ ...record, sha256: createHash('sha256').update(marked).digest('hex') })
          await writeFileAtomic(path.join(stage, file), marked, { mode: 0o644 })
        }
        if (failures.length > 0) {
          const first = failures[0]
          /* v8 ignore next -- failures.length > 0 means the first page failure exists */
          if (first === undefined) throw /* plain-error: publish throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: watermark failures were recorded without a page')
          throw new AiWatermarkFailure(failures.flatMap(failure => [...failure.fileNames]), first.cause)
        }
        await writeFileAtomic(path.join(stage, '.dsh-template.json'), JSON.stringify({ ...identity, records: publishedRecords }), { mode: 0o644 })
        if (input.isolatedRoot && onlySlots) {
          const names = new Set([...onlySlots.map(id => baseName + '_' + id + extension), '.dsh-template.json'])
          await publishNamedFiles(stage, path.join(destination, 'images'), names)
        } else await atomicPublish(stage, path.join(destination, 'images'))
      } catch (error: unknown) {
        await rm(stage, { recursive: true, force: true })
        throw error
      }
      await hideOnWindows(path.join(destination, 'images', '.dsh-template.json'))
      await rm(root, { recursive: true, force: true })
      return true
    },
  }
}
