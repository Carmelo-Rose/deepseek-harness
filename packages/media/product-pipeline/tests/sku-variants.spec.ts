import { createHash } from 'node:crypto'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text as streamText } from 'node:stream/consumers'
import { describe, expect, it, onTestFinished } from 'vitest'
import sharp from 'sharp'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { SaveImageAttachment, StoredImageAttachment } from '@deepseek-ai/dsh-attachment'
import type { SourceImage } from '../src/prepare.ts'
import {
  assertSkuVariantPlanSources, classifySkuVariants, SKU_VARIANT_CLASSIFICATION_VERSION,
  skuVariantPlanSchema, SkuVariantClassificationFailure,
} from '../src/sku-variants.ts'
import type { SkuVariantClassifierOptions, SkuVariantModelInput } from '../src/sku-variants.ts'

function decision() {
  return {
    groups: [
      { representativeStem: 'blue-angle', memberStems: ['blue-front', 'blue-angle'],
        label: '黑帽／蓝色OM', evidence: '相同蓝色文字及图案，不同角度', confidence: 0.97 },
      { representativeStem: 'yellow-angle', memberStems: ['yellow-front', 'yellow-angle'],
        label: '黑帽／黄色OM', evidence: '相同黄色文字及图案，不同角度', confidence: 0.97 },
      { representativeStem: 'star-front', memberStems: ['star-front'],
        label: '黑帽／黄色星形', evidence: '黄色星形与黄色文字图案不同', confidence: 0.96 },
      { representativeStem: 'plain-front', memberStems: ['plain-front'],
        label: '黑帽／素款', evidence: '完整正面没有Logo，为真实素款', confidence: 0.96 },
    ],
    nonIdentifying: [{ stem: 'rear', reason: '完整背面没有可用于区分款式的Logo', confidence: 0.95 }],
    excludedDetails: [{ stem: 'detail', reason: '局部面料特写', confidence: 0.96 }],
    unresolved: [] as { stem: string; reason: string; confidence: number }[],
  }
}

async function fixture(answer: unknown = decision(), status = 200) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-sku-variants-'))
  onTestFinished(async () => { await rm(root, { recursive: true, force: true }) })
  const order: string[] = []
  const requests: { path: string | undefined; authorization: string | undefined; body: unknown }[] = []
  const server = createServer((request, response) => {
    void (async () => {
      requests.push({ path: request.url, authorization: request.headers.authorization,
        body: JSON.parse(await streamText(request)) })
      order.push('http')
      response.statusCode = status
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ choices: [{ message: {
        content: typeof answer === 'string' ? answer : JSON.stringify(answer),
      }, finish_reason: 'stop' }] }))
    })().catch((error: unknown) => {
      response.statusCode = 500
      response.end(error instanceof Error ? error.message : String(error))
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve() })
  })
  onTestFinished(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => { if (error) reject(error); else resolve() })
      server.closeAllConnections()
    })
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('fixture server has no assigned port')
  const sources: SourceImage[] = []
  for (const [index, stem] of ['yellow-front', 'yellow-angle', 'blue-front', 'blue-angle', 'star-front', 'plain-front', 'rear', 'detail'].entries()) {
    const marker = await sharp({ create: { width: 5, height: 4, channels: 3,
      background: stem.startsWith('blue') ? '#1870df' : '#e7c91b' } }).png().toBuffer()
    const bytes = await sharp({ create: { width: 80, height: 64, channels: 3, background: '#ffffff' } })
      .composite([
        { input: await sharp({ create: { width: 40, height: 30, channels: 3, background: '#141922' } }).png().toBuffer(), left: 20, top: 17 },
        ...stem === 'rear' || stem === 'plain-front' ? [] : [{ input: marker, left: 24 + index, top: 23 }],
      ]).png().toBuffer()
    const file = join(root, stem + '.png')
    await writeFile(file, bytes)
    const info = await stat(file)
    sources.push({ path: file, name: stem + '.png', stem, size: bytes.length,
      mtimeMs: info.mtimeMs, hash: createHash('sha256').update(bytes).digest('hex') })
  }
  const stored = new Map<string, StoredImageAttachment>()
  const inputs: SkuVariantModelInput[] = []
  const options: SkuVariantClassifierOptions = {
    sources, config: { enabled: true, baseUrl: `http://127.0.0.1:${address.port}/v1`,
      model: 'test-sku-vision', apiKeyEnv: 'DSH_TEST_SKU_VISION_KEY', minConfidence: 0.7,
      timeoutMs: 60_000, disableThinking: true },
    apiKey: 'resolved-test-key', maxTokens: 4096, maxSources: 60,
    referenceMaxEdge: 100, referenceJpegQuality: 95,
    signal: new AbortController().signal,
    attachments: {
      saveImage: async (input: SaveImageAttachment) => {
        order.push('save:' + (input.name ?? 'unnamed'))
        // Normalization changes the encoding; the logged reference must match the HTTP bytes.
        const data = await sharp(input.data).png().toBuffer()
        const metadata = await sharp(data).metadata()
        const ref = { attachmentId: AttachmentId(createHash('sha256').update(data).digest('hex')),
          mediaType: 'image/png' as const, bytes: data.length, width: metadata.width, height: metadata.height,
          ...(input.name === undefined ? {} : { name: input.name }) }
        stored.set(ref.attachmentId, { ref, data })
        return ref
      },
      readImage: async (ref) => {
        order.push('read:' + (ref.name ?? 'unnamed'))
        const image = stored.get(ref.attachmentId)
        if (image === undefined) throw new Error('fixture attachment not found')
        return image
      },
    },
    onModelInput: async (input) => { inputs.push(input); order.push('logged') },
  }
  return { options, sources, requests, inputs, order, stored }
}

