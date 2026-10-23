/** DNS pinning and byte limits use an isolated network adapter without external requests. */
import type { LookupAddress, LookupOptions } from 'node:dns'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizeTaobaoUrl, requestTaobaoPinned, taobaoItemId, taobaoNetworkUrl } from '../src/taobao-policy.ts'

type PinnedLookup = (host: string, options: LookupOptions,
  callback: (error: NodeJS.ErrnoException | null, value: string | LookupAddress[], family?: number) => void) => void
interface FetchInput { headers: Record<string, string>; redirect: string; body?: Uint8Array }
const network = vi.hoisted(() => ({
  lookup: vi.fn(), resolve4: vi.fn<(host: string) => Promise<string[]>>(), setServers: vi.fn(), cancelResolver: vi.fn(),
  fetch: vi.fn<(url: URL, input: FetchInput) => Promise<{
    status: number
    headers: Headers
    body: { getReader: () => {
      read: () => Promise<{ done: boolean; value?: unknown }>
      cancel: () => Promise<void>
    } } | null
  }>>(), close: vi.fn<() => Promise<void>>(), resolver: undefined as undefined | PinnedLookup,
}))
vi.mock('node:dns/promises', () => ({
  lookup: network.lookup,
  Resolver: class {
    setServers(servers: string[]) { network.setServers(servers) }
    resolve4(host: string) { return network.resolve4(host) }
    cancel() { network.cancelResolver() }
  },
}))
vi.mock('undici', () => ({ fetch: network.fetch, Agent: class {
  constructor(options: { connect: { lookup: NonNullable<typeof network.resolver> } }) { network.resolver = options.connect.lookup }
  close() { return network.close() }
} }))

const request = (signal = new AbortController().signal, maxBytes = 8, dnsServers?: readonly string[]) => ({ url: 'https://img.alicdn.com/a.png', method: 'POST', headers: { host: 'ignored', 'content-length': '999', connection: 'close', 'proxy-authorization': 'private' }, body: new Uint8Array([1]), signal, maxBytes, ...(dnsServers === undefined ? {} : { dnsServers }) })
const reply = (body: ReadableStream<Uint8Array> | null, headers = new Headers()) => ({ status: 200, headers, body })

beforeEach(() => {
  network.lookup.mockReset().mockResolvedValue([{ address: '8.8.8.8', family: 4 }, { address: '2606:4700:4700::1111', family: 6 }])
  network.resolve4.mockReset().mockResolvedValue(['60.188.1.1'])
  network.setServers.mockReset()
  network.cancelResolver.mockReset()
  network.fetch.mockReset()
  network.close.mockReset().mockResolvedValue(undefined)
})
afterEach(() => { vi.restoreAllMocks() })

