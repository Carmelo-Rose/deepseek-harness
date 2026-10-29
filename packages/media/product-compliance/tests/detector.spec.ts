import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment/types'
import { complianceImageTiles, complianceThinkingFields, inspectProduct, type ComplianceDetectorOptions, type ComplianceModelInput } from '../src/detector.ts'
import type { ComplianceMaterialIO } from '../src/materials.ts'
import { COMPLIANCE_RULES, RULES_VERSION } from '../src/rules.ts'
import type { ComplianceAssetId, ComplianceLimits, ComplianceProduct, ComplianceProductId } from '../src/types.ts'

const limits: ComplianceLimits = {
  maxProducts: 10, maxFiles: 100, maxFileBytes: 1_000_000, maxTotalBytes: 5_000_000,
  maxArchiveBytes: 4_000_000, maxTextCharacters: 100_000, maxImagePixels: 1_000_000,
  tileWidth: 20, tileHeight: 20, tileOverlap: 5,
}
const signal = (): AbortSignal => AbortSignal.timeout(10_000)

const requestBody = (fetchMock: ReturnType<typeof vi.fn>): { enable_thinking?: boolean; thinking?: unknown } =>
  JSON.parse((fetchMock.mock.calls[0]?.[1] as { body?: string } | undefined)?.body as string) as never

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

function finding(
  ruleId: string, quote: string, status: 'issue' | 'suspected' | 'needs-evidence' = 'issue',
): {
  ruleId: string
  scope: 'product'
  status: 'issue' | 'suspected' | 'needs-evidence'
  assetId: string | null
  quote: string
  location: string
  summary: string
  suggestion: string
} {
  return { ruleId, scope: 'product', status, assetId: 'text', quote, location: 'L1', summary: `${quote}需要检查`, suggestion: '核实后修改' }
}

