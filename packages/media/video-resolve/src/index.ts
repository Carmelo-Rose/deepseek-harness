/**
 * Service Definition for the video-resolution capability seam
 * (`ctx.videoResolve`): a registry of platform providers that turn a share-page
 * URL into downloadable video bytes.
 *
 * The seam exists because "share page" is per-platform work — Douyin,
 * Xiaohongshu and Bilibili each need their own page reading — while every
 * consumer wants the same thing back. Selection is by URL, not by config: a
 * provider claims a URL through `canResolve`, so registering several platforms
 * side by side never becomes an ordering question.
 * @module @deepseek-ai/dsh-video-resolve
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type { ResolvedVideo, VideoResolveProvider, VideoResolveRequest } from './types.ts'
import { VideoResolveError } from './types.ts'

export { VideoResolveError } from './types.ts'
export type {
  ResolvedVideo,
  VideoResolveErrorCode,
  VideoResolveProvider,
  VideoResolveRequest,
} from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Optional share-page video resolution seam; absent without a provider composition. */
    videoResolve: VideoResolveRuntime
  }
}

/**
 * Registry and URL-based dispatch for share-page video resolution.
 *
 * The service owns no platform knowledge: it holds providers, asks each whether
 * it claims a URL, and forwards the request to the first that does.
 */
export class VideoResolveRuntime extends Service {
  /** Registered providers by id, in registration order. */
  private readonly providers = new Map<string, VideoResolveProvider>()

  /**
   * @param ctx - Cordis context this service attaches to.
   */
  constructor(ctx: Context) {
    super(ctx, 'videoResolve')
  }

  /**
   * Register one platform provider for the lifetime of the calling fiber.
   * A duplicate id is rejected so a misconfigured composition fails at load
   * rather than resolving through whichever registration happened to win.
   * @param provider - the platform resolver to contribute.
   * @returns a disposer that removes the registration.
   */
  registerProvider(provider: VideoResolveProvider): () => void {
    if (this.providers.has(provider.id)) {
      throw /* plain-error: registerProvider throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`videoResolve: duplicate provider id ${JSON.stringify(provider.id)}`)
    }
    this.providers.set(provider.id, provider)
    return () => {
      // Only retract this exact registration: a later re-register under the
      // same id must survive an earlier fiber's disposal.
      if (this.providers.get(provider.id) === provider) this.providers.delete(provider.id)
    }
  }

  /**
   * Whether any registered provider claims `url`.
   * @param url - candidate share-page URL.
   * @returns true when {@link resolve} would dispatch rather than fail.
   */
  canResolve(url: string): boolean {
    return this.providerFor(url) !== undefined
  }

  /**
   * Resolve one share-page URL to video bytes through its owning provider.
   * @param request - the URL, byte cap, and cancellation signal.
   * @returns the resolved video content and its metadata.
   */
  async resolve(request: VideoResolveRequest): Promise<ResolvedVideo> {
    const provider = this.providerFor(request.url)
    if (provider === undefined) {
      throw new VideoResolveError('NO_PROVIDER', `videoResolve: no registered provider handles ${request.url}`)
    }
    return provider.resolve(request)
  }

  /**
   * First provider claiming `url`, in registration order.
   * @param url - candidate share-page URL.
   * @returns the owning provider, or undefined when none claims it.
   */
  private providerFor(url: string): VideoResolveProvider | undefined {
    for (const provider of this.providers.values()) {
      // A provider's own URL test must never take the whole seam down.
      try {
        if (provider.canResolve(url)) return provider
      } catch {
        continue
      }
    }
    return undefined
  }
}

export default VideoResolveRuntime
