/** Offload personal search, page selection and aggregates to one bounded worker per active library. */
import { tmpdir } from 'node:os'
import { Worker } from 'node:worker_threads'
import type { MediaListQuery, MediaListResult } from './types.ts'

/** Opening the legacy library does not start a reader thread. */
export class MediaPageReader {
  private worker: Worker | undefined
  private closed = false
  private sequence = 0
  private readonly requests = new Map<number, {
    resolve: (page: MediaListResult | undefined) => void
    reject: (error: Error) => void
  }>()

  constructor(private readonly settings: { file: string; maximum: number; fallback: number }) {}

  private start(): Worker {
    const source = import.meta.url.endsWith('.ts')
    const url = source
      ? new URL('data:text/javascript,' + encodeURIComponent(
        'import { register } from ' + JSON.stringify(import.meta.resolve('tsx/esm/api')) +
        '; register(); await import(' + JSON.stringify(new URL('./page-worker.ts', import.meta.url).href) + ')'))
      : new URL('./types/page-worker.js', import.meta.url)
    const thread = new Worker(url, { execArgv: [], env: { TEMP: tmpdir(), TMPDIR: tmpdir() }, workerData: this.settings })
    const fail = () => {
      if (this.worker !== thread) return
      this.worker = undefined
      for (const pending of this.requests.values()) pending.reject(/* plain-error: fail constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('Media search unavailable. Retry the request.'))
      this.requests.clear()
    }
    thread.on('error', fail)
    thread.on('exit', fail)
    thread.on('message', (reply: { id: number; failed?: boolean; page?: MediaListResult }) => {
      const pending = this.requests.get(reply.id)
      this.requests.delete(reply.id)
      if (reply.failed) pending?.reject(/* plain-error: start constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('Media search failed. Check the tenant database.'))
      else pending?.resolve(reply.page)
    })
    return thread
  }

  /**
   * Read one consistent page snapshot from the bounded worker.
   * @param revision - committed revision the caller authorized.
   * @param query - page filters, sort, and cursor.
   * @returns the selected snapshot, or undefined when the writer has advanced past the revision.
   */
  async read(revision: string, query: MediaListQuery): Promise<MediaListResult | undefined> {
    if (this.closed || this.requests.size >= 64) throw /* plain-error: read throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Media search busy. Retry the request.')
    const thread = this.worker ??= this.start()
    const id = ++this.sequence
    return new Promise((resolve, reject) => {
      thread.postMessage({ id, revision, query })
      this.requests.set(id, { resolve, reject })
    })
  }

  /**
   * Stop the reader worker and reject pending reads.
   * @returns settlement after pending reads stop and the SQLite connection closes.
   */
  async close(): Promise<void> {
    this.closed = true
    await this.worker?.terminate()
  }
}
