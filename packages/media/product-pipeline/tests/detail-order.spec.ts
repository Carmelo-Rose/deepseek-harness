import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { SaveImageAttachment, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { CloudMainRun } from '../src/cloud-main.ts'
import type { PreparedArticleSource } from '../src/prepare.ts'
import { DetailOrderFailure, orderHatDetails } from '../src/detail-order.ts'
import { detailPageSources, runImagesBranch } from '../src/images.ts'
import { loadProductTemplate } from '../src/template.ts'
import { ProductPipelineStateFailure } from '../src/job-state-error.ts'

const roots: string[] = []
afterEach(async () => {
  vi.unstubAllGlobals()
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

async function fixture(names = ['front', 'crown', 'brim', 'strap']) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-detail-order-'))
  roots.push(root)
  const candidates: PreparedArticleSource[] = []
  for (const [index, name] of names.entries()) {
    const master = join(root, name + '.jpg')
    const bytes = await sharp({ create: { width: 40, height: 30, channels: 3,
      background: ['#dd2222', '#22dd22', '#2222dd', '#dddd22'][index % 4] ?? '#dd2222' } }).jpeg().toBuffer()
    await sharp(bytes).toFile(master)
    candidates.push({
      source: { path: master, name: name + '.jpg', stem: name, hash: name, size: bytes.length, mtimeMs: 0 },
      master, foreground: bytes, skuForeground: bytes,
      metric: { lab: [50, 0, 0], coverage: 0.8, edgeRatio: 0.5, box: { left: 0, top: 0, width: 1, height: 1 } },
    })
  }
  const onModelInput = vi.fn(async () => {})
  const saveImage = vi.fn(async (input: SaveImageAttachment): Promise<ImageAttachmentRef> => ({
    attachmentId: AttachmentId('detail-' + (input.name ?? 'reference')), mediaType: input.mediaType,
    width: 40, height: 30, bytes: input.data.length,
    ...(input.name === undefined ? {} : { name: input.name }),
  }))
  const cloud: CloudMainRun = {
    config: {
      model: 'image-model', prompt: 'main', promptVersion: 'v1', concurrency: 2,
      referenceMaxEdge: 100, referenceJpegQuality: 90, sourceVisionMaxTokens: 321, classificationVersion: 'v1',
      classifier: { enabled: true, baseUrl: 'https://detail.example/v3/', model: 'vision', apiKeyEnv: 'DETAIL_TEST_KEY',
        minConfidence: 0.7, timeoutMs: 10_000 },
    },
    resolveClassifierCredential: async () => 'test-key',
    vendor: { generate: vi.fn(), resume: vi.fn() },
    attachments: { saveImage, readImage: vi.fn() },
    onModelInput, deadline: Date.now() + 60_000,
  }
  return { candidates, cloud, onModelInput, saveImage }
}

function vision(parts: readonly string[]) {
  let index = 0
  const fetch = vi.fn(async () => Response.json({ choices: [{ message: {
    content: JSON.stringify({ part: parts[index++], confidence: 0.95 }),
  } }] }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

describe('automatic hat detail order', () => {
  it('orders shuffled parts and uses the crown for the banner, with logged references before requests', async () => {
    const { candidates, cloud, onModelInput, saveImage } = await fixture()
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      const index = fetch.mock.calls.length - 1
      expect(url).toBe('https://detail.example/v3/chat/completions')
      expect(onModelInput).toHaveBeenCalledTimes(index + 1)
      const input = cloud.onModelInput === undefined ? undefined : onModelInput.mock.calls[index]
      expect(input).toBeDefined()
      const body: unknown = JSON.parse(typeof init.body === 'string' ? init.body : '{}')
      expect(body).toMatchObject({ model: 'vision', max_tokens: 321 })
      const reference = saveImage.mock.calls[index]?.[0]
      expect(JSON.stringify(body)).toContain(Buffer.from(reference?.data ?? []).toString('base64'))
      return Response.json({ choices: [{ message: {
        content: JSON.stringify({ part: ['front', 'crown', 'brim', 'strap'][index], confidence: 0.95 }),
      } }] })
    })
    vi.stubGlobal('fetch', fetch)
    const ordered = await orderHatDetails(candidates, cloud, new AbortController().signal)
    const page = detailPageSources(ordered)
    expect({ grid: page.grid.map(file => basename(file)), hero: basename(page.hero) }).toEqual({
      grid: ['brim.jpg', 'front.jpg', 'strap.jpg', 'crown.jpg'], hero: 'crown.jpg',
    })
    expect(onModelInput.mock.calls).toHaveLength(4)
  })

  it('chooses the preferred candidate per part and excludes unrecognized interiors', async () => {
    const { candidates, cloud } = await fixture(['front', 'front-alternate', 'interior', 'crown', 'brim', 'strap'])
    vision(['front', 'front', 'unknown', 'crown', 'brim', 'strap'])
    expect((await orderHatDetails(candidates, cloud, new AbortController().signal)).map(file => basename(file)))
      .toEqual(['brim.jpg', 'front.jpg', 'strap.jpg', 'crown.jpg'])
  })

  it('requires manual ordering for missing parts instead of substituting another part', async () => {
    const { candidates, cloud } = await fixture()
    vision(['front', 'front', 'brim', 'strap'])
    await expect(orderHatDetails(candidates, cloud, new AbortController().signal)).rejects.toThrow('missing reliable crown')
  })

  it.each([
    { part: 'crown', confidence: 0.4 },
    { part: 'unknown', confidence: 0.95 },
    { part: 'top', confidence: 0.95 },
    { part: 'crown', confidence: 2 },
  ])('rejects unreliable or invalid decisions: %j', async (decision) => {
    const { candidates, cloud } = await fixture(['crown'])
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ choices: [{ message: { content: JSON.stringify(decision) } }] })))
    await expect(orderHatDetails(candidates, cloud, new AbortController().signal)).rejects.toBeInstanceOf(DetailOrderFailure)
  })

  it.each([
    () => new Response('unavailable', { status: 503 }),
    () => Response.json({ choices: [] }),
    () => Response.json({ choices: [{ message: { content: 'not JSON' } }] }),
    () => Response.json({ unexpected: true }),
    () => { throw new Error('transport failed') },
  ])('reports vendor failures with manual recovery instructions', async (response) => {
    const { candidates, cloud } = await fixture()
    vi.stubGlobal('fetch', vi.fn(async () => response()))
    await expect(orderHatDetails(candidates, cloud, new AbortController().signal)).rejects.toThrow('name x_1 through x_4')
  })

  it('sends thinking:disabled only when the classifier config opts in', async () => {
    const { candidates, cloud } = await fixture(['crown'])
    const bodies: unknown[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(typeof init.body === 'string' ? init.body : '{}'))
      return Response.json({ choices: [{ message: { content: '{"part":"crown","confidence":0.95}' } }] })
    }))
    await orderHatDetails(candidates, cloud, new AbortController().signal).catch(() => undefined)
    await orderHatDetails(candidates, {
      ...cloud, config: { ...cloud.config, classifier: { ...cloud.config.classifier, disableThinking: true } },
    }, new AbortController().signal).catch(() => undefined)
    expect(bodies[0]).not.toHaveProperty('thinking')
    expect(bodies[1]).toMatchObject({ thinking: { type: 'disabled' }, max_tokens: 321 })
  })

  it('retries a token-exhausted empty answer once, then names the token limit instead of bad JSON', async () => {
    const { candidates, cloud } = await fixture(['crown'])
    const truncated = () => Response.json({ choices: [{ message: { content: '' }, finish_reason: 'length' }] })
    const fetch = vi.fn()
      .mockImplementationOnce(async () => truncated())
      .mockImplementationOnce(async () => Response.json({ choices: [{ message: { content: '{"part":"crown","confidence":0.95}' } }] }))
    vi.stubGlobal('fetch', fetch)
    await expect(orderHatDetails(candidates, cloud, new AbortController().signal)).rejects.toThrow('missing reliable brim')
    expect(fetch).toHaveBeenCalledTimes(2)
    fetch.mockReset().mockImplementation(async () => truncated())
    const failure: unknown = await orderHatDetails(candidates, cloud, new AbortController().signal).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(DetailOrderFailure)
    expect((failure as Error).message).toContain('crown.jpg: vision ran out of tokens before answering')
    expect((failure as Error).message).not.toContain('invalid JSON')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('requires enabled vision and authoritative credentials before submitting', async () => {
    const { candidates, cloud } = await fixture()
    const fetch = vision([])
    await expect(orderHatDetails(candidates, {
      ...cloud, config: { ...cloud.config, classifier: { ...cloud.config.classifier, enabled: false } },
    }, new AbortController().signal)).rejects.toThrow('enable angleVisionEnabled')
    await expect(orderHatDetails(candidates, {
      ...cloud, resolveClassifierCredential: async () => undefined,
    }, new AbortController().signal)).rejects.toThrow('configure DETAIL_TEST_KEY')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('propagates cancellation and input recording failures without submitting a request', async () => {
    const { candidates, cloud } = await fixture()
    const fetch = vision([])
    const controller = new AbortController()
    controller.abort(new Error('task cancelled'))
    await expect(orderHatDetails(candidates, cloud, controller.signal)).rejects.toThrow('task cancelled')
    await expect(orderHatDetails(candidates, {
      ...cloud, onModelInput: async () => { throw new Error('recording failed') },
    }, new AbortController().signal)).rejects.toThrow('recording failed')
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('hat detail page composition', () => {
  async function render(mode: 'automatic' | 'named' | 'missing' | 'state-failure' | 'no-crops') {
    const { candidates } = await fixture()
    const first = candidates[0]
    if (first === undefined) throw new Error('missing fixture')
    const ordered = [candidates[2], candidates[0], candidates[3], candidates[1]].flatMap(item => item === undefined ? [] : [item.master])
    const orderAutomaticDetails = vi.fn(async () => {
      if (mode === 'missing') throw new DetailOrderFailure('missing reliable crown')
      if (mode === 'state-failure') throw new ProductPipelineStateFailure('classification input', new Error('disk full'))
      return ordered
    })
    const templateRoot = fileURLToPath(new URL('../templates/hat-closeup-ulzzang-v2', import.meta.url))
    const loaded = await loadProductTemplate(templateRoot)
    if (loaded.detail === undefined) throw new Error('missing fixture detail design')
    const template = { ...loaded, modelSlots: {}, detail: {
      ...loaded.detail, slots: loaded.detail.slots.filter(slot => slot[3] !== 'model'),
    } }
    const representative = { path: first.master, metric: first.metric }
    const result = await runImagesBranch({
      classification: { colors: [{ rank: 0, lab: first.metric.lab, representative, members: [representative] }],
        details: mode === 'no-crops' ? [] : candidates.map(item => ({ path: item.master, metric: item.metric })), warnings: [] },
      prepared: candidates,
      namedDetails: mode === 'named' ? candidates.map(item => item.source) : [],
      template, templateRoot, baseName: 'hat', stagingRoot: join(first.master, '..', 'rendered'),
      imageGeneration: { generate: vi.fn() }, attachments: { readImage: vi.fn() },
      signal: new AbortController().signal, paidSlotConcurrency: 1, onlySlots: ['10'], orderAutomaticDetails,
    })
    return { result, orderAutomaticDetails, output: join(first.master, '..', 'rendered', 'images', 'hat_10.jpg') }
  }

  it('renders four semantically ordered cells and the crown banner', async () => {
    const { result, orderAutomaticDetails, output } = await render('automatic')
    expect(result.failedSlots).toEqual([])
    expect(orderAutomaticDetails).toHaveBeenCalledTimes(1)
    const { data, info } = await sharp(output).raw().toBuffer({ resolveWithObject: true })
    const pixel = (x: number, y: number) => {
      const start = (y * info.width + x) * info.channels
      return [...data.subarray(start, start + 3)]
    }
    const samples = [pixel(180, 550), pixel(570, 550), pixel(180, 830), pixel(570, 830)]
    expect(samples.map(rgb => rgb.map(value => value > 100))).toEqual([
      [false, false, true], [true, false, false], [true, true, false], [false, true, false],
    ])
    const hero = pixel(700, 230)
    expect(hero[1]).toBeGreaterThan(hero[0] ?? 255)
    expect(hero[1]).toBeGreaterThan(hero[2] ?? 255)
  })

  it.each(['named', 'no-crops'] as const)('preserves %s selection without invoking semantic ordering', async (mode) => {
    const { result, orderAutomaticDetails } = await render(mode)
    expect(result.failedSlots).toEqual([])
    expect(orderAutomaticDetails).not.toHaveBeenCalled()
  })

  it('reports an incomplete detail page while retaining the care page and calls vision once', async () => {
    const { result, orderAutomaticDetails } = await render('missing')
    expect(result.records.map(item => item.slot)).toContain('09')
    expect(result.failedSlots.map(item => item.slot)).toEqual(['10'])
    expect(result.failedSlots[0]?.reason).toContain('missing reliable crown')
    expect(orderAutomaticDetails).toHaveBeenCalledTimes(1)
  })

  it('propagates durable recording failures instead of treating them as a render retry', async () => {
    await expect(render('state-failure')).rejects.toBeInstanceOf(ProductPipelineStateFailure)
  })
})
