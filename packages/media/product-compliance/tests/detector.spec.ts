import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment/types'
import { complianceImageTiles, complianceThinkingFields, inspectProduct, type ComplianceDetectorOptions, type ComplianceModelInput } from '../src/detector.ts'
import type { ComplianceMaterialIO } from '../src/materials.ts'
import { prepareLogoReference, type LogoMatchSettings } from '../src/logo-compare.ts'
import { COMPLIANCE_RECOGNITION_INSTRUCTION, COMPLIANCE_RULES, RULES_VERSION } from '../src/rules.ts'
import type { ComplianceAssetId, ComplianceLimits, ComplianceProduct, ComplianceProductId } from '../src/types.ts'

const limits: ComplianceLimits = {
  maxProducts: 10, maxFiles: 100, maxFileBytes: 1_000_000, maxTotalBytes: 5_000_000,
  maxArchiveBytes: 4_000_000, maxTextCharacters: 100_000, maxImagePixels: 1_000_000,
  tileWidth: 20, tileHeight: 20, tileOverlap: 5,
}
const signal = (): AbortSignal => AbortSignal.timeout(10_000)

const requestBody = (fetchMock: ReturnType<typeof vi.fn>): { enable_thinking?: boolean; thinking?: unknown } =>
  JSON.parse((fetchMock.mock.calls[0]?.[1] as { body?: string } | undefined)?.body as string) as never

async function modelFixture(
  answers: readonly unknown[], onRequest?: (raw: string) => void,
): Promise<{ url: string; requests: string[]; close: () => Promise<void> }> {
  const requests: string[] = []
  const receive = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
    const raw = Buffer.concat(chunks).toString('utf8')
    const isClassifier = raw.includes('品牌介绍图片分类器')
    const next = answers[requests.length]
    const explicit = isClassifier && typeof next === 'object' && next !== null && ('classification' in next || next instanceof Response)
    const answer = isClassifier && !explicit ? { classification: 'content' } : next
    if (!isClassifier || explicit) requests.push(raw)
    onRequest?.(raw)
    if (answer === 'fixture-disconnect') { request.socket.destroy(); return }
    if (answer === 'fixture-wait') return
    if (answer === 'fixture-invalid-utf8') { response.end(Buffer.from([0xff, 0xfe])); return }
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

describe('excluded review checks', () => {
  it('discards a vulgarity allegation against ordinary design copy after contextual review', async () => {
    const product = { ...textProduct(), assets: [{ ...textProduct().assets[0]!,
      texts: [{ text: 'Thoughtful\ndesign', location: 'L1-L2' }] }] }
    const model = await modelFixture([
      { findings: [{ ...finding('vulgar-promotion', 'Thoughtful\ndesign'), summary: '疑为低俗风险' }] },
      { status: 'rejected', category: 'none', quote: '', reason: '' },
    ])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings).toEqual([])
      expect(model.requests).toHaveLength(2)
    } finally { await model.close() }
  })

  it.each([
    { status: 'uncertain', category: 'sexual-suggestion', quote: '脱光衣服，挑逗你的欲望', reason: '含性暗示' },
    { status: 'confirmed', category: 'none', quote: '脱光衣服，挑逗你的欲望', reason: '含性暗示' },
    { status: 'confirmed', category: 'sexual-suggestion', quote: '脱光衣服，挑逗你的欲望', reason: '' },
    { status: 'confirmed', category: 'sexual-suggestion', quote: '不存在的文字', reason: '含性暗示' },
  ])('does not publish an unconfirmed or ungrounded vulgarity review: $status/$category/$quote/$reason', async (review) => {
    const text = '脱光衣服，挑逗你的欲望'
    const product = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [{ text, location: 'L1' }] }] }
    const model = await modelFixture([{ findings: [finding('vulgar-promotion', text)] }, review])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings).toEqual([])
      expect(result.retryable).toBe(false)
    } finally { await model.close() }
  })

  it('keeps a failed vulgarity review unchecked and retryable', async () => {
    const model = await modelFixture([
      { findings: [finding('vulgar-promotion', 'MINISO')] }, 'fixture-disconnect',
    ])
    try {
      const result = await inspectProduct(textProduct(), options(model.url))
      expect(result.findings).toMatchObject([{ ruleId: 'vulgar-promotion', status: 'unchecked' }])
      expect(result.retryable).toBe(true)
    } finally { await model.close() }
  })

  it.each([
    ['timeout', 'fixture-wait'],
    ['network failure', 'fixture-disconnect'],
    ['503 answer', new Response('unavailable', { status: 503 })],
  ])('repeats a model call after a %s and records each attempt', async (_name, failure) => {
    const model = await modelFixture([failure, { findings: [] }])
    const inputs: string[] = []
    try {
      const base = options(model.url)
      const result = await inspectProduct(textProduct(), { ...base, model: { ...base.model, timeoutMs: 300, retries: 1 },
        beforeModel: async (input) => { inputs.push(input.id) } })
      expect(model.requests).toHaveLength(2)
      expect(new Set(inputs).size).toBe(2)
      expect(result.findings).toEqual([])
      expect(result.retryable).toBe(false)
    } finally { await model.close() }
  })

  it('stops after the configured retries and leaves a rejected request unrepeated', async () => {
    const model = await modelFixture(['fixture-wait', 'fixture-wait', new Response('bad request', { status: 400 })])
    try {
      const base = options(model.url)
      const exhausted = await inspectProduct(textProduct(), { ...base, model: { ...base.model, timeoutMs: 300, retries: 1 } })
      expect(model.requests).toHaveLength(2)
      expect(exhausted.retryable).toBe(true)
      const rejected = await inspectProduct(textProduct(), { ...base, model: { ...base.model, retries: 1 } })
      expect(model.requests).toHaveLength(3)
      expect(rejected.retryable).toBe(true)
    } finally { await model.close() }
  })

  it('reviews the original image when ordinary image copy is called vulgar', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'detail.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId,
      relativePath: 'images/detail.png', part: 'detail', kind: 'image', file, width: 10, height: 10 }] }
    const model = await modelFixture([
      { text: 'Thoughtful\ndesign', observations: [{ kind: 'text', scope: 'product', description: 'Thoughtful\ndesign' }] },
      { findings: [{ ...finding('vulgar-promotion', 'Thoughtful\ndesign'), assetId: 'image' }] },
      { status: 'rejected', category: 'none', quote: '', reason: '' },
    ])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...options(model.url, io), beforeModel: async (input) => { inputs.push(input) } })
      expect(result.findings).toEqual([])
      expect(inputs.at(-1)?.images).toHaveLength(1)
      expect(inputs.at(-1)?.images[0]?.box).toEqual({ x: 0, y: 0, width: 10, height: 10 })
      expect(inputs.at(-1)?.userText).toContain('Thoughtful')
    } finally { await model.close() }
  })

  it.each(['logo', 'brand', 'layout', 'text'])('does not turn a $0 reading of the shopping-bag Logo into Japanese', async (kind) => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'main.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId,
      relativePath: '主图/800/1440.jpg', part: 'main', kind: 'image', file, width: 10, height: 10 }] }
    const box = { x: 0, y: 0, width: 4, height: 4 }
    const model = await modelFixture([
      { text: '', observations: [
        { kind: 'logo', scope: 'product', description: '左上角红色购物袋Logo', box },
        { kind, scope: 'product', description: '左上角红色购物袋图形Logo，内有白色文字“MINI”及半角片假名“ソコ”', box },
        { kind: 'text', scope: 'product', description: 'やわらかい ｿﾌﾄ', box: { x: 5, y: 5, width: 4, height: 4 } },
      ] },
      { findings: [] },
      { status: 'confirmed', text: 'やわらかい ｿﾌﾄ' },
    ])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'japanese')).toMatchObject([
        { status: 'issue', evidence: { quote: 'やわらかい ｿﾌﾄ' } },
      ])
      expect(model.requests).toHaveLength(3)
    } finally { await model.close() }
  })

  it.each([
    { review: { status: 'rejected', text: '图片由AI生成' }, findings: [], retryable: false },
    { review: { status: 'confirmed', text: '图片由AI生成' }, findings: [], retryable: false },
    { review: { status: 'uncertain', text: '' }, findings: [], retryable: false },
    { review: { status: 'confirmed', text: '画像はAI生成' }, findings: [{ status: 'issue', evidence: { quote: '画像はAI生成' } }], retryable: false },
    { review: new Response('unavailable', { status: 503 }), findings: [{ status: 'unchecked' }], retryable: true },
  ])('reports image Japanese only after the original confirms kana: $review.status', async ({ review, findings, retryable }) => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'main.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId,
      relativePath: '主图/1440.jpg', part: 'main', kind: 'image', file, width: 10, height: 10 }] }
    const box = { x: 5, y: 7, width: 4, height: 2 }
    const model = await modelFixture([
      { text: '', observations: [{ kind: 'text', scope: 'product', description: '右下角半透明水印日文“画像はAI生成”', box }] },
      { findings: [] },
      review,
    ])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...options(model.url, io), beforeModel: async (input) => { inputs.push(input) } })
      expect(result.findings.filter(item => item.ruleId === 'japanese')).toMatchObject(findings)
      expect(result.retryable).toBe(retryable)
      expect(inputs.at(-1)?.system).toContain('不把中文转写成日文')
      expect(inputs.at(-1)?.images.map(image => image.box)).toEqual([
        { x: 0, y: 0, width: 10, height: 10 }, { x: 3, y: 6, width: 7, height: 4 },
      ])
    } finally { await model.close() }
  })

  it('does not add a review finding', async () => {
    const model = await modelFixture([{ findings: [] }])
    try {
      const product = await inspectProduct(textProduct(), options(model.url))
      expect(product.findings.find(item => item.ruleId === 'store-reviews')).toBeUndefined()
    } finally { await model.close() }
  })
})

describe('specific authorization and spelling evidence', () => {
  const box = { x: 0, y: 21, width: 9, height: 5 }
  const bookText = '左上角白色书脊上可见文字：OLK HOME'

  async function imageFixture(): Promise<{ product: ComplianceProduct; io: ComplianceMaterialIO }> {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 79, height: 133, channels: 3, background: 'white' } }).png().toBuffer(), 'detail.png')
    return { io, product: { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId,
      relativePath: 'detail/06.png', part: 'detail', kind: 'image', file, width: 79, height: 133 }] } }
  }

  it('does not turn the same cropped book lettering into authorization and typo tasks', async () => {
    const { product, io } = await imageFixture()
    const model = await modelFixture([
      { text: 'OLK HOME', observations: [{ kind: 'text', scope: 'product', description: bookText, box }] },
      { findings: [
        { ...finding('infringement', bookText, 'needs-evidence'), assetId: 'image' },
        { ...finding('typo', 'OLK HOME', 'suspected'), assetId: 'image' },
      ] },
    ])
    try {
      const result = await inspectProduct(product, { ...options(model.url, io), limits: { ...limits, tileWidth: 200, tileHeight: 200 } })
      expect(result.findings).toEqual([])
      expect(result.retryable).toBe(false)
      expect(model.requests).toHaveLength(2)
    } finally { await model.close() }
  })

  it('does not promote a text observation into a brand or guess missing letters as a correction', async () => {
    const { product, io } = await imageFixture()
    const model = await modelFixture([
      { text: 'OLK HOME', observations: [{ kind: 'text', scope: 'product', description: bookText, box }] },
      { findings: [
        { ...finding('infringement', bookText, 'needs-evidence'), assetId: 'image',
          authorization: { kind: 'brand', subject: 'OLK HOME', quote: bookText } },
        { ...finding('typo', 'OLK HOME', 'suspected'), assetId: 'image', typoCheck: { text: 'OLK HOME', correction: 'FOLK HOME' } },
      ] },
      { status: 'uncertain', text: 'OLK MONI', correction: '' },
    ])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...options(model.url, io), limits: { ...limits, tileWidth: 200, tileHeight: 200 },
        beforeModel: async (input) => { inputs.push(input) } })
      expect(result.findings).toEqual([])
      expect(result.retryable).toBe(false)
      expect(model.requests).toHaveLength(3)
      expect(inputs.at(-1)?.images).toHaveLength(2)
      expect(inputs.at(-1)?.system).toContain('裁切残字')
    } finally { await model.close() }
  })

  it.each([
    { quote: '', assetId: null, status: 'issue' as const, authorization: undefined },
    { quote: '', assetId: 'text', status: 'suspected' as const, authorization: { kind: 'brand', subject: 'NIKE', quote: 'NIKE' } },
    { quote: 'OLK HOME', assetId: 'text', authorization: { kind: 'brand', subject: 'OLK HOME', quote: 'OLK HOME' } },
    { quote: '演员张青佩戴围巾', assetId: 'text', authorization: { kind: 'endorsement', subject: '演员张青', quote: '演员张青佩戴围巾' } },
    { quote: '商品品牌：ACME', assetId: 'text', authorization: { kind: 'brand', subject: 'ACME', quote: '并不存在的商品品牌：ACME' } },
  ])('does not create authorization work from an absent or unsupported subject: $quote', async (candidate) => {
    const text = candidate.quote || '商品品牌：ACME'
    const product = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [{ text, location: 'L1' }] }] }
    const model = await modelFixture([{ findings: [{ ...finding('infringement', candidate.quote, candidate.status ?? 'needs-evidence'),
      assetId: candidate.assetId, authorization: candidate.authorization }] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings).toEqual([])
      expect(result.retryable).toBe(false)
    } finally { await model.close() }
  })

  it.each([
    { kind: 'brand', subject: 'ACME', quote: '商品品牌：ACME' },
    { kind: 'ip', subject: '星河兔', quote: 'MINISO × 星河兔 联名' },
    { kind: 'endorsement', subject: '演员张青', quote: '演员张青代言' },
  ])('keeps a neutral authorization task for an explicitly identified text $kind', async (authorization) => {
    const product = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [{ text: authorization.quote, location: 'L1' }] }] }
    const model = await modelFixture([{ findings: [{ ...finding('infringement', authorization.quote), authorization }] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings).toMatchObject([{ ruleId: 'infringement', status: 'needs-evidence',
        summary: `请确认是否有“${authorization.subject}”的授权`, suggestion: '查看该品牌、IP 或代言对象的授权资料', evidence: { quote: authorization.quote } }])
      expect(result.findings[0]?.summary).not.toContain('缺')
      expect(result.findings[0]?.suggestion).not.toContain('撤下')
    } finally { await model.close() }
  })

  it.each([
    { kind: 'brand', observationKind: 'brand', subject: 'ACME', quote: 'ACME品牌Logo', accepted: true },
    { kind: 'ip', observationKind: 'logo', subject: '星河兔', quote: 'MINISO × 星河兔 联名Logo', accepted: true },
    { kind: 'endorsement', observationKind: 'text', subject: '演员张青', quote: '演员张青代言', accepted: true },
    { kind: 'endorsement', observationKind: 'person', subject: '演员张青', quote: '演员张青佩戴围巾', accepted: false },
    { kind: 'brand', observationKind: 'text', subject: 'ACME', quote: 'ACME', accepted: false },
  ])('requires the corresponding located observation for an image $kind: $observationKind', async (testCase) => {
    const { product, io } = await imageFixture()
    const { kind, subject, quote, observationKind, accepted } = testCase
    const model = await modelFixture([
      { text: quote, observations: [{ kind: observationKind, scope: 'product', description: quote, box }],
        personPhotos: observationKind === 'person' ? [{ scope: 'product', box: { x: 0, y: 0, width: 79, height: 133 },
          status: 'present', text: '图片由AI生成' }] : [] },
      { findings: [{ ...finding('infringement', quote), assetId: 'image', authorization: { kind, subject, quote } },
        ...(accepted && kind !== 'endorsement' ? [{ ...finding('other-brand', quote), assetId: 'image' }] : [])] },
    ])
    try {
      const result = await inspectProduct(product, { ...options(model.url, io), limits: { ...limits, tileWidth: 200, tileHeight: 200 } })
      expect(result.findings.some(item => item.ruleId === 'infringement')).toBe(accepted)
      expect(result.findings.some(item => item.ruleId === 'other-brand')).toBe(accepted && kind !== 'endorsement')
      if (accepted) expect(result.findings.find(item => item.ruleId === 'infringement')?.evidence.box).toEqual(box)
    } finally { await model.close() }
  })

  it.each(['uncertain', 'rejected', 'confirmed', 'provider-failure', 'image-read-failure'])('separates a %s spelling judgment from technical failure', async (status) => {
    const { product, io } = await imageFixture()
    const text = '紧蜜车缝线'
    const correction = '紧密车缝线'
    const model = await modelFixture([
      { text, observations: [{ kind: 'text', scope: 'product', description: text, box }] },
      { findings: [{ ...finding('typo', text, 'suspected'), assetId: 'image', typoCheck: { text, correction } }] },
      status === 'provider-failure' ? new Response('unavailable', { status: 503 }) : { status, text, correction },
    ])
    try {
      let assessed = false
      const result = await inspectProduct(product, { ...options(model.url, { ...io, readFile: async (file, signal) => {
        if (status === 'image-read-failure' && assessed) throw new Error('original unreadable')
        return io.readFile(file, signal)
      } }), limits: { ...limits, tileWidth: 200, tileHeight: 200 },
      beforeModel: async (input) => { if (input.phase === 'assess') assessed = true } })
      const technicalFailure = status === 'provider-failure' || status === 'image-read-failure'
      expect(result.retryable).toBe(technicalFailure)
      if (technicalFailure) expect(result.findings).toMatchObject([{ ruleId: 'typo', status: 'unchecked', summary: '这次未能完成错别字核对' }])
      else if (status === 'confirmed') expect(result.findings).toMatchObject([{ ruleId: 'typo', status: 'suspected', evidence: { quote: text } }])
      else expect(result.findings).toEqual([])
    } finally { await model.close() }
  })
})

