/**
 * Reuses encoded original and template preview renditions for one Host.
 * The cache lives on the product-pipeline service, not in module state.
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import type { UnifiedStorage } from '@deepseek-ai/dsh-unified-storage'
import { PreviewWork } from './preview-work.ts'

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

/** Browser-private copies may be retained only while the Host revalidates access. */
export const PREVIEW_REVALIDATE = 'private, no-cache'

/** Browser cache policy for unversioned responses that cannot be revalidated. */
export const PREVIEW_NO_STORE = 'private, no-store'

const DEFAULT_MEMORY_ENTRIES = 128
const DEFAULT_DISK_BYTES = 512 * 1024 * 1024
const MAX_CACHED_TEMPLATE_BYTES = 16 * 1024 * 1024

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
 * @param signal - Optional cancellation signal for the encoding.
 * @returns the encoded rendition.
 */
export async function encodePreviewWebp(bytes: Buffer, edge: number, quality: number, signal?: AbortSignal): Promise<Buffer> {
  signal?.throwIfAborted()
  const image = sharp(bytes).rotate().resize({
    width: edge, height: edge, fit: 'inside', withoutEnlargement: true,
  }).webp({ quality })
  const cancel = () => image.destroy()
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    const result = await image.toBuffer()
    signal?.throwIfAborted()
    return result
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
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
    return meta.width <= PREVIEW_DISPLAY_EDGE && meta.height <= PREVIEW_DISPLAY_EDGE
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
  private readonly work: PreviewWork
  private diskWrites = Promise.resolve()
  private diskUpperBound = Number.POSITIVE_INFINITY
  private storesUntilScan = 0
  private readonly memory = new Map<string, Buffer>()
  private readonly originalValidators = new Map<string, { etag: string; type: string }>()
  private readonly verifiedTemplates = new Map<string, true>()

  /**
   * @param directory - cache directory. The default is under the OS temporary directory.
   * @param memoryEntries - newest encoded renditions kept in this process.
   * @param diskBytes - oldest files are removed after a store when the directory exceeds this size.
   * @param tenant - Optional active tenant. Its shared preview budget supersedes the process cache.
   * @param concurrency - Maximum simultaneous original-image jobs.
   */
  constructor(
    private readonly directory = path.join(tmpdir(), 'dsh-product-pipeline-preview'),
    private readonly memoryEntries = DEFAULT_MEMORY_ENTRIES,
    private readonly diskBytes = DEFAULT_DISK_BYTES,
    private readonly tenant?: () => UnifiedStorage | undefined,
    concurrency = 4,
  ) {
    this.work = new PreviewWork(concurrency)
  }

  /**
   * Share and schedule one source rendition within its active storage instance.
   * @param scope - Active tenant, or undefined for the local cache.
   * @param key - Versioned source and rendition key.
   * @param mode - Requested rendition size.
   * @param signal - This caller's cancellation signal.
   * @param load - Work shared by callers of the same key.
   * @returns The shared rendition.
   */
  originalWork<T>(scope: object | undefined, key: string, mode: 'thumb' | 'display', signal: AbortSignal,
    load: (signal: AbortSignal) => Promise<T>): Promise<T> {
    return this.work.run(scope, key, mode === 'display' ? 1 : 0, signal, load)
  }

  /**
   * Reuse only a validator issued for this opened version and rendition.
   * @param key - Source path, identity, change time and requested size hashed together.
   * @returns The last response headers for that source version, if known.
   */
  originalValidator(key: string): { etag: string; type: string } | undefined {
    return this.originalValidators.get(key)
  }

  /**
   * Remember response metadata without retaining original image bytes.
   * @param key - Versioned source and rendition key.
   * @param etag - Digest of the response body.
   * @param type - MIME type of that response.
   */
  rememberOriginal(key: string, etag: string, type: string): void {
    this.originalValidators.delete(key)
    this.originalValidators.set(key, { etag, type })
    if (this.originalValidators.size > this.memoryEntries) {
      const oldest = this.originalValidators.keys().next().value
      if (oldest !== undefined) this.originalValidators.delete(oldest)
    }
  }

  /**
   * Read one rendition, from memory first and then from disk.
   * @param key - hex key from {@link previewRenditionKey}.
   * @returns the stored bytes, or undefined when the entry is absent or unreadable.
   */
  async get(key: string): Promise<Buffer | undefined> {
    const storage = this.tenant?.()
    if (storage) {
      storage.authorizeTenant()
      return storage.previews.get(key)
    }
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
   * Read an encoded template rendition, admitting legacy disk entries only after decoding them as bounded WebP.
   * The source digest must already have been verified against the authorized template file.
   * @param digest - SHA-256 of that template file.
   * @param mode - requested rendition.
   * @returns A usable rendition, or undefined when the cache misses or contains invalid data.
   */
  async getTemplate(digest: string, mode: 'thumb' | 'display'): Promise<Buffer | undefined> {
    if (!/^[a-f0-9]{64}$/u.test(digest)) return undefined
    const key = previewRenditionKey(digest, mode)
    const storage = this.tenant?.()
    if (storage) storage.authorizeTenant()
    const current = storage ? await storage.previews.get(key) : await this.get(key)
    if (await this.validTemplateRendition(digest, mode, current)) return current

    let legacy: Buffer
    try {
      legacy = await readFile(this.file(key))
    } catch (_error: unknown) {
      return undefined
    }
    if (!await this.validTemplateRendition(digest, mode, legacy)) return undefined
    if (storage) {
      storage.authorizeTenant()
      await storage.previews.put(key, legacy)
    } else this.remember(key, legacy)
    return legacy
  }

  private async validTemplateRendition(digest: string, mode: 'thumb' | 'display', bytes: Buffer | undefined): Promise<boolean> {
    if (bytes === undefined || bytes.length === 0 || bytes.length > MAX_CACHED_TEMPLATE_BYTES) return false
    const contentDigest = createHash('sha256').update(bytes).digest('hex')
    const identity = `${digest}\0${mode}\0${contentDigest}`
    if (this.verifiedTemplates.has(identity)) {
      this.verifiedTemplates.delete(identity)
      this.verifiedTemplates.set(identity, true)
      return true
    }
    try {
      const image = sharp(bytes)
      const metadata = await image.metadata()
      if (metadata.format !== 'webp' || !metadata.width || !metadata.height
        || metadata.width > (mode === 'thumb' ? PREVIEW_THUMB_EDGE : PREVIEW_DISPLAY_EDGE)
        || metadata.height > (mode === 'thumb' ? PREVIEW_THUMB_EDGE : PREVIEW_DISPLAY_EDGE)
        || (metadata.pages ?? 1) !== 1) return false
      await image.stats()
      this.verifiedTemplates.set(identity, true)
      while (this.verifiedTemplates.size > 128) {
        const oldest = this.verifiedTemplates.keys().next().value
        if (oldest === undefined) break
        this.verifiedTemplates.delete(oldest)
      }
      return true
    } catch (_error: unknown) {
      return false
    }
  }

  /**
   * Store one rendition. A write failure leaves the directory unchanged for that key.
   * @param key - hex key from {@link previewRenditionKey}.
   * @param body - encoded WebP bytes.
   */
  async put(key: string, body: Buffer): Promise<void> {
    const storage = this.tenant?.()
    if (storage) {
      storage.authorizeTenant()
      return storage.previews.put(key, body)
    }
    // Count overwrites as new bytes. The upper bound may lead to an early scan, never a late one
    // for this writer. Recount periodically as other fallback processes can share the directory.
    this.diskWrites = this.diskWrites.then(async () => {
      await mkdir(this.directory, { recursive: true })
      await writeFile(this.file(key), body)
      this.remember(key, body)
      this.diskUpperBound += body.byteLength
      if (--this.storesUntilScan <= 0 || this.diskUpperBound > this.diskBytes) await this.trim()
    }).catch(() => {
      this.diskUpperBound = Number.POSITIVE_INFINITY
    })
    await this.diskWrites
  }

  private file(key: string): string {
    if (!/^[a-f0-9]{64}$/u.test(key)) throw /* plain-error: file throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('product-pipeline: invalid preview cache key')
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
    this.storesUntilScan = 64
    this.diskUpperBound = total
    if (total <= this.diskBytes) return
    entries.sort((left, right) => left.mtimeMs - right.mtimeMs)
    for (const entry of entries) {
      if (total <= this.diskBytes) return
      try {
        await unlink(path.join(this.directory, entry.name))
      } catch (_alreadyRemoved: unknown) {
        // A file removed by another request is already gone.
        continue
      }
      total -= entry.size
      this.diskUpperBound = total
    }
  }
}

/**
 * Compare validators for a GET or HEAD after checking access to the representation.
 * @param header - Request If-None-Match value.
 * @param etag - Strong response entity tag.
 * @returns Whether the browser can reuse its stored response.
 */
export function matchesIfNoneMatch(header: string | null, etag: string): boolean {
  return header?.split(',').some((value) => {
    const candidate = value.trim()
    return candidate === '*' || (candidate.startsWith('W/') ? candidate.slice(2) : candidate) === etag
  }) ?? false
}
