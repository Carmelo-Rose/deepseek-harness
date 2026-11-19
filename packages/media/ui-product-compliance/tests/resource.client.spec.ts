// @vitest-environment jsdom
/** Report resources stop polling on release and revoke original-image URLs. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createReportRefresh, imageAddress, imageResource, reportResource } from '../src/client/report-resource.ts'
import { reportAddress } from '../src/client/api.ts'
import { ASSET, REPORT, SESSION, makeApi, report } from './fixtures.client.ts'

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('report resources', () => {
  it('refreshes an already completed report on reconnect and drops its listener after release', async () => {
    const refresh = createReportRefresh()
    const api = makeApi({ report: vi.fn().mockResolvedValueOnce(report)
      .mockResolvedValueOnce({ ...report, updatedAt: 3, state: 'running' })
      .mockResolvedValueOnce({ ...report, updatedAt: 4 }) })
    const abort = new AbortController()
    const stream = reportResource(api, refresh).open(reportAddress(SESSION, REPORT), { signal: abort.signal })[Symbol.asyncIterator]()
    expect((await stream.next()).value).toMatchObject({ ok: true, value: { state: 'completed' } })
    const resumed = stream.next()
    refresh.reconnect()
    expect((await resumed).value).toMatchObject({ ok: true, value: { state: 'running', updatedAt: 3 } })
    const completed = stream.next()
    refresh.request(reportAddress(SESSION, REPORT))
    expect((await completed).value).toMatchObject({ ok: true, value: { state: 'completed', updatedAt: 4 } })
    abort.abort()
    expect((await stream.next()).done).toBe(true)
    refresh.reconnect()
    expect(api.report).toHaveBeenCalledTimes(3)
    expect(api.resume).not.toHaveBeenCalled()
  })

  it('keeps the same resource open for an explicit retry after a populated read fails', async () => {
    const refresh = createReportRefresh()
    const api = makeApi({ report: vi.fn().mockResolvedValueOnce(report)
      .mockRejectedValueOnce(new Error('transport')).mockResolvedValueOnce({ ...report, updatedAt: 3 }) })
    const abort = new AbortController()
    const address = reportAddress(SESSION, REPORT)
    const stream = reportResource(api, refresh).open(address, { signal: abort.signal })[Symbol.asyncIterator]()
    expect((await stream.next()).value).toEqual({ ok: true, value: report })
    const failed = stream.next()
    refresh.request(address)
    expect((await failed).value).toMatchObject({ ok: false })
    expect(api.report).toHaveBeenCalledTimes(2)
    const retried = stream.next()
    refresh.request(address)
    expect((await retried).value).toMatchObject({ ok: true, value: { updatedAt: 3 } })
    expect(api.resume).not.toHaveBeenCalled()
    expect(api.start).not.toHaveBeenCalled()
    abort.abort()
    expect((await stream.next()).done).toBe(true)
    refresh.request(address)
    expect(api.report).toHaveBeenCalledTimes(3)
  })
  it('reads the exact saved report coordinates and ends when a running read is released', async () => {
    const api = makeApi({ report: vi.fn(async () => ({ ...report, state: 'running' as const })) })
    const abort = new AbortController()
    const stream = reportResource(api).open(reportAddress(SESSION, REPORT), { signal: abort.signal })[Symbol.asyncIterator]()
    expect((await stream.next()).value).toEqual({ ok: true, value: { ...report, state: 'running' } })
    abort.abort()
    expect((await stream.next()).done).toBe(true)
    expect(api.report).toHaveBeenCalledOnce()
    expect(api.report).toHaveBeenCalledWith(SESSION, { reportId: REPORT }, abort.signal)
  })

  it('does not resolve a foreign scheme through the report API', async () => {
    const api = makeApi()
    const stream = reportResource(api).open('https://example.com/report', { signal: new AbortController().signal })[Symbol.asyncIterator]()
    expect((await stream.next()).value).toMatchObject({ ok: false })
    expect(api.report).not.toHaveBeenCalled()
    expect((await stream.next()).done).toBe(true)
  })

  it('refreshes a waiting report until the saved batch completes, then stops polling', async () => {
    vi.useFakeTimers()
    const api = makeApi({
      report: vi.fn().mockResolvedValueOnce({ ...report, state: 'awaiting-user' }).mockResolvedValueOnce(report),
    })
    const context = { signal: new AbortController().signal }
    const stream = reportResource(api).open(reportAddress(SESSION, REPORT), context)[Symbol.asyncIterator]()
    expect((await stream.next()).value).toMatchObject({ ok: true, value: { state: 'awaiting-user' } })
    const completed = stream.next()
    expect(api.report).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1500)
    expect((await completed).value).toEqual({ ok: true, value: report })
    expect((await stream.next()).done).toBe(true)
    expect(api.report).toHaveBeenCalledTimes(2)
  })

  it('discards an in-flight report when its last subscriber closes', async () => {
    let complete: ((value: typeof report) => void) | undefined
    const api = makeApi({ report: vi.fn(async () => await new Promise<typeof report>((resolve) => { complete = resolve })) })
    const abort = new AbortController()
    const stream = reportResource(api).open(reportAddress(SESSION, REPORT), { signal: abort.signal })[Symbol.asyncIterator]()
    const pending = stream.next()
    abort.abort()
    if (complete === undefined) throw new Error('report read did not begin')
    complete(report)
    expect((await pending).done).toBe(true)
    expect(api.report).toHaveBeenCalledOnce()
  })

  it('reports a fixed failure without exposing a transport payload and can be reopened', async () => {
    const api = makeApi({ report: vi.fn().mockRejectedValueOnce(new Error('secret-host-path')).mockResolvedValueOnce(report) })
    const provider = reportResource(api)
    const failed = provider.open(reportAddress(SESSION, REPORT), { signal: new AbortController().signal })[Symbol.asyncIterator]()
    const failure = await failed.next()
    expect(failure).toMatchObject({ value: { ok: false, error: { message: 'Compliance report unavailable.' } } })
    expect(JSON.stringify(failure)).not.toContain('secret-host-path')
    expect((await failed.next()).done).toBe(true)
    const reopened = provider.open(reportAddress(SESSION, REPORT), { signal: new AbortController().signal })[Symbol.asyncIterator]()
    expect((await reopened.next()).value).toEqual({ ok: true, value: report })
    expect((await reopened.next()).done).toBe(true)
  })

  it('does not start an already released report resource', async () => {
    const api = makeApi()
    const abort = new AbortController()
    abort.abort()
    const stream = reportResource(api).open(reportAddress(SESSION, REPORT), { signal: abort.signal })[Symbol.asyncIterator]()
    expect((await stream.next()).done).toBe(true)
    expect(api.report).not.toHaveBeenCalled()
  })

  it.each([
    'https://example.com/session/report/asset',
    'dsh-resource://product-compliance-asset/session/report',
    'dsh-resource://product-compliance-asset/session/report/%2Fprivate',
    'dsh-resource://product-compliance-asset/session/report/%',
  ])('does not resolve invalid evidence coordinates %s', async (address) => {
    const api = makeApi()
    const stream = imageResource(api).open(address, { signal: new AbortController().signal })[Symbol.asyncIterator]()
    expect((await stream.next()).value).toMatchObject({ ok: false, error: { message: 'Compliance image unavailable.' } })
    expect(api.asset).not.toHaveBeenCalled()
  })

  it('refuses non-image bytes even when an asset endpoint returns them successfully', async () => {
    const api = makeApi({
      asset: vi.fn(async () => ({ data: new Uint8Array([1]), mediaType: 'text/html', name: 'login.html' })),
    })
    const context = { signal: new AbortController().signal }
    const stream = imageResource(api).open(imageAddress([SESSION, REPORT], ASSET), context)[Symbol.asyncIterator]()
    expect((await stream.next()).value).toMatchObject({ ok: false })
    expect((await stream.next()).done).toBe(true)
  })

  it('discards evidence returned after the preview closes', async () => {
    let complete: ((value: { data: Uint8Array; mediaType: string; name: string }) => void) | undefined
    const api = makeApi({ asset: vi.fn(async () => await new Promise<{ data: Uint8Array; mediaType: string; name: string }>((resolve) => {
      complete = resolve
    })) })
    const abort = new AbortController()
    const stream = imageResource(api).open(imageAddress([SESSION, REPORT], ASSET), { signal: abort.signal })[Symbol.asyncIterator]()
    const pending = stream.next()
    abort.abort()
    if (complete === undefined) throw new Error('asset read did not begin')
    complete({ data: new Uint8Array([1]), mediaType: 'image/png', name: 'a.png' })
    expect((await pending).done).toBe(true)
  })

  it('keeps image bytes out of attachments and revokes their URL when the preview closes', async () => {
    const createDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
    const revokeDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
    const revoke = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:evidence' })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke })
    const abort = new AbortController()
    try {
      const api = makeApi({ asset: vi.fn(async () => ({ data: new Uint8Array([1]), mediaType: 'image/png', name: 'a.png' })) })
      const stream = imageResource(api).open(imageAddress([SESSION, REPORT], ASSET), { signal: abort.signal })[Symbol.asyncIterator]()
      expect((await stream.next()).value).toEqual({ ok: true, value: { src: 'blob:evidence', name: 'a.png' } })
      expect(revoke).not.toHaveBeenCalled()
      abort.abort()
      expect((await stream.next()).done).toBe(true)
      expect(revoke).toHaveBeenCalledWith('blob:evidence')
      expect(api.asset).toHaveBeenCalledWith(SESSION, { reportId: REPORT, assetId: ASSET }, abort.signal)
      expect(api.upload).not.toHaveBeenCalled()
    } finally {
      abort.abort()
      if (createDescriptor === undefined) Reflect.deleteProperty(URL, 'createObjectURL')
      else Object.defineProperty(URL, 'createObjectURL', createDescriptor)
      if (revokeDescriptor === undefined) Reflect.deleteProperty(URL, 'revokeObjectURL')
      else Object.defineProperty(URL, 'revokeObjectURL', revokeDescriptor)
    }
  })
  it('contains errors settling after cancellation without yielding a failure', async () => {
    const abort = new AbortController()
    const api = makeApi({ report: vi.fn(async () => { abort.abort(); throw new Error('private') }),
      asset: vi.fn(async () => { throw new Error('private') }) })
    const stream = reportResource(api).open(reportAddress(SESSION, REPORT), { signal: abort.signal })[Symbol.asyncIterator]()
    expect((await stream.next()).done).toBe(true)
    const image = imageResource(api).open(imageAddress([SESSION, REPORT], ASSET), { signal: abort.signal })[Symbol.asyncIterator]()
    expect((await image.next()).done).toBe(true)
  })

  it('rejects invalid ownership coordinates in an otherwise valid image address', async () => {
    const api = makeApi()
    const stream = imageResource(api).open('dsh-resource://product-compliance-asset/%2f/report/asset', {
      signal: new AbortController().signal,
    })[Symbol.asyncIterator]()
    expect((await stream.next()).value).toMatchObject({ ok: false })
    expect(api.asset).not.toHaveBeenCalled()
  })

  it('reads a shared report without treating the address as ownership', async () => {
    const api = makeApi()
    const abort = new AbortController()
    const stream = reportResource(api).open(`${reportAddress(SESSION, REPORT)}?share=1`, { signal: abort.signal })[Symbol.asyncIterator]()
    expect((await stream.next()).value).toMatchObject({ ok: true, value: report })
    expect(api.sharedReport).toHaveBeenCalledWith(SESSION, { reportId: REPORT }, abort.signal)
    expect(api.report).not.toHaveBeenCalled()
    abort.abort()
  })

  it('releases an image subscriber that was already awaiting cancellation', async () => {
    const revoke = vi.fn()
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL(): string { return 'blob:waiting-image' }
      static override revokeObjectURL = revoke
    })
    const abort = new AbortController()
    try {
      const api = makeApi({ asset: vi.fn(async () => ({ data: new Uint8Array([1]), mediaType: 'image/jpeg', name: 'a.jpg' })) })
      const stream = imageResource(api).open(imageAddress([SESSION, REPORT], ASSET), { signal: abort.signal })[Symbol.asyncIterator]()
      expect((await stream.next()).value).toMatchObject({ ok: true })
      const released = stream.next()
      abort.abort()
      expect((await released).done).toBe(true)
      expect(revoke).toHaveBeenCalledWith('blob:waiting-image')
    } finally { vi.unstubAllGlobals() }
  })

})
