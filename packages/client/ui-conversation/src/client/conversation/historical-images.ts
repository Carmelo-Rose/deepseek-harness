/** Session-scoped durable image URL cache shared by Conversation targets. */
import type { Context } from '@deepseek-ai/cordis'
import type { ImageAttachmentRef, ImageDisplayVariant } from '@deepseek-ai/dsh-attachment'
import type { ISessions, SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { bytesToBase64 } from '@deepseek-ai/dsh-util-crypto'
import { WeakMapWithValues } from '@deepseek-ai/dsh-util-values'

interface ImageUrlEntry {
  readonly binding: SessionBinding
  readonly variant: ImageDisplayVariant
  current?: string
  /** Encoded byte length behind `current`, known only after a canonical read. */
  bytes: number
  /** Value of the cache's use counter at this entry's last resolve or peek. */
  used: number
  pending: Promise<string>
}

/** Retention and concurrency budget for durable image reads. */
export interface HistoricalImageLimits {
  /** Durable reads allowed in flight at once; the rest queue. */
  maxConcurrentReads: number
  /** Retained encoded bytes of `original` versions before the least recently used are released. */
  originalBudgetBytes: number
}

/**
 * Resolve durable Conversation images and release their browser URLs with Session scope.
 *
 * Two versions of one attachment are cached independently: `display` holds the
 * small derived bytes every tile shows and is retained for the Session's
 * lifetime, while `original` holds full-resolution bytes read only when someone
 * opens, downloads, or reuses a picture, and is evicted in least-recently-used
 * order once the retained total passes its budget.
 */
export class HistoricalImageCache {
  private readonly entries = new WeakMapWithValues<SessionBinding, Map<string, ImageUrlEntry>>()
  private readonly scopeDisposers = new WeakMapWithValues<SessionBinding, () => void>()
  private readonly urls = new Set<string>()
  private readonly waiting: (() => void)[] = []
  private active = 0
  private uses = 0
  private disposed = false

  /**
   * @param ctx - Owning ui-conversation fiber.
   * @param sessions - Session Controller object layer.
   * @param limits - read concurrency and full-resolution retention budget.
   */
  constructor(
    ctx: Context,
    private readonly sessions: ISessions,
    private readonly limits: HistoricalImageLimits,
  ) {
    ctx.effect(() => () => { this.dispose() }, 'ui-conversation historical image cache')
  }

  /**
   * Resolve and cache one stored image URL.
   * @param sessionId - Session binding that owns the cached URL lifetime.
   * @param attachment - Durable image reference.
   * @param variant - which version to read.
   * @returns browser URL valid until the Session binding is released.
   */
  resolve(
    sessionId: SessionId,
    attachment: ImageAttachmentRef,
    variant: ImageDisplayVariant,
  ): Promise<string> {
    if (this.disposed) return Promise.reject(new Error('ui-conversation image cache is disposed'))
    const binding = this.sessions.binding(sessionId)
    if (binding === undefined) {
      return Promise.reject(new Error(`ui-conversation: unknown session "${sessionId}"`))
    }
    const entries = this.bindScope(binding)
    const key = this.key(attachment, variant)
    const cached = entries.get(key)
    if (cached !== undefined) {
      cached.used = this.uses += 1
      return cached.pending
    }
    const entry: ImageUrlEntry = {
      binding,
      variant,
      bytes: 0,
      used: this.uses += 1,
      pending: Promise.resolve(''),
    }
    entries.set(key, entry)
    entry.pending = this.loadCanonical(key, entry, attachment)
    return entry.pending
  }

  /**
   * Return an already-displayable URL without starting a read.
   * @param sessionId - Session binding that owns the cached URL lifetime.
   * @param attachment - Durable image reference.
   * @param variant - which version to read.
   * @returns current preview or canonical URL when cached.
   */
  peek(
    sessionId: SessionId,
    attachment: ImageAttachmentRef,
    variant: ImageDisplayVariant,
  ): string | undefined {
    const binding = this.sessions.binding(sessionId)
    const entry = binding === undefined
      ? undefined
      : this.entries.get(binding)?.get(this.key(attachment, variant))
    if (entry === undefined) return undefined
    entry.used = this.uses += 1
    return entry.current
  }

  /**
   * Adopt a submission preview while fetching the durable admitted bytes.
   * The preview is available synchronously, then replaced and revoked when
   * the canonical attachment read completes. It stands in for the `display`
   * version, the one every transcript tile asks for.
   * @param sessionId - Session binding that owns the cached URL lifetime.
   * @param attachment - Durable image reference the URL temporarily displays.
   * @param url - browser URL to adopt.
   * @returns whether the cache took ownership.
   */
  seed(sessionId: SessionId, attachment: ImageAttachmentRef, url: string): boolean {
    if (this.disposed) return false
    const binding = this.sessions.binding(sessionId)
    if (binding === undefined) return false
    const entries = this.bindScope(binding)
    const key = this.key(attachment, 'display')
    if (entries.has(key)) return false
    const entry: ImageUrlEntry = {
      binding,
      variant: 'display',
      current: url,
      bytes: 0,
      used: this.uses += 1,
      pending: Promise.resolve(url),
    }
    this.urls.add(url)
    entries.set(key, entry)
    entry.pending = this.loadCanonical(key, entry, attachment).catch((error: unknown) => {
      if (entries.get(key) === entry && entry.current === url) {
        entries.delete(key)
        this.releaseUrl(url)
      }
      throw error
    })
    // Seed begins the durable read before a transcript image necessarily
    // mounts. Keep that legitimate no-consumer path from becoming an
    // unhandled rejection; resolve() still returns the rejecting promise.
    void entry.pending.catch(() => {})
    return true
  }

  private key(
    attachment: ImageAttachmentRef,
    variant: ImageDisplayVariant,
  ): string {
    return `${variant}:${attachment.attachmentId}`
  }
  private loadCanonical(
    key: string,
    entry: ImageUrlEntry,
    attachment: ImageAttachmentRef,
  ): Promise<string> {
    return this.gated(() => entry.binding.session.readAttachment(attachment, entry.variant))
      .then((result) => {
        if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`)
        this.assertLive(key, entry)
        let url: string
        if (typeof URL.createObjectURL !== 'function') {
          url = `data:${result.value.mediaType};base64,${bytesToBase64(result.value.data)}`
        } else {
          // The decoded bytes are already this cache's own buffer; handing the
          // view straight to Blob avoids a second full-size copy per image.
          url = URL.createObjectURL(new Blob([result.value.data], { type: result.value.mediaType }))
        }
        this.assertLive(key, entry)
        this.urls.add(url)
        const previous = entry.current
        entry.current = url
        entry.bytes = result.value.data.byteLength
        entry.used = this.uses += 1
        if (previous !== undefined && previous !== url) this.releaseUrl(previous)
        this.evictOriginals(entry)
        return url
      })
      .catch((error: unknown) => {
        const entries = this.entries.get(entry.binding)
        if (entries?.get(key) === entry && entry.current === undefined) entries.delete(key)
        throw error
      })
  }

  /**
   * Run one durable read under the concurrency limit. A disposed cache releases
   * every waiter so no caller is left pending; `assertLive` then rejects it.
   */
  private async gated<T>(run: () => Promise<T>): Promise<T> {
    if (this.active >= this.limits.maxConcurrentReads) {
      await new Promise<void>((resolve) => { this.waiting.push(resolve) })
    } else {
      this.active += 1
    }
    try {
      return await run()
    } finally {
      // Hand this slot to the next waiter rather than freeing and re-taking it,
      // so a queued read cannot be overtaken by a caller arriving in between.
      const next = this.waiting.shift()
      if (next === undefined) this.active -= 1
      else next()
    }
  }

  /** Release full-resolution versions in least-recently-used order, keeping the newest one. */
  private evictOriginals(keep: ImageUrlEntry): void {
    const originals: { key: string; entry: ImageUrlEntry }[] = []
    let retained = 0
    for (const entries of this.entries.values) {
      for (const [key, entry] of entries) {
        if (entry.variant !== 'original' || entry.current === undefined) continue
        retained += entry.bytes
        if (entry !== keep) originals.push({ key, entry })
      }
    }
    if (retained <= this.limits.originalBudgetBytes) return
    originals.sort((left, right) => left.entry.used - right.entry.used)
    for (const candidate of originals) {
      if (retained <= this.limits.originalBudgetBytes) return
      retained -= candidate.entry.bytes
      this.entries.get(candidate.entry.binding)?.delete(candidate.key)
      if (candidate.entry.current !== undefined) this.releaseUrl(candidate.entry.current)
    }
  }

  private assertLive(key: string, entry: ImageUrlEntry): void {
    if (this.disposed) throw new Error('ui-conversation image cache was disposed before loading completed')
    if (this.entries.get(entry.binding)?.get(key) !== entry) {
      throw new Error('ui-conversation image scope was released before loading completed')
    }
  }

  private bindScope(binding: SessionBinding): Map<string, ImageUrlEntry> {
    const existing = this.entries.get(binding)
    if (existing !== undefined) return existing
    const entries = new Map<string, ImageUrlEntry>()
    this.entries.set(binding, entries)
    const dispose = binding.ctx.effect(() => () => {
      this.scopeDisposers.delete(binding)
      this.release(binding, entries)
    }, 'ui-conversation historical image scope')
    const release = (): void => { void dispose() }
    this.scopeDisposers.set(binding, release)
    return entries
  }

  private release(binding: SessionBinding, entries: Map<string, ImageUrlEntry>): void {
    if (this.entries.get(binding) === entries) this.entries.delete(binding)
    for (const entry of entries.values()) {
      if (entry.current !== undefined) this.releaseUrl(entry.current)
    }
    entries.clear()
  }

  private releaseUrl(url: string): void {
    if (!this.urls.delete(url)) return
    revokeUrl(url)
  }

  private dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const dispose of [...this.scopeDisposers.values]) dispose()
    this.scopeDisposers.clear()
    for (const url of this.urls) revokeUrl(url)
    this.urls.clear()
    for (const entries of this.entries.values) entries.clear()
    this.entries.clear()
    for (const waiter of this.waiting.splice(0)) waiter()
  }
}

function revokeUrl(url: string): void {
  if (url.startsWith('blob:')) URL.revokeObjectURL(url)
}
