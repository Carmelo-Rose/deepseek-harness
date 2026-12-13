/** Local-media integration and plan validation for the hat-reference workflow. */

import { spawn } from 'node:child_process'
import { access, mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hatVideoPrompt, parseHatPlan, remakeHat } from '../src/hat-remake.ts'
import type { ResolvedConfig } from '../src/generation.ts'
import type { HatRemakeProgress } from '../src/hat-remake.ts'
import { bootHatRemakeComposition, findExecutable } from './hat-remake.harness.ts'

const PLAN = {
  supported: true,
  reason: '',
  productDescription: 'dark green cotton cap with a small white mountain emblem',
  motionPrompt: '0-10s: the presenter turns toward the window and raises one hand.',
  keyFrameSeconds: [5],
}

const ffmpegCommand = findExecutable('ffmpeg')
const ffprobeCommand = findExecutable('ffprobe')
const mediaIt = it.skipIf(ffmpegCommand === undefined || ffprobeCommand === undefined)
const originalFetch = globalThis.fetch

let context: Context | undefined
let testRoot: string | undefined

interface Fixture {
  readonly source: Awaited<ReturnType<Context['attachments']['saveFile']>>
  readonly product: Awaited<ReturnType<Context['attachments']['saveImage']>>
  readonly nativeVideo: Buffer
  readonly productPng: Buffer
  readonly ffmpeg: string
  readonly ffprobe: string
}

interface VendorCalls {
  analysis: number
  images: Array<Record<string, unknown>>
  videos: Array<Record<string, unknown>>
  videoAudioRefs: string[] | undefined
}

afterEach(async () => {
  const active = context
  context = undefined
  try {
    await active?.fiber.dispose()
  } finally {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    if (testRoot !== undefined) await rm(testRoot, { recursive: true, force: true })
    testRoot = undefined
  }
})

describe('hat reference plan', () => {
  it('accepts the strict plan fields and rejects malformed or unsupported plans', () => {
    expect(parseHatPlan(JSON.stringify(PLAN))).toEqual(PLAN)
    expect(parseHatPlan(`\`\`\`json\n${JSON.stringify(PLAN)}\n\`\`\``)).toEqual(PLAN)
    expect(() => parseHatPlan(JSON.stringify({ ...PLAN, surprise: true }))).toThrow()
    expect(() => parseHatPlan(JSON.stringify({ ...PLAN, keyFrameSeconds: [1, 2, 3] }))).toThrow()
    expect(() => parseHatPlan(JSON.stringify({ ...PLAN, keyFrameSeconds: [9.6] }))).toThrow()
    expect(() => parseHatPlan('{')).toThrow()
    expect(() => parseHatPlan(JSON.stringify({ ...PLAN, supported: false, reason: 'multiple cuts' })))
      .toThrow('hat-remake: unsupported source: multiple cuts')
  })

  it('keeps replacement scope and audio-replacement intent in the generation prompt', () => {
    const prompt = hatVideoPrompt('green cap', '0-10s: turns left.', 2, 'keep hands visible')
    expect(prompt).toContain('Authoritative replacement head-worn hat: green cap')
    expect(prompt).toContain('References 1 through 2 are corrected chronological presenter frames')
    expect(prompt).toContain('Do not invent dialogue; generated audio will be replaced with the original recording.')
    expect(prompt).toContain('Additional requests within this scope: keep hands visible')
  })
})