describe('brand introduction images', () => {
  async function imageProduct(height = 10): Promise<{ product: ComplianceProduct; io: ComplianceMaterialIO }> {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height, channels: 3, background: 'white' } }).png().toBuffer(), 'detail.png')
    return { io, product: { ...textProduct(), assets: [...textProduct().assets,
      { id: 'intro' as ComplianceAssetId, relativePath: 'detail/1.png', part: 'detail', kind: 'image', file, width: 10, height }] } }
  }

  it('skips a pure brand introduction without including its slogans in assessment', async () => {
    const { product, io } = await imageProduct()
    const model = await modelFixture([{ classification: 'brand-intro' }, { findings: [] }])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...options(model.url, io), beforeModel: async (input) => { inputs.push(input) } })
      expect(result.recognition?.find(value => value.assetId === 'intro')?.observations).toContainEqual({
        kind: 'layout', scope: 'shop', description: '品牌介绍图已跳过检测',
      })
      expect(inputs.some(input => input.system.includes('商品素材识别器'))).toBe(false)
      expect(inputs.find(input => input.phase === 'assess')?.userText).not.toContain('detail/1.png')
      expect(inputs[0]?.system).toContain('全球10亿')
      expect(inputs[0]?.system).toContain('8400')
      expect(result.findings.filter(item => item.evidence.assetId === 'intro')).toEqual([])
    } finally { await model.close() }
  })

  it.each(['upload', 'taobao', 'pinduoduo'])('skips a detail brand introduction for %s', async (source) => {
    const { product, io } = await imageProduct()
    let sourceUrl: string | undefined
    if (source === 'upload') sourceUrl = undefined
    else if (source === 'taobao') sourceUrl = 'https://item.taobao.com/item.htm?id=1'
    else sourceUrl = 'https://mms.pinduoduo.com/goods/goods_detail?goods_id=1'
    const model = await modelFixture([{ classification: 'brand-intro' }, { findings: [] }])
    try {
      const result = await inspectProduct({ ...product, ...(sourceUrl === undefined ? {} : { sourceUrl }) }, options(model.url, io))
      expect(result.recognition?.[0]?.observations).toContainEqual({ kind: 'layout', scope: 'shop', description: '品牌介绍图已跳过检测' })
    } finally { await model.close() }
  })

  it('does not mark an upload containing only a skipped image as checked', async () => {
    const { product, io } = await imageProduct()
    const model = await modelFixture([{ classification: 'brand-intro' }])
    try {
      const result = await inspectProduct({ ...product, assets: product.assets.filter(asset => asset.kind === 'image') }, options(model.url, io))
      expect(result.findings.some(item => item.status === 'unchecked' && item.summary.includes('未取得可检查的商品素材'))).toBe(true)
      expect(result.recognition?.[0]?.observations[0]?.description).toBe('品牌介绍图已跳过检测')
    } finally { await model.close() }
  })

  it('inspects product content without requesting review when classification fails', async () => {
    const { product, io } = await imageProduct()
    const model = await modelFixture([new Response('failed', { status: 503 }),
      { text: '商品', observations: [{ kind: 'text', scope: 'product', description: '商品' }] }, { findings: [] }])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings).toEqual([])
      expect(result.retryable).toBe(false)
      expect(result.recognition?.[0]?.observations.some(item => item.description === '品牌介绍图已跳过检测')).toBe(false)
    } finally { await model.close() }
  })

  it('retains an unfinished image check when recognition fails after uncertain classification', async () => {
    const { product, io } = await imageProduct()
    const model = await modelFixture([{ classification: 'uncertain' }, new Response('failed', { status: 503 }), { findings: [] }])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings).toMatchObject([
        { ruleId: 'source-coverage', status: 'unchecked', summary: '这张图片还没有识别出来', evidence: { assetId: 'intro' } },
      ])
      expect(result.findings).toHaveLength(1)
      expect(result.retryable).toBe(true)
    } finally { await model.close() }
  })

  it('keeps a mixed image when any tile contains a product', async () => {
    const { product, io } = await imageProduct(30)
    const model = await modelFixture([{ classification: 'brand-intro' }, { classification: 'brand-intro' }, { classification: 'content' },
      { text: '全棉', observations: [{ kind: 'text', scope: 'product', description: '全棉' }] },
      { text: '全棉', observations: [{ kind: 'text', scope: 'product', description: '全棉' }] }, { findings: [] }])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...options(model.url, io), beforeModel: async (input) => { inputs.push(input) } })
      expect(result.recognition?.[0]?.observations.some(item => item.description === '品牌介绍图已跳过检测')).toBe(false)
      expect(inputs.find(input => input.phase === 'assess')?.userText).toContain('detail/1.png')
    } finally { await model.close() }
  })

  it('inspects product content without requesting review when classification is uncertain', async () => {
    const { product, io } = await imageProduct()
    const model = await modelFixture([{ classification: 'uncertain' },
      { text: '商品', observations: [{ kind: 'text', scope: 'product', description: '商品' }] }, { findings: [] }])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings).toEqual([])
      expect(result.retryable).toBe(false)
      expect(result.recognition?.[0]?.observations.some(item => item.description === '品牌介绍图已跳过检测')).toBe(false)
    } finally { await model.close() }
  })
})

