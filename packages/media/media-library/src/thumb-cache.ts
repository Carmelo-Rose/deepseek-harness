/**
 * Tenant-local thumbnail and display-image cache under `<DSH_HOME>/cache/media-library`.
 * @module @deepseek-ai/dsh-media-library/src/thumb-cache
 */

import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

/** Bounded, tenant-isolated WebP thumbnail cache with in-flight deduplication and mtime LRU eviction. */
export class MediaThumbCache {
  private readonly inFlight = new Map<string, Promise<Buffer>>()

  constructor(
    private readonly cacheDir: string,
    private readonly maxBytes: number,
  ) {}

  /**
   * Read or generate a rotated WebP thumbnail for a local image file.
   * @param sourcePath - absolute host path to the source image.
   * @param version - cache-busting version string (e.g. `mtimeMs:size`).
   * @param maxEdge - maximum pixel edge length.
   * @returns encoded WebP bytes.
   */
  async getOrCreate(sourcePath: string, version: string, maxEdge: number): Promise<Buffer> {
    const key = createHash('sha256').update(`${sourcePath}\0${version}\0${maxEdge}`).digest('hex')
    const filePath = path.join(this.cacheDir, key.slice(0, 2), `${key}.webp`)

    try {
      return await readFile(filePath)
    } catch {
      // Cache miss; generate below.
    }

    const pending = this.inFlight.get(key)
    if (pending !== undefined) return pending

    const task = this.generateAndStore(sourcePath, filePath, maxEdge).finally(() => {
      this.inFlight.delete(key)
    })
    this.inFlight.set(key, task)
    return task
  }

  private async generateAndStore(sourcePath: string, filePath: string, maxEdge: number): Promise<Buffer> {
    const buffer = await sharp(sourcePath)
      .rotate()
      .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer()

    await mkdir(path.dirname(filePath), { recursive: true })
    const tmp = `${filePath}.${randomUUID()}.tmp`
    await writeFile(tmp, buffer)
    await rename(tmp, filePath)
    await this.evictIfNeeded()
    return buffer
  }

  private async evictIfNeeded(): Promise<void> {
    const entries: { readonly file: string; readonly size: number; readonly mtimeMs: number }[] = []
    let total = 0
    try {
      const shards = await readdir(this.cacheDir, { withFileTypes: true })
      for (const shard of shards) {
        if (!shard.isDirectory()) continue
        const shardDir = path.join(this.cacheDir, shard.name)
        const files = await readdir(shardDir, { withFileTypes: true })
        for (const f of files) {
          if (!f.isFile() || !f.name.endsWith('.webp')) continue
          const full = path.join(shardDir, f.name)
          const st = await stat(full).catch(() => undefined)
          if (st === undefined) continue
          total += st.size
          entries.push({ file: full, size: st.size, mtimeMs: st.mtimeMs })
        }
      }
    } catch {
      return
    }
    if (total <= this.maxBytes) return
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs)
    for (const entry of entries) {
      if (total <= this.maxBytes) break
      await unlink(entry.file).catch(() => undefined)
      total -= entry.size
    }
  }
}