describe('hat reference through real Loader services and local FFmpeg', () => {
  mediaIt.each([
    { label: 'replaces generated audio with the source recording', sourceAudioHz: 440, expectAudio: true },
    { label: 'drops generated audio when the source is silent', sourceAudioHz: undefined, expectAudio: false },
  ])('$label', async ({ sourceAudioHz, expectAudio }) => {
    const fixture = await bootFixture({
      sourceDuration: 10,
      ...(sourceAudioHz === undefined ? {} : { sourceAudioHz }),
      nativeAudioHz: 880,
    })
    const calls = stubVendors(fixture, PLAN)
    const subprocess = context!.get('subprocess')!
    const spawnSpy = vi.spyOn(subprocess, 'spawn')
    const progress: HatRemakeProgress[] = []
    const result = await remakeHat(context!, resolvedConfig(fixture), {
      source: fixture.source,
      product: fixture.product,
      startSeconds: 0,
      notes: 'keep hands visible',
    }, new AbortController().signal, value => progress.push(value))

    const outputPath = context!.attachments.fileHostPath(result)
    if (outputPath === undefined) throw new Error('hat-remake output is unavailable in the Host')
    const output = await inspectVideo(fixture.ffprobe, outputPath)
    expect(output.format.duration).toBeGreaterThanOrEqual(9.75)
    expect(output.format.duration).toBeLessThanOrEqual(10.25)
    expect(output.streams.some(stream => stream.codec_type === 'video')).toBe(true)
    expect(output.streams.some(stream => stream.codec_type === 'audio')).toBe(expectAudio)
    expect(calls.analysis).toBe(1)
    expect(calls.images).toHaveLength(2)
    expect(calls.videos).toHaveLength(1)
    expect(calls.videos[0]).toMatchObject({ duration: 10, resolution: '480p', aspectRatio: 'landscape' })
    expect(calls.videoAudioRefs?.length ?? 0).toBe(expectAudio ? 1 : 0)
    expect(progress.at(-1)?.remake.stage).toBe('review')
    expect(progress.at(-1)?.remake.sourceStartSeconds).toBe(0)
    expect(progress.some(value => value.remake.referencePrompt !== undefined)).toBe(true)
    const imageUrls = calls.images[0]?.images
    if (!Array.isArray(imageUrls) || typeof imageUrls[1] !== 'string') throw new Error('missing product reference')
    expect(imageUrls[1]).toMatch(/^data:image\/jpeg;base64,/u)
    const inlineProduct = await context!.attachments.saveImage({
      mediaType: 'image/jpeg', data: Buffer.from(imageUrls[1].split(',')[1]!, 'base64'),
    })
    expect(Math.max(inlineProduct.width, inlineProduct.height)).toBeLessThanOrEqual(1536)
    await expectTempWorkspacesRemoved(spawnSpy.mock.calls.map(([spec]) => spec.cwd))

    if (expectAudio) {
      const decoded = await runBinary(fixture.ffmpeg, [
        '-v', 'error', '-ss', '1', '-i', outputPath, '-t', '2', '-map', '0:a:0',
        '-ac', '1', '-ar', '24000', '-f', 's16le', 'pipe:1',
      ])
      expect(toneMagnitude(decoded, 24_000, 440)).toBeGreaterThan(400)
      expect(toneMagnitude(decoded, 24_000, 440)).toBeGreaterThan(toneMagnitude(decoded, 24_000, 880) * 4)
    }
  })

  mediaIt('rejects a short source before calling any external generation service', async () => {
    const fixture = await bootFixture({ sourceDuration: 8, sourceAudioHz: 440, nativeAudioHz: 880 })
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const spawnSpy = vi.spyOn(context!.get('subprocess')!, 'spawn')

    await expect(remakeHat(context!, resolvedConfig(fixture), {
      source: fixture.source, product: fixture.product, startSeconds: 0, notes: '',
    }, new AbortController().signal, () => undefined)).rejects.toThrow('source must contain ten seconds')

    expect(fetch).not.toHaveBeenCalled()
    await expectTempWorkspacesRemoved(spawnSpy.mock.calls.map(([spec]) => spec.cwd))
  })

  mediaIt('requires video-provider credentials before allocating media work or calling analysis', async () => {
    const fixture = await bootFixture({ sourceDuration: 10, sourceAudioHz: 440, nativeAudioHz: 880 })
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const spawnSpy = vi.spyOn(context!.get('subprocess')!, 'spawn')
    const config = { ...resolvedConfig(fixture) }
    delete config.apiKey

    await expect(remakeHat(context!, config, {
      source: fixture.source, product: fixture.product, startSeconds: 0, notes: '',
    }, new AbortController().signal, () => undefined)).rejects.toThrow('missing API key')

    expect(fetch).not.toHaveBeenCalled()
    expect(spawnSpy).not.toHaveBeenCalled()
  })

  mediaIt('requires MiniMax H3 before allocating media work when only Wan is enabled', async () => {
    const fixture = await bootFixture({ sourceDuration: 10, sourceAudioHz: 440, nativeAudioHz: 880 })
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const spawnSpy = vi.spyOn(context!.get('subprocess')!, 'spawn')
    const config = { ...resolvedConfig(fixture), model: 'wan-3.0', enabledModels: ['wan-3.0'] }

    await expect(remakeHat(context!, config, {
      source: fixture.source, product: fixture.product, startSeconds: 0, notes: '',
    }, new AbortController().signal, () => undefined)).rejects.toThrow('MiniMax H3 must be enabled')

    expect(fetch).not.toHaveBeenCalled()
    expect(spawnSpy).not.toHaveBeenCalled()
  })

  mediaIt('stops before vendor analysis when the clip exceeds the shared inline limit', async () => {
    const fixture = await bootFixture({ sourceDuration: 10, sourceAudioHz: 440, nativeAudioHz: 880, maxInlineBase64Bytes: 1 })
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const spawnSpy = vi.spyOn(context!.get('subprocess')!, 'spawn')

    await expect(remakeHat(context!, resolvedConfig(fixture), {
      source: fixture.source, product: fixture.product, startSeconds: 0, notes: '',
    }, new AbortController().signal, () => undefined)).rejects.toThrow('configured inline limit')

    expect(fetch).not.toHaveBeenCalled()
    await expectTempWorkspacesRemoved(spawnSpy.mock.calls.map(([spec]) => spec.cwd))
  })

  mediaIt('stops before image and video generation when the analysis plan rejects the clip', async () => {
    const fixture = await bootFixture({ sourceDuration: 10, sourceAudioHz: 440, nativeAudioHz: 880 })
    const calls = stubVendors(fixture, { ...PLAN, supported: false, reason: 'two separate shots' })
    const spawnSpy = vi.spyOn(context!.get('subprocess')!, 'spawn')

    await expect(remakeHat(context!, resolvedConfig(fixture), {
      source: fixture.source, product: fixture.product, startSeconds: 0, notes: '',
    }, new AbortController().signal, () => undefined)).rejects.toThrow('unsupported source: two separate shots')

    expect(calls.analysis).toBe(1)
    expect(calls.images).toHaveLength(0)
    expect(calls.videos).toHaveLength(0)
    await expectTempWorkspacesRemoved(spawnSpy.mock.calls.map(([spec]) => spec.cwd))
  })

  mediaIt('cancels analysis and removes its local working directory', async () => {
    const fixture = await bootFixture({ sourceDuration: 10, sourceAudioHz: 440, nativeAudioHz: 880 })
    let entered!: () => void
    const analysisEntered = new Promise<void>((resolve) => { entered = resolve })
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      if (requestUrl(input).endsWith('/chat/completions')) {
        entered()
        return await new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal
          if (signal?.aborted) reject(new Error('test cancellation'))
          else if (signal != null) signal.addEventListener('abort', () => {
            reject(new Error('test cancellation'))
          }, { once: true })
          else reject(new Error('analysis request did not carry a cancellation signal'))
        })
      }
      return new Response('unexpected request', { status: 404 })
    })
    vi.stubGlobal('fetch', fetch)
    const spawnSpy = vi.spyOn(context!.get('subprocess')!, 'spawn')
    const controller = new AbortController()
    const pending = remakeHat(context!, resolvedConfig(fixture), {
      source: fixture.source, product: fixture.product, startSeconds: 0, notes: '',
    }, controller.signal, () => undefined)
    await analysisEntered
    controller.abort(new DOMException('test cancellation', 'AbortError'))

    await expect(pending).rejects.toThrow()
    expect(fetch).toHaveBeenCalledTimes(1)
    await expectTempWorkspacesRemoved(spawnSpy.mock.calls.map(([spec]) => spec.cwd))
  })
})