describe('compliance detector', () => {
  it('checks the left-corner logo on an independent Pinduoduo main image despite an incorrect model scope', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'main.png')
    const product: ComplianceProduct = { ...textProduct(), sourceUrl: 'https://mms.pinduoduo.com/goods/goods_detail?goods_id=12345', assets: [
      { id: 'image' as ComplianceAssetId, relativePath: 'main/1.png', part: 'main', kind: 'image', file,
        sourceUrl: 'https://img.pddpic.com/main.png', width: 10, height: 10 },
    ] }
    const logo = '左上角红色购物袋Logo，内有白色MINISO'
    const unrelated = '一名模特佩戴帽子'
    const model = await modelFixture([{ text: '', observations: [
      { kind: 'logo', scope: 'platform', description: logo, box: { x: 0, y: 0, width: 2, height: 2 } },
      { kind: 'other', scope: 'product', description: unrelated },
    ] }, { findings: [{ ...finding('logo-presence-position', unrelated), assetId: 'image', summary: '主图1未见左上角Logo' }] }])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...options(model.url, io), beforeModel: async (input) => { inputs.push(input) } })
      expect(inputs.find(input => input.phase === 'assess')?.userText).toContain(logo)
      expect(result.findings.some(item => item.ruleId === 'logo-presence-position')).toBe(false)
    } finally { await model.close() }
  })

  it('does not treat the smile inside the shopping-bag logo as a separate smile on duplicated assets', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'same.png')
    const product: ComplianceProduct = { ...textProduct(), sourceUrl: 'https://mms.pinduoduo.com/goods/goods_detail?goods_id=12345', assets: [
      { id: 'main' as ComplianceAssetId, relativePath: 'main/1.png', part: 'main', kind: 'image', file,
        sourceUrl: 'https://img.pddpic.com/main.png', width: 10, height: 10 },
      { id: 'sku' as ComplianceAssetId, relativePath: 'sku/1.png', part: 'sku', kind: 'image', file,
        sourceUrl: 'https://img.pddpic.com/sku.png', width: 10, height: 10 },
    ] }
    const logo = '左上角红色购物袋Logo，内有白色MINISO文字及弧线笑脸图案'
    const model = await modelFixture([{ text: '', observations: [{ kind: 'brand', scope: 'product', description: logo,
      box: { x: 0, y: 0, width: 2, height: 2 } }] }, { findings: ['main', 'sku'].map(assetId => ({
      ...finding('logo-consistency', logo, 'suspected'), assetId, summary: 'Logo含笑脸图案，疑似不符规范',
    })) }])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'logo-consistency')).toEqual([])
    } finally { await model.close() }
  })

  it.each([
    { rule: 'logo-presence-position', quote: '右上角红色购物袋Logo，内有MINISO', summary: '主图Logo不在左上角' },
    { rule: 'logo-consistency', quote: '购物袋旁额外的独立笑脸与MINISO字样连用', summary: '独立笑脸与MINISO连用' },
  ])('retains a supported logo finding: $summary', async ({ rule, quote, summary }) => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'main.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [
      { id: 'image' as ComplianceAssetId, relativePath: 'main/1.png', part: 'main', kind: 'image', file, width: 10, height: 10 },
    ] }
    const model = await modelFixture([{ text: '', observations: [{ kind: 'logo', scope: 'product', description: quote,
      box: { x: 7, y: 0, width: 2, height: 2 } }] }, { findings: [{ ...finding(rule, quote), assetId: 'image', summary,
      ...(rule === 'logo-consistency' ? { logoCheck: { kind: 'extra-symbol', box: { x: 7, y: 0, width: 2, height: 2 } } } : {}),
    }] }])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings.some(item => item.ruleId === rule && item.evidence.quote === quote)).toBe(true)
    } finally { await model.close() }
  })

  it('reports the same supported logo issue once and retains every image location', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'same.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [
      { id: 'main' as ComplianceAssetId, relativePath: 'main/1.png', part: 'main', kind: 'image', file, width: 10, height: 10 },
      { id: 'sku' as ComplianceAssetId, relativePath: 'sku/1.png', part: 'sku', kind: 'image', file, width: 10, height: 10 },
    ] }
    const quote = '购物袋旁额外的独立笑脸与MINISO字样连用'
    const model = await modelFixture([{ text: '', observations: [{ kind: 'logo', scope: 'product', description: quote, box: { x: 7, y: 0, width: 2, height: 2 } }] },
      { findings: ['main', 'sku'].map(assetId => ({ ...finding('logo-consistency', quote), assetId, summary: '独立笑脸与MINISO连用',
        logoCheck: { kind: 'extra-symbol', box: { x: 7, y: 0, width: 2, height: 2 } },
      })) }])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      const findings = result.findings.filter(item => item.ruleId === 'logo-consistency')
      expect(findings).toHaveLength(1)
      expect(findings[0]?.evidence.related).toContainEqual({ assetId: 'sku', quote, location: 'sku/1.png' })
    } finally { await model.close() }
  })

  it.each(['main', 'sku', 'detail'] as const)('uses the confirmed %s image scope despite model ownership guesses', async (part) => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'product.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [
      { id: 'image' as ComplianceAssetId, relativePath: `${part}/1.png`, kind: 'image', part, file, width: 10, height: 10 },
    ] }
    const model = await modelFixture([{ text: 'ソフト', observations: [
      { kind: 'logo', scope: 'shop', description: 'MINISO' },
      { kind: 'layout', scope: 'uncertain', description: '围巾商品展示' },
      { kind: 'text', scope: 'platform', description: 'ソフト' },
    ] }, { findings: [] }, { status: 'confirmed', text: 'ソフト' }])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.recognition?.[0]?.observations.every(item => item.scope === 'product')).toBe(true)
      expect(result.findings.some(item => item.ruleId === 'source-coverage')).toBe(false)
      expect(result.findings.filter(item => item.ruleId === 'japanese')).toMatchObject([{ status: 'issue', evidence: { quote: 'ソフト' } }])
      expect(result.retryable).toBe(false)
    } finally { await model.close() }
  })

  it('admits product observations while excluding shop and platform regions and retaining uncertain coverage', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'screen.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'screen.png', kind: 'image', part: 'unclassified', file, width: 10, height: 10 }] }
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
      expect(result.findings.filter(item => item.ruleId === 'other-brand')).toMatchObject([
        { status: 'unchecked', evidence: { quote: '', location: 'screen.png' } },
      ])
      // The unclear fragment is kept for the report details, but the image's read content stands.
      expect(result.findings.some(item => item.status === 'unchecked' && item.summary.includes('无法确认是商品内容'))).toBe(false)
      expect(result.recognition?.[0]?.observations.some(item => item.scope === 'uncertain' && item.description === '归属不明')).toBe(true)
    } finally { await model.close() }
  })

  it('checks the contents of a Pinduoduo preview image even when the model calls a sign platform content', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'detail.png')
    const text = '街景招牌可见SAMSUNG'
    const product: ComplianceProduct = { ...textProduct(), sourceUrl: 'https://mms.pinduoduo.com/goods/goods_detail?goods_id=12345', assets: [
      { id: 'image' as ComplianceAssetId, relativePath: 'detail/1.png', part: 'detail', kind: 'image', file,
        sourceUrl: 'https://img.pddpic.com/detail.png', width: 10, height: 10 },
    ] }
    const model = await modelFixture([{ text, observations: [{ kind: 'layout', scope: 'uncertain', description: text }] },
      { findings: [{ ...finding('other-brand', text), assetId: 'image' }] }])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...options(model.url, io), beforeModel: async (input) => { inputs.push(input) } })
      expect(result.findings.filter(item => item.ruleId === 'other-brand')).toMatchObject([{ status: 'issue', evidence: { quote: text } }])
      expect(result.recognition?.[0]?.observations).toContainEqual({ kind: 'layout', scope: 'product', description: text })
      expect(inputs.find(input => input.system.includes('商品素材识别器'))?.userText).toContain('图内街景招牌等均属于商品图片内容')
    } finally { await model.close() }
  })

  it.each([
    { box: { x: 0, y: 0, width: 10, height: 10 } },
    { box: { x: 0, y: 5, width: 10, height: 5 } },
  ])('reviews small streetscape signs without treating guesses as confirmed brands', async ({ box }) => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'detail.png')
    const product: ComplianceProduct = { ...textProduct(), sourceUrl: 'https://mms.pinduoduo.com/goods/goods_detail?goods_id=12345', assets: [
      { id: 'image' as ComplianceAssetId, relativePath: 'detail/1.png', part: 'detail', kind: 'image', file,
        sourceUrl: 'https://img.pddpic.com/detail.png', width: 10, height: 10 },
    ] }
    const model = await modelFixture([
      { text: '', observations: [{ kind: 'layout', scope: 'product', description: '底部街景有广告牌', box }] },
      { brands: [{ name: 'MINISO' }, { name: 'MINI SO' }, { name: 'MINI-SO' }, { name: 'SAMSUNG' }, { name: 'SIX' }], uncertain: false }, { findings: [] },
    ])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'other-brand')).toMatchObject([
        { status: 'suspected', evidence: { quote: 'SAMSUNG、SIX', box: { x: 0, y: 5, width: 10, height: 5 } } },
      ])
    } finally { await model.close() }
  })

  it('reviews the whole image when the scene is recorded as a logo', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'detail.png')
    const product: ComplianceProduct = { ...textProduct(), sourceUrl: 'https://mms.pinduoduo.com/goods/goods_detail?goods_id=12345', assets: [
      { id: 'image' as ComplianceAssetId, relativePath: 'detail/1.png', part: 'detail', kind: 'image', file,
        sourceUrl: 'https://img.pddpic.com/detail.png', width: 10, height: 10 },
    ] }
    const model = await modelFixture([
      { text: '', observations: [{ kind: 'logo', scope: 'product', description: '街景左侧MINISO门店', box: { x: 2, y: 5, width: 3, height: 5 } }] },
      { brands: [{ name: 'MINI SO' }, { name: 'SAMSUNG' }], uncertain: false }, { findings: [] },
    ])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...options(model.url, io), beforeModel: async (input) => { inputs.push(input) } })
      expect(result.findings.filter(item => item.ruleId === 'other-brand')).toMatchObject([
        { status: 'suspected', evidence: { quote: 'SAMSUNG', box: { x: 0, y: 0, width: 10, height: 10 } } },
      ])
      expect(inputs.find(input => input.system.includes('逐个识别清楚可读的品牌名称'))?.images[0]?.box)
        .toEqual({ x: 0, y: 0, width: 10, height: 10 })
      expect(result.findings.some(item => item.ruleId === 'source-coverage' && item.summary.includes('街景招牌文字无法确认'))).toBe(false)
    } finally { await model.close() }
  })

  it.each([
    { kind: 'layout', brands: [] },
    { kind: 'layout', brands: [{ name: 'MINI SO' }] },
    { kind: 'text', brands: [] },
    { kind: 'logo', brands: [{ name: 'MINISO' }] },
  ])('accepts a clear streetscape with no other brand from $kind observations and $brands', async ({ kind, brands }) => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'detail.png')
    const product: ComplianceProduct = { ...textProduct(), sourceUrl: 'https://mms.pinduoduo.com/goods/goods_detail?goods_id=12345', assets: [
      { id: 'image' as ComplianceAssetId, relativePath: 'detail/1.png', part: 'detail', kind: 'image', file,
        sourceUrl: 'https://img.pddpic.com/detail.png', width: 10, height: 10 },
    ] }
    const model = await modelFixture([
      { text: '', observations: [{ kind, scope: 'product', description: '街景中的MINISO门店', box: { x: 2, y: 5, width: 3, height: 5 } }] },
      { brands, uncertain: false }, { findings: [] },
    ])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings).toEqual([])
      expect(result.recognition?.[0]?.observations.some(item => item.description.includes('街景招牌文字无法确认'))).toBe(false)
    } finally { await model.close() }
  })

  it('groups overlapping streetscape brand findings for the same image', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'detail.png')
    const product: ComplianceProduct = { ...textProduct(), sourceUrl: 'https://mms.pinduoduo.com/goods/goods_detail?goods_id=12345', assets: [
      { id: 'image' as ComplianceAssetId, relativePath: 'detail/1.png', part: 'detail', kind: 'image', file,
        sourceUrl: 'https://img.pddpic.com/detail.png', width: 10, height: 10 },
    ] }
    const model = await modelFixture([
      { text: '街景招牌SAMSUNG和SIX', observations: [
        { kind: 'layout', scope: 'product', description: '底部街景有广告牌', box: { x: 0, y: 0, width: 10, height: 10 } },
        { kind: 'text', scope: 'product', description: '街景招牌SAMSUNG和SIX' },
      ] },
      { brands: [{ name: 'SAMSUNG' }], uncertain: false },
      { findings: [{ ...finding('other-brand', '街景招牌SAMSUNG和SIX'), assetId: 'image' }] },
    ])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      const brands = result.findings.filter(item => item.ruleId === 'other-brand')
      expect(brands).toHaveLength(1)
      expect(brands[0]).toMatchObject({ status: 'suspected', evidence: { quote: 'SAMSUNG；另一次识别：街景招牌SAMSUNG和SIX' } })
    } finally { await model.close() }
  })

  it('marks an unreadable streetscape for human brand review', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'detail.png')
    const product: ComplianceProduct = { ...textProduct(), sourceUrl: 'https://mms.pinduoduo.com/goods/goods_detail?goods_id=12345', assets: [
      { id: 'image' as ComplianceAssetId, relativePath: 'detail/1.png', part: 'detail', kind: 'image', file,
        sourceUrl: 'https://img.pddpic.com/detail.png', width: 10, height: 10 },
    ] }
    const model = await modelFixture([
      { text: '', observations: [{ kind: 'layout', scope: 'product', description: '底部街景有广告牌', box: { x: 0, y: 0, width: 10, height: 10 } }] },
      { brands: [], uncertain: true }, { findings: [] },
    ])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings.some(item => item.ruleId === 'source-coverage' && item.summary.includes('街景招牌文字无法确认'))).toBe(true)
    } finally { await model.close() }
  })

  it('does not reuse mixed screenshot recognition for an independently classified product image', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'same.png')
    const asset = { id: 'image' as ComplianceAssetId, relativePath: 'detail/1.png', part: 'detail' as const, kind: 'image' as const, file,
      sourceUrl: 'https://img.pddpic.com/detail.png', width: 10, height: 10 }
    const response = { text: 'SAMSUNG', observations: [{ kind: 'brand', scope: 'uncertain', description: 'SAMSUNG' }] }
    const model = await modelFixture([response, { findings: [] }, response, { findings: [] }])
    try {
      const settings = options(model.url, io)
      await inspectProduct({ ...textProduct(), assets: [{ ...asset, part: 'unclassified' }] }, settings)
      await inspectProduct({ ...textProduct(), sourceUrl: 'https://mms.pinduoduo.com/goods/goods_detail?goods_id=12345', assets: [asset] }, settings)
      expect(model.requests.filter(request => request.includes('商品素材识别器'))).toHaveLength(2)
      expect(settings.cache.size).toBe(2)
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
  ])('ignores a retired parameter-conflict model result for $left and $right', async (sample) => {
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
      expect(result.findings.some(item => item.status === 'unchecked' && item.summary.includes('这次未能完成'))).toBe(false)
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
        { text: '脱光衣服，挑逗你的欲望；演员张青代言', location: 'L1' },
      ] }] }
    const model = await modelFixture([{ findings: [finding(vulgar.id, '脱光衣服，挑逗你的欲望'), { ...finding('infringement', '演员张青代言'), authorization: { kind: 'endorsement', subject: '演员张青', quote: '演员张青代言' } }] },
      { status: 'confirmed', category: 'sexual-suggestion', quote: '脱光衣服，挑逗你的欲望', reason: '引用内容包含明确性暗示' },
    ])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.state).toBe('completed')
      expect(result.findings.find(item => item.ruleId === vulgar.id)).toMatchObject({
        status: 'issue', evidence: { quote: '脱光衣服，挑逗你的欲望', location: 'A/标题.txt · L1' },
      })
      expect(result.findings.find(item => item.ruleId === 'infringement')).toMatchObject({
        status: 'needs-evidence', evidence: { quote: '演员张青代言', location: 'A/标题.txt · L1' },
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

  it('sends and records the configured sampling temperature only when one is set', async () => {
    const model = await modelFixture([{ findings: [] }, { findings: [] }])
    try {
      const inputs: ComplianceModelInput[] = []
      const settings = options(model.url)
      const record = async (input: ComplianceModelInput): Promise<void> => { inputs.push(input) }
      await inspectProduct(textProduct(), { ...settings, model: { ...settings.model, temperature: 0 }, beforeModel: record })
      await inspectProduct(textProduct(), { ...settings, beforeModel: record })
      const [configured, unset] = model.requests.map(raw => JSON.parse(raw) as { temperature?: number })
      expect(inputs[0]?.model.temperature).toBe(0)
      expect(configured?.temperature).toBe(0)
      expect(inputs[1]?.model).not.toHaveProperty('temperature')
      expect(unset).not.toHaveProperty('temperature')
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
      expect(prompt?.system).not.toContain('"id":"functional-claim"')
      expect(prompt?.system).not.toContain('"id":"parameter-conflict"')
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
      expect(failed.findings.some(item => item.summary.includes('这张图片还没有识别出来'))).toBe(true)
      const continued = await inspectProduct(failed, sharedOptions)
      expect(continued.state).toBe('completed')
      expect(continued.findings.some(item => item.summary.includes('这张图片还没有识别出来'))).toBe(false)
      expect(model.requests).toHaveLength(4)
    } finally { await model.close() }
  })

  it('reports malformed recognition output without blaming image quality or model configuration', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 1, height: 1, channels: 3, background: 'white' } }).png().toBuffer(), 'image.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [...textProduct().assets,
      { id: 'image' as ComplianceAssetId, relativePath: 'image.png', part: 'sku', kind: 'image', file, width: 1, height: 1 }] }
    const raw = JSON.stringify({ choices: [{ message: { content: '{"observations":[}' }, finish_reason: 'stop' }] })
    const model = await modelFixture([new Response(raw), { findings: [] }])
    try {
      const outputs: string[] = []
      const result = await inspectProduct(product, { ...options(model.url, io),
        afterModel: async (output) => { outputs.push(output.raw) } })
      expect(result.state).toBe('completed')
      expect(result.retryable).toBe(true)
      expect(result.findings).toContainEqual(expect.objectContaining({
        ruleId: 'source-coverage', status: 'unchecked', summary: '这张图片的识别结果无法读取',
        suggestion: '请重试', evidence: { assetId: 'image', quote: '', location: 'image.png' },
      }))
      expect(outputs[0]).toBe(raw)
    } finally { await model.close() }
  })

  it('does not report a fabric-page style heading as another brand', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), '详情_04.jpg')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId,
      relativePath: 'images/详情_04.jpg', part: 'detail', kind: 'image', file, width: 10, height: 10 }] }
    const model = await modelFixture([
      { text: '韩系氛围感 「软糯感」面料 TWEED', observations: [
        { kind: 'text', scope: 'product', description: '「软糯感」面料 TWEED' },
        { kind: 'brand', scope: 'product', description: 'CHEQUER', box: { x: 1, y: 2, width: 3, height: 1 } },
      ] },
      { findings: [{ ...finding('other-brand', 'CHEQUER'), assetId: 'image', summary: '详情页出现非名创品牌文字“CHEQUER”。' }] },
    ])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'other-brand')).toEqual([])
    } finally { await model.close() }
  })

  it('exempts the owned brand, retains another brand and ignores the removed false-claim rule', async () => {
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
      expect(result.findings.some(item => ['false-claim', 'price-floor', 'approval-status', 'parameter-accuracy'].includes(item.ruleId))).toBe(false)
      expect(result.findings.some(item => item.ruleId === 'source-coverage')).toBe(false)
      expect(result.findings.find(item => item.ruleId === 'other-brand')?.evidence.location).toBe('A/标题.txt · L1')
      expect(inputs).toHaveLength(1)
      expect(outputs).toHaveLength(1)
      expect(JSON.stringify(inputs)).not.toContain('SECRET-KEY-SENTINEL')
    } finally { await model.close() }
  })

  it('silently ignores retired model rules while retaining current and unknown-rule safeguards', async () => {
    const retired = ['price-floor', 'approval-status', 'functional-claim', 'page-code', 'false-claim', 'parameter-accuracy', 'parameter-conflict']
    const model = await modelFixture([{ findings: [
      ...retired.map(rule => finding(rule, 'NIKE')),
      finding('other-brand', 'NIKE'),
      finding('unknown-rule', 'NIKE'),
    ] }])
    try {
      const result = await inspectProduct(textProduct(), options(model.url))
      expect(result.findings.filter(item => retired.includes(item.ruleId))).toEqual([])
      expect(result.findings.find(item => item.ruleId === 'other-brand')).toMatchObject({ status: 'issue' })
      const discarded = result.findings.filter(item => item.ruleId === 'source-coverage')
      expect(discarded).toHaveLength(1)
      expect(discarded[0]).toMatchObject({ status: 'unchecked' })
      expect(discarded[0]?.summary).toContain('这次未能完成')
      expect(result.retryable).toBe(true)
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

  it.each(['「软糯感」面料 TWEED', '柔软又亲肤', '保暖 舒适 蓬松', 'COMFORTABLE WARM SOFT', '售后无忧', '挺括硬顶', '舒适软顶', '大头专属版型', '大头围加大加深', '可调节头围'])('does not request proof for ordinary descriptions: %s', async (text) => {
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [{ text, location: 'L1' }] }] }
    const model = await modelFixture([{ findings: ['functional-claim', 'false-claim', 'exaggerated-claim', 'parameter-accuracy', 'japanese'].map(rule => finding(rule, text)) }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings).toEqual([])
    } finally { await model.close() }
  })

  it.each(['issue', 'suspected', 'needs-evidence'] as const)('drops ordinary promotion without a proof request for %s', async (status) => {
    const quotes = [
      '不易起球，不易掉毛\n大自然生机配色\n不挑人，简单易搭配\n适配多种风格\n柔软顺滑，温暖整个冬季',
      '不挑人，简单易搭配', '适配多种风格', '不易起球，不易掉毛',
      '最大尺码为L，最小尺寸为20cm，最新批次', '成分100%棉，百分之百棉', '集团全球门店8400+家',
    ]
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!,
      texts: [{ text: quotes.join('\n'), location: 'L1' }] }] }
    const model = await modelFixture([{ findings: quotes.map(quote => ({ ...finding('exaggerated-claim', quote, status),
      summary: '含绝对保证性宣传', suggestion: '补充检测报告' })) }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings).toEqual([])
      expect(result.retryable).toBe(false)
    } finally { await model.close() }
  })

  it.each(['issue', 'suspected', 'needs-evidence'] as const)('requires changing cited extreme promotion for %s', async (status) => {
    const quotes = ['国家级品质，行业第一', '最佳面料，全网最低', '百分百有效，保证成功', '永不起球，绝不掉毛']
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!,
      texts: [{ text: quotes.join('\n'), location: 'L1' }] }] }
    const model = await modelFixture([{ findings: quotes.map(quote => finding('exaggerated-claim', quote, status)) }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings).toHaveLength(quotes.length)
      expect(result.findings.map(item => ({ status: item.status, quote: item.evidence.quote,
        summary: item.summary, suggestion: item.suggestion })))
        .toEqual(quotes.map(quote => ({ status: 'issue', quote,
          summary: `“${quote}”含有夸张或绝对化用语`, suggestion: '删除夸张或绝对化用语，按商品实际情况描述' })))
      expect(result.retryable).toBe(false)
    } finally { await model.close() }
  })

  it.each(['issue', 'suspected', 'needs-evidence'] as const)('requires changing cited extreme promotion in an image for %s', async (status) => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'detail.png')
    const text = '国家级品质，全网最低'
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId,
      relativePath: 'detail/1.png', part: 'detail', kind: 'image', file, width: 10, height: 10 }] }
    const model = await modelFixture([
      { text, observations: [{ kind: 'text', scope: 'product', description: text, box: { x: 0, y: 0, width: 10, height: 10 } }] },
      { findings: [{ ...finding('exaggerated-claim', text, status), assetId: 'image' }] },
    ])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings).toMatchObject([{ ruleId: 'exaggerated-claim', status: 'issue',
        summary: `“${text}”含有夸张或绝对化用语`, suggestion: '删除夸张或绝对化用语，按商品实际情况描述', evidence: { quote: text } }])
      expect(result.findings).toHaveLength(1)
      expect(result.retryable).toBe(false)
    } finally { await model.close() }
  })

  it('does not use the retired model-only parameter rule for an explicit parameter', async () => {
    const text = '材质100%棉'
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [{ text, location: 'L1' }] }] }
    const model = await modelFixture([{ findings: [finding('parameter-accuracy', text)] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.some(item => item.ruleId === 'parameter-accuracy' || item.ruleId === 'source-coverage')).toBe(false)
    } finally { await model.close() }
  })

  it('keeps ordinary size and breathability descriptions out of functional-claim results', async () => {
    const text = '左下角白色大字：大头围 加大加深；右上角：透气'
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [{ text, location: 'L1' }] }] }
    const model = await modelFixture([{ findings: [finding('functional-claim', text)] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.some(item => item.ruleId === 'functional-claim')).toBe(false)
    } finally { await model.close() }
  })

  it('does not request functional-claim verification for a sunscreen claim', async () => {
    const text = '名创优品全棉棒球帽遮阳防晒'
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [{ text, location: 'L1' }] }] }
    const model = await modelFixture([{ findings: [] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.some(item => item.ruleId === 'functional-claim')).toBe(false)
    } finally { await model.close() }
  })

  it('excludes the MINISO graphic from Japanese and infringement allegations', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'main.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'main/4.png', part: 'main', kind: 'image', file, width: 10, height: 10 }] }
    const description = '左上角红色购物袋形Logo，内有白色文字“MINI SOう”'
    const model = await modelFixture([
      { text: '', observations: [{ kind: 'logo', scope: 'product', description, box: { x: 1, y: 1, width: 8, height: 8 } }] },
      { findings: [{ ...finding('infringement', description, 'needs-evidence'), assetId: 'image' }] },
    ])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings.some(item => item.ruleId === 'japanese' || item.ruleId === 'infringement')).toBe(false)
    } finally { await model.close() }
  })

  it('does not treat a kana-like logo mark in a layout description as Japanese', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'logo.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'main.png', part: 'main', kind: 'image', file, width: 10, height: 10 }] }
    const model = await modelFixture([
      { text: '', observations: [{ kind: 'layout', scope: 'product', description: '购物袋Logo内文字“MINI SOう”', box: { x: 1, y: 1, width: 8, height: 8 } }] },
      { findings: [] },
    ])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings.some(item => item.ruleId === 'japanese')).toBe(false)
    } finally { await model.close() }
  })

  it('does not classify Chinese text as Japanese from corner quotation marks', async () => {
    const text = '「产品展示 Preferred Fabric」'
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [{ text, location: 'L1' }] }] }
    const model = await modelFixture([{ findings: [{ ...finding('japanese', text, 'suspected'), summary: '产品展示页眉使用日式直角引号' }] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.some(item => item.ruleId === 'japanese')).toBe(false)
    } finally { await model.close() }
  })

  it.each(['日系氛围围巾', '商品名称：日系氛围围巾', '日式设计', '日本进口', '日本製', '「冬季新品」'])('rejects a model-only Japanese allegation without kana: %s', async (text) => {
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [{ text, location: 'L1' }] }] }
    const model = await modelFixture([{ findings: [finding('japanese', text)] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.some(item => item.ruleId === 'japanese')).toBe(false)
    } finally { await model.close() }
  })

  it('does not treat an ordinary house-brand slogan as an extreme claim', async () => {
    const text = '好看好玩又好用 名创优品好好逛'
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [{ text, location: 'L1' }] }] }
    const model = await modelFixture([{ findings: [finding('exaggerated-claim', text, 'suspected')] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.some(item => item.ruleId === 'exaggerated-claim')).toBe(false)
    } finally { await model.close() }
  })

  it.each([
    { text: 'MINISO Global Flagship Store @ Times Square', expected: false },
    { text: 'MINISO × DISNEY 联名', expected: true },
  ])('distinguishes a house storefront from an IP authorization check: %s', async ({ text, expected }) => {
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [{ text, location: 'L1' }] }] }
    const model = await modelFixture([{ findings: [{ ...finding('infringement', text, 'needs-evidence'),
      authorization: { kind: 'ip', subject: 'DISNEY', quote: text } }] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.some(item => item.ruleId === 'infringement')).toBe(expected)
    } finally { await model.close() }
  })

  it('does not call a semantic mismatch a spelling error', async () => {
    const text = 'Delicate embroidery'
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [{ text, location: 'L1' }] }] }
    const model = await modelFixture([{ findings: [{ ...finding('typo', text, 'suspected'), summary: '装饰处英文标注疑似与破洞不符' }] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.some(item => item.ruleId === 'typo')).toBe(false)
    } finally { await model.close() }
  })

  it('keeps a cited spelling problem available for review', async () => {
    const text = 'Comfotable'
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [{ text, location: 'L1' }] }] }
    const model = await modelFixture([{ findings: [{ ...finding('typo', text, 'suspected'), typoCheck: { text, correction: 'Comfortable' }, summary: '英文拼写疑似有误' }] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.filter(item => item.ruleId === 'typo')).toMatchObject([{ status: 'suspected', evidence: { quote: text } }])
    } finally { await model.close() }
  })

  it.each([
    { status: 'rejected', text: '紧密车缝线', correction: '' },
    { status: 'uncertain', text: '', correction: '' },
  ])('does not present an unconfirmed image typo as fact', async (response) => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'detail.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'detail/4.png',
      part: 'detail', kind: 'image', file, width: 10, height: 10 }] }
    const box = { x: 1, y: 1, width: 8, height: 4 }
    const model = await modelFixture([
      { text: '紧蜜车缝线', observations: [{ kind: 'text', scope: 'product', description: '紧蜜车缝线', box }] },
      { findings: [{ ...finding('typo', '紧蜜车缝线'), typoCheck: { text: '紧蜜车缝线', correction: '紧密车缝线' }, assetId: 'image', summary: '紧蜜为错别字', box }] }, response,
    ])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...options(model.url, io), beforeModel: async (input) => { inputs.push(input) } })
      expect(result.findings.filter(item => item.ruleId === 'typo')).toEqual([])
      expect(result.findings.some(item => item.ruleId === 'source-coverage')).toBe(false)
      expect(result.retryable).toBe(false)
      const recheck = inputs.find(input => input.system.includes('核验一个具体错字'))
      expect(recheck?.userText).toContain('紧蜜车缝线')
      expect(recheck?.images).toHaveLength(2)
    } finally { await model.close() }
  })

  it('keeps an independently confirmed image typo as suspected', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'detail.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'detail/4.png',
      part: 'detail', kind: 'image', file, width: 10, height: 10 }] }
    const box = { x: 1, y: 1, width: 8, height: 4 }
    const model = await modelFixture([
      { text: '紧蜜车缝线', observations: [{ kind: 'text', scope: 'product', description: '紧蜜车缝线', box }] },
      { findings: [{ ...finding('typo', '紧蜜车缝线'), typoCheck: { text: '紧蜜车缝线', correction: '紧密车缝线' }, assetId: 'image', summary: '紧蜜为错别字', box }] },
      { status: 'confirmed', text: '紧蜜车缝线', correction: '紧密车缝线' },
    ])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'typo')).toMatchObject([{ status: 'suspected', evidence: { quote: '紧蜜车缝线' } }])
    } finally { await model.close() }
  })

  it('stops when the image text recheck cannot be recorded', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'detail.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'detail/4.png',
      part: 'detail', kind: 'image', file, width: 10, height: 10 }] }
    const box = { x: 1, y: 1, width: 8, height: 4 }
    const model = await modelFixture([
      { text: '紧蜜车缝线', observations: [{ kind: 'text', scope: 'product', description: '紧蜜车缝线', box }] },
      { findings: [{ ...finding('typo', '紧蜜车缝线'), typoCheck: { text: '紧蜜车缝线', correction: '紧密车缝线' }, assetId: 'image', summary: '紧蜜为错别字', box }] },
    ])
    try {
      let inputs = 0
      await expect(inspectProduct(product, { ...options(model.url, io), beforeModel: async () => {
        if (++inputs === 4) throw new Error('audit unavailable')
      } })).rejects.toThrow('模型输入未能持久保存')
      expect(model.requests).toHaveLength(2)
    } finally { await model.close() }
  })

  it('does not create a typo task without a located text box', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'detail.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'detail/4.png',
      part: 'detail', kind: 'image', file, width: 10, height: 10 }] }
    const model = await modelFixture([
      { text: '紧蜜车缝线', observations: [{ kind: 'text', scope: 'product', description: '紧蜜车缝线' }] },
      { findings: [{ ...finding('typo', '紧蜜车缝线'), typoCheck: { text: '紧蜜车缝线', correction: '紧密车缝线' }, assetId: 'image', summary: '紧蜜为错别字' }] },
    ])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'typo')).toEqual([])
      expect(result.findings.some(item => item.ruleId === 'source-coverage')).toBe(false)
      expect(result.retryable).toBe(false)
      expect(model.requests).toHaveLength(2)
    } finally { await model.close() }
  })

  it('does not report a parameter conflict between ordinary appearance descriptions', async () => {
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [
      { text: '挺括硬顶', location: 'L1' }, { text: '舒适软顶', location: 'L2' },
    ] }] }
    const model = await modelFixture([{ findings: [{ ...finding('parameter-conflict', '挺括硬顶'), comparison: {
      parameter: '帽顶',
      left: { assetId: 'text', quote: '挺括硬顶', variant: null, value: '硬顶' },
      right: { assetId: 'text', quote: '舒适软顶', variant: null, value: '软顶' },
    } }] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.some(item => item.ruleId === 'parameter-conflict' || item.ruleId === 'source-coverage')).toBe(false)
    } finally { await model.close() }
  })

  it('does not request review for a rule that does not apply to the known image part', async () => {
    const text = 'MINISO与笑脸连用'
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, part: 'detail', texts: [{ text, location: 'L1' }] }] }
    const model = await modelFixture([{ findings: [finding('logo-presence-position', '详见图片可见MINISO与笑脸连用')] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.some(item => item.ruleId === 'source-coverage' && item.status === 'needs-evidence')).toBe(false)
    } finally { await model.close() }
  })

  it.each(['issue', 'suspected', 'needs-evidence'] as const)('drops unsupported extreme quotations without an unfinished check for %s', async (status) => {
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!,
      texts: [{ text: '国家级品质', location: 'L1' }] }] }
    const model = await modelFixture([{ findings: [finding('exaggerated-claim', '宣称全网国家级品质', status)] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings).toEqual([])
      expect(result.retryable).toBe(false)
    } finally { await model.close() }
  })

  it.each(['issue', 'suspected', 'needs-evidence'] as const)('drops an empty extreme quotation without a retry task for %s', async (status) => {
    const model = await modelFixture([{ findings: [finding('exaggerated-claim', '', status)] }])
    try {
      const result = await inspectProduct(textProduct(), options(model.url))
      expect(result.findings).toEqual([])
      expect(result.retryable).toBe(false)
    } finally { await model.close() }
  })

  it.each([
    { text: '红色建筑立面白色文字：MINISO Global Flagship Store', subject: 'MINISO', retained: false },
    { text: 'Disney 联名 MINISO', subject: undefined, retained: false },
    { text: 'MINI / SOU・SOU', subject: 'SOU', retained: false },
    { text: 'Disney 联名 MINISO', subject: 'Disney', retained: true },
  ])('requires a named third-party IP other than the house mark for IP placement: $subject', async ({ text, subject, retained }) => {
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [{ text, location: 'L1' }] }] }
    const model = await modelFixture([{ findings: [{ ...finding('ip-brand-placement', text, 'needs-evidence'),
      ...(subject === undefined ? {} : { authorization: { kind: 'ip', subject, quote: text } }) }] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      const found = result.findings.filter(item => item.ruleId === 'ip-brand-placement')
      expect(found.length > 0).toBe(retained)
      if (retained) expect(found[0]?.summary).toBe('“Disney”是第三方IP商品时，主图和详情页不能出现名创信息')
    } finally { await model.close() }
  })

  it.each(['全球10亿+', '全球10亿+进店消费者的选择', '集团全球门店', '集团全球门店8400+家'])('does not classify a count by itself as an extreme claim: %s', async (text) => {
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [{ text, location: 'L1' }] }] }
    const model = await modelFixture([{ findings: [finding('exaggerated-claim', text)] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.some(item => item.ruleId === 'exaggerated-claim')).toBe(false)
    } finally { await model.close() }
  })

  it.each(['不防水', '不具备防晒功能'])('does not ask for proof of a negated function: %s', async (text) => {
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [{ text, location: 'L1' }] }] }
    const model = await modelFixture([{ findings: [] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.some(item => item.ruleId === 'functional-claim')).toBe(false)
    } finally { await model.close() }
  })

  it('does not add a functional-claim placeholder without a cited claim', async () => {
    const model = await modelFixture([{ findings: [{ ...finding('functional-claim', '', 'needs-evidence'), assetId: null }] }])
    try {
      const result = await inspectProduct(textProduct(), options(model.url))
      expect(result.findings.some(item => item.ruleId === 'functional-claim' || item.ruleId === 'source-coverage')).toBe(false)
    } finally { await model.close() }
  })

  it.each([
    { rule: 'exaggerated-claim', text: '国家级品质，行业第一', status: 'issue' },
    { rule: 'exaggerated-claim', text: '最佳面料，全网最低', status: 'issue' },
  ])('retains an actual claim in $text', async ({ rule, text, status }) => {
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [{ text, location: 'L1' }] }] }
    const model = await modelFixture([{ findings: [finding(rule, text)] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.find(item => item.ruleId === rule)).toMatchObject({ status, evidence: { quote: text } })
    } finally { await model.close() }
  })

  it('does not infer a language from Han characters without kana', async () => {
    const text = '日本製'
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [{ text, location: 'L1' }] }] }
    const model = await modelFixture([{ findings: [finding('japanese', text)] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.filter(item => item.ruleId === 'japanese')).toEqual([])
    } finally { await model.close() }
  })

  it.each(['やわらかい', 'ツイード', 'ｿﾌﾄ', '中文装饰 カシミヤ TWEED'])('detects Japanese even when assessment omits it: %s', async (text) => {
    const product: ComplianceProduct = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [{ text, location: 'L1' }] }] }
    const model = await modelFixture([{ findings: [] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.filter(item => item.ruleId === 'japanese')).toMatchObject([
        { status: 'issue', evidence: { quote: text, location: 'A/标题.txt · L1' } },
      ])
    } finally { await model.close() }
  })

  it.each([
    { initial: 'missing', review: { status: 'present', text: '图片由AI生成' }, expected: undefined },
    { initial: 'uncertain', review: { status: 'present', text: 'AI生成' }, expected: undefined },
    { initial: 'missing', review: { status: 'missing', text: '' }, expected: 'issue' },
    { initial: 'uncertain', review: { status: 'uncertain', text: '' }, expected: 'unchecked' },
    { initial: 'missing', review: new Response('provider unavailable', { status: 503 }), expected: 'unchecked' },
    { initial: 'missing', review: {}, expected: 'unchecked' },
    { initial: 'uncertain', review: { status: 'present', text: 'AI' }, expected: 'unchecked' },
    { initial: 'missing', review: { status: 'present', text: '图片' }, expected: undefined },
    { initial: 'uncertain', review: { status: 'present', text: '由 AI 生' }, expected: undefined },
    { initial: 'uncertain', review: { status: 'uncertain', text: '片由' }, expected: undefined },
    { initial: 'uncertain', review: { status: 'uncertain', text: 'AI' }, expected: 'unchecked' },
    { initial: 'missing', review: { status: 'present', text: '图片仅供参考' }, expected: 'unchecked' },
    { initial: 'missing', review: { status: 'present', text: '图片…成' }, expected: 'unchecked' },
    { initial: 'missing', review: { status: 'missing', text: 'AI生成' }, expected: 'unchecked' },
    { initial: 'missing', review: { status: 'missing', text: '由AI生' }, expected: 'unchecked' },
    { initial: 'missing', review: { status: 'present', text: 'AI生成', complete: false }, expected: 'unchecked' },
    { initial: 'missing', review: { status: 'missing', text: '', complete: false }, expected: 'unchecked' },
  ])('rechecks person-photo watermarks: $initial to $expected', async ({ initial, review, expected }) => {
    const io = memoryIo()
    const data = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer()
    const file = await io.saveFile(data, 'person.png')
    const box = { x: 0, y: 0, width: 10, height: 10 }
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId,
      relativePath: 'person.png', part: 'sku', kind: 'image', file, width: 10, height: 10 }] }
    const model = await modelFixture([{ text: '', observations: [{ kind: 'person', scope: 'product', description: '围巾人物照片', box }],
      personPhotos: [{ box, scope: 'product', status: initial, text: '' }] }, review, { findings: [] }])
    try {
      const inputs: ComplianceModelInput[] = []
      const outputs: string[] = []
      const result = await inspectProduct(product, { ...options(model.url, io),
        beforeModel: async (input) => { inputs.push(input) }, afterModel: async (output) => { outputs.push(output.inputId) } })
      const findings = result.findings.filter(item => item.ruleId === 'person-ai-watermark')
      expect(findings).toHaveLength(expected === undefined ? 0 : 1)
      if (expected !== undefined) expect(findings[0]).toMatchObject({ status: expected, evidence: { assetId: 'image', box } })
      expect(result.findings.some(item => item.status === 'needs-evidence')).toBe(false)
      expect(result.retryable).toBe(expected === 'unchecked')
      expect(inputs.map(input => input.phase)).toEqual(['recognize', 'recognize', 'assess'])
      expect(outputs).toEqual(inputs.map(input => input.id))
      const images = inputs[1]?.images ?? []
      expect(images).toHaveLength(3)
      expect(images[0]?.box).toEqual(box)
      expect(images[1]?.box).toEqual({ x: 5, y: 7, width: 5, height: 3 })
      expect(images[2]?.box).toEqual({ x: 5, y: 7, width: 5, height: 3 })
      for (const image of images) expect(await sharp(await io.readFile(image.file, signal())).metadata()).toMatchObject({ format: 'png' })
      expect(await io.readFile(file, signal())).toEqual(data)
    } finally { await model.close() }
  })

  it.each([
    { line: { x: 6, y: 8, width: 3, height: 1 }, review: { status: 'uncertain', text: '', complete: true }, expected: undefined },
    { line: { x: 1, y: 1, width: 3, height: 1 }, review: { status: 'uncertain', text: '', complete: true }, expected: 'unchecked' },
    { line: { x: 6, y: 8, width: 3, height: 1 }, review: { status: 'missing', text: '', complete: true }, expected: 'issue' },
  ])('reads a faint corner line as the AI label: $expected', async ({ line, review, expected }) => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'person.png')
    const box = { x: 0, y: 0, width: 10, height: 10 }
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId,
      relativePath: 'person.png', part: 'sku', kind: 'image', file, width: 10, height: 10 }] }
    const model = await modelFixture([{ text: '', observations: [
      { kind: 'person', scope: 'product', description: '围巾人物照片', box },
      { kind: 'text', scope: 'product', description: '右下角浅色小字', box: line },
    ], personPhotos: [{ box, scope: 'product', status: 'uncertain', text: '' }] }, review, { findings: [] }])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      const findings = result.findings.filter(item => item.ruleId === 'person-ai-watermark')
      expect(findings).toHaveLength(expected === undefined ? 0 : 1)
      if (expected !== undefined) expect(findings[0]).toMatchObject({ status: expected })
    } finally { await model.close() }
  })

  it('includes the original lower edge when a single person-photo estimate stops above its watermark', async () => {
    const io = memoryIo()
    const width = 790
    const height = 1325
    const file = await io.saveFile(await sharp({ create: { width, height, channels: 3, background: 'white' } }).png().toBuffer(), 'person.png')
    const box = { x: 48, y: 71, width: 709, height: 1207 }
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId,
      relativePath: 'person.png', part: 'sku', kind: 'image', file, width, height }] }
    const model = await modelFixture([{ text: '', observations: [{ kind: 'person', scope: 'product', description: '围巾人物照片', box }],
      personPhotos: [{ box, scope: 'product', status: 'missing', text: '' }] },
    { status: 'present', text: 'AI生成' }, { findings: [] }])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...options(model.url, io),
        limits: { ...limits, maxImagePixels: 2_000_000, tileWidth: 1600, tileHeight: 1600 },
        beforeModel: async (input) => { inputs.push(input) } })
      expect(inputs[1]?.images[1]?.box).toEqual({ x: 402, y: 976, width: 388, height: 349 })
      expect(inputs[1]?.userText).toContain('初步定位')
      expect(result.findings.filter(item => item.ruleId === 'person-ai-watermark')).toEqual([])
      expect(model.requests).toHaveLength(3)
    } finally { await model.close() }
  })

  it('shows the watermark review a local-contrast copy that lifts a near-white label off a white background', async () => {
    const io = memoryIo()
    const label = await sharp({ create: { width: 10, height: 4, channels: 3, background: { r: 248, g: 248, b: 248 } } }).png().toBuffer()
    const file = await io.saveFile(await sharp({ create: { width: 40, height: 40, channels: 3, background: 'white' } })
      .composite([{ input: label, left: 25, top: 33 }]).png().toBuffer(), 'person.png')
    const box = { x: 0, y: 0, width: 40, height: 40 }
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId,
      relativePath: 'person.png', part: 'sku', kind: 'image', file, width: 40, height: 40 }] }
    const model = await modelFixture([{ text: '', observations: [{ kind: 'person', scope: 'product', description: '围巾人物照片', box }],
      personPhotos: [{ box, scope: 'product', status: 'missing', text: '' }] }, { status: 'present', text: '图片由AI生成' }, { findings: [] }])
    try {
      const inputs: ComplianceModelInput[] = []
      // The fixture's 20-pixel tiles would split this 40-pixel image, and a photo estimate cut by a tile skips the corner review.
      const result = await inspectProduct(product, { ...options(model.url, io), limits: { ...limits, tileWidth: 64, tileHeight: 64 },
        beforeModel: async (input) => { inputs.push(input) } })
      const [, context, detail] = inputs[1]?.images ?? []
      if (context === undefined || detail === undefined) throw new Error('watermark review images missing')
      const range = async (image: typeof context): Promise<number> => {
        const [channel] = (await sharp(await io.readFile(image.file, signal())).stats()).channels
        return (channel?.max ?? 0) - (channel?.min ?? 0)
      }
      expect(inputs[1]?.system).toContain('局部对比度灰度图')
      expect(await range(detail)).toBeGreaterThan(await range(context) * 4)
      expect(result.findings.filter(item => item.ruleId === 'person-ai-watermark')).toEqual([])
    } finally { await model.close() }
  })

  it.each([
    { review: { status: 'present', text: '图片由AI生成', complete: true }, expected: undefined },
    { review: { status: 'present', text: '图片由AI生成', complete: false }, expected: 'unchecked' },
    { review: { status: 'present', text: '图片由AI生成' }, expected: 'unchecked' },
    { review: { status: 'missing', text: '', complete: true }, expected: 'issue' },
    { review: { status: 'missing', text: '', complete: false }, expected: 'unchecked' },
    { review: { status: 'uncertain', text: '', complete: true }, expected: 'unchecked' },
    { review: { status: 'present', text: 'AI', complete: true }, expected: 'unchecked' },
  ])('reviews a photo estimate beyond the original image edge: $review.status / $review.complete / $expected', async ({ review, expected }) => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 790, height: 1228, channels: 3, background: 'white' } }).png().toBuffer(), '详情_02.jpg')
    const box = { x: 35, y: 25, width: 760, height: 1180 }
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId,
      relativePath: 'MINISO-62608033/images/详情_02.jpg', part: 'detail', kind: 'image', file, width: 790, height: 1228 }] }
    const model = await modelFixture([{ text: '', observations: [{ kind: 'person', scope: 'product', description: '围巾人物照片', box }],
      personPhotos: [{ box, scope: 'product', status: 'present', text: '图片由AI生成' }] }, review, { findings: [] }])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...options(model.url, io), limits: { ...limits, tileWidth: 790, tileHeight: 1228 },
        beforeModel: async (input) => { inputs.push(input) } })
      const findings = result.findings.filter(item => item.ruleId === 'person-ai-watermark')
      expect(findings).toHaveLength(expected === undefined ? 0 : 1)
      if (expected !== undefined) expect(findings[0]).toMatchObject({ status: expected,
        evidence: { assetId: 'image', box: { x: 35, y: 25, width: 755, height: 1180 } } })
      const reviews = inputs.filter(input => input.system.includes('人物照片水印复核器'))
      expect(reviews).toHaveLength(1)
      expect(reviews[0]?.images.map(image => image.box)).toEqual([
        { x: 0, y: 0, width: 790, height: 1228 }, { x: 412, y: 910, width: 378, height: 318 }, { x: 412, y: 910, width: 378, height: 318 },
      ])
      expect(result.retryable).toBe(expected === 'unchecked')
      expect(model.requests).toHaveLength(3)
    } finally { await model.close() }
  })

  it('retries an unresolved person-photo watermark instead of reusing its uncertain recognition', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'person.png')
    const box = { x: 0, y: 0, width: 10, height: 10 }
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId,
      relativePath: 'person.png', part: 'sku', kind: 'image', file, width: 10, height: 10 }] }
    const recognized = { text: '', observations: [{ kind: 'person', scope: 'product', description: '围巾人物照片', box }],
      personPhotos: [{ box, scope: 'product', status: 'missing', text: '' }] }
    const model = await modelFixture([recognized, { status: 'uncertain', text: '' }, { findings: [] },
      recognized, { status: 'present', text: 'AI生成' }, { findings: [] }])
    try {
      const settings = options(model.url, io)
      const first = await inspectProduct(product, settings)
      expect(first.findings.filter(item => item.ruleId === 'person-ai-watermark')).toMatchObject([{ status: 'unchecked' }])
      const retried = await inspectProduct(first, settings)
      expect(retried.findings.filter(item => item.ruleId === 'person-ai-watermark')).toEqual([])
      expect(retried.retryable).toBe(false)
      expect(model.requests).toHaveLength(6)
    } finally { await model.close() }
  })

  it('does not reuse person-photo recognition from before the watermark review policy', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'person.png')
    const box = { x: 0, y: 0, width: 10, height: 10 }
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId,
      relativePath: 'person.png', part: 'unclassified', kind: 'image', file, width: 10, height: 10 }] }
    const model = await modelFixture([{ text: '', observations: [{ kind: 'person', scope: 'product', description: '人物', box }],
      personPhotos: [{ box, scope: 'product', status: 'missing', text: '' }] }, { status: 'present', text: 'AI生成' }, { findings: [] }])
    try {
      const settings = options(model.url, io)
      const legacyKey = createHash('sha256').update(JSON.stringify({ file: file.attachmentId, model: settings.model.model,
        baseUrl: model.url, width: limits.tileWidth, height: limits.tileHeight, overlap: limits.tileOverlap,
        prompt: COMPLIANCE_RECOGNITION_INSTRUCTION, absence: 2, productImage: false })).digest('hex')
      const result = await inspectProduct({ ...product, recognition: [{ assetId: 'image' as ComplianceAssetId, key: legacyKey,
        text: '', uncertain: false, observations: [{ kind: 'person', scope: 'product', description: '人物', box },
          { kind: 'layout', scope: 'product', description: '人物照片右下角清晰可见，未标注“AI生成”水印', box }] }] }, settings)
      expect(result.recognition?.[0]?.key).not.toBe(legacyKey)
      expect(result.findings.filter(item => item.ruleId === 'person-ai-watermark')).toEqual([])
      expect(model.requests).toHaveLength(3)
    } finally { await model.close() }
  })

  it('stops a person-photo watermark review when its audit input cannot be saved', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'person.png')
    const box = { x: 0, y: 0, width: 10, height: 10 }
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId,
      relativePath: 'person.png', part: 'sku', kind: 'image', file, width: 10, height: 10 }] }
    const model = await modelFixture([{ text: '', observations: [{ kind: 'person', scope: 'product', description: '人物', box }],
      personPhotos: [{ box, scope: 'product', status: 'missing', text: '' }] }])
    try {
      await expect(inspectProduct(product, { ...options(model.url, io), beforeModel: async (input) => {
        if (input.system.includes('人物照片水印复核器')) throw new Error('audit unavailable')
      } })).rejects.toThrow('模型输入未能持久保存')
      expect(model.requests).toHaveLength(1)
    } finally { await model.close() }
  })

  it.each([
    { watermark: 'present', scope: 'product', expected: undefined },
    { watermark: 'missing', scope: 'product', expected: 'issue' },
    { watermark: 'uncertain', scope: 'product', expected: 'unchecked' },
    { watermark: 'present', scope: 'platform', expected: undefined },
    { watermark: 'invalid', scope: 'product', expected: 'unchecked' },
    { watermark: undefined, scope: 'product', expected: 'unchecked' },
  ])('checks the person-image corner watermark: $watermark / $scope', async ({ watermark, scope, expected }) => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'person.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'person.png', part: 'sku', kind: 'image', file, width: 10, height: 10 }] }
    const watermarkText = watermark === 'present' ? 'AI生成' : ''
    const personPhotos = watermark === undefined ? [] : [{
      box: { x: 0, y: 0, width: 10, height: 10 }, status: watermark, scope, text: watermarkText,
    }]
    const watermarkReviewStatus = watermark === 'missing' ? 'missing' : 'uncertain'
    const watermarkReviews = watermark !== 'present' && watermark !== undefined
      ? [{ status: watermarkReviewStatus, text: '' }] : []
    const model = await modelFixture([{
      text: 'AI生成', observations: [{ kind: 'person', scope: 'product', description: '戴围巾的模特' },
        { kind: 'text', scope: 'product', description: 'AI生成', box: { x: 0, y: 0, width: 3, height: 2 } }],
      ...(personPhotos.length === 0 ? {} : { personPhotos }),
    }, ...watermarkReviews,
    { findings: [{ ...finding('infringement', '戴围巾的模特'), assetId: 'image' },
      { ...finding('person-ai-watermark', '戴围巾的模特'), assetId: 'image' }] }])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...options(model.url, io), beforeModel: async (input) => { inputs.push(input) } })
      const findings = result.findings.filter(item => item.ruleId === 'person-ai-watermark')
      expect(findings).toHaveLength(expected === undefined ? 0 : 1)
      if (expected !== undefined) expect(findings[0]).toMatchObject({ status: expected, evidence: { assetId: 'image', location: 'person.png' } })
      expect(result.findings.some(item => item.ruleId === 'model-approval' || item.ruleId === 'infringement' || item.ruleId === 'source-coverage')).toBe(false)
      expect(inputs[0]?.userText).toContain('人物照片被分块截断')
      expect(inputs.every(input => input.rulesVersion === RULES_VERSION)).toBe(true)
    } finally { await model.close() }
  })

  it.each([8, 10])('leaves the watermark unchecked when a person description contradicts the clear lower corner status: width %s', async (width) => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'person.png')
    const box = { x: 1, y: 1, width, height: 8 }
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'detail/person.png',
      part: 'detail', kind: 'image', file, width: 10, height: 10 }] }
    const model = await modelFixture([{ text: '', observations: [{ kind: 'person', scope: 'product', description: '人物照片下边缘被截断', box }],
      personPhotos: [{ box, scope: 'product', status: 'missing', text: '' }] }, { findings: [] }])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'person-ai-watermark')).toMatchObject([
        { status: 'unchecked', evidence: { box: { ...box, width: Math.min(width, 9) } } },
      ])
      expect(result.retryable).toBe(true)
      expect(model.requests).toHaveLength(2)
    } finally { await model.close() }
  })

  it('checks each person photo independently in a composite image', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 20, channels: 3, background: 'white' } }).png().toBuffer(), 'composite.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'composite.png', part: 'detail', kind: 'image', file, width: 10, height: 20 }] }
    const model = await modelFixture([{ text: '', observations: [
      { kind: 'person', scope: 'product', description: '上方人物', box: { x: 2, y: 1, width: 4, height: 6 } },
      { kind: 'person', scope: 'product', description: '下方人物', box: { x: 2, y: 12, width: 4, height: 6 } },
    ], personPhotos: [
      { box: { x: 0, y: 0, width: 10, height: 9 }, scope: 'product', status: 'missing', text: '' },
      { box: { x: 0, y: 10, width: 10, height: 10 }, scope: 'product', status: 'present', text: '图片由AI生成' },
    ] }, { status: 'missing', text: '' }, { findings: [] }])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...options(model.url, io), beforeModel: async (input) => { inputs.push(input) } })
      expect(result.findings.filter(item => item.ruleId === 'person-ai-watermark')).toMatchObject([
        { status: 'issue', evidence: { assetId: 'image', location: 'composite.png · 人物照片 1', box: { x: 0, y: 0, width: 10, height: 9 } } },
      ])
      const reviews = inputs.filter(input => input.system.includes('人物照片水印复核器'))
      expect(reviews).toHaveLength(1)
      expect(reviews[0]?.images[1]?.box).toEqual({ x: 5, y: 6, width: 5, height: 3 })
      expect(result.recognition?.[0]?.observations.filter(item => item.kind === 'layout' && item.description.includes('AI生成'))).toHaveLength(2)
    } finally { await model.close() }
  })

  it.each([true, false])('leaves person-photo segmentation unchecked without person observations: layout %s', async (layout) => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'street.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'street.png',
      part: 'detail', kind: 'image', file, width: 10, height: 10 }] }
    const model = await modelFixture([{ text: '', observations: layout ? [{ kind: 'layout', scope: 'product', description: '自然景观' }] : [], personPhotos: [
      { box: { x: 1, y: 2, width: 2, height: 2 }, scope: 'product', status: 'missing', text: '' },
      { box: { x: 6, y: 6, width: 2, height: 2 }, scope: 'product', status: 'missing', text: '' },
    ] }, { findings: [] }])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'person-ai-watermark')).toMatchObject([
        { status: 'unchecked', summary: '还不能确定图中每张人物照片的位置', evidence: { location: 'street.png' } },
      ])
      expect(result.retryable).toBe(true)
      expect(result.findings.some(item => item.status === 'needs-evidence')).toBe(false)
    } finally { await model.close() }
  })

  it('keeps separate missing watermarks for distinct person photos', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 20, channels: 3, background: 'white' } }).png().toBuffer(), 'composite.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'composite.png', part: 'detail', kind: 'image', file, width: 10, height: 20 }] }
    const model = await modelFixture([{ text: '', observations: [{ kind: 'person', scope: 'product', description: '两张人物照片' }], personPhotos: [
      { box: { x: 0, y: 0, width: 10, height: 9 }, scope: 'product', status: 'missing', text: '' },
      { box: { x: 0, y: 10, width: 10, height: 10 }, scope: 'product', status: 'missing', text: '' },
    ] }, { status: 'missing', text: '' }, { status: 'missing', text: '' }, { findings: [] }])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'person-ai-watermark').map(item => item.evidence.location))
        .toEqual(['composite.png · 人物照片 1', 'composite.png · 人物照片 2'])
    } finally { await model.close() }
  })

  it('keeps an inset person photo separate from the surrounding photo', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 20, height: 20, channels: 3, background: 'white' } }).png().toBuffer(), 'inset.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'inset.png', part: 'detail', kind: 'image', file, width: 20, height: 20 }] }
    const model = await modelFixture([{ text: '', observations: [
      { kind: 'person', scope: 'product', description: '背景人物', box: { x: 12, y: 9, width: 5, height: 8 } },
      { kind: 'person', scope: 'product', description: '小图人物', box: { x: 3, y: 3, width: 4, height: 4 } },
    ], personPhotos: [
      { box: { x: 0, y: 0, width: 20, height: 20 }, scope: 'product', status: 'missing', text: '' },
      { box: { x: 2, y: 2, width: 8, height: 8 }, scope: 'product', status: 'missing', text: '' },
    ] }, { status: 'missing', text: '' }, { status: 'missing', text: '' }, { findings: [] }])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'person-ai-watermark')).toHaveLength(2)
    } finally { await model.close() }
  })

  it('checks one photo once even when it contains multiple people', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'people.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'people.png', part: 'detail', kind: 'image', file, width: 10, height: 10 }] }
    const model = await modelFixture([{ text: '', observations: [
      { kind: 'person', scope: 'product', description: '左边人物', box: { x: 1, y: 1, width: 3, height: 6 } },
      { kind: 'person', scope: 'product', description: '右边人物', box: { x: 6, y: 1, width: 3, height: 6 } },
    ], personPhotos: [{ box: { x: 0, y: 0, width: 10, height: 10 }, scope: 'product', status: 'missing', text: '' }] },
    { status: 'missing', text: '' }, { findings: [] }])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'person-ai-watermark')).toMatchObject([{ status: 'issue' }])
    } finally { await model.close() }
  })

  it('does not accept a present watermark without the specified text', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'person.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'person.png', part: 'detail', kind: 'image', file, width: 10, height: 10 }] }
    const model = await modelFixture([{ text: '', observations: [{ kind: 'person', scope: 'product', description: '人物' }],
      personPhotos: [{ box: { x: 0, y: 0, width: 10, height: 10 }, scope: 'product', status: 'present', text: 'AI' }] },
    { status: 'present', text: 'AI' }, { findings: [] }])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'person-ai-watermark')).toMatchObject([{ status: 'unchecked' }])
    } finally { await model.close() }
  })

  it('uses a complete overlapping photo instead of duplicating its cut fragment', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 35, channels: 3, background: 'white' } }).png().toBuffer(), 'long.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'long.png', part: 'detail', kind: 'image', file, width: 10, height: 35 }] }
    const model = await modelFixture([
      { text: '', observations: [{ kind: 'person', scope: 'product', description: '人物', box: { x: 2, y: 16, width: 4, height: 4 } }],
        personPhotos: [{ box: { x: 0, y: 16, width: 10, height: 4 }, scope: 'product', status: 'missing', text: '' }] },
      { text: '', observations: [{ kind: 'person', scope: 'product', description: '人物', box: { x: 2, y: 1, width: 4, height: 6 } }],
        personPhotos: [{ box: { x: 0, y: 1, width: 10, height: 9 }, scope: 'product', status: 'missing', text: '' }] },
      { status: 'missing', text: '' },
      { findings: [] },
    ])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'person-ai-watermark')).toMatchObject([
        { status: 'issue', evidence: { box: { x: 0, y: 16, width: 10, height: 9 } } },
      ])
    } finally { await model.close() }
  })

  it.each([10, 11])('leaves a person photo cut by a tile boundary unchecked: width %s', async (width) => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 45, channels: 3, background: 'white' } }).png().toBuffer(), 'long-person.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'long-person.png', part: 'detail', kind: 'image', file, width: 10, height: 45 }] }
    const model = await modelFixture([
      { text: '', observations: [{ kind: 'person', scope: 'product', description: '上方人物' }], personPhotos: [{ box: { x: 0, y: 0, width, height: 20 }, scope: 'product', status: 'missing', text: '' }] },
      { text: '', observations: [{ kind: 'layout', scope: 'product', description: '商品展示背景' }], personPhotos: [] },
      { text: '', observations: [{ kind: 'layout', scope: 'product', description: '白色底部' }], personPhotos: [] },
      { findings: [] },
    ])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'person-ai-watermark')).toMatchObject([{ status: 'unchecked' }])
      expect(result.retryable).toBe(true)
      expect(model.requests).toHaveLength(4)
    } finally { await model.close() }
  })

  it('ignores absent or shop-only people and detects Japanese only in product image text', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'fabric.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'fabric.png', part: 'unclassified', kind: 'image', file, width: 10, height: 10 }] }
    const model = await modelFixture([{ text: '「软糯感」面料 TWEED ツイード ｼｮｯﾌﾟ', observations: [
      { kind: 'text', scope: 'product', description: '「软糯感」面料 TWEED' },
      { kind: 'text', scope: 'product', description: 'ツイード', box: { x: 1, y: 2, width: 3, height: 2 } },
      { kind: 'brand', scope: 'product', description: 'ユニクロ' },
      { kind: 'text', scope: 'product', description: 'ｿﾌﾄ' },
      { kind: 'text', scope: 'shop', description: 'ｼｮｯﾌﾟ' },
      { kind: 'person', scope: 'product', description: '未见人物' },
      { kind: 'person', scope: 'shop', description: '店铺头像人物' },
    ], aiWatermark: { status: 'missing', scope: 'product' } }, { findings: [
      { ...finding('functional-claim', '「软糯感」面料 TWEED'), assetId: 'image' },
      { ...finding('japanese', 'ツイード'), assetId: 'image' },
    ] }, ...['ツイード', 'ユニクロ', 'ｿﾌﾄ'].map(text => ({ status: 'confirmed', text }))])
    try {
      const result = await inspectProduct(product, options(model.url, io))
      expect(result.findings.some(item => item.ruleId === 'person-ai-watermark' || item.ruleId === 'functional-claim')).toBe(false)
      expect(result.findings.filter(item => item.ruleId === 'japanese')).toMatchObject([
        { status: 'issue', evidence: { quote: 'ツイード', box: { x: 1, y: 2, width: 3, height: 2 } } },
        { status: 'issue', evidence: { quote: 'ユニクロ' } },
        { status: 'issue', evidence: { quote: 'ｿﾌﾄ' } },
      ])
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
      expect(inputs.filter(input => input.system.includes('商品素材识别器')).map(input => input.images[0]?.box.y)).toEqual([0, 15, 25])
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
      const note = result.findings.find(item => item.status === 'unchecked' && item.summary.includes('这次未能完成'))
      expect(note?.summary).toContain('这次未能完成')
      expect(result.retryable).toBe(true)
      expect(result.findings.find(item => item.ruleId === 'other-brand')).toMatchObject({ status: 'unchecked', evidence: { quote: '' } })
      expect(dropped).toEqual(['finding'])
    } finally { await model.close() }
  })

  it('checks uncertain image content and leaves its ownership for manual review', async () => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'screen.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'screen.png', kind: 'image', part: 'unclassified', file, width: 10, height: 10 }] }
    const absent = await modelFixture([{ text: 'MINISO', observations: [
      { kind: 'logo', scope: 'product', description: 'MINISO' }, { kind: 'person', scope: 'uncertain', description: '页面中未见可辨识人像' },
    ] }, { findings: [] }])
    const blurred = await modelFixture([
      { text: '', observations: [{ kind: 'text', scope: 'uncertain', description: '右下角文字模糊，未见完整内容' }] },
      { findings: [] },
    ])
    try {
      const clear = await inspectProduct(product, options(absent.url, io))
      expect(clear.findings.some(item => item.status === 'unchecked')).toBe(false)
      // An absence note is not even listed as a fragment.
      expect(clear.recognition?.[0]?.observations.some(item => item.scope === 'uncertain')).toBe(false)
      const inputs: ComplianceModelInput[] = []
      const unclear = await inspectProduct(product, { ...options(blurred.url, io), beforeModel: async (input) => { inputs.push(input) } })
      expect(blurred.requests).toHaveLength(2)
      expect(inputs[1]?.userText).toContain('右下角文字模糊')
      expect(unclear.findings.some(item => item.status === 'needs-evidence' && item.summary === '不确定图片内容是否属于这个商品，请看一下')).toBe(true)
      expect(unclear.findings.some(item => item.status === 'unchecked')).toBe(false)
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
        expect(result.findings.some(item => item.status === 'unchecked' && item.summary.includes('这次未能完成')))
          .toBe(candidate.ruleId !== 'infringement')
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
    const model = await modelFixture([{ findings: [{ ...finding('infringement', '', 'needs-evidence'), assetId: 'empty' }] }])
    try {
      const result = await inspectProduct(product, options(model.url))
      expect(result.findings.filter(item => item.summary === 'PDF未检测')).toHaveLength(1)
      expect(result.findings.some(item => item.summary === '不支持该素材格式')).toBe(true)
      expect(result.findings.some(item => item.id === 'stale')).toBe(false)
      expect(result.findings.some(item => item.ruleId === 'infringement')).toBe(false)
    } finally { await model.close() }
  })

  it('does not create an authorization placeholder without an identified subject', async () => {
    const candidates = [{ ...finding('infringement', '', 'needs-evidence'), assetId: null }]
    const model = await modelFixture([{ findings: candidates }])
    try {
      const result = await inspectProduct(textProduct(), options(model.url))
      expect(result.state).toBe('completed')
      expect(result.findings).toEqual([])
      expect(result.retryable).toBe(false)
    } finally { await model.close() }
  })

  it('grounds adjacent text lines without adding an unscoped authorization placeholder', async () => {
    const first = '品牌：NIKE'
    const second = '品牌：ADIDAS'
    const candidate = { ...finding('other-brand', `${first}\n${second}`), assetId: 'text', location: 'L1-L2' }
    const missingRecord = { ...finding('infringement', '', 'needs-evidence'), assetId: null, location: '商品资料' }
    const model = await modelFixture([{ findings: [candidate, missingRecord] }])
    try {
      const product = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [
        { text: first, location: 'L1' }, { text: second, location: 'L2' },
      ] }] }
      const result = await inspectProduct(product, options(model.url))
      expect(result.state).toBe('completed')
      expect(result.findings.find(item => item.ruleId === 'other-brand')).toMatchObject({
        status: 'issue', evidence: { quote: `${first}\n${second}`, location: 'A/标题.txt · L1-L2' },
      })
      expect(result.findings.some(item => item.ruleId === 'infringement')).toBe(false)
    } finally { await model.close() }
  })

  it('rejects text quotes that remove a source line break or invent an absent-record quote', async () => {
    const first = '品牌：NIKE'
    const second = '品牌：ADIDAS'
    const product = { ...textProduct(), assets: [{ ...textProduct().assets[0]!, texts: [
      { text: first, location: 'L1' }, { text: second, location: 'L2' },
    ] }] }
    for (const candidate of [
      { ...finding('other-brand', `${first}${second}`), assetId: 'text', location: 'L1-L2' },
      { ...finding('infringement', '没有审批记录', 'needs-evidence'), assetId: 'text', location: 'L1' },
      { ...finding('infringement', '没有审批记录', 'needs-evidence'), assetId: null, location: '商品资料' },
    ]) {
      const model = await modelFixture([{ findings: [candidate] }])
      try {
        const result = await inspectProduct(product, options(model.url))
        expect(result.state).toBe('completed')
        expect(result.findings.some(item => item.ruleId === candidate.ruleId && item.evidence.quote === candidate.quote)).toBe(false)
        expect(result.findings.some(item => item.status === 'unchecked' && item.summary.includes('这次未能完成')))
          .toBe(candidate.ruleId !== 'infringement')
      } finally { await model.close() }
    }
  })

  it('rejects multi-line quotes when stored text lines are absent or have impossible locations', async () => {
    const base = textProduct()
    const quote = '品牌：NIKE\n品牌：ADIDAS'
    const missingTexts: ComplianceProduct = { ...base, assets: [{
      id: 'text' as ComplianceAssetId, relativePath: 'A/标题.txt', part: 'title', kind: 'text',
    }] }
    const firstLine = limits.maxTextCharacters + 2
    const impossibleLocations: ComplianceProduct = { ...base, assets: [{ ...base.assets[0]!, texts: [
      { text: '品牌：NIKE', location: `L${firstLine}` },
      { text: '品牌：ADIDAS', location: `L${firstLine + 1}` },
    ] }] }
    for (const product of [missingTexts, impossibleLocations]) {
      const candidate = { ...finding('other-brand', quote), assetId: 'text', location: 'L1-L2' }
      const model = await modelFixture([{ findings: [candidate] }])
      try {
        const result = await inspectProduct(product, options(model.url))
        expect(result.state).toBe('completed')
        expect(result.findings.some(item => item.ruleId === 'other-brand' && item.evidence.quote === quote)).toBe(false)
        expect(result.findings.some(item => item.status === 'unchecked' && item.summary.includes('这次未能完成')))
          .toBe(candidate.ruleId !== 'infringement')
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
        expect(issue).toMatchObject({ status: 'unchecked', evidence: { quote: '' } })
        expect(result.findings.some(item => item.status === 'unchecked' && item.summary.includes('这次未能完成'))).toBe(true)
      }
    } finally { await model.close() }
  })

  it('ignores removed page-code findings and unsupported text-only Logo claims', async () => {
    const model = await modelFixture([{ findings: [finding('page-code', 'NIKE'), finding('logo-consistency', 'NIKE')] }, { findings: [finding('page-code', 'NIKE')] }])
    try {
      const product = textProduct()
      const unclassified = await inspectProduct({ ...product, assets: product.assets.map(asset => ({ ...asset, part: 'unclassified' })) }, options(model.url))
      expect(unclassified.findings.filter(item => item.ruleId === 'page-code')).toEqual([])
      expect(unclassified.findings.filter(item => item.ruleId === 'logo-consistency')).toEqual([])
      expect(unclassified.findings.some(item => item.ruleId === 'source-coverage')).toBe(false)
      expect(unclassified.retryable).toBe(false)
      const confirmed = await inspectProduct({ ...product, assets: product.assets.map(asset => ({ ...asset, part: 'detail' })) }, options(model.url))
      expect(confirmed.findings.some(item => item.ruleId === 'page-code' || item.ruleId === 'source-coverage')).toBe(false)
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
      expect(result.findings.some(item => item.status === 'unchecked' && item.summary.includes('这次未能完成'))).toBe(true)
    } finally { await model.close() }
  })

  it.each(['missing-observation', 'mismatched-box', 'failed-recognition', 'recognition-text-budget', 'audit-failure'] as const)('contains image checking failure %s', async (defect) => {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'main.png')
    const box = { x: 0, y: 0, width: 2, height: 2 }
    let defectText = 'MINISO'
    if (defect === 'recognition-text-budget') defectText = 'A'.repeat(100_001)
    let defectQuote: string
    if (defect === 'mismatched-box') defectQuote = 'MINISO'
    else if (defect === 'missing-observation') defectQuote = 'invented'
    else defectQuote = 'MINISO NIKE'
    const model = await modelFixture([
      defect === 'failed-recognition' ? {} : { text: defectText, observations: [{ kind: 'logo', scope: 'product', description: 'MINISO' }] },
      { findings: [{ ...finding(defect === 'mismatched-box' ? 'logo-presence-position' : 'other-brand',
        defectQuote),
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
          expect(finding).toMatchObject({ status: 'unchecked', evidence: { quote: '', location: 'main.png' } })
          expect(result.findings.some(item => item.status === 'unchecked' && item.summary.includes('这次未能完成'))).toBe(true)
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

describe('located Logo evidence', () => {
  const box = { x: 4, y: 4, width: 20, height: 24 }
  const description = '左上角红色购物袋Logo，内有白色文字“MINIS0”'

  async function imageFixture(): Promise<{ io: ComplianceMaterialIO; product: ComplianceProduct }> {
    const io = memoryIo()
    const file = await io.saveFile(await sharp({ create: { width: 64, height: 64, channels: 3, background: 'white' } }).png().toBuffer(), 'main.png')
    return { io, product: { ...textProduct(), assets: [...textProduct().assets,
      { id: 'image' as ComplianceAssetId, relativePath: 'main/1.png', part: 'main', kind: 'image', file, width: 64, height: 64 },
    ] } }
  }

  function imageOptions(url: string, io: ComplianceMaterialIO): ComplianceDetectorOptions {
    return { ...options(url, io), limits: { ...limits, tileWidth: 128, tileHeight: 128 } }
  }

  it.each(['brand', 'logo'])('reviews the quoted text inside a located %s observation', async (kind) => {
    const { io, product } = await imageFixture()
    const model = await modelFixture([
      { text: '', observations: [{ kind, scope: 'product', description, box }] },
      { findings: [{ ...finding('typo', description, 'suspected'), typoCheck: { text: 'MINIS0', correction: 'MINISO' }, assetId: 'image', box, summary: 'Logo拼写疑似有误' }] },
      { status: 'confirmed', text: 'MINIS0', correction: 'MINISO' },
    ])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...imageOptions(model.url, io), beforeModel: async (input) => { inputs.push(input) } })
      expect(result.findings.filter(item => item.ruleId === 'typo')).toMatchObject([
        { status: 'suspected', evidence: { assetId: 'image', quote: 'MINIS0', location: 'main/1.png', box } },
      ])
      expect(result.findings.some(item => item.ruleId === 'source-coverage')).toBe(false)
      expect(inputs.find(input => input.system.includes('核验一个具体错字'))?.images).toHaveLength(2)
      expect(model.requests).toHaveLength(3)
    } finally { await model.close() }
  })

  it('repairs a text asset reference only when the image path, full quote and box identify its source', async () => {
    const { io, product } = await imageFixture()
    const model = await modelFixture([
      { text: '', observations: [{ kind: 'logo', scope: 'product', description, box }] },
      { findings: [{ ...finding('typo', description, 'suspected'), typoCheck: { text: 'MINIS0', correction: 'MINISO' }, assetId: 'text', location: 'main/1.png 左上角Logo', box,
        summary: 'Logo拼写疑似有误' }] },
      { status: 'confirmed', text: 'MINIS0', correction: 'MINISO' },
    ])
    try {
      const result = await inspectProduct(product, imageOptions(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'typo')).toMatchObject([
        { status: 'suspected', evidence: { assetId: 'image', quote: 'MINIS0', location: 'main/1.png', box } },
      ])
      expect(result.findings.some(item => item.ruleId === 'source-coverage')).toBe(false)
      expect(model.requests).toHaveLength(3)
    } finally { await model.close() }
  })

  it.each([
    { location: 'main', quote: description, citedBox: box },
    { location: 'main/1.png', quote: 'MINIS0', citedBox: box },
    { location: 'main/1.png', quote: description, citedBox: { ...box, x: box.x + 1 } },
  ])('does not guess a replacement source for an unsupported Logo citation %j', async ({ location, quote, citedBox }) => {
    const { io, product } = await imageFixture()
    const model = await modelFixture([
      { text: '', observations: [{ kind: 'logo', scope: 'product', description, box }] },
      { findings: [{ ...finding('typo', quote, 'suspected'), typoCheck: { text: 'MINIS0', correction: 'MINISO' }, assetId: 'text', location, box: citedBox, summary: 'Logo拼写疑似有误' }] },
    ])
    try {
      const result = await inspectProduct(product, imageOptions(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'typo')).toEqual([])
      expect(result.findings.some(item => item.ruleId === 'source-coverage')).toBe(false)
      expect(result.retryable).toBe(false)
      expect(model.requests).toHaveLength(2)
    } finally { await model.close() }
  })

  it('does not create a task when ordinary-text spelling cannot be confirmed', async () => {
    const { io, product } = await imageFixture()
    const original = '材质优绣'
    const model = await modelFixture([
      { text: original, observations: [{ kind: 'text', scope: 'product', description: original, box }] },
      { findings: [{ ...finding('typo', original, 'suspected'), typoCheck: { text: original, correction: '材质优秀' }, assetId: 'image', box, summary: '图片文字疑似错字' }] },
      { status: 'uncertain', text: '材质优锈', correction: '' },
    ])
    try {
      const result = await inspectProduct(product, imageOptions(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'typo')).toEqual([])
      expect(result.findings.some(item => item.ruleId === 'source-coverage')).toBe(false)
      expect(result.retryable).toBe(false)
    } finally { await model.close() }
  })

  it('removes an OCR allegation when an independent Logo read clearly corrects it', async () => {
    const { io, product } = await imageFixture()
    const model = await modelFixture([
      { text: '', observations: [{ kind: 'brand', scope: 'product', description, box }] },
      { findings: [{ ...finding('typo', description, 'suspected'), typoCheck: { text: 'MINIS0', correction: 'MINISO' }, assetId: 'image', box, summary: 'Logo拼写疑似有误' }] },
      { status: 'rejected', text: 'MINISO', correction: '' },
    ])
    try {
      const result = await inspectProduct(product, imageOptions(model.url, io))
      expect(result.findings).toEqual([])
      expect(model.requests).toHaveLength(3)
    } finally { await model.close() }
  })

  it('keeps a failed Logo text recheck incomplete and retryable', async () => {
    const { io, product } = await imageFixture()
    const model = await modelFixture([
      { text: '', observations: [{ kind: 'brand', scope: 'product', description, box }] },
      { findings: [{ ...finding('typo', description, 'suspected'), typoCheck: { text: 'MINIS0', correction: 'MINISO' }, assetId: 'image', box, summary: 'Logo拼写疑似有误' }] },
      new Response('provider unavailable', { status: 503 }),
    ])
    try {
      const result = await inspectProduct(product, imageOptions(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'typo')).toMatchObject([
        { status: 'unchecked', evidence: { assetId: 'image', quote: description, location: 'main/1.png', box } },
      ])
      expect(result.findings.some(item => item.ruleId === 'source-coverage')).toBe(false)
      expect(result.retryable).toBe(true)
      expect(model.requests).toHaveLength(3)
    } finally { await model.close() }
  })
})

describe('paired Logo comparisons', () => {
  const leftBox = { x: 2, y: 2, width: 12, height: 14 }
  const rightBox = { x: 24, y: 2, width: 12, height: 14 }
  const leftQuote = '左侧红色购物袋Logo，文字MINISO'
  const rightQuote = '右侧蓝色购物袋Logo，文字MINISO'

  async function sourceFixture(): Promise<{ io: ComplianceMaterialIO; product: ComplianceProduct }> {
    const io = memoryIo()
    const image = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><path fill="white" d="M0 0h40v20H0z"/><path fill="red" d="M2 2h12v14H2z"/><path fill="blue" d="M24 2h12v14H24z"/></svg>')
    const file = await io.saveFile(await sharp(image).png().toBuffer(), 'main.png')
    return { io, product: { ...textProduct(), assets: [
      { id: 'main' as ComplianceAssetId, relativePath: 'main/1.png', part: 'main', kind: 'image', file, width: 40, height: 20 },
      { id: 'sku' as ComplianceAssetId, relativePath: 'sku/1.png', part: 'sku', kind: 'image', file, width: 40, height: 20 },
    ] } }
  }

  function comparisonOptions(url: string, io: ComplianceMaterialIO): ComplianceDetectorOptions {
    return { ...options(url, io), limits: { ...limits, tileWidth: 128, tileHeight: 128 } }
  }

  it.each(['pattern', 'relative-size'])('rejects a %s difference between the same source image and region', async (parameter) => {
    const { io, product } = await sourceFixture()
    const model = await modelFixture([
      { text: '', observations: [{ kind: 'logo', scope: 'product', description: leftQuote, box: leftBox }] },
      { findings: [{ ...finding('logo-consistency', leftQuote, 'suspected'), assetId: 'main', box: leftBox,
        summary: '主图与SKU的Logo不一致', logoCheck: { kind: 'comparison', parameter,
          left: { assetId: 'main', quote: leftQuote, box: leftBox },
          right: { assetId: 'sku', quote: leftQuote, box: leftBox },
        } }] },
    ])
    try {
      const result = await inspectProduct(product, comparisonOptions(model.url, io))
      expect(result.findings).toEqual([])
    } finally { await model.close() }
  })

  it('retains a supported comparison between distinct regions of one source image', async () => {
    const { io, product } = await sourceFixture()
    const model = await modelFixture([
      { text: '', observations: [
        { kind: 'logo', scope: 'product', description: leftQuote, box: leftBox },
        { kind: 'logo', scope: 'product', description: rightQuote, box: rightBox },
      ] },
      { findings: [{ ...finding('logo-consistency', leftQuote, 'suspected'), assetId: 'main', box: leftBox,
        summary: '同图两处Logo颜色不同', logoCheck: { kind: 'comparison', parameter: 'pattern',
          left: { assetId: 'main', quote: leftQuote, box: leftBox },
          right: { assetId: 'main', quote: rightQuote, box: rightBox },
        } }] },
      { status: 'different', complete: true, defect: 'old-logo', difference: '右图为旧版蓝色购物袋，左图为现用红色购物袋' },
    ])
    try {
      const result = await inspectProduct(product, comparisonOptions(model.url, io))
      const issue = result.findings.find(item => item.ruleId === 'logo-consistency')
      expect(issue).toMatchObject({ status: 'suspected', evidence: { assetId: 'main', quote: leftQuote, box: leftBox } })
      expect(issue?.evidence.related).toContainEqual({ assetId: 'main', quote: rightQuote, location: 'main/1.png' })
      expect(result.findings.some(item => item.ruleId === 'source-coverage')).toBe(false)
    } finally { await model.close() }
  })

  it('rejects cancellation during an awaited two-image Logo comparison', async () => {
    const { io, product } = await sourceFixture()
    const controller = new AbortController()
    const model = await modelFixture([
      { text: '', observations: [
        { kind: 'logo', scope: 'product', description: leftQuote, box: leftBox },
        { kind: 'logo', scope: 'product', description: rightQuote, box: rightBox },
      ] },
      { findings: [{ ...finding('logo-consistency', leftQuote, 'suspected'), assetId: 'main', box: leftBox,
        summary: '同图两处Logo颜色不同', logoCheck: { kind: 'comparison', parameter: 'pattern',
          left: { assetId: 'main', quote: leftQuote, box: leftBox },
          right: { assetId: 'main', quote: rightQuote, box: rightBox },
        } }] },
      'fixture-wait',
    ], (raw) => {
      if ((raw.match(/"type":"image_url"/gu) ?? []).length === 2) controller.abort(new Error('stop Logo comparison'))
    })
    try {
      await expect(inspectProduct(product, { ...comparisonOptions(model.url, io), signal: controller.signal }))
        .rejects.toThrow('stop Logo comparison')
      expect(model.requests).toHaveLength(3)
    } finally { await model.close() }
  })

  it('drops an unpaired inconsistency claim without requesting human review', async () => {
    const { io, product } = await sourceFixture()
    const model = await modelFixture([
      { text: '', observations: [{ kind: 'logo', scope: 'product', description: leftQuote, box: leftBox }] },
      { findings: [{ ...finding('logo-consistency', leftQuote, 'suspected'), assetId: 'main', box: leftBox,
        summary: '主图与SKU的Logo不一致' }] },
    ])
    try {
      const result = await inspectProduct(product, comparisonOptions(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'logo-consistency')).toEqual([])
      expect(result.findings.some(item => item.ruleId === 'source-coverage')).toBe(false)
      expect(result.retryable).toBe(false)
    } finally { await model.close() }
  })
})

describe('approved Logo regions', { timeout: 30_000 }, () => {
  const settings: LogoMatchSettings = {
    sampleWidth: 128, colorTolerance: 0.16, maxForegroundColorDistance: 0.04, minPartHeightRatio: 0.5, pixelThreshold: 0.1,
    maxDifferenceRatio: 0.025, localWindowSize: 16, maxLocalDifferenceRatio: 0.15, searchPaddingRatio: 0.5,
    minSourceWidth: 32, maxAspectRatioError: 0.08, maxSearchPixels: 500_000, alignmentSearchPixels: 2, minRegionOverlapRatio: 0.6,
  }
  const cases = [
    { name: 'main-2', part: 'main', kind: 'brand', description: '左上角红色购物袋形Logo，内有白色文字“MINI SO U”',
      box: { x: 38, y: 42, width: 100, height: 114 } },
    { name: 'main-7', part: 'main', kind: 'logo', description: '左上角红色购物袋形标志，袋身白色文字“MINI SO U”，字母间有横线装饰',
      box: { x: 37, y: 54, width: 89, height: 90 } },
    { name: 'main-9', part: 'main', kind: 'logo', description: '左上角红色购物袋图形Logo内分两行白色大写文字：MINI / SOU',
      box: { x: 35, y: 65, width: 100, height: 95 } },
    { name: 'sku-2', part: 'sku', kind: 'logo', description: '左上角红色购物袋形标识，内有白色文字“MINI SOU”，袋形图案上方有提手轮廓',
      box: { x: 36, y: 53, width: 102, height: 102 } },
    { name: 'main-5', part: 'main', kind: 'brand', description: '左上角红色购物袋图形Logo，内有白色文字MINI及SO∪（∪为半圆符号）',
      box: { x: 36, y: 38, width: 96, height: 108 } },
  ] as const

  async function approvedOptions(url: string, io: ComplianceMaterialIO): Promise<ComplianceDetectorOptions> {
    const reference = await readFile(new URL('./fixtures/logo/reference.png', import.meta.url))
    const file = await io.saveFile(reference, 'approved-logo.png')
    const template = await prepareLogoReference('approved-miniso', reference, settings, limits.maxImagePixels)
    return { ...options(url, io), limits: { ...limits, tileWidth: 900, tileHeight: 900 },
      logoComparison: { settings, references: [{ file, template }], sizeToleranceRatio: 0.05, claimPaddingPixels: 8 } }
  }

  it.each(cases)('rejects the recorded Logo OCR allegations on $name', async ({ name, part, kind, description, box }) => {
    const io = memoryIo()
    const bytes = await readFile(new URL(`./fixtures/logo/${name}.png`, import.meta.url))
    const file = await io.saveFile(await sharp(bytes).extend({ right: 640, bottom: 600, background: 'white' }).png().toBuffer(), `${name}.png`)
    const product: ComplianceProduct = { ...textProduct(), assets: [
      { id: 'image' as ComplianceAssetId, relativePath: `${part}/${name}.png`, part, kind: 'image', file, width: 800, height: 800 },
    ] }
    const candidates = [
      { ...finding('typo', description, 'suspected'), assetId: 'image', box, summary: 'Logo字母疑似异常待核' },
      { ...finding('logo-consistency', description, 'suspected'), assetId: 'image', box, summary: 'Logo含笑脸且与SKU款不一致' },
      ...(part === 'main' ? [{ ...finding('logo-presence-position', description, 'suspected'), assetId: 'image', box,
        summary: '主图Logo非标准购物袋样式待核' }] : []),
      { ...finding('other-brand', description, 'suspected'), assetId: 'image', box, summary: 'Logo文字含他牌SOU' },
      { ...finding('ip-brand-placement', description, 'suspected'), assetId: 'image', box, summary: 'Logo文字为第三方IP SOU' },
    ]
    const model = await modelFixture([{ text: '', observations: [{ kind, scope: 'product', description, box }] }, { findings: candidates }])
    try {
      const result = await inspectProduct(product, await approvedOptions(model.url, io))
      expect(result.findings).toEqual([])
      expect(result.retryable).toBe(false)
      expect(model.requests).toHaveLength(2)
    } finally { await model.close() }
  })

  async function approvedMainProduct(): Promise<{ io: ComplianceMaterialIO; product: ComplianceProduct }> {
    const io = memoryIo()
    const bytes = await readFile(new URL('./fixtures/logo/main-2.png', import.meta.url))
    const file = await io.saveFile(await sharp(bytes).extend({ right: 640, bottom: 600, background: 'white' }).png().toBuffer(), 'main.png')
    return { io, product: { ...textProduct(), assets: [
      { id: 'image' as ComplianceAssetId, relativePath: 'main/1.png', part: 'main', kind: 'image', file, width: 800, height: 800 },
    ] } }
  }

  async function changedLogoProduct(): Promise<{ io: ComplianceMaterialIO; product: ComplianceProduct }> {
    const { io, product } = await approvedMainProduct()
    const asset = product.assets[0]
    if (asset?.file === undefined) throw new Error('Logo fixture file missing')
    const original = await io.readFile(asset.file, signal())
    const patch = await sharp({ create: { width: 22, height: 29, channels: 3, background: '#e51c2d' } }).png().toBuffer()
    const changed = await sharp(original).composite([{ input: patch, left: 45, top: 72 }]).png().toBuffer()
    const file = await io.saveFile(changed, 'changed-logo.png')
    return { io, product: { ...product, assets: [...textProduct().assets, { ...asset, file }] } }
  }

  it.each([
    { status: 'different', complete: true, defect: 'none', difference: 'MINI与SO之间多了空格，MINI略大' },
    { status: 'different', complete: true, defect: 'none', difference: '提手开口透出照片背景，笑脸弧线间距略有不同' },
    { status: 'different', complete: true, difference: '商品Logo中的MINISO显示为MINI SO' },
    { status: 'different', complete: true, defect: 'wrong-wordmark', wordmark: 'MINI\nSO', difference: '品牌文字被换行' },
    { status: 'uncertain', complete: true, defect: 'none', difference: '' },
    { status: 'uncertain', complete: false, defect: 'none', difference: '无法确认提手细节' },
  ])('does not request human review without a clear business defect: $status / $difference', async (review) => {
    const { io, product } = await changedLogoProduct()
    const source = cases[0]
    const model = await modelFixture([
      { text: '', observations: [{ kind: source.kind, scope: 'product', description: source.description, box: source.box }] },
      review,
      { findings: [{ ...finding('logo-consistency', source.description, 'suspected'), assetId: 'image', box: source.box,
        logoCheck: { kind: 'standard', referenceId: 'approved-miniso' } }] },
    ])
    try {
      const result = await inspectProduct(product, await approvedOptions(model.url, io))
      expect(result.findings).toEqual([])
      expect(result.retryable).toBe(false)
      expect(model.requests).toHaveLength(3)
    } finally { await model.close() }
  })

  it.each([
    { withBox: true, ocr: 'MINI SOÚ' }, { withBox: false, ocr: 'MINI SOÚ' },
    { withBox: false, ocr: 'MINI SOう' }, { withBox: false, ocr: 'MINI SOし' },
    { withBox: false, ocr: 'MINI ソSO' },
  ])('reuses an approved source observation after localization shifts with candidate box=$withBox and OCR=$ocr', async ({ withBox, ocr }) => {
    const { io, product } = await changedLogoProduct()
    const box = { x: 34, y: 15, width: 104, height: 130 }
    const description = `左上角红色购物袋Logo，白色文字为${ocr}`
    const model = await modelFixture([
      { text: '', observations: [{ kind: 'logo', scope: 'product', description, box }] },
      { status: 'same', complete: true, difference: '' },
      { findings: [
        { ...finding('typo', ocr, 'suspected'), assetId: 'image', ...(withBox ? { box } : {}) },
        { ...finding('logo-consistency', description, 'suspected'), assetId: 'image', ...(withBox ? { box } : {}),
          logoCheck: { kind: 'standard', referenceId: 'approved-miniso' } },
      ] },
    ])
    try {
      const result = await inspectProduct(product, await approvedOptions(model.url, io))
      expect(result.findings).toEqual([])
      expect(result.retryable).toBe(false)
      expect(model.requests).toHaveLength(3)
    } finally { await model.close() }
  })

  it.each([
    { method: 'pixels', brandFirst: true }, { method: 'pixels', brandFirst: false },
    { method: 'visual', brandFirst: true }, { method: 'visual', brandFirst: false },
  ] as const)('does not leave a duplicate inner brand unchecked after $method approval with brandFirst=$brandFirst', async ({ method, brandFirst }) => {
    const { io, product } = await (method === 'pixels' ? approvedMainProduct() : changedLogoProduct())
    const source = cases[0]
    const logo = { kind: source.kind, scope: 'product', description: source.description, box: source.box }
    const brand = { kind: 'brand', scope: 'product', description: 'MINI SO', box: { x: 50, y: 72, width: 76, height: 70 } }
    const model = await modelFixture([
      { text: 'MINI SO', observations: brandFirst ? [brand, logo] : [logo, brand] },
      ...(method === 'visual' ? [{ status: 'same', complete: true, difference: '' }] : []),
      { findings: [
        { ...finding('logo-consistency', brand.description, 'suspected'), assetId: 'image', box: brand.box,
          logoCheck: { kind: 'standard', referenceId: 'approved-miniso' } },
        { ...finding('typo', brand.description, 'suspected'), assetId: 'image', box: brand.box },
      ] },
    ])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, { ...await approvedOptions(model.url, io),
        beforeModel: async (input) => { inputs.push(input) } })
      expect(result.findings).toEqual([])
      expect(result.retryable).toBe(false)
      expect(model.requests).toHaveLength(method === 'pixels' ? 2 : 3)
      const assessment = JSON.parse(inputs.find(input => input.phase === 'assess')!.userText) as {
        assets: { assetId: string; logoVerification?: { method: string; box: typeof source.box }[] }[]
      }
      expect(assessment.assets.find(asset => asset.assetId === 'image')?.logoVerification).toMatchObject([
        { method, box: { x: 36, y: 40, width: 99, height: 117 } },
      ])
    } finally { await model.close() }
  })

  it.each([true, false])('does not request authorization for fragments of a verified house Logo with box=%s', async (withBox) => {
    const { io, product } = await approvedMainProduct()
    const source = cases[0]
    const outside = { x: 180, y: 80, width: 30, height: 20 }
    const independentBrand = 'ACME品牌Logo'
    const model = await modelFixture([
      { text: 'MINI SO U', observations: [
        { kind: source.kind, scope: 'product', description: source.description, box: source.box },
        { kind: 'brand', scope: 'product', description: independentBrand, box: outside },
      ] },
      { findings: [
        { ...finding('infringement', source.description, 'needs-evidence'), assetId: 'image', ...(withBox ? { box: source.box } : {}),
          authorization: { kind: 'brand', subject: 'MINI', quote: 'MINI SO U' } },
        { ...finding('infringement', independentBrand, 'needs-evidence'), assetId: 'image', box: outside,
          authorization: { kind: 'brand', subject: 'ACME', quote: independentBrand } },
      ] },
    ])
    try {
      const result = await inspectProduct(product, await approvedOptions(model.url, io))
      expect(result.findings).toMatchObject([{ ruleId: 'infringement', status: 'needs-evidence',
        summary: '请确认是否有“ACME”的授权', evidence: { quote: independentBrand, box: outside } }])
      expect(result.findings).toHaveLength(1)
      expect(result.retryable).toBe(false)
    } finally { await model.close() }
  })

  it('checks a neighboring independent symbol while dismissing a contained brand allegation', async () => {
    const { io, product } = await approvedMainProduct()
    const source = cases[0]
    const inside = { x: 50, y: 72, width: 76, height: 70 }
    const outside = { x: 145, y: 80, width: 20, height: 20 }
    const quote = '购物袋旁额外的独立笑脸'
    const model = await modelFixture([
      { text: 'MINI SO', observations: [
        { kind: 'brand', scope: 'product', description: 'MINI SO', box: inside },
        { kind: source.kind, scope: 'product', description: source.description, box: source.box },
        { kind: 'layout', scope: 'product', description: quote, box: outside },
      ] },
      { findings: [
        { ...finding('logo-consistency', 'MINI SO', 'suspected'), assetId: 'image', box: inside,
          logoCheck: { kind: 'standard', referenceId: 'approved-miniso' } },
        { ...finding('logo-consistency', quote, 'suspected'), assetId: 'image', box: outside,
          logoCheck: { kind: 'extra-symbol', box: outside } },
      ] },
    ])
    try {
      const result = await inspectProduct(product, await approvedOptions(model.url, io))
      expect(result.findings).toMatchObject([{ ruleId: 'logo-consistency', status: 'suspected', evidence: { quote, box: outside } }])
      expect(result.retryable).toBe(false)
      expect(model.requests).toHaveLength(2)
    } finally { await model.close() }
  })

  it('does not request Logo review for neighboring brand text without a visible defect', async () => {
    const { io, product } = await approvedMainProduct()
    const source = cases[0]
    const outside = [{ x: 136, y: 80, width: 20, height: 20 }, { x: 180, y: 80, width: 20, height: 20 }]
    const model = await modelFixture([
      { text: 'MINI SO', observations: [
        ...outside.map(box => ({ kind: 'brand', scope: 'product', description: 'MINI SO', box })),
        { kind: source.kind, scope: 'product', description: source.description, box: source.box },
        { kind: 'brand', scope: 'product', description: 'MINI SO', box: { x: 50, y: 72, width: 76, height: 70 } },
      ] },
      { findings: [] },
    ])
    try {
      const result = await inspectProduct(product, await approvedOptions(model.url, io))
      expect(result.findings).toEqual([])
      expect(result.retryable).toBe(false)
    } finally { await model.close() }
  })

  it.each([false, true])('checks a changed Logo directly against the configured standard with repeated assessment claim=%s', async (repeated) => {
    const { io, product } = await changedLogoProduct()
    const source = cases[0]
    const repeatedClaim = { ...finding('logo-consistency', source.description, 'suspected'), assetId: 'image', box: source.box,
      summary: 'Logo与标准图案不一致', logoCheck: { kind: 'standard', referenceId: 'approved-miniso' } }
    const model = await modelFixture([
      { text: '', observations: [{ kind: source.kind, scope: 'product', description: source.description, box: source.box }] },
      { status: 'different', complete: true, defect: 'wrong-wordmark', wordmark: 'INISO', difference: 'Logo第一行左侧字母缺少白色笔画' },
      { findings: repeated ? [finding('other-brand', 'NIKE'), repeatedClaim] : [] },
    ])
    try {
      const inputs: ComplianceModelInput[] = []
      const configuration = await approvedOptions(model.url, io)
      const result = await inspectProduct(product, { ...configuration, beforeModel: async (input) => { inputs.push(input) } })
      expect(inputs.map(input => input.phase)).toEqual(['recognize', 'recognize', 'assess'])
      expect(inputs[1]?.images).toHaveLength(3)
      expect(inputs[1]?.images[0]?.box).toEqual({ x: 36, y: 40, width: 99, height: 117 })
      expect(inputs[1]?.images[2]?.box).toEqual({ x: 0, y: 0, width: 800, height: 800 })
      expect(result.findings.filter(item => item.ruleId === 'logo-consistency')).toMatchObject([
        { status: 'suspected', summary: 'Logo存在明显错误：Logo第一行左侧字母缺少白色笔画', evidence: { assetId: 'image' } },
      ])
      expect(result.findings.filter(item => item.ruleId === 'logo-consistency')).toHaveLength(1)
      expect(result.findings.filter(item => item.ruleId === 'other-brand')).toMatchObject(repeated ? [
        { status: 'issue', evidence: { assetId: 'text', quote: 'NIKE' } },
      ] : [])
      expect(result.findings.some(item => item.ruleId === 'source-coverage')).toBe(false)
      expect(model.requests).toHaveLength(3)
    } finally { await model.close() }
  })

  it('names every configured Logo standard to the assessment even when no Logo matched one', async () => {
    const { io, product } = await changedLogoProduct()
    const description = '左上角红色购物袋图形Logo'
    const box = { x: 35, y: 65, width: 100, height: 95 }
    const model = await modelFixture([
      { text: '', observations: [{ kind: 'logo', scope: 'product', description, box }] },
      { status: 'uncertain', complete: true, defect: 'none', difference: '' },
      { findings: [] },
    ])
    try {
      const inputs: ComplianceModelInput[] = []
      await inspectProduct(product, { ...await approvedOptions(model.url, io), beforeModel: async (input) => { inputs.push(input) } })
      const assessment = JSON.parse(inputs.find(input => input.phase === 'assess')!.userText) as {
        logoStandards?: string[]
        assets: { logoVerification?: unknown }[]
      }
      expect(assessment.logoStandards).toEqual(['approved-miniso'])
      expect(assessment.assets.some(asset => asset.logoVerification !== undefined)).toBe(false)
    } finally { await model.close() }
  })

  it('omits the Logo standard list when none is configured', async () => {
    const model = await modelFixture([{ text: 'MINISO', observations: [{ kind: 'text', scope: 'product', description: 'MINISO' }] }, { findings: [] }])
    try {
      const io = memoryIo()
      const file = await io.saveFile(await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), 'plain.png')
      const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId, relativePath: 'plain.png', kind: 'image', part: 'unclassified', file, width: 10, height: 10 }] }
      const inputs: ComplianceModelInput[] = []
      await inspectProduct(product, { ...options(model.url, io), beforeModel: async (input) => { inputs.push(input) } })
      expect(JSON.parse(inputs.find(input => input.phase === 'assess')!.userText)).not.toHaveProperty('logoStandards')
    } finally { await model.close() }
  })

  it.each(['automatic', 'assessment'] as const)('uses the complete localized Logo and original image for an %s standard review', async (source) => {
    const { io, product } = await changedLogoProduct()
    const box = { x: 35, y: 65, width: 100, height: 95 }
    const description = source === 'automatic' ? '左上角红色MINISO购物袋Logo' : '左上角红色品牌Logo'
    const candidate = { ...finding('logo-consistency', description, 'suspected'), assetId: 'image', box,
      logoCheck: { kind: 'standard', referenceId: 'approved-miniso' } }
    const review = { status: 'different', complete: true, defect: 'wrong-wordmark', wordmark: 'INISO', difference: '第一行左侧白色笔画缺失，提手完整' }
    const assessment = { findings: source === 'assessment' ? [candidate] : [] }
    const model = await modelFixture([
      { text: '', observations: [{ kind: 'logo', scope: 'product', description, box }] },
      ...(source === 'automatic' ? [review, assessment] : [assessment, review]),
    ])
    try {
      const inputs: ComplianceModelInput[] = []
      const result = await inspectProduct(product, {
        ...await approvedOptions(model.url, io), beforeModel: async (input) => { inputs.push(input) },
      })
      const input = inputs.find(item => item.system.includes('直接对照商品Logo'))
      expect(input?.images).toHaveLength(3)
      expect(input?.images[0]?.box).toEqual({ x: 36, y: 40, width: 99, height: 117 })
      expect(input?.images[2]?.box).toEqual({ x: 0, y: 0, width: 800, height: 800 })
      expect(result.findings.filter(item => item.ruleId === 'logo-consistency')).toMatchObject([
        { summary: 'Logo存在明显错误：第一行左侧白色笔画缺失，提手完整' },
      ])
      expect(result.findings.some(item => item.ruleId === 'source-coverage')).toBe(false)
    } finally { await model.close() }
  })

  it.each(['same', 'different'] as const)('does not request human review for an inconclusive %s response', async (status) => {
    const { io, product } = await changedLogoProduct()
    const source = cases[0]
    const model = await modelFixture([
      { text: '', observations: [{ kind: source.kind, scope: 'product', description: source.description, box: source.box }] },
      { status, complete: false, difference: '画面未显示完整提手，无法比较' },
      { findings: [] },
    ])
    try {
      const result = await inspectProduct(product, await approvedOptions(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'logo-consistency')).toEqual([])
      expect(result.findings.some(item => item.ruleId === 'source-coverage')).toBe(false)
      expect(result.retryable).toBe(false)
    } finally { await model.close() }
  })

  it('screens an unlocalized Logo with the original image without requiring human review', async () => {
    const io = memoryIo()
    const bytes = await readFile(new URL('./fixtures/logo/main-8.png', import.meta.url))
    const data = await sharp(bytes).extract({ left: 45, top: 40, width: 90, height: 117 }).png().toBuffer()
    const file = await io.saveFile(data, 'cut-logo.png')
    const box = { x: 0, y: 0, width: 90, height: 117 }
    const description = '红色MINISO购物袋Logo'
    const product: ComplianceProduct = { ...textProduct(), assets: [{ id: 'image' as ComplianceAssetId,
      relativePath: 'main/cut-logo.png', kind: 'image', part: 'main', file, width: 90, height: 117 }] }
    const model = await modelFixture([
      { text: '', observations: [{ kind: 'logo', scope: 'product', description, box }] },
      { findings: [{ ...finding('logo-consistency', description, 'suspected'), assetId: 'image', box,
        logoCheck: { kind: 'standard', referenceId: 'approved-miniso' } }] },
      { status: 'uncertain', complete: false, defect: 'none', difference: '' },
    ])
    try {
      const result = await inspectProduct(product, await approvedOptions(model.url, io))
      expect(model.requests).toHaveLength(3)
      expect(result.findings.filter(item => item.ruleId === 'logo-consistency')).toEqual([])
      expect(result.findings.some(item => item.ruleId === 'source-coverage')).toBe(false)
      expect(result.retryable).toBe(false)
    } finally { await model.close() }
  })

  it('rejects cancellation during an awaited standard Logo comparison', async () => {
    const { io, product } = await changedLogoProduct()
    const source = cases[0]
    const controller = new AbortController()
    const model = await modelFixture([
      { text: '', observations: [{ kind: source.kind, scope: 'product', description: source.description, box: source.box }] },
      'fixture-wait',
    ], (raw) => {
      if ((raw.match(/"type":"image_url"/gu) ?? []).length === 3) controller.abort(new Error('stop Logo standard review'))
    })
    try {
      const configuration = await approvedOptions(model.url, io)
      await expect(inspectProduct(product, { ...configuration, signal: controller.signal })).rejects.toThrow('stop Logo standard review')
      expect(model.requests).toHaveLength(2)
    } finally { await model.close() }
  })

  it('does not infer a Logo size conflict from estimated boxes without matched standards', async () => {
    const io = memoryIo()
    const reference = await readFile(new URL('./fixtures/logo/reference.png', import.meta.url))
    const bytes = await sharp({ create: { width: 800, height: 800, channels: 3, background: 'white' } })
      .composite([{ input: reference, left: 36, top: 40 }, { input: reference, left: 236, top: 40 }]).png().toBuffer()
    const file = await io.saveFile(bytes, 'equal-logos.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [
      { id: 'image' as ComplianceAssetId, relativePath: 'main/1.png', part: 'main', kind: 'image', file, width: 800, height: 800 },
    ] }
    const left = { x: 36, y: 40, width: 99, height: 117 }
    const right = { x: 236, y: 40, width: 66, height: 78 }
    const leftQuote = '左侧红色购物袋Logo，文字MINISO'
    const rightQuote = '右侧红色购物袋Logo，文字MINISO'
    const model = await modelFixture([{ text: '', observations: [
      { kind: 'logo', scope: 'product', description: leftQuote, box: left },
      { kind: 'logo', scope: 'product', description: rightQuote, box: right },
    ] }, { findings: [{ ...finding('logo-consistency', leftQuote, 'suspected'), assetId: 'image', box: left,
      summary: '两处Logo大小不同', logoCheck: { kind: 'comparison', parameter: 'relative-size',
        left: { assetId: 'image', quote: leftQuote, box: left },
        right: { assetId: 'image', quote: rightQuote, box: right },
      },
    }] }])
    try {
      const result = await inspectProduct(product, { ...options(model.url, io), limits: { ...limits, tileWidth: 900, tileHeight: 900 },
        logoComparison: { settings, references: [], sizeToleranceRatio: 0.05, claimPaddingPixels: 8 } })
      expect(result.findings.filter(item => item.ruleId === 'logo-consistency')).toEqual([])
      expect(result.findings.some(item => item.ruleId === 'source-coverage')).toBe(false)
      expect(result.retryable).toBe(false)
      expect(model.requests).toHaveLength(2)
    } finally { await model.close() }
  })

  it.each([false, true])('does not rename a verified whole-Logo observation as an extra symbol with independent outside evidence=%s', async (independentOutside) => {
    const io = memoryIo()
    const reference = await readFile(new URL('./fixtures/logo/reference.png', import.meta.url))
    const refined = { x: 64, y: 74, width: 177, height: 209 }
    const source = { x: 62, y: 62, width: independentOutside ? 250 : 180, height: independentOutside ? 230 : 215 }
    const outside = { x: 260, y: 180, width: 20, height: 20 }
    const quote = '左上角红色购物袋形标识，白色文字为“MINISO”，其下有一张白色小脸图形'
    const outsideQuote = '购物袋旁额外的独立笑脸与MINISO字样连用'
    const logo = await sharp(reference).resize(refined.width, refined.height).png().toBuffer()
    const smile = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><circle cx="10" cy="10" r="9" fill="white" stroke="black"/><circle cx="7" cy="7" r="1"/><circle cx="13" cy="7" r="1"/><path d="M5 11 Q10 17 15 11" fill="none" stroke="black"/></svg>')
    const bytes = await sharp({ create: { width: 320, height: 320, channels: 3, background: 'white' } }).composite([
      { input: logo, left: refined.x, top: refined.y },
      ...(independentOutside ? [{ input: smile, left: outside.x, top: outside.y }] : []),
    ]).png().toBuffer()
    const file = await io.saveFile(bytes, 'sku.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [
      { id: 'image' as ComplianceAssetId, relativePath: 'sku/3.png', part: 'sku', kind: 'image', file, width: 320, height: 320 },
    ] }
    const model = await modelFixture([{ text: '', observations: [
      { kind: 'logo', scope: 'product', description: quote, box: source },
      ...(independentOutside ? [{ kind: 'layout', scope: 'product', description: outsideQuote, box: outside }] : []),
    ] }, { findings: [
      { ...finding('logo-consistency', quote, 'suspected'), assetId: 'image',
        summary: 'SKU图Logo下多出独立笑脸图案', logoCheck: { kind: 'extra-symbol', box: source } },
      ...(independentOutside ? [{ ...finding('logo-consistency', outsideQuote, 'suspected'), assetId: 'image', box: outside,
        summary: '独立笑脸与MINISO连用', logoCheck: { kind: 'extra-symbol', box: outside } }] : []),
    ] }])
    try {
      const inputs: ComplianceModelInput[] = []
      const configuration = await approvedOptions(model.url, io)
      const result = await inspectProduct(product, { ...configuration, beforeModel: async (input) => { inputs.push(input) } })
      const assessment = inputs.find(input => input.phase === 'assess')
      const submitted = JSON.parse(assessment?.userText ?? '{}') as { assets: Array<{ logoVerification: Array<{ box: typeof refined }> }> }
      const matched = submitted.assets[0]?.logoVerification[0]?.box
      expect(matched).toBeDefined()
      // The source observation extends above the matched pixels, as in the recorded SKU image.
      expect(matched?.y).toBeGreaterThan(source.y)
      expect(result.findings.filter(item => item.ruleId === 'logo-consistency')).toHaveLength(independentOutside ? 1 : 0)
      expect(result.findings.filter(item => item.ruleId === 'logo-consistency')).toMatchObject(independentOutside
        ? [{ status: 'suspected', evidence: { quote: outsideQuote, box: outside } }] : [])
      expect(result.findings.some(item => item.evidence.quote === quote)).toBe(false)
      expect(result.retryable).toBe(false)
      expect(model.requests).toHaveLength(2)
    } finally { await model.close() }
  })

  it('rejects a separately boxed internal Logo graphic as an independent smile', async () => {
    const { io, product } = await approvedMainProduct()
    const source = cases[0]
    const inside = { x: 45, y: 106, width: 83, height: 27 }
    const quote = 'SO☺'
    const model = await modelFixture([{ text: quote, observations: [
      { kind: source.kind, scope: 'product', description: source.description, box: source.box },
      { kind: 'text', scope: 'product', description: quote, box: inside },
    ] }, { findings: [{ ...finding('logo-consistency', quote, 'suspected'), assetId: 'image', box: inside,
      summary: '独立笑脸与MINISO连用', logoCheck: { kind: 'extra-symbol', box: inside },
    }] }])
    try {
      const result = await inspectProduct(product, await approvedOptions(model.url, io))
      expect(result.findings).toEqual([])
      expect(model.requests).toHaveLength(2)
    } finally { await model.close() }
  })

  it('does not certify shifted brand text by finding an approved Logo beside its region', async () => {
    const { io, product } = await approvedMainProduct()
    const shifted = { x: 80, y: 50, width: 100, height: 100 }
    const outside = { x: 150, y: 90, width: 16, height: 16 }
    const quote = 'MINISO购物袋及旁侧文字“SOU”'
    const model = await modelFixture([{ text: 'SOU', observations: [
      { kind: 'brand', scope: 'product', description: quote, box: shifted },
      { kind: 'text', scope: 'product', description: 'SOU', box: outside },
    ] }, { findings: [{ ...finding('typo', quote, 'suspected'), typoCheck: { text: 'SOU', correction: 'SO' }, assetId: 'image', box: shifted, summary: '旁侧字母疑似拼写有误' }] },
    { status: 'confirmed', text: 'SOU', correction: 'SO' },
    ])
    try {
      const result = await inspectProduct(product, await approvedOptions(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'typo')).toMatchObject([
        { status: 'suspected', evidence: { assetId: 'image', quote: 'SOU' } },
      ])
      expect(result.findings.filter(item => item.ruleId === 'logo-consistency')).toEqual([])
      expect(result.findings.some(item => item.ruleId === 'source-coverage')).toBe(false)
      expect(result.retryable).toBe(false)
      expect(model.requests).toHaveLength(3)
    } finally { await model.close() }
  })

  it.each([true, false])('does not extend a matched Logo exemption to outside text in a broad parent observation with separate text=%s', async (separateText) => {
    const { io, product } = await approvedMainProduct()
    const broad = { x: 30, y: 35, width: 140, height: 125 }
    const outside = { x: 150, y: 90, width: 16, height: 16 }
    const quote = 'MINISO购物袋，右侧文字“SOU”'
    const model = await modelFixture([{ text: 'SOU', observations: [
      { kind: 'brand', scope: 'product', description: quote, box: broad },
      ...(separateText ? [{ kind: 'text', scope: 'product', description: 'SOU', box: outside }] : []),
    ] }, { findings: [{ ...finding('typo', quote, 'suspected'), typoCheck: { text: 'SOU', correction: 'SO' }, assetId: 'image', box: broad, textQuote: 'SOU',
      summary: '旁侧字母疑似拼写有误' }] }, { status: 'confirmed', text: 'SOU', correction: 'SO' }])
    try {
      const result = await inspectProduct(product, await approvedOptions(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'typo')).toMatchObject([
        { status: 'suspected', evidence: { assetId: 'image', quote: 'SOU' } },
      ])
      expect(result.findings.some(item => item.ruleId === 'source-coverage')).toBe(false)
      expect(model.requests).toHaveLength(3)
    } finally { await model.close() }
  })

  it('does not create a spelling task without a unique cited region', async () => {
    const { io, product } = await approvedMainProduct()
    const source = { x: 34, y: 15, width: 104, height: 130 }
    const outside = { x: 180, y: 55, width: 80, height: 30 }
    const model = await modelFixture([{ text: '', observations: [
      { kind: 'logo', scope: 'product', description: '左上角红色购物袋Logo，文字MINI SOU', box: source },
      { kind: 'brand', scope: 'product', description: '右侧字样SOU', box: outside },
    ] }, { findings: [{ ...finding('typo', 'SOU', 'suspected'), typoCheck: { text: 'SOU', correction: 'SO' }, assetId: 'image', summary: '右侧文字疑似拼写错误' }] },
    { status: 'confirmed', text: 'SOU', correction: 'SO' }])
    try {
      const result = await inspectProduct(product, await approvedOptions(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'typo')).toEqual([])
      expect(result.retryable).toBe(false)
    } finally { await model.close() }
  })

  it.each([
    { kind: 'brand', box: { x: 80, y: 50, width: 100, height: 100 } },
    { kind: 'logo', box: cases[0].box },
  ])('keeps independently recorded Japanese beside a mixed $kind Logo observation', async ({ kind, box }) => {
    const { io, product } = await approvedMainProduct()
    const quote = 'ソフト'
    const outside = { x: 200, y: 50, width: 80, height: 30 }
    const model = await modelFixture([{ text: 'ソフト', observations: [
      { kind, scope: 'product', description: 'MINISO购物袋，旁侧文字“ソフト”', box },
      { kind: 'text', scope: 'product', description: quote, box: outside },
    ] }, { findings: [] }, { status: 'confirmed', text: quote }])
    try {
      const result = await inspectProduct(product, await approvedOptions(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'japanese')).toMatchObject([
        { status: 'issue', evidence: { assetId: 'image', quote, box: outside } },
      ])
      expect(model.requests).toHaveLength(3)
    } finally { await model.close() }
  })

  it('keeps independent Japanese text beside a wide Logo observation', async () => {
    const { io, product } = await approvedMainProduct()
    const quote = 'ソフト'
    const outside = { x: 200, y: 50, width: 80, height: 30 }
    const box = { x: 30, y: 35, width: 140, height: 125 }
    const model = await modelFixture([{ text: 'MINISO ソフト', observations: [
      { kind: 'brand', scope: 'product', description: '红色购物袋Logo及文字“MINISO ソフト”', box },
      { kind: 'text', scope: 'product', description: quote, box: outside },
    ] }, { findings: [] }, { status: 'confirmed', text: quote }])
    try {
      const result = await inspectProduct(product, await approvedOptions(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'japanese')).toMatchObject([{ status: 'issue', evidence: { quote, box: outside } }])
      expect(model.requests).toHaveLength(3)
    } finally { await model.close() }
  })

  it('retains an independently located smile outside the matched Logo region', async () => {
    const io = memoryIo()
    const source = cases[0]
    const bytes = await readFile(new URL('./fixtures/logo/main-2.png', import.meta.url))
    const file = await io.saveFile(await sharp(bytes).extend({ right: 640, bottom: 600, background: 'white' }).png().toBuffer(), 'main.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [
      { id: 'image' as ComplianceAssetId, relativePath: 'main/1.png', part: 'main', kind: 'image', file, width: 800, height: 800 },
    ] }
    const outside = { x: 145, y: 80, width: 20, height: 20 }
    const quote = '购物袋旁额外的独立笑脸与MINISO字样连用'
    const model = await modelFixture([{ text: '', observations: [
      { kind: source.kind, scope: 'product', description: source.description, box: source.box },
      { kind: 'layout', scope: 'product', description: quote, box: outside },
    ] }, { findings: [{ ...finding('logo-consistency', quote, 'suspected'), assetId: 'image', box: outside,
      summary: '独立笑脸与MINISO连用', logoCheck: { kind: 'extra-symbol', box: outside },
    }] }])
    try {
      const result = await inspectProduct(product, await approvedOptions(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'logo-consistency')).toMatchObject([
        { status: 'suspected', evidence: { assetId: 'image', quote, box: outside } },
      ])
      expect(result.findings.some(item => item.ruleId === 'source-coverage')).toBe(false)
      expect(model.requests).toHaveLength(2)
    } finally { await model.close() }
  })

  it('keeps Japanese text outside the matched Logo region in the report', async () => {
    const io = memoryIo()
    const source = cases[0]
    const bytes = await readFile(new URL('./fixtures/logo/main-2.png', import.meta.url))
    const file = await io.saveFile(await sharp(bytes).extend({ right: 640, bottom: 600, background: 'white' }).png().toBuffer(), 'main.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [
      { id: 'image' as ComplianceAssetId, relativePath: 'main/1.png', part: 'main', kind: 'image', file, width: 800, height: 800 },
    ] }
    const outside = { x: 140, y: 170, width: 16, height: 20 }
    const model = await modelFixture([{ text: 'ソフト', observations: [
      { kind: source.kind, scope: 'product', description: source.description, box: source.box },
      { kind: 'text', scope: 'product', description: 'ソフト', box: outside },
    ] }, { findings: [] }, { status: 'confirmed', text: 'ソフト' }])
    try {
      const result = await inspectProduct(product, await approvedOptions(model.url, io))
      expect(result.findings.filter(item => item.ruleId === 'japanese')).toMatchObject([
        { status: 'issue', evidence: { assetId: 'image', quote: 'ソフト', box: outside } },
      ])
      expect(model.requests).toHaveLength(3)
    } finally { await model.close() }
  })
})

