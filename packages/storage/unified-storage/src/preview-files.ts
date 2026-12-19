/** One serialized writer and one disk budget for sharded preview files. */
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'

interface Entry { file: string; size: number; mtimeMs: number }

function missing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

/** Each directory has one writer. External cleanup can only reduce its accounted usage. */
export class PreviewFiles {
  private writes = Promise.resolve()
  private inventory: { bytes: number; files: Map<string, number> } | undefined

  constructor(private readonly cacheDir: string, private readonly maxBytes: number | (() => number)) {}

  private file(key: string, kind: 'webp' | 'duration') {
    if (!/^[a-f0-9]{64}$/u.test(key)) throw /* plain-error: file throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('Invalid preview digest')
    return path.join(this.cacheDir, key.slice(0, 2), key + (kind === 'duration' ? '.duration' : '.webp'))
  }

  /**
   * Read one encoded preview rendition from disk.
   * @param key - Versioned digest.
   * @param kind - Image or video duration sidecar.
   * @returns Encoded bytes, or undefined on a miss.
   */
  async get(key: string, kind: 'webp' | 'duration' = 'webp'): Promise<Buffer | undefined> {
    const file = this.file(key, kind)
    try {
      const bytes = await readFile(file)
      const inventory = this.inventory
      if (inventory?.files.delete(file)) inventory.files.set(file, bytes.length)
      return bytes
    } catch (_error) {
      // The caller may still be able to encode from the authorized original.
      return undefined
    }
  }

  /**
   * Queue one encoded rendition for serialized storage.
   * @param key - Versioned digest.
   * @param bytes - Encoded rendition.
   * @param kind - Image or video duration sidecar.
   * @returns Settlement of this best-effort write.
   */
  async put(key: string, bytes: Buffer, kind: 'webp' | 'duration' = 'webp'): Promise<void> {
    const file = this.file(key, kind)
    this.writes = this.writes.then(() => this.store(file, bytes)).catch(() => {
      // Recount after uncertain writes.
      this.inventory = undefined
    })
    await this.writes
  }

  /**
   * Wait for all queued preview writes.
   * @returns Completion of previously queued writes.
   */
  drain(): Promise<void> { return this.writes }

  private async store(file: string, bytes: Buffer): Promise<void> {
    const limit = typeof this.maxBytes === 'number' ? this.maxBytes : this.maxBytes()
    if (bytes.length > limit) return
    await mkdir(path.dirname(file), { recursive: true })
    const inventory = this.inventory ??= await this.scan()
    const previous = inventory.files.get(file)
    if (previous !== undefined) {
      inventory.bytes -= previous
      inventory.files.delete(file)
    }
    for (const [old, size] of inventory.files) {
      if (inventory.bytes + bytes.length <= limit) break
      try { await unlink(old) } catch (error) {
        if (!missing(error)) throw error
      }
      inventory.files.delete(old)
      inventory.bytes -= size
    }
    const tmp = file + '.' + randomUUID() + '.tmp'
    try {
      await writeFile(tmp, bytes, { flag: 'wx', mode: 0o600 })
      await rename(tmp, file)
    } catch (error) {
      await unlink(tmp).catch(() => undefined)
      throw error
    }
    inventory.files.set(file, bytes.length)
    inventory.bytes += bytes.length
  }

  private async scan() {
    const entries: Entry[] = []
    let bytes = 0
    for (const shard of await readdir(this.cacheDir, { withFileTypes: true })) {
      if (!shard.isDirectory() || !/^[a-f0-9]{2}$/u.test(shard.name)) continue
      const dir = path.join(this.cacheDir, shard.name)
      for (const item of await readdir(dir, { withFileTypes: true })) {
        if (!item.isFile() || !/^[a-f0-9]{64}\.(?:webp|duration)$/u.test(item.name) || !item.name.startsWith(shard.name)) continue
        const file = path.join(dir, item.name)
        try {
          const { size, mtimeMs } = await stat(file)
          entries.push({ file, size, mtimeMs })
          bytes += size
        } catch (error) {
          if (!missing(error)) throw error
        }
      }
    }
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs)
    return { bytes, files: new Map(entries.map(entry => [entry.file, entry.size])) }
  }
}
