import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  TOS_ALGORITHM, TOS_SCOPE_TERMINATOR, canonicalPath, canonicalQuery, credentialScope,
  presignedGetUrl, sha256Hex, signedHeaders, signingKey, tosStamp,
} from '@deepseek-ai/dsh-media-upload-tos'

const CONTEXT = {
  accessKeyId: 'AKLTtest',
  secretAccessKey: 'secret-under-test',
  region: 'cn-shanghai',
  host: 'video-plugin.tos-cn-shanghai.volces.com',
}

const AT = new Date('2026-09-07T09:23:31.000Z')

describe('TOS signing shape', () => {
  // These four are what separate TOS from AWS SigV4 and from Volcengine's
  // generic scheme. The live service rejects the alternatives outright, so
  // they are pinned rather than merely exercised.
  it('names the TOS algorithm, not an AWS one', () => {
    expect(TOS_ALGORITHM).toBe('TOS4-HMAC-SHA256')
  })

  it('terminates the credential scope with `request`', () => {
    expect(TOS_SCOPE_TERMINATOR).toBe('request')
    expect(credentialScope('20260907', 'cn-shanghai')).toBe('20260907/cn-shanghai/tos/request')
  })

  it('derives the signing key from the raw secret with no AWS4 prefix', () => {
    let expected: Buffer | string = CONTEXT.secretAccessKey
    for (const part of ['20260907', 'cn-shanghai', 'tos', 'request']) {
      expected = createHmac('sha256', expected).update(part).digest()
    }
    expect(signingKey(CONTEXT.secretAccessKey, '20260907', 'cn-shanghai').toString('hex'))
      .toBe((expected as Buffer).toString('hex'))
  })

  it('formats the stamp as a compact UTC instant', () => {
    expect(tosStamp(AT)).toBe('20260907T092331Z')
  })
})

describe('canonicalization', () => {
  it('encodes each key segment but keeps the separators', () => {
    expect(canonicalPath('dsh/media/2026/09/07/a b.mp4')).toBe('/dsh/media/2026/09/07/a%20b.mp4')
  })

  it('encodes a slash inside one segment', () => {
    // A single segment carrying a slash would otherwise sign a path with an
    // extra level the service never sees.
    expect(canonicalPath('a/b')).toBe('/a/b')
    expect(canonicalPath('a b/c+d')).toBe('/a%20b/c%2Bd')
  })

  it('orders query parameters by name and percent-encodes values', () => {
    expect(canonicalQuery({ b: '2', a: 'x/y', c: 'p q' })).toBe('a=x%2Fy&b=2&c=p%20q')
  })

  it('returns empty for no parameters', () => {
    expect(canonicalQuery({})).toBe('')
  })
})

describe('signedHeaders', () => {
  it('signs exactly host, content hash, and date, and names them in order', () => {
    const headers = signedHeaders(CONTEXT, { method: 'PUT', key: 'a/b.mp4', payload: 'hi', at: AT })
    const authorization = headers.authorization ?? ''

    expect(headers['x-tos-date']).toBe('20260907T092331Z')
    expect(headers['x-tos-content-sha256']).toBe(sha256Hex('hi'))
    expect(headers.host).toBe(CONTEXT.host)
    expect(authorization).toContain('SignedHeaders=host;x-tos-content-sha256;x-tos-date')
    expect(authorization).toContain('Credential=AKLTtest/20260907/cn-shanghai/tos/request')
    expect(authorization.startsWith('TOS4-HMAC-SHA256 ')).toBe(true)
  })

  it('carries unsigned extras without naming them in SignedHeaders', () => {
    // content-type rides along so the stored object keeps its media type, but
    // stays out of the signature: a proxy rewriting it must not invalidate it.
    const headers = signedHeaders(CONTEXT, {
      method: 'PUT', key: 'a.mp4', payload: 'hi', at: AT, extra: { 'content-type': 'video/mp4' },
    })

    expect(headers['content-type']).toBe('video/mp4')
    expect(headers.authorization).not.toContain('content-type')
  })

  it('changes the signature when the payload changes', () => {
    const a = signedHeaders(CONTEXT, { method: 'PUT', key: 'a.mp4', payload: 'one', at: AT })
    const b = signedHeaders(CONTEXT, { method: 'PUT', key: 'a.mp4', payload: 'two', at: AT })

    expect(a.authorization).not.toBe(b.authorization)
  })

  it('changes the signature when the method changes', () => {
    const put = signedHeaders(CONTEXT, { method: 'PUT', key: 'a.mp4', payload: '', at: AT })
    const del = signedHeaders(CONTEXT, { method: 'DELETE', key: 'a.mp4', payload: '', at: AT })

    expect(put.authorization).not.toBe(del.authorization)
  })
})

describe('presignedGetUrl', () => {
  const url = presignedGetUrl(CONTEXT, { key: 'dsh/media/2026/09/07/clip.mp4', expiresSeconds: 900, at: AT })

  it('carries its whole authorization in the query string', () => {
    const parsed = new URL(url)
    expect(parsed.host).toBe(CONTEXT.host)
    expect(parsed.pathname).toBe('/dsh/media/2026/09/07/clip.mp4')
    expect(parsed.searchParams.get('X-Tos-Algorithm')).toBe('TOS4-HMAC-SHA256')
    expect(parsed.searchParams.get('X-Tos-Credential')).toBe('AKLTtest/20260907/cn-shanghai/tos/request')
    expect(parsed.searchParams.get('X-Tos-Date')).toBe('20260907T092331Z')
    expect(parsed.searchParams.get('X-Tos-Expires')).toBe('900')
    expect(parsed.searchParams.get('X-Tos-SignedHeaders')).toBe('host')
    expect(parsed.searchParams.get('X-Tos-Signature')).toMatch(/^[0-9a-f]{64}$/)
  })

  it('never carries the secret', () => {
    expect(url).not.toContain(CONTEXT.secretAccessKey)
  })

  it('signs the lifetime, so a stretched expiry invalidates the link', () => {
    const longer = presignedGetUrl(CONTEXT, { key: 'dsh/media/2026/09/07/clip.mp4', expiresSeconds: 901, at: AT })
    const signature = (value: string) => new URL(value).searchParams.get('X-Tos-Signature')

    expect(signature(longer)).not.toBe(signature(url))
  })

  it('signs the key, so pointing the link at another object invalidates it', () => {
    const other = presignedGetUrl(CONTEXT, { key: 'dsh/media/2026/09/07/other.mp4', expiresSeconds: 900, at: AT })
    const signature = (value: string) => new URL(value).searchParams.get('X-Tos-Signature')

    expect(signature(other)).not.toBe(signature(url))
  })
})
