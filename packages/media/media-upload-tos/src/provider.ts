/**
 * The Volcengine TOS `MediaUploadProvider`: a signed PUT into a private
 * bucket, answered with a short-lived presigned URL.
 *
 * The bucket stays private on purpose. A public-read object would be readable
 * by anyone who ever saw the URL, forever; a presigned GET is readable by the
 * vendor for as long as the request takes and then stops. That is the whole
 * difference between "the video is on the internet now" and "one fetch was
 * authorized".
 * @module @deepseek-ai/dsh-media-upload-tos
 */

import { randomUUID } from 'node:crypto'
import type { MediaUploadProvider, MediaUploadRequest, UploadedMedia } from '@deepseek-ai/dsh-media-upload'
import { MediaUploadError } from '@deepseek-ai/dsh-media-upload'
import { presignedGetUrl, signedHeaders, type TosSigningContext } from './sign.ts'

/** Registry id this provider claims on `ctx.mediaUpload`. */
export const TOS_MEDIA_UPLOAD_PROVIDER_ID = 'tos'

/** Media type to object extension, for the stored key's suffix. */
const MIME_EXTENSION: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'video/x-msvideo': 'avi',
}

/** Everything the provider needs beyond the seam's request. */
export interface TosUploadOptions {
  /** Bucket name, e.g. `video-plugin`. */
  readonly bucket: string
  /** TOS region, e.g. `cn-shanghai`. */
  readonly region: string
  /** Endpoint host without the bucket, e.g. `tos-cn-shanghai.volces.com`. */
  readonly endpoint: string
  /** Environment variable holding the Volcengine access key id. */
  readonly accessKeyEnv: string
  /** Environment variable holding the Volcengine secret access key. */
  readonly secretKeyEnv: string
  /** Key prefix every stored object lands under. */
  readonly keyPrefix: string
  /** Default lifetime (seconds) of the returned URL when the caller names none. */
  readonly expiresSeconds: number
  /** Per-request timeout in milliseconds. */
  readonly timeoutMs: number
}

/** Object extension for a media type, falling back to `bin`. */
function extensionFor(mediaType: string, fileName?: string): string {
  const known = MIME_EXTENSION[mediaType.split(';')[0]?.trim().toLowerCase() ?? '']
  if (known !== undefined) return known
  const dot = fileName === undefined ? -1 : fileName.lastIndexOf('.')
  if (dot === -1 || fileName === undefined) return 'bin'
  const suffix = fileName.slice(dot + 1).toLowerCase()
  return /^[a-z0-9]{1,8}$/.test(suffix) ? suffix : 'bin'
}

/** Combine the caller's signal with a per-request timeout. */
function requestSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal === undefined ? timeout : AbortSignal.any([signal, timeout])
}

/**
 * Read one required environment variable.
 * @param name - the variable name.
 * @returns its non-empty value.
 */
function requireEnv(name: string): string {
  const value = process.env[name]
  if (value === undefined || value === '') {
    throw new MediaUploadError('UNAUTHORIZED', `tos: missing ${name}`)
  }
  return value
}

/** Volcengine TOS storage provider. */
export class TosMediaUploadProvider implements MediaUploadProvider {
  readonly id = TOS_MEDIA_UPLOAD_PROVIDER_ID

  /** Request host, fixed by the bucket and endpoint. */
  private readonly host: string

  /**
   * @param options - bucket placement, credential sources, and tunables.
   * @param now - clock, injected so tests can pin a signing timestamp.
   */
  constructor(
    private readonly options: TosUploadOptions,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.host = `${options.bucket}.${options.endpoint}`
  }

  /**
   * Credentials for one upload, read at call time.
   *
   * Deliberately not read at load: this provider ships inside a shared bundle,
   * and the surrounding rows all keep a credential-less composition loadable
   * so the failure lands on the call that needed the credential and names the
   * variable to set.
   * @returns the signing context for this request.
   */
  private signingContext(): TosSigningContext {
    return {
      accessKeyId: requireEnv(this.options.accessKeyEnv),
      secretAccessKey: requireEnv(this.options.secretKeyEnv),
      region: this.options.region,
      host: this.host,
    }
  }

  /**
   * Store one file and return a presigned URL for it.
   * @param request - the bytes, media type, and lifetime.
   * @returns the stored object and its fetchable URL.
   */
  async upload(request: MediaUploadRequest): Promise<UploadedMedia> {
    const context = this.signingContext()
    const at = this.now()
    const key = this.objectKey(at, request)
    const expiresSeconds = request.expiresSeconds ?? this.options.expiresSeconds

    let response: Response
    try {
      response = await fetch(`https://${this.host}${encodeKeyPath(key)}`, {
        method: 'PUT',
        redirect: 'error',
        headers: signedHeaders(context, {
          method: 'PUT',
          key,
          payload: request.data,
          at,
          extra: { 'content-type': request.mediaType },
        }),
        body: request.data as BodyInit,
        signal: requestSignal(this.options.timeoutMs, request.signal),
      })
    } catch (error: unknown) {
      if (request.signal?.aborted === true) throw error
      throw new MediaUploadError('UPLOAD_FAILED', `tos: upload request failed: ${String(error)}`, { cause: error })
    }

    if (!response.ok) {
      const body = await response.text().catch(() => '')
      const code = response.status === 401 || response.status === 403 ? 'UNAUTHORIZED' : 'UPLOAD_FAILED'
      throw new MediaUploadError(
        code,
        `tos: upload to ${this.options.bucket}/${key} failed with ${response.status}: ${body.slice(0, 300)}`,
      )
    }

    return {
      // Presigned from the same instant as the upload: the lifetime the caller
      // asked for is measured from when it asked, not from when TOS answered.
      url: presignedGetUrl(context, { key, expiresSeconds, at }),
      key,
      expiresAt: at.getTime() + expiresSeconds * 1000,
    }
  }

  /**
   * Object key for one upload: a date-partitioned path under the configured
   * prefix, named by a fresh UUID.
   *
   * The name carries nothing from the caller. A user's file name is not ours
   * to publish into a bucket URL, and a random name means two uploads of the
   * same video never collide or overwrite.
   * @param at - the upload instant, supplying the date partition.
   * @param request - the request whose media type picks the extension.
   * @returns the object key, without a leading slash.
   */
  private objectKey(at: Date, request: MediaUploadRequest): string {
    const day = at.toISOString().slice(0, 10).split('-')
    const prefix = this.options.keyPrefix.replace(/^\/+|\/+$/g, '')
    const name = `${randomUUID()}.${extensionFor(request.mediaType, request.fileName)}`
    return [prefix, ...day, name].filter(part => part !== '').join('/')
  }
}

/** Percent-encode an object key for use in a request URL, keeping separators. */
function encodeKeyPath(key: string): string {
  return `/${key.split('/').map(segment => encodeURIComponent(segment)).join('/')}`
}
