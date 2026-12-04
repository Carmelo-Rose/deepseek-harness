/**
 * Reuses encoded original and template preview renditions for one Host.
 * The cache lives on the product-pipeline service, not in module state.
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'

/** Longest side of a list or strip thumbnail, in pixels. */
export const PREVIEW_THUMB_EDGE = 240

/** Longest side of a lightbox display rendition, in pixels. */
export const PREVIEW_DISPLAY_EDGE = 1600

/**
 * Original bytes at or below this size are returned unchanged when both sides
 * already fit {@link PREVIEW_DISPLAY_EDGE}. Re-encoding those files costs more
 * than it saves, and a tiny fixture must stay byte-identical.
 */
export const PREVIEW_PASS_THROUGH_BYTES = 128 * 1024

/** Private browser cache for a URL whose version matches the file being served. */
export const PREVIEW_IMMUTABLE_CACHE = 'private, max-age=31536000, immutable'

/** Browser cache policy for listings and for URLs without a matching version. */
export const PREVIEW_NO_STORE = 'private, no-store'

const DEFAULT_MEMORY_ENTRIES = 128
const DEFAULT_DISK_BYTES = 512 * 1024 * 1024

/**
 * Version token placed in an original-preview URL.
 * It changes when the file's mtime or size changes.
 * @param info - filesystem identity of the file being listed or served.
 * @returns the `v` query value.
 */
export function fileVersion(info: { mtimeMs: number; size: number }): string {
  return `${info.mtimeMs}-${info.size}`
}

/**
 * Stable identity of one original file for a rendition cache key.
 * @param info - filesystem identity of the opened file.
 * @returns the identity string hashed into the cache key.
 */
export function originalFileIdentity(info: { dev: number; ino: number; mtimeMs: number; size: number }): string {
  return `${info.dev}:${info.ino}:${info.mtimeMs}:${info.size}`
}

/**
 * Cache key for one encoded rendition.
 * @param identity - file identity or validated template digest.
 * @param mode - thumbnail or display rendition.
 * @returns a 64-character hex file name.
 */
export function previewRenditionKey(identity: string, mode: 'thumb' | 'display'): string {
  return createHash('sha256').update(`${identity}\0${mode}`).digest('hex')
}

/**
 * Encode a preview WebP fitted inside a square of `edge` pixels.
 * @param bytes - original image bytes whose signature was already checked.
 * @param edge - maximum width and height.
 * @param quality - WebP quality.
 * @returns the encoded rendition.
 */
export async function encodePreviewWebp(bytes: Buffer, edge: number, quality: number): Promise<Buffer> {
  return sharp(bytes).rotate().resize({
    width: edge, height: edge, fit: 'inside', withoutEnlargement: true,
  }).webp({ quality }).toBuffer()
}

/**
 * Whether a display request can return the original bytes.
 * A file larger than {@link PREVIEW_PASS_THROUGH_BYTES}, or with either side
 * above {@link PREVIEW_DISPLAY_EDGE}, returns false. Unreadable dimensions
 * also return false so the caller encodes or reports the image as invalid.
 * @param bytes - original image bytes.
 * @returns true when the original bytes are the display rendition.
 */
export async function displayFitsOriginal(bytes: Buffer): Promise<boolean> {
  if (bytes.length > PREVIEW_PASS_THROUGH_BYTES) return false
  try {
    const meta = await sharp(bytes).metadata()
    const width = meta.width ?? Number.POSITIVE_INFINITY
    const height = meta.height ?? Number.POSITIVE_INFINITY
    return width <= PREVIEW_DISPLAY_EDGE && height <= PREVIEW_DISPLAY_EDGE
  } catch (_error: unknown) {
    return false
  }
}

/**
 * Memory and disk cache of encoded preview renditions.
 * A missing entry, a failed read, and a failed write are misses: the caller
 * still returns the rendition it encoded. The directory is created on the
 * first successful store.
 */
export class PreviewRenditionCache {
  private readonly memory = new Map<string, Buffer>()

  /**
   * @param directory - cache directory. The default is under the OS temporary directory.
   * @param memoryEntries - newest encoded renditions kept in this process.
   * @param diskBytes - oldest files are removed after a store when the directory exceeds this size.
   */
  constructor(
    private readonly directory = path.join(tmpdir(), 'dsh-product-pipeline-preview'),
    private readonly memoryEntries = DEFAULT_MEMORY_ENTRIES,
    private readonly diskBytes = DEFAULT_DISK_BYTES,
  ) {}

  /**
   * Read one rendition, from memory first and then from disk.
   * @param key - hex key from {@link previewRenditionKey}.
   * @returns the stored bytes, or undefined when the entry is absent or unreadable.
   */
  async get(key: string): Promise<Buffer | undefined> {
    const remembered = this.memory.get(key)
    if (remembered !== undefined) {
      this.memory.delete(key)
      this.memory.set(key, remembered)
      return remembered
    }
    try {
      const bytes = await readFile(this.file(key))
      this.remember(key, bytes)
      return bytes
    } catch (_error: unknown) {
      // A missing or unreadable file is a miss; the caller encodes again.
      return undefined
    }
  }

  /**
   * Store one rendition. A write failure leaves the directory unchanged for that key.
   * @param key - hex key from {@link previewRenditionKey}.
   * @param body - encoded WebP bytes.
   */
  async put(key: string, body: Buffer): Promise<void> {
    try {
      await mkdir(this.directory, { recursive: true })
      await writeFile(this.file(key), body)
      this.remember(key, body)
      await this.trim()
    } catch (_error: unknown) {
      // The response is already encoded; a failed store only repeats that work next time.
    }
  }

  private file(key: string): string {
    if (!/^[a-f0-9]{64}$/u.test(key)) throw new Error('product-pipeline: invalid preview cache key')
    return path.join(this.directory, key)
  }

  private remember(key: string, body: Buffer): void {
    this.memory.delete(key)
    this.memory.set(key, body)
    while (this.memory.size > this.memoryEntries) {
      const oldest = this.memory.keys().next().value
      if (oldest === undefined) return
      this.memory.delete(oldest)
    }
  }

  private async trim(): Promise<void> {
    let entries: { name: string; size: number; mtimeMs: number }[]
    try {
      const names = await readdir(this.directory)
      entries = []
      for (const name of names) {
        if (!/^[a-f0-9]{64}$/u.test(name)) continue
        const info = await stat(path.join(this.directory, name))
        if (!info.isFile()) continue
        entries.push({ name, size: info.size, mtimeMs: info.mtimeMs })
      }
    } catch (_error: unknown) {
      return
    }
    let total = entries.reduce((sum, entry) => sum + entry.size, 0)
    if (total <= this.diskBytes) return
    entries.sort((left, right) => left.mtimeMs - right.mtimeMs)
    for (const entry of entries) {
      if (total <= this.diskBytes) return
      try {
        await unlink(path.join(this.directory, entry.name))
        total -= entry.size
      } catch (_error: unknown) {
        // A file removed by another request is already gone.
      }
    }
  }
}
