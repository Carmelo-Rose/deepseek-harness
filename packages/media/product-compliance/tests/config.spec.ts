import { describe, expect, it } from 'vitest'
import { Config, validateConfig } from '../src/config.ts'

describe('compliance deployment configuration', () => {
  it('resolves defaults and accepts distinct read-only roots and credential-free HTTP endpoints', () => {
    const config = Config()
    config.roots = [{ id: 'p-drive', label: 'P', path: '/configured/p' }, { id: 'z_drive', label: 'Z', path: '/configured/z' }]
    expect(validateConfig(config)).toBe(config)
    config.visionBaseUrl = 'http://127.0.0.1:8080/v1'
    expect(validateConfig(config).visionBaseUrl).toContain('http:')
    expect(config.limits.maxFiles).toBe(2000)
    expect(config.productConcurrency).toBe(2)
    expect(config.imageConcurrency).toBe(4)
    expect(config.browserDnsServers).toEqual([])
    expect(config.visionDisableThinking).toBe(false)
  })

  it.each([0, -1, 1.5, 17, Infinity])('rejects invalid concurrency %s', (value) => {
    for (const field of ['productConcurrency', 'imageConcurrency'] as const) {
      const config = Config()
      config[field] = value
      expect(() => validateConfig(config)).toThrow('concurrency')
    }
  })

  it('rejects duplicate or path-like source identities', () => {
    for (const ids of [['p', 'p'], ['../p']]) {
      const config = Config()
      config.roots = ids.map(id => ({ id, label: id, path: '/configured' }))
      expect(() => validateConfig(config)).toThrow('unique names')
    }
  })

  it('rejects fractional limits and tile overlap that cannot advance', () => {
    const config = Config()
    config.limits = { ...config.limits, maxFiles: 1.5 }
    expect(() => validateConfig(config)).toThrow('safe integers')
    config.limits = { ...config.limits, maxFiles: 10, tileOverlap: config.limits.tileWidth }
    expect(() => validateConfig(config)).toThrow('tile overlap')
  })

  it.each(['file:///private/model', 'https://user@example.test', 'https://:secret@example.test', 'not a URL'])('rejects an unsafe model endpoint %s', (visionBaseUrl) => {
    const config = Config()
    config.visionBaseUrl = visionBaseUrl
    expect(() => validateConfig(config)).toThrow()
  })

  it('defaults the fake-ip and thinking switches off and accepts only a loopback DevTools endpoint for the shared Chrome', () => {
    const config = Config()
    config.browserTunnelUrl = 'http://127.0.0.1:9334'
    expect(config.browserAllowFakeIp).toBe(false)
    expect(config.visionDisableThinking).toBe(false)
    for (const browserCdpUrl of ['http://127.0.0.1:9333', 'ws://localhost:9333/devtools/browser/fixture', 'http://[::1]:9333']) {
      config.browserCdpUrl = browserCdpUrl
      expect(validateConfig(config).browserCdpUrl).toBe(browserCdpUrl)
    }
  })

  it('rejects a shared Chrome configuration without its tunnel', () => {
    const config = Config()
    config.browserCdpUrl = 'http://127.0.0.1:9333'
    expect(() => validateConfig(config)).toThrow('shared Chrome requires browserTunnelUrl')
  })

  it.each(['https://127.0.0.1:9333', 'wss://localhost:9333', 'http://192.168.1.198:9333', 'http://chrome.example.test:9333', 'not a URL'])('rejects a non-local or non-DevTools browser endpoint %s', (browserCdpUrl) => {
    const config = Config()
    config.browserTunnelUrl = 'http://127.0.0.1:9334'
    config.browserCdpUrl = browserCdpUrl
    expect(() => validateConfig(config)).toThrow()
  })

  it('accepts only DNS server IP addresses', () => {
    const config = Config()
    config.browserDnsServers = ['192.168.1.1', '2001:4860:4860::8888']
    expect(validateConfig(config).browserDnsServers).toEqual(config.browserDnsServers)
    config.browserDnsServers = ['dns.example.test']
    expect(() => validateConfig(config)).toThrow('browser DNS servers must be IP addresses')
  })

  it('accepts only a credential-free IPv4-loopback tunnel and a bounded integer listener port', () => {
    const config = Config()
    config.browserTunnelUrl = 'http://127.0.0.1:9334'
    config.browserTunnelListenPort = 0
    expect(validateConfig(config)).toBe(config)
    for (const port of [-1, 65536, 1.5]) {
      config.browserTunnelListenPort = port
      expect(() => validateConfig(config)).toThrow('tunnel listen port')
    }
    config.browserTunnelListenPort = 9334
    for (const url of ['http://localhost:9334', 'http://192.168.1.198:9334', 'https://127.0.0.1:9334', 'http://user@127.0.0.1:9334', 'http://127.0.0.1:9334/path', 'http://127.0.0.1:9334/?secret=1']) {
      config.browserTunnelUrl = url
      expect(() => validateConfig(config)).toThrow('browserTunnelUrl')
    }
  })
})
