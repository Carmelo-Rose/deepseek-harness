/** Small report and API fixtures shared by the UI behavior suites. */
import { vi } from 'vitest'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComplianceAssetId, ComplianceCapabilities, ComplianceProductId, ComplianceReport, ComplianceReportId } from '@deepseek-ai/dsh-product-compliance/types'
import type { ComplianceApi } from '../src/client/api.ts'
import { zh } from '../src/client/locales.ts'

export const SESSION = 'session-compliance' as SessionId
export const REPORT = 'report-one' as ComplianceReportId
export const ASSET = 'asset-one' as ComplianceAssetId
export const PRODUCT = 'product-one' as ComplianceProductId

const dictionary: Readonly<Record<string, string>> = zh
export const t: TranslateNS<'productCompliance'> = (key, parameters) => (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (whole, name: string) => {
  const value = parameters?.[name]
  return typeof value === 'number' || typeof value === 'string' ? String(value) : whole
})

export const capabilities: ComplianceCapabilities = {
  roots: [{ id: 'p', label: 'P', available: false }], rulesVersion: 'miniso-content-2026-10-29.13',
  limits: {
    maxProducts: 20, maxFiles: 100, maxFileBytes: 1000000, maxTotalBytes: 10000000,
    maxArchiveBytes: 10000000, maxTextCharacters: 100000, maxImagePixels: 10000000, tileWidth: 1000, tileHeight: 1500, tileOverlap: 100,
  },
}

export const report: ComplianceReport = {
  version: 1, id: REPORT, owner: SESSION, createdAt: 1, updatedAt: 2, rulesVersion: 'miniso-content-2026-10-29.13', model: 'test-vision', state: 'completed',
  products: [{
    id: PRODUCT, name: 'P1', state: 'completed',
    masterRecord: { sheet: '2026秋冬款', row: 1, code: '10000000', name: '示例', composition: '棉', size: '均码', approval: 'checked' },
    coverage: [{ part: 'title', status: 'complete' }, { part: 'main', status: 'complete' }, { part: 'sku', status: 'missing' }, { part: 'detail', status: 'partial', reason: '详情图片未取全' }],
    assets: [{ id: ASSET, relativePath: 'P1/主图/a.png', part: 'main', kind: 'image', mediaType: 'image/png', width: 1000, height: 1000 }],
    findings: [{ id: 'finding-one', ruleId: 'other-brand', status: 'issue', summary: '发现其他品牌信息', suggestion: '核实并移除无关品牌', evidence: { assetId: ASSET, quote: 'OTHER', location: '图中上方' } },
      { id: 'finding-two', ruleId: 'infringement', status: 'needs-evidence', summary: '需要授权依据', suggestion: '补充授权证明', evidence: { quote: '', location: '商品资料' } }],
  }],
}

async function unused(): Promise<never> { throw new Error('unexpected API call in fixture') }

export function makeApi(overrides: Partial<ComplianceApi> = {}): ComplianceApi {
  return {
    capabilities: vi.fn(async () => capabilities),
    start: vi.fn(async () => ({ reportId: REPORT, jobId: 'job-one' })), report: vi.fn(async () => report), refreshReport: vi.fn(), list: vi.fn(async () => []),
    cancel: vi.fn(async () => ({ cancelled: true })), resume: vi.fn(async () => ({ reportId: REPORT, jobId: 'job-two' })),
    masterChoices: vi.fn(unused), selectMaster: vi.fn(unused),
    exportReport: vi.fn(unused), asset: vi.fn(unused),
    forwardOptions: vi.fn(async () => ({ wecomReady: false, wecom: [], share: [] })),
    forwardWecom: vi.fn(unused), shareReport: vi.fn(unused), sharedReports: vi.fn(async () => []), sharedReport: vi.fn(async () => report),
    takeControl: vi.fn(unused), browserFrame: vi.fn(unused), browserInput: vi.fn(unused),
    releaseControl: vi.fn(unused), logout: vi.fn(async () => ({ ok: true as const })), upload: vi.fn(unused),
    account: vi.fn(async () => ({ state: 'logged-in' as const, nick: '公司账号' })),
    loginOpen: vi.fn(unused), loginFrame: vi.fn(unused), loginInput: vi.fn(unused), loginClose: vi.fn(unused), ...overrides,
  }
}
