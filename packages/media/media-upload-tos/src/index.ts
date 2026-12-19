/**
 * Volcengine TOS `MediaUploadProvider` plugin. It contributes to the
 * `ctx.mediaUpload` registry without owning the service.
 * @module @deepseek-ai/dsh-media-upload-tos
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-media-upload'
import { TosMediaUploadProvider } from './provider.ts'

export { TOS_MEDIA_UPLOAD_PROVIDER_ID, TosMediaUploadProvider } from './provider.ts'
export type { TosUploadOptions } from './provider.ts'
export * from './sign.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'media-upload-tos'
/** Services this plugin requires before it can register the provider. */
export const inject = ['mediaUpload']

/**
 * Endpoint host derived from the region when cordis.yml omits `endpoint`.
 * @param region - the TOS region, e.g. `cn-shanghai`.
 * @returns the endpoint host without the bucket.
 */
export function defaultEndpoint(region: string): string {
  return `tos-${region}.volces.com`
}

/** Plugin config for the TOS provider. */
export interface Config {
  /** Bucket every object lands in. Required. */
  bucket?: string
  /** TOS region. Defaults to `cn-shanghai`. */
  region?: string
  /** Endpoint host without the bucket. Defaults to `tos-<region>.volces.com`. */
  endpoint?: string
  /** Environment variable holding the Volcengine access key id. Defaults to `TOS_ACCESS_KEY_ID`. */
  accessKeyEnv?: string
  /** Environment variable holding the Volcengine secret access key. Defaults to `TOS_SECRET_ACCESS_KEY`. */
  secretKeyEnv?: string
  /** Key prefix every stored object lands under. Defaults to `dsh/media`. */
  keyPrefix?: string
  /** Lifetime (seconds) of the presigned URL when the caller names none. Defaults to 3600. */
  expiresSeconds?: number
  /** Per-request timeout in milliseconds. Defaults to 120000. */
  timeoutMs?: number
}

/** Schemastery validator/default for {@link Config}. */
export const Config: Schema<Config> = z.object({
  bucket: z.string().description('Bucket every object lands in.'),
  region: z.string().default('cn-shanghai').description('TOS region.'),
  endpoint: z.string().description('Endpoint host without the bucket; defaults to tos-<region>.volces.com.'),
  accessKeyEnv: z.string().default('TOS_ACCESS_KEY_ID').description('Environment variable holding the Volcengine access key id.'),
  secretKeyEnv: z.string().default('TOS_SECRET_ACCESS_KEY').description('Environment variable holding the Volcengine secret access key.'),
  keyPrefix: z.string().default('dsh/media').description('Key prefix every stored object lands under.'),
  expiresSeconds: z.number().default(3600).description('Lifetime (seconds) of the presigned URL when the caller names none.'),
  timeoutMs: z.number().default(120_000).description('Per-request timeout in milliseconds.'),
})

/** Config after schemastery applies field defaults. */
interface ResolvedConfig {
  bucket?: string
  region: string
  endpoint?: string
  accessKeyEnv: string
  secretKeyEnv: string
  keyPrefix: string
  expiresSeconds: number
  timeoutMs: number
}

/**
 * Register the TOS provider into `ctx.mediaUpload`.
 *
 * Placement is validated here and credentials are not: a bucket is a
 * composition decision that is simply wrong when absent, while a missing key
 * is a deployment's own environment, and this plugin ships in a shared bundle
 * that must stay loadable without one. The first upload names the variable.
 * @param ctx - Cordis context carrying the upload registry.
 * @param config - plugin configuration; schemastery has filled every defaulted field.
 */
export function apply(ctx: Context, config: Config): void {
  const resolved = config as ResolvedConfig
  if (resolved.bucket === undefined || resolved.bucket === '') {
    throw /* plain-error: apply throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-upload-tos: bucket is required')
  }
  const options = {
    bucket: resolved.bucket,
    region: resolved.region,
    endpoint: resolved.endpoint ?? defaultEndpoint(resolved.region),
    accessKeyEnv: resolved.accessKeyEnv,
    secretKeyEnv: resolved.secretKeyEnv,
    keyPrefix: resolved.keyPrefix,
    expiresSeconds: resolved.expiresSeconds,
    timeoutMs: resolved.timeoutMs,
  }
  ctx.effect(
    () => ctx.mediaUpload.registerProvider(new TosMediaUploadProvider(options)),
    'media-upload-tos: provider',
  )
}
