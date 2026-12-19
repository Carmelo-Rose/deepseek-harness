/**
 * Service Definition for the media-upload capability seam (`ctx.mediaUpload`):
 * turn bytes a consumer holds into a URL some other party can fetch.
 *
 * The seam exists because an inference vendor cannot read this process's
 * memory or this network's filesystem. Inlining bytes as base64 is the way
 * around that for small payloads and only for small payloads — vendors cap the
 * encoded request body far below what they accept behind a URL — so anything
 * larger has to be somewhere fetchable first. Where that somewhere is (which
 * cloud, which bucket, public or presigned) is a deployment's business, which
 * is what makes it a seam rather than a helper.
 *
 * Selection follows the `dsh-web` idiom: a single registered provider
 * auto-selects, and a composition with several pins one by id.
 * @module @deepseek-ai/dsh-media-upload
 */

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type { MediaUploadProvider, MediaUploadRequest, UploadedMedia } from './types.ts'
import { MediaUploadError } from './types.ts'

export { MediaUploadError } from './types.ts'
export type {
  MediaUploadErrorCode,
  MediaUploadProvider,
  MediaUploadRequest,
  UploadedMedia,
} from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Optional media-upload seam; absent without a provider composition. */
    mediaUpload: MediaUploadRuntime
  }
}

/** Cordis plugin name used by loader diagnostics. */
export const name = 'media-upload'

/** Plugin config for the media-upload seam. */
export interface Config {
  /**
   * Provider id that wins when several are registered. Optional: a single
   * registered provider auto-selects, so a one-store deployment configures
   * nothing.
   */
  provider?: string
}

/** Schemastery validator/default for {@link Config}. */
export const Config: Schema<Config> = z.object({
  provider: z.string().description('Provider id that wins when several are registered.'),
})

/**
 * Registry and dispatch for media upload.
 *
 * The service owns no storage knowledge: it holds providers and forwards a
 * request to the selected one.
 */
export class MediaUploadRuntime extends Service {
  /** Registered providers by id, in registration order. */
  private readonly providers = new Map<string, MediaUploadProvider>()

  /** Provider id pinned by configuration, or undefined to auto-select. */
  private readonly pinned: string | undefined

  /**
   * @param ctx - Cordis context this service attaches to.
   * @param config - plugin configuration.
   */
  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'mediaUpload')
    this.pinned = config.provider
  }

  /**
   * Register one storage provider for the lifetime of the calling fiber.
   * A duplicate id is rejected so a misconfigured composition fails at load
   * rather than storing through whichever registration happened to win.
   * @param provider - the storage backend to contribute.
   * @returns a disposer that removes the registration.
   */
  registerProvider(provider: MediaUploadProvider): () => void {
    if (this.providers.has(provider.id)) {
      throw /* plain-error: registerProvider throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`mediaUpload: duplicate provider id ${JSON.stringify(provider.id)}`)
    }
    this.providers.set(provider.id, provider)
    return () => {
      // Only retract this exact registration: a later re-register under the
      // same id must survive an earlier fiber's disposal.
      if (this.providers.get(provider.id) === provider) this.providers.delete(provider.id)
    }
  }

  /**
   * Whether an upload would dispatch rather than fail.
   *
   * A consumer asks this before choosing between inlining bytes and uploading
   * them, so a composition with the seam mounted but no usable provider must
   * answer false rather than fail the whole call later.
   * @returns true when {@link upload} has a provider to dispatch to.
   */
  get available(): boolean {
    return this.selected() !== undefined
  }

  /**
   * Store one file through the selected provider.
   * @param request - the bytes, media type, and lifetime.
   * @returns the stored object and its fetchable URL.
   */
  async upload(request: MediaUploadRequest): Promise<UploadedMedia> {
    const provider = this.selected()
    if (provider === undefined) {
      throw new MediaUploadError(
        'NO_PROVIDER',
        this.pinned === undefined
          ? 'mediaUpload: no storage provider is registered'
          : `mediaUpload: no registered provider has id ${JSON.stringify(this.pinned)}`,
      )
    }
    return provider.upload(request)
  }

  /** The pinned provider, the only registered one, or undefined. */
  private selected(): MediaUploadProvider | undefined {
    if (this.pinned !== undefined) return this.providers.get(this.pinned)
    // Auto-select only when the choice is unambiguous: two registered stores
    // with no pin is a composition mistake, not a coin flip.
    return this.providers.size === 1 ? [...this.providers.values()][0] : undefined
  }
}

export default MediaUploadRuntime
