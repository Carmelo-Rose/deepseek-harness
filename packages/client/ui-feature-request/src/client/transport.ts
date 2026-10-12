/** Browser HTTP reads send only entered content and a retry identity. */
import type { FeatureRequestAvailability, FeatureRequestResult, FeatureRequestSubmission } from '../types.ts'
import { AVAILABILITY_ROUTE, SUBMIT_ROUTE } from '../shared.ts'

type Fetcher = typeof fetch

/**
 * Read the server-authorized entry state; every failure hides the entry.
 * @param fetcher - page-relative HTTP carrier.
 * @param signal - plugin-owned cancellation signal.
 * @returns validated availability, or null while the entry must be hidden.
 */
export async function availability(fetcher: Fetcher, signal: AbortSignal): Promise<FeatureRequestAvailability | null> {
  try {
    const response = await fetcher(AVAILABILITY_ROUTE, { credentials: 'same-origin', cache: 'no-store', signal })
    if (!response.ok) return null
    const raw: unknown = await response.json()
    if (typeof raw !== 'object' || raw === null) return null
    const data = raw as Record<string, unknown>
    if (data.enabled !== true || typeof data.titleLimit !== 'number' || typeof data.descriptionLimit !== 'number'
      || !Number.isSafeInteger(data.titleLimit) || data.titleLimit < 1 || data.titleLimit > 256
      || !Number.isSafeInteger(data.descriptionLimit) || data.descriptionLimit < 1 || data.descriptionLimit > 16384
      || typeof data.timeoutMs !== 'number' || !Number.isSafeInteger(data.timeoutMs)
      || data.timeoutMs < 1 || data.timeoutMs > 600000) return null
    return { enabled: true, titleLimit: data.titleLimit, descriptionLimit: data.descriptionLimit, timeoutMs: data.timeoutMs }
  } catch (_availabilityUnreadable) { return null }
}

/**
 * Submit once; lost/malformed responses retain the same request identity for recovery.
 * @param input - only user-entered title, description, and a generated id.
 * @param fetcher - page-relative HTTP carrier.
 * @param signal - plugin-owned cancellation signal.
 * @returns a validated outcome without leaking upstream error bodies.
 */
export async function submit(input: FeatureRequestSubmission, fetcher: Fetcher, signal: AbortSignal): Promise<FeatureRequestResult> {
  try {
    const response = await fetcher(SUBMIT_ROUTE, {
      method: 'POST', credentials: 'same-origin', signal,
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    })
    if (response.status === 401 || response.status === 403 || response.status === 404) return { ok: false, code: 'unavailable' }
    const raw: unknown = await response.json()
    if (typeof raw !== 'object' || raw === null) return { ok: false, code: 'network' }
    const data = raw as Record<string, unknown>
    if (response.ok && data.ok === true && typeof data.number === 'number' && Number.isSafeInteger(data.number)
      && data.number > 0 && typeof data.url === 'string') {
      const link = new URL(data.url)
      if (link.origin === 'https://github.com' && link.username === '' && link.password === ''
        && link.search === '' && link.hash === '' && data.url === link.href
        && /^\/[^/]+\/[^/]+\/issues\/[1-9]\d*$/.test(link.pathname)
        && link.pathname.endsWith(`/issues/${String(data.number)}`)) {
        return { ok: true, number: data.number, url: data.url }
      }
    }
    switch (data.code) {
      case 'invalid': case 'unavailable': case 'limited': case 'conflict': case 'unknown': case 'upstream':
        return { ok: false, code: data.code }
      default: return { ok: false, code: 'network' }
    }
  } catch (_responseLost) { return { ok: false, code: 'network' } }
}
