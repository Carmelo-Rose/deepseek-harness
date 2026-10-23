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
    expect(config.browserDnsServers).toEqual([])
    expect(config.visionDisableThinking).toBe(false)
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
    expect(config.browserAllowFakeIp).toBe(false)
    expect(config.visionDisableThinking).toBe(false)
    for (const browserCdpUrl of ['http://127.0.0.1:9333', 'ws://localhost:9333/devtools/browser/fixture', 'http://[::1]:9333']) {
      config.browserCdpUrl = browserCdpUrl
      expect(validateConfig(config).browserCdpUrl).toBe(browserCdpUrl)
    }
  })

  it.each(['https://127.0.0.1:9333', 'wss://localhost:9333', 'http://192.168.1.198:9333', 'http://chrome.example.test:9333', 'not a URL'])('rejects a non-local or non-DevTools browser endpoint %s', (browserCdpUrl) => {
    const config = Config()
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
})