async function bootFixture(input: {
  sourceDuration: number
  sourceAudioHz?: number
  nativeAudioHz?: number
  maxInlineBase64Bytes?: number
}): Promise<Fixture> {
  if (ffmpegCommand === undefined || ffprobeCommand === undefined) throw new Error('FFmpeg tools are unavailable')
  testRoot = await mkdtemp(join(tmpdir(), 'dsh-hat-remake-loader-'))
  const home = join(testRoot, 'dsh-home')
  const fixtureDir = join(testRoot, 'media')
  await mkdir(fixtureDir, { recursive: true })
  const sourcePath = join(fixtureDir, 'source.mp4')
  const nativePath = join(fixtureDir, 'generated-native.mp4')
  const productPath = join(fixtureDir, 'product.png')
  await makeVideo(ffmpegCommand, sourcePath, input.sourceDuration, input.sourceAudioHz)
  await makeVideo(ffmpegCommand, nativePath, 10, input.nativeAudioHz)
  await makeProductImage(ffmpegCommand, productPath)

  context = await bootHatRemakeComposition({
    root: testRoot,
    dshHome: home,
    cwd: testRoot,
    ffmpegCommand,
    ffprobeCommand,
    providers: {
      image: { baseUrl: 'http://image.example', apiKey: 'test-image-key', timeoutMs: 30_000, maxAttempts: 1 },
      analysis: {
        baseUrl: 'http://omni.example/v1', apiKey: 'test-omni-key', model: 'test-omni',
        timeoutMs: 30_000, supportsAudio: false,
        ...(input.maxInlineBase64Bytes === undefined ? {} : { maxInlineBase64Bytes: input.maxInlineBase64Bytes }),
      },
      video: {
        baseUrl: 'http://video.example/generate', resultUrl: 'http://video.example/result',
        apiKey: 'test-video-key', replyType: 'json', timeoutMs: 30_000,
      },
    },
  })

  const source = await context.attachments.saveFile({ data: await readFile(sourcePath), name: 'source.mp4' })
  const product = await context.attachments.saveImage({ data: await readFile(productPath), mediaType: 'image/png', name: 'product.png' })
  return {
    source,
    product,
    nativeVideo: await readFile(nativePath),
    productPng: await readFile(productPath),
    ffmpeg: ffmpegCommand,
    ffprobe: ffprobeCommand,
  }
}