describe('standard wordmark measurements', { timeout: 30_000 }, () => {
  const settings: LogoMatchSettings = {
    sampleWidth: 128, colorTolerance: 0.16, maxForegroundColorDistance: 0.04, minPartHeightRatio: 0.5, pixelThreshold: 0.1,
    maxDifferenceRatio: 0.025, localWindowSize: 16, maxLocalDifferenceRatio: 0.15, searchPaddingRatio: 0.5,
    minSourceWidth: 32, maxAspectRatioError: 0.08, maxSearchPixels: 500_000, alignmentSearchPixels: 2, minRegionOverlapRatio: 0.6,
  }
  const standard = { width: 1440, height: 1440, box: { x: 55, y: 58, width: 317, height: 71 } }

  async function wordmark(width: number, color: readonly [number, number, number]): Promise<Buffer> {
    const { data, info } = await sharp(await readFile(new URL('./fixtures/logo/wordmark.png', import.meta.url)))
      .resize({ width }).raw().toBuffer({ resolveWithObject: true })
    for (let offset = 0; offset < data.length; offset += 4) data.set(color, offset)
    return await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer()
  }

  it.each([
    { name: 'the standard 800×800 placement', left: 31, top: 32, width: 176, color: [226, 0, 26] as const, expected: [] },
    { name: 'a moved Logo', left: 80, top: 60, width: 176, color: [226, 0, 26] as const,
      expected: [{ ruleId: 'logo-presence-position', summary: /^Logo左上角在\(\d+, \d+\)，800×800主图的标准位置是\(31, 32\)$/u }] },
    { name: 'an enlarged Logo', left: 31, top: 32, width: 240, color: [226, 0, 26] as const,
      expected: [{ ruleId: 'logo-consistency', summary: /^Logo大小是\d+×\d+像素，800×800主图的标准是176×39像素$/u }] },
    { name: 'an off-standard red', left: 31, top: 32, width: 176, color: [241, 37, 53] as const,
      expected: [{ ruleId: 'logo-consistency', summary: /^Logo颜色是RGB\(24\d,3\d,5\d\)，标准色是RGB\(226,0,26\)$/u }] },
  ])('measures $name on a main image scaled from the 1440×1440 standard', async ({ left, top, width, color, expected }) => {
    const io = memoryIo()
    const image = await sharp({ create: { width: 800, height: 800, channels: 3, background: '#ffffff' } })
      .composite([{ input: await wordmark(width, color), left, top }]).jpeg({ quality: 90 }).toBuffer()
    const file = await io.saveFile(image, 'main.jpg')
    const product: ComplianceProduct = { ...textProduct(), assets: [
      { id: 'image' as ComplianceAssetId, relativePath: 'main/1.jpg', part: 'main', kind: 'image', file, width: 800, height: 800 },
    ] }
    const referenceFile = await io.saveFile(await wordmark(317, [226, 0, 26]), 'wordmark.png')
    const template = await prepareLogoReference('miniso-wordmark', await wordmark(317, [226, 0, 26]), settings, limits.maxImagePixels)
    const box = { x: left - 4, y: top - 4, width: width + 8, height: Math.round(width * 71 / 317) + 8 }
    const model = await modelFixture([
      { text: 'MINISO', observations: [{ kind: 'logo', scope: 'product', description: '左上角红色MINISO字母标', box }] },
      { findings: [] },
    ])
    try {
      const result = await inspectProduct(product, { ...options(model.url, io), limits: { ...limits, tileWidth: 900, tileHeight: 900 },
        logoComparison: { settings, references: [{ file: referenceFile, template }], sizeToleranceRatio: 0.05, claimPaddingPixels: 8,
          placements: [standard], placementTolerancePixels: 4 } })
      const matchers = expected.map((item): { ruleId: string; summary: unknown } => ({
        ruleId: item.ruleId, summary: expect.stringMatching(item.summary) }))
      expect(result.findings.map(item => ({ ruleId: item.ruleId, summary: item.summary }))).toEqual(matchers)
      expect(result.findings.every(item => item.status === 'issue' && item.evidence.assetId === 'image')).toBe(true)
      expect(model.requests).toHaveLength(2)
    } finally { await model.close() }
  })

  it('leaves the size and position of a main image whose aspect ratio has no standard to the model', async () => {
    const io = memoryIo()
    const image = await sharp({ create: { width: 800, height: 500, channels: 3, background: '#ffffff' } })
      .composite([{ input: await wordmark(240, [226, 0, 26]), left: 80, top: 60 }]).png().toBuffer()
    const file = await io.saveFile(image, 'main.png')
    const product: ComplianceProduct = { ...textProduct(), assets: [
      { id: 'image' as ComplianceAssetId, relativePath: 'main/1.png', part: 'main', kind: 'image', file, width: 800, height: 500 },
    ] }
    const template = await prepareLogoReference('miniso-wordmark', await wordmark(317, [226, 0, 26]), settings, limits.maxImagePixels)
    const model = await modelFixture([
      { text: 'MINISO', observations: [{ kind: 'logo', scope: 'product', description: '左上角红色MINISO字母标',
        box: { x: 76, y: 56, width: 248, height: 62 } }] },
      { findings: [] },
    ])
    try {
      const result = await inspectProduct(product, { ...options(model.url, io), limits: { ...limits, tileWidth: 900, tileHeight: 900 },
        logoComparison: { settings, references: [{ file: await io.saveFile(await wordmark(317, [226, 0, 26]), 'wordmark.png'), template }],
          sizeToleranceRatio: 0.05, claimPaddingPixels: 8, placements: [standard], placementTolerancePixels: 4 } })
      expect(result.findings).toEqual([])
    } finally { await model.close() }
  })
})
