import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment/types'
import { complianceImageTiles, inspectProduct, type ComplianceDetectorOptions, type ComplianceModelInput } from '../src/detector.ts'
import type { ComplianceMaterialIO } from '../src/materials.ts'
import type { ComplianceAssetId, ComplianceLimits, ComplianceProduct, ComplianceProductId } from '../src/types.ts'

const limits: ComplianceLimits = {
  maxProducts: 10, maxFiles: 100, maxFileBytes: 1_000_000, maxTotalBytes: 5_000_000,
  maxArchiveBytes: 4_000_000, maxTextCharacters: 100_000, maxImagePixels: 1_000_000,
  tileWidth: 20, tileHeight: 20, tileOverlap: 5,
}
const signal = (): AbortSignal => AbortSignal.timeout(10_000)

async function modelFixture(answers: readonly unknown[]): Promise<{ url: string; requests: string[]; close: () => Promise<void> }> {
  const requests: string[] = []
  const receive = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
    requests.push(Buffer.concat(chunks).toString('utf8'))
    const answer = answers[requests.length - 1]
    response.setHeader('content-type', 'application/json')
    if (answer instanceof Response) {
      response.statusCode = answer.status
      response.end(await answer.text())
      return
    }
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: 'stop' }] }))
  }
  const server: Server = createServer((request, response) => {
    void receive(request, response).catch(() => { response.statusCode = 500; response.end('fixture failed') })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('fixture address missing')
  return { url: `http://127.0.0.1:${address.port}`, requests,
    close: async () => {
      server.closeAllConnections()
      await new Promise<void>((resolve, reject) => { server.close((error) => { if (error) reject(error); else resolve() }) })
    } }
}

function memoryIo(): ComplianceMaterialIO {
  const files = new Map<AttachmentId, Uint8Array>()
  return {
    async saveFile(data, name) {
      const attachmentId = createHash('sha256').update(data).digest('hex') as AttachmentId
      files.set(attachmentId, data)
      return { attachmentId, name, bytes: data.length }
    },
    async readFile(ref, operationSignal) {
      operationSignal.throwIfAborted()
      const value = files.get(ref.attachmentId)
      if (value === undefined) throw new Error('missing fixture file')
      return value
    },
  }
}

function textProduct(): ComplianceProduct {
  return { id: 'product' as ComplianceProductId, name: '货号A', state: 'queued', coverage: [], findings: [],
    assets: [{ id: 'text' as ComplianceAssetId, relativePath: 'A/标题.txt', part: 'title', kind: 'text',
      texts: [{ text: '名创优品/MINISO NIKE 最大尺码为L', location: 'L1' }] }] }
}

function options(url: string, io = memoryIo()): ComplianceDetectorOptions {
  return { io, limits, signal: signal(), model: { baseUrl: url, apiKey: 'SECRET-KEY-SENTINEL', model: 'fixture', timeoutMs: 5000, maxTokens: 2000 },
    cache: new Map(), beforeModel: async () => {} }
}

function finding(ruleId: string, quote: string, status: 'issue' | 'suspected' | 'needs-evidence' = 'issue'): object {
  return { ruleId, status, assetId: 'text', quote, location: 'L1', summary: `${quote}需要检查`, suggestion: '核实后修改' }
}

describe('compliance detector', () => {
  it('audits JSON-object mode for both requests and retains located text evidence', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'image.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId,
      relativePath: '主图.png', part: 'main', kind: 'image', file, width: 10, height: 10 }] }
    const box = { x: 1, y: 2, width: 3, height: 4 }
    const model = await modelFixture([
      { text: 'NIKE', observations: [{ kind: 'text', description: 'NIKE', box }] },
      { findings: [{ ...finding('other-brand', 'NIKE'), assetId: 'image', box }] },
    ])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...options(model.url, io), beforeModel: async (input) => { inputs.push(input) } })
      expect(result.state).toBe('completed')
      expect(result.findings.find(item => item.ruleId === 'other-brand')?.evidence.box).toEqual(box)
      expect(inputs.map(input => input.phase)).toEqual(['recognize', 'assess'])
      expect(inputs.map(input => input.responseFormat)).toEqual([{ type: 'json_object' }, { type: 'json_object' }])
      const requests = model.requests.map((request): unknown => JSON.parse(request))
      for (const [index, input] of inputs.entries()) {
        expect(requests[index]).toMatchObject({
          model: input.model.model, max_tokens: input.model.maxTokens, response_format: input.responseFormat,
        })
      }
      expect(JSON.stringify(inputs)).not.toContain('SECRET-KEY-SENTINEL')
    } finally { await model.close() }
  })

  it('keeps a failed image resumable even when the product copy was assessed successfully', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 1, height: 1, channels: 3, background: 'white' } }).png().toBuffer(), 'image.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [...textProduct().assets,
      { id: 'image' as ComplianceAssetId, relativePath: 'image.png', part: 'detail', kind: 'image', file, width: 1, height: 1 }] }
    const model = await modelFixture([{ invalid: true }, { findings: [] }, { text: 'MINISO', observations: [] }, { findings: [] }])
    try {
      const sharedOptions = options(model.url, io)
      const failed = await inspectProduct(product, sharedOptions)
      expect(failed.state).toBe('failed')
      expect(failed.findings.some(item => item.summary.includes('图片识别失败'))).toBe(true)
      const continued = await inspectProduct(failed, sharedOptions)
      expect(continued.state).toBe('completed')
      expect(continued.findings.some(item => item.summary.includes('图片识别失败'))).toBe(false)
      expect(model.requests).toHaveLength(4)
    } finally { await model.close() }
  })

  it('exempts the owned brand, retains another brand and treats missing records as pending evidence', async () => {
    const model = await modelFixture([{ findings: [finding('other-brand', '名创优品/MINISO'), finding('other-brand', 'NIKE'), finding('false-claim', '最大尺码为L')] }])
    try {
      const inputs: ComplianceModelInput[] = []
      const outputs: string[] = []
      const result = await inspectProduct(textProduct(), {
        ...options(model.url), beforeModel: async (input) => { inputs.push(input) },
        afterModel: async (output) => { outputs.push(output.raw) },
      })
      expect(result.state).toBe('completed')
      expect(result.findings.filter(item => item.ruleId === 'other-brand').map(item => item.evidence.quote)).toEqual(['NIKE'])
      expect(result.findings.find(item => item.ruleId === 'false-claim')?.status).toBe('needs-evidence')
      expect(result.findings.filter(item => item.status === 'needs-evidence').map(item => item.ruleId)).toEqual(expect.arrayContaining(['price-floor', 'approval-status', 'parameter-accuracy']))
      expect(result.findings.find(item => item.ruleId === 'other-brand')?.evidence.location).toBe('A/标题.txt · L1')
      expect(inputs).toHaveLength(1)
      expect(outputs).toHaveLength(1)
      expect(JSON.stringify(inputs)).not.toContain('SECRET-KEY-SENTINEL')
    } finally { await model.close() }
  })

  it('does not turn maximum-size wording into a keyword-only violation', async () => {
    const model = await modelFixture([{ findings: [] }])
    try {
      const result = await inspectProduct(textProduct(), options(model.url))
      expect(result.findings.some(item => item.ruleId === 'exaggerated-claim')).toBe(false)
      expect(result.findings.every(item => item.status === 'needs-evidence')).toBe(true)
    } finally { await model.close() }
  })

  it('covers a long image with overlapping tiles and maps visual evidence back to original pixels', async () => {
    const io = memoryIo()
    const image = await io.saveFile(await sharp({ create: { width: 10, height: 45, channels: 3, background: 'white' } }).png().toBuffer(), 'detail.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'A/详情/1.png', part: 'detail', kind: 'image', file: image, width: 10, height: 45 }] }
    const box = { x: 1, y: 16, width: 3, height: 3 }
    const model = await modelFixture([
      { text: '名创优品', observations: [] },
      { text: 'NIKE', observations: [{ kind: 'text', description: 'NIKE', box: { ...box, y: 1 } }] },
      { text: '舒适', observations: [] },
      { findings: [{ ...finding('other-brand', 'NIKE'), assetId: 'image', box }] },
    ])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...options(model.url, io), beforeModel: async (input) => { inputs.push(input) } })
      expect(result.state).toBe('completed')
      expect(inputs.filter(input => input.phase === 'recognize').map(input => input.images[0]?.box.y)).toEqual([0, 15, 25])
      expect(result.findings.find(item => item.ruleId === 'other-brand')?.evidence.box).toEqual(box)
      expect(complianceImageTiles(10, 45, limits)).toHaveLength(3)
    } finally { await model.close() }
  })

  it('reuses recognition but makes a fresh policy decision for each product', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'same.png')
    const first: ComplianceProduct = { ...textProduct(), assets: [{ id: 'one' as ComplianceAssetId, relativePath: 'A/主图/1.png', part: 'main', kind: 'image', file, width: 10, height: 10 }] }
    const second: ComplianceProduct = { ...textProduct(), id: 'second' as ComplianceProductId, assets: [{ ...first.assets[0]!, id: 'two' as ComplianceAssetId, relativePath: 'B/详情/1.png', part: 'detail' }] }
    const model = await modelFixture([
      { text: 'MINISO', observations: [] },
      { findings: [{ ...finding('logo-presence-position', 'MINISO', 'suspected'), assetId: 'one' }] },
      { findings: [] },
    ])
    try {
      const sharedOptions = options(model.url, io)
      const resultA = await inspectProduct(first, sharedOptions)
      const resultB = await inspectProduct(second, sharedOptions)
      expect(model.requests).toHaveLength(3)
      expect(resultA.findings.some(item => item.ruleId === 'logo-presence-position')).toBe(true)
      expect(resultB.findings.some(item => item.ruleId === 'logo-presence-position')).toBe(false)
      expect(sharedOptions.cache.size).toBe(1)
    } finally { await model.close() }
  })

  it('keeps malformed or unlocatable conclusions unchecked instead of reporting a clean result', async () => {
    const model = await modelFixture([{ findings: [{ ...finding('other-brand', 'NIKE'), assetId: 'foreign' }] }])
    try {
      const result = await inspectProduct(textProduct(), options(model.url))
      expect(result.state).toBe('failed')
      expect(result.findings.some(item => item.status === 'unchecked')).toBe(true)
      expect(result.findings.some(item => item.ruleId === 'other-brand')).toBe(false)
    } finally { await model.close() }
  })

  it('commits input before calling the provider and stops when the audit write fails', async () => {
    const model = await modelFixture([{ findings: [] }])
    try {
      await expect(inspectProduct(textProduct(), { ...options(model.url), beforeModel: async () => { throw new Error('audit disk full') } })).rejects.toThrow('输入未能持久保存')
      expect(model.requests).toHaveLength(0)
    } finally { await model.close() }
  })

  it('propagates cancellation before reading or submitting any material', async () => {
    const controller = new AbortController()
    controller.abort(new Error('cancelled fixture'))
    await expect(inspectProduct(textProduct(), { ...options('http://127.0.0.1:1'), signal: controller.signal })).rejects.toThrow('cancelled fixture')
  })

  it('keeps local missing sections unchecked and replaces stale failure output after a successful retry', async () => {
    const model = await modelFixture([{ findings: [] }])
    try {
      const product: ComplianceProduct = { ...textProduct(), state: 'failed', error: 'old failure',
        coverage: [{ part: 'main', status: 'missing' }, { part: 'title', status: 'complete' }],
        findings: [{ id: 'old', ruleId: 'source-coverage', status: 'unchecked', summary: 'old failure', suggestion: 'retry', evidence: { quote: '', location: '商品图文' } }] }
      const result = await inspectProduct(product, options(model.url))
      expect(result.state).toBe('completed')
      expect(result.error).toBeUndefined()
      expect(result.findings.some(item => item.summary === 'old failure')).toBe(false)
      expect(result.findings.some(item => item.status === 'unchecked' && item.summary.includes('主图未完整取得'))).toBe(true)
    } finally { await model.close() }
  })

  it.each([
    new Response('{"error":"unauthorized"}', { status: 401 }),
    new Response('{"choices":[{"message":{"content":"{\\"findings\\":[]}"},"finish_reason":"length"}]}'),
    new Response('bad json'),
    new Response(null, { status: 204 }),
  ])('never reports a completed clean check from an unsuccessful provider response', async (response) => {
    const model = await modelFixture([response])
    try {
      const result = await inspectProduct(textProduct(), options(model.url))
      expect(result.state).toBe('failed')
      expect(result.findings.some(item => item.status === 'unchecked')).toBe(true)
    } finally { await model.close() }
  })

  it('accepts a provider text-part array while retaining the exact response for auditing', async () => {
    const raw = JSON.stringify({ choices: [{ message: { content: [{ type: 'text', text: '{"findings":[]}' }] } }] })
    const model = await modelFixture([new Response(raw)])
    try {
      const outputs: string[] = []
      const result = await inspectProduct(textProduct(), {
        ...options(model.url), afterModel: async (output) => { outputs.push(output.raw) },
      })
      expect(result.state).toBe('completed')
      expect(outputs).toEqual([raw])
    } finally { await model.close() }
  })

  it('rejects multiple JSON objects instead of selecting a passing or failing value', async () => {
    const raw = JSON.stringify({ choices: [{ message: { content: JSON.stringify({ findings: [] }) + '\n'
      + JSON.stringify({ findings: [finding('other-brand', 'NIKE')] }) }, finish_reason: 'stop' }] })
    const model = await modelFixture([new Response(raw)])
    try {
      const outputs: string[] = []
      const result = await inspectProduct(textProduct(), {
        ...options(model.url), afterModel: async (output) => { outputs.push(output.raw) },
      })
      expect(result.state).toBe('failed')
      expect(result.findings.some(item => item.status === 'unchecked')).toBe(true)
      expect(result.findings.some(item => item.ruleId === 'other-brand')).toBe(false)
      expect(outputs).toEqual([raw])
    } finally { await model.close() }
  })

  it('stops dependent work if persisting the model response fails', async () => {
    const model = await modelFixture([{ findings: [] }])
    try {
      await expect(inspectProduct(textProduct(), { ...options(model.url), afterModel: async () => { throw new Error('audit write failed') } })).rejects.toThrow('答复未能持久保存')
    } finally { await model.close() }
  })

  it('does not accept empty evidence, unknown rules or quoted text absent from the source', async () => {
    for (const candidate of [finding('other-brand', ''), finding('unknown-rule', 'NIKE'), finding('other-brand', 'invented brand')]) {
      const model = await modelFixture([{ findings: [candidate] }])
      try {
        const result = await inspectProduct(textProduct(), options(model.url))
        expect(result.state).toBe('failed')
        expect(result.findings.some(item => item.status === 'issue')).toBe(false)
      } finally { await model.close() }
    }
  })

  it('retains unsupported assets even when a caller supplied no intake findings', async () => {
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'unsupported' as ComplianceAssetId, relativePath: 'a.pdf', part: 'unclassified', kind: 'unsupported', unavailableReason: 'PDF未检测' }] }
    const result = await inspectProduct(product, options('http://127.0.0.1:1'))
    expect(result.state).toBe('failed')
    expect(result.findings.some(item => item.summary === 'PDF未检测')).toBe(true)
  })

  it.each([
    { kind: 'logo', box: { x: 9, y: 0, width: 5, height: 5 } },
    { kind: 'text', box: null },
    { kind: 'instruction', box: { x: 0, y: 0, width: 5, height: 5 } },
  ])('keeps invalid image observations %j and missing references visibly unchecked', async (observation) => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'small.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'A/主图/1.png', kind: 'image', part: 'main', width: 10, height: 10, file }] }
    const model = await modelFixture([{ text: 'MINISO', observations: [{ ...observation, description: 'MINISO' }] }])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.state).toBe('failed')
      expect(result.findings.some(item => item.evidence.assetId === 'image' && item.status === 'unchecked')).toBe(true)
      expect(model.requests).toHaveLength(1)
      const { file: omittedFile, ...asset } = product.assets[0]!
      void omittedFile
      const missing = await inspectProduct({ ...product, assets: [asset] }, options(model.url, io))
      expect(missing.state).toBe('failed')
      expect(model.requests).toHaveLength(1)
    } finally { await model.close() }
  })
})