describe('Taobao pinned HTTP transport', () => {
  it('preserves decompressed bytes and independent cookies while removing transport headers', async () => {
    const headers = new Headers({ 'set-cookie': 'a=1', 'content-encoding': 'gzip', 'content-length': '999', 'transfer-encoding': 'chunked', connection: 'close', 'keep-alive': 'timeout=5' })
    headers.append('set-cookie', 'b=2')
    network.fetch.mockResolvedValue(reply(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array([1, 2])); controller.close() },
    }), headers))
    const result = await requestTaobaoPinned(request())
    expect(Array.from(result.body)).toEqual([1, 2])
    expect(result.headers).toEqual({ 'set-cookie': 'a=1\nb=2' })
    expect(network.fetch.mock.calls[0]?.[1].headers).toEqual({ 'accept-encoding': 'identity' })
    expect(network.fetch.mock.calls[0]?.[1].redirect).toBe('manual')
    expect(network.close).toHaveBeenCalledOnce()
    const resolve = (options: LookupOptions) => new Promise<{ code?: string | undefined; value: string | LookupAddress[]; family?: number | undefined }>(done => network.resolver?.('ignored.attacker.invalid', options, (error, value, family) => { done({ ...(error === null ? {} : { code: error.code }), value, family }) }))
    expect(await resolve({})).toEqual({ value: '8.8.8.8', family: 4 })
    expect(await resolve({ all: true, family: 'IPv4' })).toEqual({ value: [{ address: '8.8.8.8', family: 4 }] })
    expect(await resolve({ family: 'IPv6' })).toEqual({ value: '2606:4700:4700::1111', family: 6 })
    network.lookup.mockResolvedValueOnce([{ address: '8.8.8.8', family: 4 }])
    network.fetch.mockResolvedValueOnce(reply(null))
    await requestTaobaoPinned(request())
    expect(await resolve({ family: 6 })).toMatchObject({ code: 'ENOTFOUND', value: '' })
  })
  it('returns empty responses without inventing cookies or a request body', async () => {
    network.fetch.mockResolvedValue(reply(null))
    const { body: _body, ...withoutBody } = request()
    expect(await requestTaobaoPinned(withoutBody)).toEqual({ status: 200, headers: {}, body: Buffer.alloc(0) })
    expect(network.fetch.mock.calls[0]?.[1]).not.toHaveProperty('body')
  })
  it.each([{ addresses: [] }, { addresses: [{ address: '127.0.0.1', family: 4 }] }])('rejects absent and private DNS answers before HTTP', async ({ addresses }) => {
    network.lookup.mockResolvedValue(addresses)
    await expect(requestTaobaoPinned(request())).rejects.toMatchObject({ code: 'blocked-network' })
    expect(network.fetch).not.toHaveBeenCalled()
  })
  it('uses configured IPv4 DNS answers instead of OS lookup and pins only public answers', async () => {
    network.lookup.mockResolvedValue([{ address: '198.18.0.106', family: 4 }])
    network.fetch.mockResolvedValue(reply(null))
    await requestTaobaoPinned(request(new AbortController().signal, 8, ['192.168.1.1']))
    expect(network.setServers).toHaveBeenCalledWith(['192.168.1.1'])
    expect(network.resolve4).toHaveBeenCalledWith('img.alicdn.com')
    expect(network.lookup).not.toHaveBeenCalled()
    const result = await new Promise<{ code?: string | undefined; value: string | LookupAddress[]; family?: number | undefined }>(done => network.resolver?.('ignored.attacker.invalid', {}, (error, value, family) => { done({ ...(error === null ? {} : { code: error.code }), value, family }) }))
    expect(result).toEqual({ value: '60.188.1.1', family: 4 })
  })
  it.each([{ answers: ['127.0.0.1'] }, { answers: ['198.18.0.106'] }, { answers: ['60.188.1.1', '10.0.0.2'] }])('rejects unsafe configured DNS answers $answers before HTTP', async ({ answers }) => {
    network.resolve4.mockResolvedValue(answers)
    await expect(requestTaobaoPinned(request(new AbortController().signal, 8, ['192.168.1.1']))).rejects.toMatchObject({ code: 'blocked-network' })
    expect(network.lookup).not.toHaveBeenCalled()
    expect(network.fetch).not.toHaveBeenCalled()
  })
  it('cancels unresolved DNS and rejects an already cancelled request', async () => {
    const entered = Promise.withResolvers<undefined>()
    network.lookup.mockImplementation(() => { entered.resolve(undefined); return new Promise(() => {}) })
    const controller = new AbortController()
    const pending = requestTaobaoPinned(request(controller.signal))
    await entered.promise
    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'browser-operation' })
    await expect(requestTaobaoPinned(request(controller.signal))).rejects.toMatchObject({ name: 'AbortError' })
  })
  it('cancels its private configured resolver when the request is aborted', async () => {
    const entered = Promise.withResolvers<undefined>()
    network.resolve4.mockImplementation(() => { entered.resolve(undefined); return new Promise(() => {}) })
    const controller = new AbortController()
    const pending = requestTaobaoPinned(request(controller.signal, 8, ['192.168.1.1']))
    await entered.promise
    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'browser-operation' })
    expect(network.cancelResolver).toHaveBeenCalledOnce()
    expect(network.fetch).not.toHaveBeenCalled()
  })
  it('does not start DNS when cancelled while configuring its resolver', async () => {
    const controller = new AbortController()
    network.setServers.mockImplementation(() => { controller.abort() })
    await expect(requestTaobaoPinned(request(controller.signal, 8, ['192.168.1.1']))).rejects.toMatchObject({ name: 'AbortError' })
    expect(network.resolve4).not.toHaveBeenCalled()
    expect(network.fetch).not.toHaveBeenCalled()
  })
  it('closes the pinned connection on transport failure and cancels an oversized reader', async () => {
    network.fetch.mockRejectedValueOnce(new Error('fixture transport failed'))
    await expect(requestTaobaoPinned(request())).rejects.toThrow('fixture transport failed')
    expect(network.close).toHaveBeenCalledOnce()
    const cancel = vi.fn()
    network.fetch.mockResolvedValue(reply(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(9)) }, cancel })))
    await expect(requestTaobaoPinned(request())).rejects.toMatchObject({ code: 'download-limit' })
    expect(cancel).toHaveBeenCalledOnce()
    expect(network.close).toHaveBeenCalledTimes(2)
  })
  it('rejects an invalid reader chunk and still closes its connection', async () => {
    network.fetch.mockResolvedValue({ status: 200, headers: new Headers(), body: { getReader: () => ({ read: async () => ({ done: false, value: 'corrupt' }), cancel: async () => { throw new Error('fixture reader already closed') } }) } })
    await expect(requestTaobaoPinned(request())).rejects.toMatchObject({ code: 'browser-operation' })
    expect(network.close).toHaveBeenCalledOnce()
  })
})

it('handles malformed, oversized and alternate product identity inputs without echoing them', () => {
  expect(() => taobaoNetworkUrl('not a URL')).toThrow('not allowed')
  expect(() => taobaoNetworkUrl('https://img.alicdn.com/' + 'a'.repeat(16_384))).toThrow('not allowed')
  expect(() => taobaoNetworkUrl('https://img.alicdn.com:444/')).toThrow('not allowed')
  expect(() => normalizeTaobaoUrl('https://[bad')).toThrow('product link')
  expect(taobaoItemId('not a URL')).toBe('')
  expect(taobaoItemId('https://example.com/?id=123456')).toBe('')
  expect(taobaoItemId('https://item.taobao.com/?itemId=123456')).toBe('123456')
  expect(taobaoItemId('https://item.taobao.com/?item_id=123456')).toBe('123456')
})