function resolvedConfig(fixture: Fixture): ResolvedConfig {
  return {
    baseUrl: 'http://video.example/generate',
    resultUrl: 'http://video.example/result',
    apiKey: 'test-video-key',
    apiKeyEnv: 'UNUSED_TEST_VIDEO_KEY',
    model: 'minimax-h3',
    enabledModels: ['minimax-h3', 'wan-3.0'],
    maxReferenceVideoBytes: 8_000_000,
    maxRequestBytes: 32_000_000,
    replyType: 'json',
    timeoutMs: 30_000,
    submissionTimeoutMs: 120_000,
    pollIntervalMs: 1,
    maxVideoBytes: 8_000_000,
    maxSourceBytes: 8_000_000,
    ffmpegCommand: fixture.ffmpeg,
    ffprobeCommand: fixture.ffprobe,
    registerTool: true,
  }
}

function stubVendors(fixture: Fixture, plan: Record<string, unknown>): VendorCalls {
  const calls: VendorCalls = { analysis: 0, images: [], videos: [], videoAudioRefs: undefined }
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = requestUrl(input)
    if (url.endsWith('/chat/completions')) {
      calls.analysis += 1
      const body = parseRequestJson(init) as { messages?: Array<{ content?: unknown }> }
      const content = JSON.stringify(body.messages ?? [])
      if (!content.includes('data:video/mp4;base64,') || !content.includes('data:image/')) {
        return Response.json({ error: 'expected inline local clip and product image' }, { status: 400 })
      }
      return Response.json({ choices: [{ message: { content: JSON.stringify(plan) } }] })
    }
    if (url.endsWith('/v1/api/generate')) {
      const body = parseBody(init)
      calls.images.push(body)
      if (!Array.isArray(body.images) || body.images.length !== 2) {
        return Response.json({ error: 'expected source frame and product photo' }, { status: 400 })
      }
      return Response.json({ url: 'http://cdn.example/corrected.png' })
    }
    if (url === 'http://cdn.example/corrected.png') {
      const body = new Uint8Array(fixture.productPng.byteLength)
      body.set(fixture.productPng)
      return new Response(body, { headers: { 'content-type': 'image/png' } })
    }
    if (url === 'http://video.example/generate') {
      const body = parseBody(init)
      calls.videos.push(body)
      calls.videoAudioRefs = Array.isArray(body.audios) ? body.audios.filter((value): value is string => typeof value === 'string') : undefined
      if (body.duration !== 10 || body.resolution !== '480p') {
        return Response.json({ error: 'expected fixed ten-second 480p preview' }, { status: 400 })
      }
      return Response.json({ status: 'succeeded', results: [{ url: 'http://cdn.example/native.mp4' }] })
    }
    if (url === 'http://cdn.example/native.mp4') {
      const body = new Uint8Array(fixture.nativeVideo.byteLength)
      body.set(fixture.nativeVideo)
      return new Response(body, { headers: { 'content-type': 'video/mp4' } })
    }
    return new Response(`unexpected external request: ${url}`, { status: 404 })
  }))
  return calls
}

