/** Disposable directory manifests for one tenant's published product images. */
import { createHash } from 'node:crypto'
import { lstat, readdir } from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { UnifiedStorage } from '@deepseek-ai/dsh-unified-storage'
import type { ProductDeliverableFile } from './download.ts'

const SCHEMA_VERSION = 1
const directoryNames = ['主图', 'SKU', 'images']
const entry = z.string().min(1).refine((value) => {
  const parts = value.split('/')
  const head = parts[0]
  return (parts.length === 1 || (head !== undefined && directoryNames.includes(head)))
    && parts.every(part => part !== '' && !part.startsWith('.') && !/[\\:\0]/u.test(part))
})
const manifest = z.strictObject({
  files: z.array(entry),
  directories: z.array(z.strictObject({ path: z.union([z.literal(''), entry]), stamp: z.string() })),
})

async function stamp(directory: string) {
  const info = await lstat(directory, { bigint: true })
  if (!info.isDirectory() || info.isSymbolicLink()) throw /* plain-error: stamp throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Unsafe published directory')
  return [info.dev, info.ino, info.mtimeNs, info.ctimeNs].join(':')
}

async function collect(root: string, folder: string, result: z.infer<typeof manifest>): Promise<void> {
  const absolute = path.join(root, folder)
  const before = await stamp(absolute)
  const children = await readdir(absolute, { withFileTypes: true })
  if (folder) children.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
  for (const child of children) {
    if (child.name.startsWith('.') || child.isSymbolicLink()) continue
    const name = folder ? folder + '/' + child.name : child.name
    if (child.isFile()) result.files.push(entry.parse(name))
    else if (folder && child.isDirectory()) await collect(root, name, result)
  }
  if (!folder) {
    for (const name of directoryNames) {
      if (children.some(child => child.name === name && child.isDirectory())) await collect(root, name, result)
    }
  }
  if (before !== await stamp(absolute)) throw /* plain-error: collect throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Published directory changed during indexing')
  result.directories.push({ path: folder, stamp: before })
}

/** The live directory tree remains authoritative for download and preview. */
export class PublishedSetIndex {
  private readonly db: DatabaseSync
  private readonly loading = new Map<string, Promise<readonly ProductDeliverableFile[]>>()
  private closed = false

  constructor(private readonly storage: Pick<UnifiedStorage, 'outputIndexPath' | 'authorizeOutput'>) {
    this.db = new DatabaseSync(storage.outputIndexPath())
    try {
      const version = (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
      if (version !== 0 && version !== SCHEMA_VERSION) throw /* plain-error: PublishedSetIndex throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Unknown product manifest version')
      this.db.exec(`CREATE TABLE IF NOT EXISTS outputs(folder TEXT PRIMARY KEY, revision TEXT, body TEXT) STRICT;
        PRAGMA user_version=${SCHEMA_VERSION}`)
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  /**
   * Authorize a published root folder.
   * @param root - Published folder whose grant must still be active when returning image bytes.
   */
  authorize(root: string): void {
    if (this.closed) throw /* plain-error: authorize throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Product index is closed')
    this.storage.authorizeOutput(root)
  }

  /**
   * List indexed deliverable files for a published product directory after validating directory versions.
   * @param root - Published product directory.
   * @returns Current file list after validating directory versions.
   */
  async list(root: string): Promise<readonly ProductDeliverableFile[]> {
    this.authorize(root)
    const pending = this.loading.get(root)
    if (pending) return pending
    const work = this.read(root).finally(() => this.loading.delete(root))
    this.loading.set(root, work)
    return work
  }

  private async read(root: string) {
    const key = createHash('sha256').update(path.resolve(root)).digest('hex')
    const row = this.db.prepare('SELECT revision,body FROM outputs WHERE folder=?').get(key)
    if (row && typeof row.body === 'string' && createHash('sha256').update(row.body).digest('hex') === row.revision) {
      const previous = manifest.parse(JSON.parse(row.body))
      let valid = previous.directories.some(item => item.path === '')
      for (const folder of previous.directories) {
        try {
          if (await stamp(path.join(root, folder.path)) !== folder.stamp) { valid = false; break }
        } catch (_error) {
          valid = false
          break
        }
      }
      if (valid) {
        this.storage.authorizeOutput(root)
        return previous.files.map(entry => ({ entry, absolute: path.join(root, entry) }))
      }
    }
    const current: z.infer<typeof manifest> = { directories: [], files: [] }
    try { await collect(root, '', current) } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
      // A missing child during traversal must not replace a complete manifest.
      return []
    }
    this.storage.authorizeOutput(root)
    const body = JSON.stringify(current)
    this.db.prepare('INSERT OR REPLACE INTO outputs VALUES(?,?,?)').run(key, createHash('sha256').update(body).digest('hex'), body)
    return current.files.map(entry => ({ entry, absolute: path.join(root, entry) }))
  }

  /**
   * Discard the cached manifest for a newly committed directory and rebuild it.
   * @param root - Newly committed directory. A failed derived write never retries the paid operation.
   */
  async refresh(root: string): Promise<void> {
    try {
      await this.rebuildCache(root)
    } catch (_refreshFailed) {
      // Reconcile against the live tree on the next authorized read.
    }
  }

  private async rebuildCache(root: string): Promise<void> {
    this.storage.authorizeOutput(root)
    await this.loading.get(root)?.catch(() => undefined)
    this.db.prepare('DELETE FROM outputs WHERE folder=?').run(createHash('sha256').update(path.resolve(root)).digest('hex'))
    await this.list(root)
  }

  /**
   * Close the index after all active manifest reads finish.
   * @returns Settlement after all active manifest reads finish.
   */
  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    await Promise.allSettled(this.loading.values())
    this.db.close()
  }
}
