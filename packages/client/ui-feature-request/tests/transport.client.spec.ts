/** Browser carrier responses stay private and same-origin under a proxy mount. */
import { describe, expect, it, vi } from 'vitest'
import { availability, submit } from '../src/client/transport.ts'
import type { FeatureRequestSubmission } from '../src/types.ts'

const input = { id: 'a9d47fab-abcd-4567-9234-111111111111', title: 'title', description: 'description' } as FeatureRequestSubmission
const signal = new AbortController().signal

describe('browser feature request carrier', () => {
  it('hides the entry until a complete server capability has been read', async () => {
    for (const response of [new Response('', { status: 404 }), Response.json({ enabled: false }),
      Response.json({ enabled: true, titleLimit: -1, descriptionLimit: 10 })]) {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response)
      expect(await availability(fetcher, signal)).toBeNull()
    }
  })

  it('accepts a configured project repository on the trusted GitHub origin', async () => {
    const url = 'https://github.com/example-org/requests/issues/42'
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true, number: 42, url }))
    expect(await submit(input, fetcher, signal)).toEqual({ ok: true, number: 42, url })
  })

  it.each([
    'http://github.com/example-org/requests/issues/42',
    'https://github.com.evil.invalid/example-org/requests/issues/42',
    'https://user@github.com/example-org/requests/issues/42',
    'https://github.com:444/example-org/requests/issues/42',
    'javascript:alert(42)',
    'https://github.com/example-org/requests/issues/43',
    'https://github.com/example-org/requests/issues/42?redirect=evil',
  ])('rejects an unsafe or mismatched Issue link: %s', async (url) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true, number: 42, url }))
    expect(await submit(input, fetcher, signal)).toEqual({ ok: false, code: 'network' })
  })

  it('sends only entered content and identity to the page-relative route', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true, number: 42,
      url: 'https://github.com/Carmelo-Rose/deepseek-harness/issues/42' }))
    expect(await submit(input, fetcher, signal)).toMatchObject({ ok: true })
    expect(fetcher).toHaveBeenCalledWith('api/feature-requests/submit', expect.objectContaining({
      credentials: 'same-origin', body: JSON.stringify(input),
    }))
  })

  it('classifies lost or malformed responses as recoverable with the same identity', async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error('private details'))
    expect(await submit(input, fetcher, signal)).toEqual({ ok: false, code: 'network' })
    fetcher.mockResolvedValueOnce(Response.json({ ok: true, number: 42, url: 'https://evil.invalid' }))
    expect(await submit(input, fetcher, signal)).toEqual({ ok: false, code: 'network' })
  })

  it.each([401, 403, 404])('handles %i without reading internal error text', async (status) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('private', { status }))
    expect(await submit(input, fetcher, signal)).toEqual({ ok: false, code: 'unavailable' })
  })
})
