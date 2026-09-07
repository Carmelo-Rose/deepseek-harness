/**
 * Pure Volcengine TOS request signing: canonical requests, the V4 signing key,
 * header authorization, and query-string (presigned) authorization. Every
 * function here is side-effect free so the whole wire contract is testable
 * against known vectors without network access.
 *
 * The scheme is TOS's own, not AWS SigV4 and not Volcengine's generic
 * `HMAC-SHA256`: the service rejects both with `Unsupported Authorization
 * Type`. The shape below was confirmed against the live `cn-shanghai`
 * endpoint — algorithm `TOS4-HMAC-SHA256`, a credential scope terminated by
 * `request` rather than `aws4_request`, `x-tos-date` / `x-tos-content-sha256`
 * headers, and a signing key derived from the raw secret with **no** prefix.
 * Treat those four facts as pinned; change them only against the live service.
 * @module @deepseek-ai/dsh-media-upload-tos
 */

import { createHash, createHmac } from 'node:crypto'

/** Algorithm token in both the Authorization header and the string to sign. */
export const TOS_ALGORITHM = 'TOS4-HMAC-SHA256'

/** Final segment of the credential scope. AWS uses `aws4_request`; TOS does not. */
export const TOS_SCOPE_TERMINATOR = 'request'

/** Service name inside the credential scope. */
export const TOS_SERVICE = 'tos'

/** Payload placeholder for a presigned URL, whose body is not known at signing time. */
const UNSIGNED_PAYLOAD = 'UNSIGNED-PAYLOAD'

/** Credentials and placement for one signed request. */
export interface TosSigningContext {
  /** Volcengine access key id. */
  readonly accessKeyId: string
  /** Volcengine secret access key. */
  readonly secretAccessKey: string
  /** TOS region, e.g. `cn-shanghai`. */
  readonly region: string
  /** Virtual-hosted request host, e.g. `my-bucket.tos-cn-shanghai.volces.com`. */
  readonly host: string
}

/**
 * Lowercase hex SHA-256 of a payload.
 * @param value - the bytes or string to hash.
 * @returns the lowercase hex digest.
 */
export function sha256Hex(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}

/**
 * TOS timestamp: `YYYYMMDDTHHMMSSZ` in UTC.
 * @param at - the instant to format.
 * @returns the stamp used by both the header and the credential scope.
 */
export function tosStamp(at: Date): string {
  return `${at.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')}`
}

/**
 * Percent-encode one object key into a canonical request path.
 *
 * Segments are encoded individually so the separators survive: encoding the
 * whole key would turn every `/` into `%2F` and sign a path the service never
 * sees.
 * @param key - the object key, without a leading slash.
 * @returns the canonical, absolute path.
 */
export function canonicalPath(key: string): string {
  return `/${key.split('/').map(segment => encodeURIComponent(segment)).join('/')}`
}

/**
 * Canonical query string: every parameter percent-encoded and ordered by name.
 * @param params - query parameters to canonicalize.
 * @returns the joined `k=v` pairs, or empty when there are none.
 */
export function canonicalQuery(params: Readonly<Record<string, string>>): string {
  return Object.keys(params).sort()
    .map(key => `${encodeURIComponent(key)}=${encodeURIComponent(params[key] as string)}`)
    .join('&')
}

/**
 * The credential scope a signature is bound to.
 * @param day - the `YYYYMMDD` prefix of the request stamp.
 * @param region - the TOS region.
 * @returns the scope string.
 */
export function credentialScope(day: string, region: string): string {
  return `${day}/${region}/${TOS_SERVICE}/${TOS_SCOPE_TERMINATOR}`
}

/**
 * Derive the request signing key.
 *
 * The chain starts from the raw secret. AWS prefixes it with `AWS4` and TOS
 * does not — signing with a prefixed key returns `SignatureDoesNotMatch`, so
 * this is the one line where the two schemes visibly part.
 * @param secretAccessKey - the account secret.
 * @param day - the `YYYYMMDD` prefix of the request stamp.
 * @param region - the TOS region.
 * @returns the derived key.
 */