describe('visual SKU variants', () => {
  it('keeps logo colours and patterns distinct, combines views, and retains a plain front without adding the rear as a SKU', async () => {
    const f = await fixture()
    const plan = await classifySkuVariants(f.options)
    expect(plan.groups.map(group => [group.rank, group.representativeStem, group.memberStems])).toEqual([
      [0, 'yellow-angle', ['yellow-front', 'yellow-angle']],
      [1, 'blue-angle', ['blue-front', 'blue-angle']],
      [2, 'star-front', ['star-front']], [3, 'plain-front', ['plain-front']],
    ])
    expect(plan).toMatchObject({ version: SKU_VARIANT_CLASSIFICATION_VERSION,
      nonIdentifying: [{ stem: 'rear' }], excludedDetails: [{ stem: 'detail' }] })
    expect(f.requests).toHaveLength(1)
    const request = f.requests[0]!
    expect(request).toMatchObject({ path: '/v1/chat/completions', authorization: 'Bearer resolved-test-key' })
    const body = request.body as {
      model: string
      max_tokens: number
      thinking: unknown
      messages: [
        { role: string; content: string },
        {
          role: string
          content: ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[]
        },
      ]
    }
    expect(body).toMatchObject({ model: f.options.config.model, max_tokens: f.options.maxTokens,
      thinking: { type: 'disabled' } })
    expect(body.messages[0].content).toContain('底色相同但黄色与蓝色Logo不同也必须是两个SKU')
    expect(body.messages[0].content).toContain('不能凭文件名相邻或拍摄顺序强行归组')
    expect(body.messages[0].content).toContain('各类confidence都表示当前类别判断与说明正确的把握')
    expect(body.messages[0].content).toContain('不是将该图分配给某个SKU的把握')
    expect(body.messages[0].content).toContain('无法归组本身不意味着nonIdentifying类别的置信度低')
    const content = body.messages[1].content
    expect(content.map(part => part.type)).toEqual(['text', ...f.sources.flatMap(() => ['text', 'image_url'])])
    const sentText = content.flatMap(part => part.type === 'text' ? [part.text] : [])
    expect(sentText[0]).toContain(`共${f.sources.length}张`)
    for (const [index, source] of f.sources.entries()) {
      expect(sentText[index + 1]).toContain(JSON.stringify(source.stem))
    }
    expect(f.inputs).toHaveLength(1)
    const recorded = f.inputs[0]!
    expect(recorded.prompt).toBe([body.messages[0].content, ...sentText].join('\n\n'))
    expect(recorded.sources.map(source => [source.stem, source.sourceHash]))
      .toEqual(f.sources.map(source => [source.stem, source.hash]))
    const sentImages = body.messages[1].content.flatMap(part => part.type === 'image_url' ? [part.image_url.url] : [])
    expect(sentImages).toHaveLength(f.sources.length)
    for (const [index, reference] of recorded.sources.entries()) {
      const image = f.stored.get(reference.referenceImage.attachmentId)!
      expect(sentImages[index]).toBe('data:' + reference.referenceImage.mediaType + ';base64,'
        + Buffer.from(image.data).toString('base64'))
    }
    expect(f.order.slice(-2)).toEqual(['logged', 'http'])
    expect(f.order.filter(value => value.startsWith('save:'))).toHaveLength(f.sources.length)
  })

  it.each([
    ['missing source', (value: ReturnType<typeof decision>) => { value.groups[0]!.memberStems.pop() }],
    ['duplicate source', (value: ReturnType<typeof decision>) => { value.groups[0]!.memberStems.push('yellow-front') }],
    ['unknown source', (value: ReturnType<typeof decision>) => { value.groups[0]!.memberStems.push('invented-stem') }],
    ['representative outside its group', (value: ReturnType<typeof decision>) => { value.groups[0]!.representativeStem = 'rear' }],
    ['low-confidence group', (value: ReturnType<typeof decision>) => { value.groups[0]!.confidence = 0.4 }],
    ['low-confidence rear exclusion', (value: ReturnType<typeof decision>) => { value.nonIdentifying[0]!.confidence = 0.4 }],
    ['low-confidence detail exclusion', (value: ReturnType<typeof decision>) => { value.excludedDetails[0]!.confidence = 0.4 }],
    ['unresolved variant', (value: ReturnType<typeof decision>) => {
      value.groups[0]!.memberStems.pop()
      value.unresolved.push({ stem: 'blue-angle', reason: '文字被遮挡，无法判断是否另一款', confidence: 0.4 })
    }],
  ] as const)('rejects %s without returning a publishable plan', async (_name, mutate) => {
    const answer = decision()
    mutate(answer)
    const f = await fixture(answer)
    await expect(classifySkuVariants(f.options)).rejects.toMatchObject({
      name: 'SkuVariantClassificationFailure', code: 'sku-classification-required',
    })
    expect(f.inputs).toHaveLength(1)
    expect(f.requests).toHaveLength(1)
  })

  it.each(['not JSON', { ...decision(), inventedField: true }, { ...decision(), groups: [] }])(
    'rejects invalid response fields %#', async (answer) => {
      const f = await fixture(answer)
      await expect(classifySkuVariants(f.options)).rejects.toBeInstanceOf(SkuVariantClassificationFailure)
    },
  )

  it('rejects disabled vision, a missing resolved key and an oversized inventory before admitting a request', async () => {
    const f = await fixture()
    for (const patch of [{ config: { ...f.options.config, enabled: false } }, { apiKey: undefined },
      { maxSources: f.sources.length - 1 }, { sources: [] }]) {
      await expect(classifySkuVariants({ ...f.options, ...patch })).rejects.toBeInstanceOf(SkuVariantClassificationFailure)
    }
    expect(f.requests).toEqual([])
    expect(f.inputs).toEqual([])
    expect(f.stored.size).toBe(0)
  })

  it('reports an HTTP failure after retaining its reconstructable input', async () => {
    const f = await fixture(decision(), 503)
    await expect(classifySkuVariants(f.options)).rejects.toThrow('HTTP 503')
    expect(f.order.slice(-2)).toEqual(['logged', 'http'])
    expect(f.inputs[0]!.sources).toHaveLength(f.sources.length)
  })

  it('stops before HTTP when input persistence fails', async () => {
    const f = await fixture()
    const failure = new Error('session event could not be flushed')
    await expect(classifySkuVariants({ ...f.options, onModelInput: async () => { throw failure } })).rejects.toBe(failure)
    expect(f.requests).toEqual([])
  })

  it('rejects changed and unreadable originals before HTTP', async () => {
    const f = await fixture()
    const source = f.sources[0]!
    await writeFile(source.path, 'changed original')
    await expect(classifySkuVariants(f.options)).rejects.toThrow('original changed since admission')
    await rm(source.path)
    await expect(classifySkuVariants(f.options)).rejects.toThrow('cannot read original')
    expect(f.requests).toEqual([])
  })

  it('keeps caller cancellation aborted and checks owner activity before submitting', async () => {
    const f = await fixture()
    const controller = new AbortController()
    const aborted = new Error('cancelled by owner')
    controller.abort(aborted)
    await expect(classifySkuVariants({ ...f.options, signal: controller.signal })).rejects.toBe(aborted)
    let ownerChecks = 0
    const archived = new Error('owner archived before submission')
    await expect(classifySkuVariants({ ...f.options,
      assertOwnerActive: () => { if (++ownerChecks > f.sources.length + 1) throw archived },
    })).rejects.toBe(archived)
    expect(f.inputs).toHaveLength(1)
    expect(f.requests).toEqual([])
  })

  it('validates restored assignments against the exact original inventory', async () => {
    const f = await fixture()
    const plan = await classifySkuVariants(f.options)
    expect(skuVariantPlanSchema.safeParse(plan).success).toBe(true)
    expect(() => { assertSkuVariantPlanSources(plan, [...f.sources, { stem: 'additional-original' }]) })
      .toThrow('additional-original')
    expect(() => { assertSkuVariantPlanSources(plan, f.sources.filter(source => source.stem !== 'rear')) }).toThrow('rear')
    expect(skuVariantPlanSchema.safeParse({ ...plan, groups: plan.groups.map(group => ({ ...group, rank: 1 })) }).success).toBe(false)
  })
})
