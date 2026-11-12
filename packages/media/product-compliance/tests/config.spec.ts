import { describe, expect, it } from 'vitest'
import { Config, validateConfig } from '../src/config.ts'

describe('compliance deployment configuration', () => {
  it('defaults bare workbook dimensions to centimetres and validates the configured unit', async () => {
    const config = Config()
    expect(config.masterSizeDefaultUnit).toBe('cm')
    config.masterSizeDefaultUnit = 'mm'
    expect(Config(config).masterSizeDefaultUnit).toBe('mm')
    expect((await Config['~standard'].validate({ masterSizeDefaultUnit: 'inches' })).issues).toBeDefined()
  })
  it('accepts named absolute Logo standards and rejects ambiguous or relative sources', () => {
    const config = Config()
    expect(config.logoReferences).toEqual([])
    config.logoReferences = [{ id: 'approved', path: `${process.cwd()}/approved.png` }]
    expect(validateConfig(config)).toBe(config)
    config.logoReferences.push({ id: 'approved', path: `${process.cwd()}/other.png` })
    expect(() => validateConfig(config)).toThrow('Logo standards')
    config.logoReferences = [{ id: 'approved', path: 'relative.png' }]
    expect(() => validateConfig(config)).toThrow('Logo standards')
  })

  it('bounds Logo localization, comparison and original-image size tolerances', () => {
    for (const value of [-0.1, 1.1, NaN, Infinity]) {
      const config = Config()
      config.logoComparison = { ...config.logoComparison, minRegionOverlapRatio: value }
      expect(() => validateConfig(config)).toThrow('Logo comparison ratios')
    }
    for (const value of [-1, 9, 0.5]) {
      const config = Config()
      config.logoComparison = { ...config.logoComparison, alignmentSearchPixels: value }
      expect(() => validateConfig(config)).toThrow('Logo alignment')
    }
    const config = Config()
    config.logoSizeToleranceRatio = 1.1
    expect(() => validateConfig(config)).toThrow('Logo alignment')
    config.logoSizeToleranceRatio = 0.05
    config.logoComparison = { ...config.logoComparison, localWindowSize: config.logoComparison.sampleWidth + 1 }
    expect(() => validateConfig(config)).toThrow('comparison window')
  })

  it('requires Logo placements inside unique image sizes', () => {
    const placement = { width: 1440, height: 1440, box: { x: 55, y: 58, width: 317, height: 71 } }
    for (const placements of [
      [placement, placement], [{ ...placement, box: { ...placement.box, x: 1200 } }], [{ ...placement, width: 0 }],
    ]) {
      const config = Config()
      config.logoPlacements = placements
      expect(() => validateConfig(config)).toThrow('Logo placements')
    }
    const config = Config()
    config.logoPlacements = [placement, { width: 1440, height: 1920, box: placement.box }]
    expect(() => validateConfig(config)).not.toThrow()
    config.logoPlacementTolerancePixels = 1.5
    expect(() => validateConfig(config)).toThrow('Logo placement tolerance')
  })
  it('bounds preview collection time', () => {
    const config = Config()
    expect(config.pddPreviewTimeoutMs).toBe(300_000)
    for (const value of [999, 1000.5, 900_001]) {
      config.pddPreviewTimeoutMs = value
      expect(() => validateConfig(config)).toThrow('pddPreviewTimeoutMs')
    }
  })

  it('validates the workbook path, worksheet and bounded reader limits', () => {
    const config = Config()
    expect(config.masterSheetName).toBe('2026秋冬款')
    expect(config.masterWorkbookPath).toBeUndefined()
    expect(config.masterWorkbookLimits.maxEntries).toBeGreaterThan(2748)
    config.masterWorkbookPath = 'relative.xlsx'
    expect(() => validateConfig(config)).toThrow('workbook path must be absolute')
    delete config.masterWorkbookPath
    config.masterSheetName = ' '
    expect(() => validateConfig(config)).toThrow('workbook sheet name and limits')
    config.masterSheetName = '2026秋冬款'
    config.masterWorkbookLimits.maxRows = 0.5
    expect(() => validateConfig(config)).toThrow('workbook sheet name and limits')
  })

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

  it('defaults model sampling to temperature 0 and rejects values outside the provider range', async () => {
    expect(Config().visionTemperature).toBe(0)
    expect((await Config['~standard'].validate({ visionTemperature: 2.5 })).issues).toBeDefined()
    for (const value of [-0.1, 2.1, NaN, Infinity]) {
      const config = Config()
      config.visionTemperature = value
      expect(() => validateConfig(config)).toThrow('visionTemperature')
    }
  })

  it('defaults to one model retry and rejects invalid retry counts', async () => {
    expect(Config().visionRetries).toBe(1)
    expect((await Config['~standard'].validate({ visionRetries: 6 })).issues).toBeDefined()
    for (const value of [-1, 1.5, 6, NaN]) {
      const config = Config()
      config.visionRetries = value
      expect(() => validateConfig(config)).toThrow('visionRetries')
    }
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

  it('defaults shared Chrome auto-start off and requires a CDP endpoint when a task is named', () => {
    const config = Config()
    expect(config.browserStartTask).toBe('')
    expect(config.browserStartTimeoutMs).toBe(30_000)
    config.browserStartTask = 'dsh-compliance-chrome-9333'
    expect(() => validateConfig(config)).toThrow('browserStartTask requires browserCdpUrl')
    config.browserTunnelUrl = 'http://127.0.0.1:9334'
    config.browserCdpUrl = 'http://127.0.0.1:9333'
    expect(validateConfig(config).browserStartTask).toBe('dsh-compliance-chrome-9333')
    config.browserStartTask = '   '
    expect(validateConfig(config).browserStartTask).toBe('   ')
    config.browserStartTimeoutMs = 1000
    expect(validateConfig(config).browserStartTimeoutMs).toBe(1000)
  })

  it('keeps the phase-1 WeCom label configurable and refuses a display name as a UserID', () => {
    const config = Config()
    expect(config.wecomAgentId).toBe(1000009)
    expect(config.wecomCorpIdEnv).toBe('PRODUCT_COMPLIANCE_WECOM_CORP_ID')
    expect(config.wecomSecretEnv).toBe('PRODUCT_COMPLIANCE_WECOM_SECRET')
    expect(config.wecomRecipients).toEqual([])
    expect(config.wecomDepartmentName).toBe('温州包罗')
    expect(config.wecomDemo).toBe(false)
    expect(config.wecomDemoRecipients).toEqual([])
    expect(config.shareRecipients).toEqual([])
    config.wecomRecipients = [{ label: '何盈快', userId: '' }]
    expect(validateConfig(config)).toBe(config)
    config.wecomRecipients = [{ label: '何盈快', userId: '何盈快' }]
    expect(() => validateConfig(config)).toThrow('address-book UserID')
    config.wecomRecipients = [{ label: '何盈快', userId: 'member-a' }, { label: '另一位', userId: 'member-a' }]
    expect(() => validateConfig(config)).toThrow('unique')
    config.wecomRecipients = [{ label: '', userId: 'member-a' }]
    expect(() => validateConfig(config)).toThrow('label')
    config.wecomRecipients = [{ label: '成员', userId: 'member-a' }]
    config.wecomDemoRecipients = [{ label: '演示成员甲', userId: 'member-a' }]
    expect(() => validateConfig(config)).toThrow('must not repeat a live recipient')
    config.wecomDemoRecipients = [{ label: '演示成员甲', userId: 'demo-a' }, { label: '演示成员乙', userId: 'demo-a' }]
    expect(() => validateConfig(config)).toThrow('unique')
    config.wecomDemoRecipients = [{ label: 'demo-a', userId: 'demo-a' }]
    expect(() => validateConfig(config)).toThrow('address-book UserID')
    config.wecomDemoRecipients = [{ label: '演示成员', userId: 'bad id' }]
    expect(() => validateConfig(config)).toThrow('address-book UserID')
    config.wecomDemoRecipients = [{ label: '', userId: 'demo-a' }]
    expect(() => validateConfig(config)).toThrow('label')
    config.wecomDemoRecipients = [{ label: '演示未配置', userId: '' }]
    expect(validateConfig(config)).toBe(config)
    config.wecomDemoRecipients = []
    config.wecomRecipients = []
    config.wecomDepartmentName = ' '
    expect(() => validateConfig(config)).toThrow('wecomDepartmentName')
    config.wecomDepartmentName = '部'.repeat(65)
    expect(() => validateConfig(config)).toThrow('wecomDepartmentName')
    config.wecomDepartmentName = '温州\n包罗'
    expect(() => validateConfig(config)).toThrow('wecomDepartmentName')
    config.wecomDepartmentName = '温州包罗'
    config.wecomAgentId = 1.5
    expect(() => validateConfig(config)).toThrow('wecomAgentId')
    config.wecomAgentId = 1000009
    config.wecomCorpIdEnv = 'lower'
    expect(() => validateConfig(config)).toThrow('environment variables')
    config.wecomCorpIdEnv = 'PRODUCT_COMPLIANCE_WECOM_CORP_ID'
    config.shareRecipients = [{ accountId: 'not a valid id', label: '账号' }]
    expect(() => validateConfig(config)).toThrow('share recipients')
  })

  it.each([999, 120_001, 1.5, Infinity, -1])('rejects an invalid browser start timeout %s', (value) => {
    const config = Config()
    config.browserStartTimeoutMs = value
    expect(() => validateConfig(config)).toThrow('browserStartTimeoutMs')
  })
})