describe('compliance detector', () => {
  it('admits product observations while excluding shop and platform regions and retaining uncertain coverage', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'screen.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'screen.png', kind: 'image', part: 'main', file, width: 10, height: 10 }] }
    const model = await modelFixture([{ text: '别家店铺 销量0 MINISO 归属不明', observations: [
      { kind: 'brand', scope: 'shop', description: '别家店铺' }, { kind: 'text', scope: 'platform', description: '销量0' },
      { kind: 'logo', scope: 'product', description: 'MINISO' }, { kind: 'text', scope: 'uncertain', description: '归属不明' },
    ] }, { findings: [{ ...finding('other-brand', '别家店铺'), assetId: 'image' }] }])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...options(model.url, io), beforeModel: async (input) => { inputs.push(input) } })
      const assessment = inputs.find(input => input.phase === 'assess')!.userText
      expect(assessment).toContain('MINISO')
      expect(assessment).not.toContain('别家店铺')
      expect(assessment).not.toContain('销量0')
      expect(assessment).not.toContain('归属不明')
      expect(result.findings.some(item => item.ruleId === 'other-brand')).toBe(false)
      // The unclear fragment is kept for the report details, but the image's read content stands.
      expect(result.findings.some(item => item.status === 'unchecked' && item.summary.includes('无法确认是商品内容'))).toBe(false)
      expect(result.recognition?.[0]?.observations.some(item => item.scope === 'uncertain' && item.description === '归属不明')).toBe(true)
    } finally { await model.close() }
  })

  it('bounds image recognition and persists results in asset order', async () => {
    const io = memoryIo()
    const assets = await Promise.all(['red', 'green', 'blue'].map(async (color, index) => ({
      id: `image-${index}` as ComplianceAssetId, relativePath: `${index}.png`, kind: 'image' as const, part: 'detail' as const,
      file: await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: color } }).png().toBuffer(), `${index}.png`),
      width: 10, height: 10,
    })))
    const answer = { text: 'MINISO', observations: [{ kind: 'logo', scope: 'product', description: 'MINISO' }] }
    const model = await modelFixture([answer, answer, answer, { findings: [] }])
    try {
      const product = { ...textProduct(), assets }
      let active = 0
      let maximum = 0
      let release!: () => void
      const gate = new Promise<void>((resolve) => { release = resolve })
      const snapshots: string[][] = []
      const result = await inspectProduct(product, {
        ...options(model.url, io), imageConcurrency: 2,
        runRecognition: async (operation) => {
          active += 1
          maximum = Math.max(maximum, active)
          if (active === 2) release()
          await gate
          try { return await operation() } finally { active -= 1 }
        },
        onRecognition: async (recognition) => { snapshots.push(recognition.map(item => item.assetId)) },
      })
      expect(maximum).toBe(2)
      expect(result.recognition?.map(item => item.assetId)).toEqual(['image-0', 'image-1', 'image-2'])
      expect(snapshots).toEqual([['image-0'], ['image-0', 'image-1'], ['image-0', 'image-1', 'image-2']])
    } finally { await model.close() }
  })

  it.each([
    { left: 'A款宽度40cm', right: 'B款宽度60cm', parameter: '宽度', leftVariant: 'A款', rightVariant: 'B款', leftValue: '40cm', rightValue: '60cm' },
    { left: '销量0件', right: '库存仅剩1件', parameter: '销量', leftVariant: null, rightVariant: null, leftValue: '0件', rightValue: '1件' },
  ])('requires comparable subject and parameter evidence for $left and $right', async (sample) => {
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [
      { text: sample.left, location: 'L1' }, { text: sample.right, location: 'L2' },
    ] }] }
    const model = await modelFixture([{ findings: [{ ...finding('parameter-conflict', sample.left), comparison: {
      parameter: sample.parameter,
      left: { assetId: 'text', quote: sample.left, variant: sample.leftVariant, value: sample.leftValue },
      right: { assetId: 'text', quote: sample.right, variant: sample.rightVariant, value: sample.rightValue },
    } }] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.some(item => item.ruleId === 'parameter-conflict')).toBe(false)
      expect(result.findings.some(item => item.status === 'unchecked')).toBe(true)
    } finally { await model.close() }
  })

  it('reuses successful persisted image recognition across a failed assessment and retains prior findings if retry fails', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'main.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'main.png', kind: 'image', part: 'main', file, width: 10, height: 10 }] }
    const model = await modelFixture([
      { text: 'NIKE', observations: [{ kind: 'brand', scope: 'product', description: 'NIKE' }] },
      { findings: [{ ...finding('other-brand', 'NIKE'), assetId: 'image' }] }, {}, {},
    ])
    try {
      const first = await inspectProduct(product, options(model.url, io))
      expect(first.recognition).toHaveLength(1)
      const failed = await inspectProduct(first, options(model.url, io))
      expect(failed.state).toBe('failed')
      expect(failed.retryable).toBe(true)
      expect(failed.findings.some(item => item.ruleId === 'other-brand')).toBe(true)
      const again = await inspectProduct(failed, options(model.url, io))
      expect(again.findings.some(item => item.ruleId === 'other-brand')).toBe(true)
      expect(model.requests.filter(request => request.includes('商品素材识别器'))).toHaveLength(1)
    } finally { await model.close() }
  })

  it('retains later image successes when a retry stops while persisting its first recognition', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'same.png')
    const asset = { id: 'first' as ComplianceAssetId, relativePath: 'first.png', kind: 'image' as const, part: 'main' as const, file, width: 10, height: 10 }
    const product: ComplianceProduct = { ...textProduct(), assets: [asset, { ...asset, id: 'later' as ComplianceAssetId, relativePath: 'later.png' }] }
    const model = await modelFixture([{ text: 'MINISO', observations: [{ kind: 'logo', scope: 'product', description: 'MINISO' }] }, { findings: [] }])
    try {
      const first = await inspectProduct(product, options(model.url, io))
      expect(first.recognition).toHaveLength(2)
      let retained: readonly string[] = []
      await expect(inspectProduct(first, { ...options(model.url, io), onRecognition: async (recognition) => {
        retained = recognition.map(item => item.assetId)
        throw new Error('write interrupted')
      } })).rejects.toThrow('未能持久保存')
      expect(retained).toEqual(['first', 'later'])
      expect(model.requests).toHaveLength(2)
    } finally { await model.close() }
  })

  it('retains a previous comparison when a related image cannot be read during retry', async () => {
    const previous = { id: 'comparison', ruleId: 'parameter-conflict', status: 'issue' as const, summary: '参数待处理', suggestion: '核实参数', evidence: {
      assetId: 'text' as ComplianceAssetId, quote: 'NIKE', location: 'A/标题.txt',
      related: [{ assetId: 'second' as ComplianceAssetId, quote: '宽度60cm', location: 'second.png' }],
    } }
    const product: ComplianceProduct = { ...textProduct(), findings: [previous], assets: [...textProduct().assets,
      { id: 'second' as ComplianceAssetId, relativePath: 'second.png', kind: 'image', part: 'sku', width: 10, height: 10 },
    ] }
    const model = await modelFixture([{ findings: [] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings).toContainEqual(previous)
      expect(result.findings.some(item => item.status === 'unchecked' && item.evidence.assetId === 'second')).toBe(true)
      expect(result.retryable).toBe(false)
    } finally { await model.close() }
  })

  it('retains an evidenced vulgar-promotion issue while missing endorsement authorization remains pending', async () => {
    const vulgar = COMPLIANCE_RULES.find(rule => rule.label.startsWith('低俗宣传'))
    if (vulgar === undefined) throw new Error('Vulgar-promotion rule is missing')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'text' as ComplianceAssetId,
      relativePath: 'A/标题.txt', part: 'title', kind: 'text', texts: [
        { text: '低俗宣传示例；某明星代言', location: 'L1' },
      ] }] }
    const model = await modelFixture([{ findings: [finding(vulgar.id, '低俗宣传示例'), finding('infringement', '某明星代言')] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.state).toBe('completed')
      expect(result.findings.find(item => item.ruleId === vulgar.id)).toMatchObject({
        status: 'issue', evidence: { quote: '低俗宣传示例', location: 'A/标题.txt · L1' },
      })
      expect(result.findings.find(item => item.ruleId === 'infringement')).toMatchObject({
        status: 'needs-evidence', evidence: { quote: '某明星代言', location: 'A/标题.txt · L1' },
      })
    } finally { await model.close() }
  })

  it('audits JSON-object mode for both requests and retains located text evidence', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'image.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId,
      relativePath: '主图.png', part: 'main', kind: 'image', file, width: 10, height: 10 }] }
    const box = { x: 1, y: 2, width: 3, height: 4 }
    const model = await modelFixture([
      { text: 'NIKE', observations: [{ kind: 'text', scope: 'product', description: 'NIKE', box }] },
      { findings: [{ ...finding('other-brand', 'NIKE'), assetId: 'image', box }] },
    ])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...options(model.url, io), beforeModel: async (input) => { inputs.push(input) } })
      expect(result.state).toBe('completed')
      expect(result.findings.find(item => item.ruleId === 'other-brand')?.evidence.box).toEqual(box)
      expect(inputs.map(input => input.phase)).toEqual(['recognize', 'assess'])
      expect(inputs[0]?.userText).toContain('x+width<=10、y+height<=10')
      expect(inputs.map(input => input.responseFormat)).toEqual([{ type: 'json_object' }, { type: 'json_object' }])
      expect(inputs.every(input => !('thinking' in input))).toBe(true)
      const requests = model.requests.map((request): unknown => JSON.parse(request))
      for (const [index, input] of inputs.entries()) {
        expect(requests[index]).toMatchObject({
          model: input.model.model, max_tokens: input.model.maxTokens, response_format: input.responseFormat,
        })
        expect(requests[index]).not.toHaveProperty('thinking')
      }
      expect(JSON.stringify(inputs)).not.toContain('SECRET-KEY-SENTINEL')
    } finally { await model.close() }
  })

  it('audits disabled provider thinking exactly when it is sent', async () => {
    const model = await modelFixture([{ findings: [] }])
    try {
      const inputs: ComplianceModelInput[] = []
      const settings = options(model.url)
      const result = await inspectProduct(textProduct(), {
        ...settings,
        model: { ...settings.model, disableThinking: true },
        beforeModel: async (input) => { inputs.push(input) },
      })
      expect(result.state).toBe('completed')
      expect(inputs).toHaveLength(1)
      const input = inputs[0]
      const request = JSON.parse(model.requests[0] ?? '{}') as { thinking?: unknown }
      expect(input?.thinking).toEqual({ type: 'disabled' })
      expect(request.thinking).toEqual(input?.thinking)
    } finally { await model.close() }
  })

  it('records and sends Qianwen thinking control without the DeepSeek field', async () => {
    const mock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ choices: [{ message: { content: '{"findings":[]}' }, finish_reason: 'stop' }] }))
    vi.stubGlobal('fetch', mock)
    try {
      const inputs: ComplianceModelInput[] = []
      const settings = options('https://maas.qianwenaiapi.com/compatible-mode/v1')
      await inspectProduct(textProduct(), {
        ...settings, model: { ...settings.model, disableThinking: true },
        beforeModel: async (input) => { inputs.push(input) },
      })
      expect(inputs[0]?.model.disableThinking).toBe(true)
      expect(inputs[0]?.thinking).toBeUndefined()
      expect(complianceThinkingFields(inputs[0]!)).toEqual({ enable_thinking: false })
      const request = requestBody(mock)
      expect(request.enable_thinking).toBe(false)
      expect(request.thinking).toBeUndefined()
      expect(complianceThinkingFields({ ...inputs[0]!, thinking: { type: 'disabled' } })).toEqual({ thinking: { type: 'disabled' } })
    } finally { vi.unstubAllGlobals() }
  })

  it('accepts grounded mixed text and image findings and limits boxes to copied image observations', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'image.png')
    const imageBox = { x: 1, y: 2, width: 3, height: 4 }
    const product: ComplianceProduct = { ...textProduct(), assets: [textProduct().assets[0]!, {
      id: 'image' as ComplianceAssetId, relativePath: '主图.png', part: 'main', kind: 'image', file, width: 10, height: 10,
    }] }
    const model = await modelFixture([
      { text: 'NIKE', observations: [{ kind: 'text', scope: 'product', description: 'NIKE', box: imageBox }] },
      { findings: [
        { ...finding('other-brand', 'NIKE'), assetId: 'text', location: 'L1' },
        { ...finding('other-brand', 'NIKE'), assetId: 'image', location: '图片观察', box: imageBox },
      ] },
    ])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...options(model.url, io), beforeModel: async (input) => { inputs.push(input) } })
      expect(result.state).toBe('completed')
      const brandFindings = result.findings.filter(item => item.ruleId === 'other-brand')
      expect(brandFindings).toHaveLength(2)
      expect(brandFindings.find(item => item.evidence.assetId === 'text')?.evidence.box).toBeUndefined()
      expect(brandFindings.find(item => item.evidence.assetId === 'image')?.evidence.box).toEqual(imageBox)
      const prompt = inputs.find(input => input.phase === 'assess')
      expect(prompt?.rulesVersion).toBe(RULES_VERSION)
      expect(prompt?.system).toContain('box只能逐字复制该图片一条product观察的box')
      expect(prompt?.system).toContain('纯文字及null引用省略box')
      expect(prompt?.system).not.toContain('"box":')
      expect(prompt?.system).toContain('相同商品、相同SKU、相同参数与不同取值')
      expect(prompt?.system).toContain('不同规格尺寸允许不同')
    } finally { await model.close() }
  })

  it('keeps a failed image resumable while the rest of the product is assessed', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 1, height: 1, channels: 3, background: 'white' } }).png().toBuffer(), 'image.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [...textProduct().assets,
      { id: 'image' as ComplianceAssetId, relativePath: 'image.png', part: 'detail', kind: 'image', file, width: 1, height: 1 }] }
    const model = await modelFixture([{ invalid: true }, { findings: [] }, { text: 'MINISO', observations: [{ kind: 'text', scope: 'product', description: 'MINISO' }] }, { findings: [] }])
    try {
      const sharedOptions = options(model.url, io)
      const failed = await inspectProduct(product, sharedOptions)
      expect(failed.state).toBe('completed')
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
      { text: '名创优品', observations: [{ kind: 'text', scope: 'product', description: '名创优品' }] },
      { text: 'NIKE', observations: [{ kind: 'text', scope: 'product', description: 'NIKE', box: { ...box, y: 1 } }] },
      { text: '舒适', observations: [{ kind: 'text', scope: 'product', description: '舒适' }] },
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
      { text: 'MINISO', observations: [{ kind: 'text', scope: 'product', description: 'MINISO' }] },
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

  it('drops unlocatable conclusions without voiding the verified ones', async () => {
    const dropped: string[] = []
    const model = await modelFixture([{ findings: [{ ...finding('other-brand', 'NIKE'), assetId: 'foreign' }] }])
    try {
      const result = await inspectProduct(textProduct(), { ...options(model.url), onError: (stage) => { dropped.push(stage) } })
      expect(result.state).toBe('completed')
      const note = result.findings.find(item => item.status === 'unchecked' && item.summary.includes('已丢弃'))
      expect(note?.summary).toContain('「NIKE需要检查」问题引用了不存在的素材')
      expect(result.findings.some(item => item.ruleId === 'other-brand')).toBe(false)
      expect(dropped).toEqual(['finding'])
    } finally { await model.close() }
  })

  it('does not flag a page as partly unreadable when the model only notes something is absent', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'screen.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'screen.png', kind: 'image', part: 'main', file, width: 10, height: 10 }] }
    const absent = await modelFixture([{ text: 'MINISO', observations: [
      { kind: 'logo', scope: 'product', description: 'MINISO' }, { kind: 'person', scope: 'uncertain', description: '页面中未见可辨识人像' },
    ] }, { findings: [] }])
    const blurred = await modelFixture([{ text: '', observations: [{ kind: 'text', scope: 'uncertain', description: '右下角文字模糊，未见完整内容' }] }])
    try {
      const clear = await inspectProduct(product, options(absent.url, io))
      expect(clear.findings.some(item => item.status === 'unchecked')).toBe(false)
      // An absence note is not even listed as a fragment.
      expect(clear.recognition?.[0]?.observations.some(item => item.scope === 'uncertain')).toBe(false)
      const unclear = await inspectProduct(product, options(blurred.url, io))
      expect(unclear.findings.some(item => item.status === 'unchecked' && item.summary.includes('无法确认是商品内容'))).toBe(true)
    } finally { await absent.close(); await blurred.close() }
  })

  it('drops a parameter conflict whose two values are equal without recording an unchecked item', async () => {
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [
      { text: '款式2带宽3.8cm', location: 'L1' }, { text: '款式3带宽3.8cm', location: 'L2' },
    ] }] }
    const model = await modelFixture([{ findings: [{ ...finding('parameter-conflict', '款式2带宽3.8cm'), comparison: {
      parameter: '带宽',
      left: { assetId: 'text', quote: '款式2带宽3.8cm', variant: null, value: '3.8cm' },
      right: { assetId: 'text', quote: '款式3带宽3.8cm', variant: null, value: '3.8cm' },
    } }] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.some(item => item.ruleId === 'parameter-conflict')).toBe(false)
      expect(result.findings.some(item => item.status === 'unchecked')).toBe(false)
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

  it('drops empty evidence, unknown rules and invented quotes one by one', async () => {
    for (const candidate of [finding('other-brand', ''), finding('unknown-rule', 'NIKE'), finding('other-brand', 'invented brand')]) {
      const model = await modelFixture([{ findings: [candidate] }])
      try {
        const result = await inspectProduct(textProduct(), options(model.url))
        expect(result.state).toBe('completed')
        expect(result.findings.some(item => item.status === 'issue')).toBe(false)
        expect(result.findings.some(item => item.status === 'unchecked' && item.summary.includes('已丢弃'))).toBe(true)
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
    [{ kind: 'logo', box: { x: 9, y: 0, width: 5, height: 5 } }, { x: 9, y: 0, width: 1, height: 5 }],
    [{ kind: 'text', box: null }, undefined],
    [{ kind: 'instruction', box: { x: 0, y: 0, width: 5, height: 5 } }, { x: 0, y: 0, width: 5, height: 5 }],
    [{ kind: 'layout', box: { x: 50, y: 50, width: 5, height: 5 } }, undefined],
  ] as const)('clips or drops malformed observation coordinates %j without losing the observation', async (observation, expectedBox) => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'small.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'A/主图/1.png', kind: 'image', part: 'main', width: 10, height: 10, file }] }
    const model = await modelFixture([{ text: 'MINISO', observations: [{ ...observation, scope: 'product', description: 'MINISO' }] }, { findings: [] }])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...options(model.url, io), beforeModel: async (input) => { inputs.push(input) } })
      expect(result.state).toBe('completed')
      const assessment = JSON.parse(inputs[1]!.userText) as { assets: { observations: Record<string, unknown>[] }[] }
      expect(assessment.assets[0]?.observations).toEqual([{ kind: observation.kind === 'instruction' ? 'other' : observation.kind,
        scope: 'product', description: 'MINISO', ...(expectedBox === undefined ? {} : { box: expectedBox }) }])
      const { file: omittedFile, ...asset } = product.assets[0]!
      void omittedFile
      const missing = await inspectProduct({ ...product, assets: [asset] }, options(model.url, io))
      expect(missing.state).toBe('failed')
      expect(missing.findings.some(item => item.status === 'unchecked' && item.evidence.assetId === 'image')).toBe(true)
      expect(model.requests).toHaveLength(2)
    } finally { await model.close() }
  })

  it('rejects tile overlap that cannot advance on either image axis', () => {
    expect(() => complianceImageTiles(10, 10, { ...limits, tileOverlap: 20 })).toThrow('分块重叠')
    expect(complianceImageTiles(45, 10, limits).map(box => box.x)).toEqual([0, 15, 25])
  })

  it('keeps unsupported intake observations once and admits text with missing extracted cells visibly', async () => {
    const unsupported = { id: 'unsupported' as ComplianceAssetId, relativePath: 'old.pdf', part: 'unclassified' as const, kind: 'unsupported' as const, unavailableReason: 'PDF未检测' }
    const product: ComplianceProduct = { ...textProduct(), assets: [unsupported, { ...unsupported, id: 'unknown' as ComplianceAssetId, relativePath: 'unknown.bin', unavailableReason: undefined },
      { id: 'empty' as ComplianceAssetId, kind: 'text', part: 'title', relativePath: 'empty.txt' }], findings: [
      { id: 'kept', ruleId: 'source-coverage', status: 'unchecked', summary: 'PDF未检测', suggestion: '重传', evidence: { assetId: unsupported.id, quote: '', location: 'old.pdf' } },
      { id: 'stale', ruleId: 'other-brand', status: 'issue', summary: 'stale', suggestion: '复核', evidence: { assetId: unsupported.id, quote: '旧', location: 'old.pdf' } },
    ] }
    const model = await modelFixture([{ findings: [{ ...finding('parameter-accuracy', '', 'needs-evidence'), assetId: 'empty' }] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.filter(item => item.summary === 'PDF未检测')).toHaveLength(1)
      expect(result.findings.some(item => item.summary === '不支持该素材格式')).toBe(true)
      expect(result.findings.some(item => item.id === 'stale')).toBe(false)
      expect(result.findings.find(item => item.ruleId === 'parameter-accuracy')?.evidence.location).toBe('empty.txt · L1')
    } finally { await model.close() }
  })

  it('accepts missing business records without inventing an image or duplicate pending rules', async () => {
    const candidates = ['price-floor', 'approval-status', 'parameter-accuracy'].map(ruleId => ({ ...finding(ruleId, '', 'needs-evidence'), assetId: null }))
    const model = await modelFixture([{ findings: candidates }])
    try {
      const result = await inspectProduct(textProduct(), options(model.url))
      expect(result.state).toBe('completed')
      expect(result.findings).toHaveLength(3)
      expect(result.findings.every(item => item.evidence.assetId === undefined && item.evidence.location === '商品资料')).toBe(true)
    } finally { await model.close() }
  })

  it('grounds a quote across adjacent text lines and leaves absent records without a source citation', async () => {
    const first = '材质：纯棉'
    const second = '材质：涤纶'
    const candidate = { ...finding('parameter-conflict', `${first}\n${second}`), assetId: 'text', location: 'L1-L2', comparison: {
      parameter: '材质', left: { assetId: 'text', quote: first, variant: null, value: '纯棉' },
      right: { assetId: 'text', quote: second, variant: null, value: '涤纶' },
    } }
    const missingRecord = { ...finding('approval-status', '', 'needs-evidence'), assetId: null, location: '商品资料' }
    const model = await modelFixture([{ findings: [candidate, missingRecord] }])
    try {
      const product = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [
        { text: first, location: 'L1' }, { text: second, location: 'L2' },
      ] }] }
      const result = await inspectProduct(product, options(model.url))
      expect(result.state).toBe('completed')
      expect(result.findings.find(item => item.ruleId === 'parameter-conflict')).toMatchObject({
        status: 'issue', evidence: { quote: `${first}\n${second}`, location: 'A/标题.txt · L1-L2' },
      })
      const approval = result.findings.find(item => item.ruleId === 'approval-status')
      expect(approval).toMatchObject({ status: 'needs-evidence', evidence: { quote: '', location: '商品资料' } })
      expect(approval?.evidence).not.toHaveProperty('assetId')
    } finally { await model.close() }
  })

  it('rejects text quotes that remove a source line break or invent an absent-record quote', async () => {
    const first = '材质：纯棉'
    const second = '材质：涤纶'
    const product = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [
      { text: first, location: 'L1' }, { text: second, location: 'L2' },
    ] }] }
    for (const candidate of [
      { ...finding('parameter-conflict', `${first}${second}`), assetId: 'text', location: 'L1-L2' },
      { ...finding('approval-status', '没有审批记录', 'needs-evidence'), assetId: 'text', location: 'L1' },
      { ...finding('approval-status', '没有审批记录', 'needs-evidence'), assetId: null, location: '商品资料' },
    ]) {
      const model = await modelFixture([{ findings: [candidate] }])
      try {
        const result = await inspectProduct(product, options(model.url))
        expect(result.state).toBe('completed')
        expect(result.findings.some(item => item.ruleId === candidate.ruleId && item.evidence.quote === candidate.quote)).toBe(false)
        expect(result.findings.some(item => item.status === 'unchecked')).toBe(true)
      } finally { await model.close() }
    }
  })

  it('rejects multi-line quotes when stored text lines are absent or have impossible locations', async () => {
    const base = textProduct()
    const quote = '材质：纯棉\n材质：涤纶'
    const missingTexts: ComplianceProduct = { ...base, assets: [{
      id: 'text' as ComplianceAssetId, relativePath: 'A/标题.txt', part: 'title', kind: 'text',
    }] }
    const firstLine = limits.maxTextCharacters + 2
    const impossibleLocations: ComplianceProduct = { ...base, assets: [{ ...base.assets[0]!, texts: [
      { text: '材质：纯棉', location: `L${firstLine}` },
      { text: '材质：涤纶', location: `L${firstLine + 1}` },
    ] }] }
    for (const product of [missingTexts, impossibleLocations]) {
      const candidate = { ...finding('parameter-conflict', quote), assetId: 'text', location: 'L1-L2' }
      const model = await modelFixture([{ findings: [candidate] }])
      try {
        const result = await inspectProduct(product, options(model.url))
        expect(result.state).toBe('completed')
        expect(result.findings.some(item => item.ruleId === 'parameter-conflict' && item.evidence.quote === quote)).toBe(false)
        expect(result.findings.some(item => item.status === 'unchecked')).toBe(true)
      } finally { await model.close() }
    }
  })

  it.each([
    [{ ...finding('other-brand', 'NIKE'), assetId: null }, false],
    [{ ...finding('other-brand', 'NIKE'), assetId: 'unsupported' }, false],
    [{ ...finding('other-brand', 'NIKE'), box: { x: 0, y: 0, width: 1, height: 1 } }, true],
  ] as const)('handles an unlocated or unchecked evidence reference %j', async (candidate, kept) => {
    const model = await modelFixture([{ findings: [candidate] }])
    try {
      const result = await inspectProduct({ ...textProduct(), assets: [...textProduct().assets,
        { id: 'unsupported' as ComplianceAssetId, relativePath: 'a.pdf', kind: 'unsupported', part: 'detail' }] }, options(model.url))
      expect(result.state).toBe('completed')
      const issue = result.findings.find(item => item.ruleId === 'other-brand')
      if (kept) {
        expect(issue).toMatchObject({ status: 'issue', evidence: { quote: 'NIKE' } })
        expect(issue?.evidence.box).toBeUndefined()
      } else {
        expect(issue).toBeUndefined()
        expect(result.findings.some(item => item.summary.includes('已丢弃'))).toBe(true)
      }
    } finally { await model.close() }
  })

  it('downgrades unconfirmed page placement and logo standards without changing confirmed page issues', async () => {
    const model = await modelFixture([{ findings: [finding('page-code', 'NIKE'), finding('logo-consistency', 'NIKE')] }, { findings: [finding('page-code', 'NIKE')] }])
    try {
      const product = textProduct()
      const unclassified = await inspectProduct({ ...product, assets: product.assets.map(asset => ({ ...asset, part: 'unclassified' })) }, options(model.url))
      expect(unclassified.findings.filter(item => ['page-code', 'logo-consistency'].includes(item.ruleId)).map(item => item.status)).toEqual(['suspected', 'suspected'])
      const confirmed = await inspectProduct({ ...product, assets: product.assets.map(asset => ({ ...asset, part: 'detail' })) }, options(model.url))
      expect(confirmed.findings.find(item => item.ruleId === 'page-code')?.status).toBe('issue')
    } finally { await model.close() }
  })

  it('rejects product context and provider responses above their independent byte budgets', async () => {
    const model = await modelFixture([new Response('x'.repeat(100_000))])
    try {
      const tooMuch = await inspectProduct(textProduct(), { ...options(model.url), limits: { ...limits, maxTextCharacters: 10 } })
      expect(tooMuch.state).toBe('failed')
      expect(model.requests).toHaveLength(0)
      const oversizedResponse = await inspectProduct(textProduct(), {
        ...options(model.url), limits: { ...limits, maxTextCharacters: 1000 },
      })
      expect(oversizedResponse.state).toBe('failed')
      expect(model.requests).toHaveLength(1)
    } finally { await model.close() }
  })

  it('propagates cancellation that occurs after committing a model input', async () => {
    const model = await modelFixture([{ findings: [] }])
    const controller = new AbortController()
    try {
      await expect(inspectProduct(textProduct(), { ...options(model.url), signal: controller.signal,
        beforeModel: async () => { controller.abort(new Error('cancelled after audit')) } })).rejects.toThrow('cancelled after audit')
      expect(model.requests).toHaveLength(0)
    } finally { await model.close() }
  })

  it('accepts observations without boxes and grounds image facts in their descriptions', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'main.png')
    const model = await modelFixture([{ text: '', observations: [{ kind: 'logo', scope: 'product', description: 'NIKE' }] }, { findings: [{ ...finding('other-brand', 'NIKE'), assetId: 'image' }] }])
    try {
      const result = await inspectProduct({ ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'main.png', kind: 'image', part: 'main', file, width: 10, height: 10 }] }, options(model.url, io))
      expect(result.state).toBe('completed')
      expect(result.findings.find(item => item.ruleId === 'other-brand')?.evidence.box).toBeUndefined()
    } finally { await model.close() }
  })

  it('drops a non-object or description-less observation while keeping its valid siblings', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'main.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'main.png', kind: 'image', part: 'main', file, width: 10, height: 10 }] }
    const model = await modelFixture([{ text: 'MINISO', observations: ['stray text', { kind: 'logo' }, { kind: 'text', scope: 'product', description: 'MINISO' }] }, { findings: [] }])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...options(model.url, io), beforeModel: async (input) => { inputs.push(input) } })
      expect(result.state).toBe('completed')
      const assessment = JSON.parse(inputs[1]!.userText) as { assets: { observations: unknown[] }[] }
      expect(assessment.assets[0]?.observations).toEqual([{ kind: 'text', scope: 'product', description: 'MINISO' }])
    } finally { await model.close() }
  })

  it('sends thinking disabled only when the deployment asks for it and records that choice in the audit input', async () => {
    const model = await modelFixture([{ findings: [] }, { findings: [] }])
    try {
      const base = options(model.url)
      const inputs: ComplianceModelInput[] = []
      await inspectProduct(textProduct(), {
        ...base, model: { ...base.model, disableThinking: true }, beforeModel: async (input) => { inputs.push(input) },
      })
      expect(inputs[0]?.model.disableThinking).toBe(true)
      expect(JSON.parse(model.requests[0]!)).toMatchObject({ thinking: { type: 'disabled' } })
      await inspectProduct(textProduct(), { ...base, beforeModel: async (input) => { inputs.push(input) } })
      expect(inputs[1]?.model).not.toHaveProperty('disableThinking')
      expect(JSON.parse(model.requests[1]!)).not.toHaveProperty('thinking')
    } finally { await model.close() }
  })

  it('rejects a cited quote on a text part that has no extracted text', async () => {
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'empty' as ComplianceAssetId, kind: 'text', part: 'title', relativePath: 'empty.txt' }] }
    const model = await modelFixture([{ findings: [{ ...finding('other-brand', 'NIKE'), assetId: 'empty' }] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.some(item => item.ruleId === 'other-brand' && item.status === 'issue')).toBe(false)
      expect(result.findings.some(item => item.summary.includes('已丢弃'))).toBe(true)
    } finally { await model.close() }
  })

  it.each(['missing-observation', 'mismatched-box', 'failed-recognition', 'recognition-text-budget', 'audit-failure'] as const)('contains image checking failure %s', async (defect) => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'main.png')
    const box = { x: 0, y: 0, width: 2, height: 2 }
    const model = await modelFixture([
      defect === 'failed-recognition' ? {} : { text: defect === 'recognition-text-budget' ? 'A'.repeat(100_001) : 'MINISO', observations: [{ kind: 'logo', scope: 'product', description: 'MINISO' }] },
      { findings: [{ ...finding(defect === 'mismatched-box' ? 'logo-presence-position' : 'other-brand',
        defect === 'mismatched-box' ? 'MINISO' : defect === 'missing-observation' ? 'invented' : 'MINISO NIKE'),
      assetId: 'image', ...(defect === 'mismatched-box' ? { box } : {}) }] },
    ])
    try {
      const product: ComplianceProduct = { ...textProduct(), assets: [...textProduct().assets,
        { id: 'image' as ComplianceAssetId, relativePath: 'main.png', kind: 'image', part: 'main', file, width: 10, height: 10 }] }
      const settings = options(model.url, io)
      if (defect === 'audit-failure') {
        await expect(inspectProduct(product, { ...settings, beforeModel: async () => { throw new Error('audit unavailable') } })).rejects.toThrow('输入未能持久保存')
      } else if (defect === 'missing-observation' || defect === 'mismatched-box') {
        // The rest of the material still gets a verdict; only the unverifiable part is dropped.
        const result = await inspectProduct(product, settings)
        expect(result.state).toBe('completed')
        const finding = result.findings.find(item => item.ruleId === (defect === 'mismatched-box' ? 'logo-presence-position' : 'other-brand'))
        if (defect === 'missing-observation') {
          expect(finding).toBeUndefined()
          expect(result.findings.some(item => item.summary.includes('已丢弃'))).toBe(true)
        } else {
          expect(finding).toMatchObject({ status: 'issue', evidence: { quote: 'MINISO' } })
          expect(finding?.evidence.box).toBeUndefined()
        }
      } else {
        const result = await inspectProduct(product, settings)
        expect(result.state).toBe('completed')
        expect(result.findings.some(item => item.status === 'unchecked' && item.evidence.assetId === 'image')).toBe(true)
      }
    } finally { await model.close() }
  })
})