export function signingKey(secretAccessKey: string, day: string, region: string): Buffer {
  let key: Buffer | string = secretAccessKey
  for (const part of [day, region, TOS_SERVICE, TOS_SCOPE_TERMINATOR]) {
    key = createHmac('sha256', key).update(part).digest()
  }
  return key as Buffer
}

/**
 * Assemble the canonical request both authorization styles hash.
 * @param input - method, path, query, headers, and payload hash.
 * @returns the canonical request text.
 */
function canonicalRequest(input: {
  method: string
  path: string
  query: string
  headers: Readonly<Record<string, string>>
  payloadHash: string
}): string {
  const names = Object.keys(input.headers).sort()
  const headerLines = names.map(name => `${name}:${input.headers[name] as string}\n`).join('')
  return [input.method, input.path, input.query, headerLines, names.join(';'), input.payloadHash].join('\n')
}

/** Sign one canonical request against its scope. */
function signature(context: TosSigningContext, stamp: string, canonical: string): string {
  const day = stamp.slice(0, 8)
  const stringToSign = [
    TOS_ALGORITHM,
    stamp,
    credentialScope(day, context.region),
    sha256Hex(canonical),
  ].join('\n')
  return createHmac('sha256', signingKey(context.secretAccessKey, day, context.region))
    .update(stringToSign).digest('hex')
}

/**
 * Headers for a credentialed request (upload, delete, authenticated read).
 * @param context - credentials and host.
 * @param input - method, object key, payload, timestamp, and extra headers.
 * @returns every header the request must carry, authorization included.
 */
export function signedHeaders(context: TosSigningContext, input: {
  method: string
  key: string
  payload: string | Uint8Array
  at: Date
  extra?: Readonly<Record<string, string>>
}): Record<string, string> {
  const stamp = tosStamp(input.at)
  const payloadHash = sha256Hex(input.payload)
  // Only the three canonical headers are signed. `content-type` and friends
  // ride along unsigned so a proxy that rewrites them cannot invalidate the
  // signature.
  const canonicalHeaders: Record<string, string> = {
    host: context.host,
    'x-tos-content-sha256': payloadHash,
    'x-tos-date': stamp,
  }
  const canonical = canonicalRequest({
    method: input.method,
    path: canonicalPath(input.key),
    query: '',
    headers: canonicalHeaders,
    payloadHash,
  })
  const scope = credentialScope(stamp.slice(0, 8), context.region)
  const names = Object.keys(canonicalHeaders).sort().join(';')
  return {
    ...input.extra,
    ...canonicalHeaders,
    authorization: `${TOS_ALGORITHM} Credential=${context.accessKeyId}/${scope}, `
      + `SignedHeaders=${names}, Signature=${signature(context, stamp, canonical)}`,
  }
}

/**
 * A time-boxed GET URL that carries its own authorization.
 *
 * This is what a vendor fetches: it holds no credential of ours, and the
 * bucket is not public, so the signature travels in the query string and stops
 * working when it expires.
 * @param context - credentials and host.
 * @param input - object key, lifetime, and timestamp.
 * @returns the absolute presigned URL.
 */
export function presignedGetUrl(context: TosSigningContext, input: {
  key: string
  expiresSeconds: number
  at: Date
}): string {
  const stamp = tosStamp(input.at)
  const scope = credentialScope(stamp.slice(0, 8), context.region)
  const params: Record<string, string> = {
    'X-Tos-Algorithm': TOS_ALGORITHM,
    'X-Tos-Credential': `${context.accessKeyId}/${scope}`,
    'X-Tos-Date': stamp,
    'X-Tos-Expires': String(input.expiresSeconds),
    'X-Tos-SignedHeaders': 'host',
  }
  const query = canonicalQuery(params)
  const path = canonicalPath(input.key)
  const canonical = canonicalRequest({
    method: 'GET',
    path,
    query,
    headers: { host: context.host },
    payloadHash: UNSIGNED_PAYLOAD,
  })
  return `https://${context.host}${path}?${query}&X-Tos-Signature=${signature(context, stamp, canonical)}`
}
