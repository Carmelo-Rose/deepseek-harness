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
export { launchChromium, observePayloads, resolveThroughBrowser } from './browser.ts'
export type {
  BrowserContextLike, BrowserFetchResponseLike, BrowserLauncher, BrowserLike,
  BrowserPageLike, BrowserResolveLimits, BrowserResponseLike,
} from './browser.ts'
export * from './parse.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'video-resolve-douyin'
/** Services this plugin requires before it can register the provider. */
export const inject = ['videoResolve']

/** Plugin config for the Douyin resolver. */
export interface Config {
  /** Per-request timeout (ms) for each page read and download attempt. Defaults to 30000. */
  timeoutMs?: number
  /**
   * Drive a real browser before falling back to the plain page read. Douyin
   * serves no video source to an unsigned HTTP client, so leaving this off
   * makes every share link fail; turn it off only where no browser is
   * installed and the failure is the wanted answer. Defaults to true.
   */
  browser?: boolean
  /** Installed browser channel to drive, e.g. `chrome` or `msedge`. Defaults to `chrome`. */
  browserChannel?: string
  /** Explicit browser binary, when the channel is not installed under its standard name. */
  browserExecutablePath?: string
  /** Run the browser without a visible window. Defaults to true. */
  browserHeadless?: boolean
  /** How long (ms) to keep watching the page after it loads, for the signed request it issues itself. Defaults to 9000. */
  browserSettleMs?: number
}

/** Schemastery validator/default for {@link Config}. */
export const Config: Schema<Config> = z.object({
  timeoutMs: z.number().default(30_000).description('Per-request timeout (ms) for each page read and download attempt.'),
  browser: z.boolean().default(true).description('Drive a real browser before falling back to the plain page read.'),
  browserChannel: z.string().default('chrome').description('Installed browser channel to drive, e.g. chrome or msedge.'),
  browserExecutablePath: z.string().description('Explicit browser binary, when the channel is not installed under its standard name.'),
  browserHeadless: z.boolean().default(true).description('Run the browser without a visible window.'),
  browserSettleMs: z.number().default(9_000).description('How long (ms) to keep watching the page after it loads.'),
})

/**
 * Register the Douyin resolver into `ctx.videoResolve`.
 * @param ctx - Cordis context carrying the resolution registry.
 * @param config - plugin configuration; schemastery has filled every defaulted field.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = config as {
    timeoutMs: number
    browser: boolean
    browserChannel: string
    browserExecutablePath?: string
    browserHeadless: boolean
    browserSettleMs: number
  }
  ctx.effect(
    () => ctx.videoResolve.registerProvider(new DouyinVideoResolveProvider({
      timeoutMs: resolved.timeoutMs,
      browser: {
        enabled: resolved.browser,
        timeoutMs: resolved.timeoutMs,
        settleMs: resolved.browserSettleMs,
        headless: resolved.browserHeadless,
        channel: resolved.browserChannel,
        ...resolved.browserExecutablePath === undefined ? {} : { executablePath: resolved.browserExecutablePath },
      },
    })),
    'video-resolve-douyin: provider',
  )
}
