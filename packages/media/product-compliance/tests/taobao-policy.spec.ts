/** Address admission rejects nonpublic answers before the CONNECT proxy opens a socket. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizeTaobaoUrl, resolveTaobaoAddresses, taobaoItemId, taobaoNetworkUrl } from '../src/taobao-policy.ts'

const network = vi.hoisted(() => ({
  lookup: vi.fn(), resolve4: vi.fn<(host: string) => Promise<string[]>>(), setServers: vi.fn(), cancel: vi.fn(),
}))
vi.mock('node:dns/promises', () => ({
  lookup: network.lookup,
  Resolver: class {
    setServers(servers: string[]) { network.setServers(servers) }
    resolve4(host: string) { return network.resolve4(host) }
    cancel() { network.cancel() }
  },
}))
const url = 'https://img.alicdn.com/a.png'
const signal = () => new AbortController().signal
beforeEach(() => {
  network.lookup.mockReset().mockResolvedValue([{ address: '8.8.8.8', family: 4 }])
  network.resolve4.mockReset().mockResolvedValue(['60.188.1.1'])
  network.setServers.mockReset()
  network.cancel.mockReset()
})
afterEach(() => { vi.restoreAllMocks() })

describe('Taobao CONNECT address admission', () => {
  it('returns the checked OS answers and uses only configured A-record resolvers when supplied', async () => {
    expect(await resolveTaobaoAddresses(url, undefined, false, signal())).toEqual([{ address: '8.8.8.8', family: 4 }])
    network.lookup.mockClear()
    expect(await resolveTaobaoAddresses(url, ['192.168.1.1'], false, signal())).toEqual([{ address: '60.188.1.1', family: 4 }])
    expect(network.setServers).toHaveBeenCalledWith(['192.168.1.1'])
    expect(network.resolve4).toHaveBeenCalledWith('img.alicdn.com')
    expect(network.lookup).not.toHaveBeenCalled()
  })

  it('rejects every unsafe answer set', async () => {
    for (const addresses of [[], ['127.0.0.1'], ['8.8.8.8', '10.0.0.2'], ['::1'], ['198.18.0.106']] as string[][]) {
      network.lookup.mockResolvedValue(addresses.map(address => ({ address, family: address.includes(':') ? 6 : 4 })))
      await expect(resolveTaobaoAddresses(url, undefined, false, signal())).rejects.toMatchObject({ code: 'blocked-network' })
    }
  })

  it('allows only the opted-in TUN range and still rejects private answers', async () => {
    network.resolve4.mockResolvedValueOnce(['198.18.0.106']).mockResolvedValueOnce(['10.0.0.2'])
    expect(await resolveTaobaoAddresses(url, ['192.168.1.1'], true, signal())).toEqual([{ address: '198.18.0.106', family: 4 }])
    await expect(resolveTaobaoAddresses(url, ['192.168.1.1'], true, signal())).rejects.toMatchObject({ code: 'blocked-network' })
  })

  it('rejects a forbidden hostname before DNS and cancels an unresolved private resolver', async () => {
    await expect(resolveTaobaoAddresses('https://private.invalid/', undefined, false, signal())).rejects.toMatchObject({ code: 'blocked-network' })
    expect(network.lookup).not.toHaveBeenCalled()
    network.resolve4.mockImplementationOnce(async () => await new Promise<string[]>(() => {}))
    const controller = new AbortController()
    const pending = resolveTaobaoAddresses(url, ['192.168.1.1'], false, controller.signal)
    const rejected = expect(pending).rejects.toMatchObject({ code: 'browser-operation' })
    controller.abort()
    await rejected
    expect(network.cancel).toHaveBeenCalledOnce()
    await expect(resolveTaobaoAddresses(url, undefined, false, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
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