async function makeVideo(executable: string, path: string, duration: number, audioHz?: number): Promise<void> {
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `color=c=blue:s=160x120:r=15:d=${String(duration)}`,
  ]
  if (audioHz !== undefined) args.push('-f', 'lavfi', '-i', `sine=frequency=${String(audioHz)}:sample_rate=24000:duration=${String(duration)}`)
  args.push('-map', '0:v:0')
  if (audioHz !== undefined) args.push('-map', '1:a:0')
  args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-t', String(duration))
  if (audioHz !== undefined) args.push('-c:a', 'aac', '-b:a', '48k')
  args.push('-movflags', '+faststart', path)
  await runBinary(executable, args)
}

async function makeProductImage(executable: string, path: string): Promise<void> {
  await runBinary(executable, [
    '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=64x64',
    '-frames:v', '1', path,
  ])
}

async function inspectVideo(executable: string, path: string): Promise<{
  format: { duration: number }
  streams: Array<{ codec_type: string }>
}> {
  const result = await runBinary(executable, [
    '-v', 'error', '-protocol_whitelist', 'file,pipe', '-show_format', '-show_streams', '-of', 'json', path,
  ])
  const parsed = JSON.parse(result.toString('utf8')) as {
    format: { duration: string | number }
    streams: Array<{ codec_type: string }>
  }
  return { format: { duration: Number(parsed.format.duration) }, streams: parsed.streams }
}

function toneMagnitude(pcm: Buffer, sampleRate: number, frequency: number): number {
  const sampleCount = Math.floor(pcm.byteLength / 2)
  let real = 0
  let imaginary = 0
  for (let index = 0; index < sampleCount; index += 1) {
    const sample = pcm.readInt16LE(index * 2)
    const phase = (2 * Math.PI * frequency * index) / sampleRate
    real += sample * Math.cos(phase)
    imaginary -= sample * Math.sin(phase)
  }
  return (2 * Math.hypot(real, imaginary)) / sampleCount
}

async function expectTempWorkspacesRemoved(directories: readonly (string | undefined)[]): Promise<void> {
  const unique = [...new Set(directories.filter((value): value is string => value !== undefined))]
  expect(unique.length).toBeGreaterThan(0)
  for (const directory of unique) {
    await expect(access(directory)).rejects.toMatchObject({ code: 'ENOENT' })
  }
}

async function runBinary(executable: string, args: readonly string[]): Promise<Buffer> {
  return await new Promise<Buffer>((resolve, reject) => {
    const child = spawn(executable, [...args], { stdio: ['ignore', 'pipe', 'pipe'] })
    const stdout: Uint8Array[] = []
    const stderr: Uint8Array[] = []
    child.stdout.on('data', (chunk: Uint8Array) => stdout.push(chunk))
    child.stderr.on('data', (chunk: Uint8Array) => stderr.push(chunk))
    child.once('error', reject)
    child.once('close', (code) => {
      if (code !== 0) reject(new Error(`${executable} exited ${String(code)}: ${Buffer.concat(stderr).toString('utf8')}`))
      else resolve(Buffer.concat(stdout))
    })
  })
}

function parseBody(init: RequestInit | undefined): Record<string, unknown> {
  return parseRequestJson(init) as Record<string, unknown>
}

function parseRequestJson(init: RequestInit | undefined): unknown {
  if (typeof init?.body !== 'string') throw new Error('expected a JSON request body')
  const parsed: unknown = JSON.parse(init.body)
  return parsed
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}
