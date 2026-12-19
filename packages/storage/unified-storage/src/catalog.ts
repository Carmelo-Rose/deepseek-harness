/** Query protocol for immutable public snapshots. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Worker } from 'node:worker_threads'
import { z } from 'zod'
import { digest, type Settings, type Source } from './settings.ts'

/** Public page arguments are normalized before hashing. */
export const querySchema = z.strictObject({
  query: z.string().max(2048).default('').transform(value => value.trim().toLowerCase()),
  limit: z.number().int().min(1).max(1000),
  cursor: z.string().max(4096).optional(),
  relativePath: z.string().max(4096).default(''),
  folders: z.array(z.string().min(1).max(4096)).max(2048).default([]).transform(paths => [...new Set(paths)].sort()),
  extensions: z.array(z.string().max(24)).max(128).default([]).transform(list =>
    [...new Set(list.map(ext => ext.toLowerCase().replace(/^\.?/u, '.')))].sort()),
})
/** Committed publication metadata. */
export const publication = z.strictObject({
  version: z.uuid(), count: z.number().int().nonnegative(), updatedAt: z.iso.datetime(),
})
/** Durable generation identifier. */
export type Publication = z.infer<typeof publication>
/** Queries and incremental scan batches run off the host event loop. */
export type Work =
  | { op: 'templates'; file: string }
  | { op: 'reindex'; file: string }
  | { op: 'directory'; file: string; parent: string }
  | { op: 'previews'; dir: string; clear: boolean }
  | { op: 'scan'; source: Source; file: string; batchSize: number; incremental?: { from: string; branches: string[] } }
  | { op: 'page'; source: Source; file: string; version: string; scope: string; request: z.infer<typeof querySchema> }

const item = z.strictObject({
  name: z.string(), relativePath: z.string(), mtimeMs: z.number(), size: z.number(),
  fileRevision: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
})
/** Validate records returning from Redis and worker messages. */
export const pageSchema = z.strictObject({
  items: z.array(item), folders: z.array(item.pick({ name: true, relativePath: true })),
  total: z.number().int().nonnegative(), indexVersion: z.uuid(), nextCursor: z.string().optional(),
})
/** A completed scan batch may leave pending work on disk. */
export const scanResult = z.strictObject({ count: z.number(), done: z.number(), pending: z.number() })

/**
 * Resolve the publication directory for one authorized source.
 * @param settings - Deployment paths.
 * @param source - Authorized source.
 * @returns Source-specific publication directory.
 */
export function catalogDir(settings: Settings, source: Source): string {
  return join(settings.dir, 'public', digest(source))
}
/**
 * Read the pointer to the last completely published generation.
 * @param dir - Source-specific directory.
 * @returns Last completely published generation.
 */
export function published(dir: string): Publication {
  try {
    return publication.parse(JSON.parse(readFileSync(join(dir, 'current.json'), 'utf8')))
  } catch (cause) {
    throw /* plain-error: published throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('No verified catalog is available. Retry after publication.', { cause })
  }
}

/** Serial SQLite worker with a bounded queue and explicit shutdown. */
export class CatalogWorker {
  private thread: Worker | undefined
  private readonly queue = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  private serial = 0
  private closed = false

  private spawn(): Worker {
    const source = import.meta.url.endsWith('.ts')
    const entry = source
      ? new URL('data:text/javascript,' + encodeURIComponent(
        'import { register } from ' + JSON.stringify(import.meta.resolve('tsx/esm/api')) +
        '; register(); await import(' + JSON.stringify(new URL('./worker.ts', import.meta.url).href) + ')'))
      : new URL('./worker.js', import.meta.url)
    const thread = new Worker(entry, { execArgv: [], env: { TEMP: tmpdir(), TMPDIR: tmpdir() } })
    const failed = (error: Error) => {
      if (this.thread !== thread) return
      this.thread = undefined
      for (const pending of this.queue.values()) pending.reject(error)
      this.queue.clear()
    }
    thread.on('error', failed)
    thread.on('exit', () =>{  failed(/* plain-error: spawn constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('Storage worker stopped')) })
    thread.on('message', (reply: { id: number; error?: string; result?: unknown }) => {
      const pending = this.queue.get(reply.id)
      this.queue.delete(reply.id)
      if (reply.error) pending?.reject(/* plain-error: local failure; no coded HarnessError contract. */ new Error(reply.error))
      else pending?.resolve(reply.result)
    })
    return thread
  }

  /**
   * Send one batch or page to the worker thread.
   * @param work - One batch or page.
   * @returns Result for validation by the requesting operation.
   */
  async run(work: Work): Promise<unknown> {
    if (this.closed || this.queue.size >= 128) throw /* plain-error: run throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Storage busy. Retry the request.')
    const thread = this.thread ??= this.spawn()
    const id = ++this.serial
    return new Promise((resolve, reject) => {
      thread.postMessage({ id, work })
      this.queue.set(id, { resolve, reject })
    })
  }

  /**
   * Stop the worker thread and reject outstanding requests.
   * @returns Completion after worker shutdown and rejection of outstanding requests.
   */
  async close(): Promise<void> {
    this.closed = true
    await this.thread?.terminate()
  }
}
