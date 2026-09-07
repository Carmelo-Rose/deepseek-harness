/**
 * Douyin `VideoResolveProvider` plugin. It contributes to the `ctx.videoResolve`
 * registry without owning the service.
 * @module @deepseek-ai/dsh-video-resolve-douyin
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-video-resolve'
import { DouyinVideoResolveProvider } from './provider.ts'

export {
  DOUYIN_VIDEO_RESOLVE_PROVIDER_ID,
  DouyinVideoResolveProvider,
} from './provider.ts'
export type { DouyinResolveLimits } from './provider.ts'
export * from './parse.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'video-resolve-douyin'
/** Services this plugin requires before it can register the provider. */
export const inject = ['videoResolve']

/** Plugin config for the Douyin resolver. */
export interface Config {
  /** Per-request timeout (ms) for each page read and download attempt. Defaults to 30000. */
  timeoutMs?: number
}

/** Schemastery validator/default for {@link Config}. */
export const Config: Schema<Config> = z.object({
  timeoutMs: z.number().default(30_000).description('Per-request timeout (ms) for each page read and download attempt.'),
})

/**
 * Register the Douyin resolver into `ctx.videoResolve`.
 * @param ctx - Cordis context carrying the resolution registry.
 * @param config - plugin configuration; schemastery has filled every defaulted field.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = config as { timeoutMs: number }
  ctx.effect(
    () => ctx.videoResolve.registerProvider(new DouyinVideoResolveProvider({ timeoutMs: resolved.timeoutMs })),
    'video-resolve-douyin: provider',
  )
}
