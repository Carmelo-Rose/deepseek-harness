/** A tenant's read-only SQLite connection lives on this worker for the lifetime of the library. */
import { parentPort, workerData } from 'node:worker_threads'
import { z } from 'zod'
import { MediaLibrarySqliteStore } from './sqlite-store.ts'
import type { MediaListQuery } from './types.ts'

const settings = z.strictObject({
  file: z.string().min(1), maximum: z.number().int().positive(), fallback: z.number().int().positive(),
}).parse(workerData)
const db = new MediaLibrarySqliteStore(settings.file, true)
const port = parentPort
if (!port) throw /* plain-error: module throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Media library page worker requires a parent port')
port.on('message', ({ id, revision, query }: { id: number; revision: string; query: MediaListQuery }) => {
  try {
    const page = db.snapshot(revision, query, settings.maximum, settings.fallback)
    port.postMessage({ id, page })
  } catch (_error) {
    // Do not expose file paths or search terms in errors forwarded to the client.
    port.postMessage({ id, failed: true })
  }
})
