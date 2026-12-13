/** Optional live hat-remake test; run only with explicit media paths and provider keys. */

import { spawn } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, extname, join, relative, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it } from 'vitest'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { bootHatRemakeComposition, findExecutable } from './hat-remake.harness.ts'
import { remakeHat } from '../src/hat-remake.ts'
import type { HatRemakeProgress } from '../src/hat-remake.ts'
import type { ResolvedConfig } from '../src/generation.ts'
import type { Context } from '@deepseek-ai/cordis'

const sourcePath = process.env.HAT_REMAKE_SOURCE_VIDEO
const productPath = process.env.HAT_REMAKE_PRODUCT_IMAGE
const outputSetting = process.env.HAT_REMAKE_OUTPUT_DIR
const ffmpegCommand = findExecutable('ffmpeg')
const ffprobeCommand = findExecutable('ffprobe')
const outputPathSetting = outputSetting === undefined ? undefined : resolve(outputSetting)
const videoApiKeyEnv = process.env.GRSAI_API_KEY?.trim() ? 'GRSAI_API_KEY' : 'MONO_IMAGE_API_KEY'
const configured = sourcePath !== undefined && productPath !== undefined
  && existsSync(sourcePath) && existsSync(productPath)
  && !!process.env.MONO_IMAGE_BASE_URL?.trim()
  && !!process.env.MONO_IMAGE_API_KEY?.trim()
  && !!process.env.VIDEO_VISION_API_KEY?.trim()
  && !!process.env[videoApiKeyEnv]?.trim()
  && ffmpegCommand !== undefined && ffprobeCommand !== undefined
const liveIt = it.skipIf(!configured)

let context: Context | undefined
let testRoot: string | undefined
let controller: AbortController | undefined

afterEach(async () => {
  controller?.abort()
  controller = undefined
  const active = context
  context = undefined
  try {
    await active?.fiber.dispose()
  } finally {
    if (testRoot !== undefined) await rm(testRoot, { recursive: true, force: true })
    testRoot = undefined
  }
})

liveIt('runs a real analysis, reference correction, and 10-second video generation', { timeout: 20 * 60_000, retry: 0 }, async () => {
  if (sourcePath === undefined || productPath === undefined || ffmpegCommand === undefined || ffprobeCommand === undefined) {
    throw new Error('hat-remake e2e inputs were not configured')
  }
  const root = await mkdtemp(join(tmpdir(), 'dsh-hat-remake-live-'))
  testRoot = root
  const home = join(root, 'dsh-home')
  if (outputPathSetting !== undefined) await mkdir(outputPathSetting, { recursive: true })
  context = await bootHatRemakeComposition({
    root,
    dshHome: home,
    cwd: root,
    ffmpegCommand,
    ffprobeCommand,
    providers: {
      image: {
        baseUrl: process.env.MONO_IMAGE_BASE_URL,
        apiKeyEnv: 'MONO_IMAGE_API_KEY',
        model: process.env.MONO_IMAGE_MODEL,
        replyType: 'async',
        timeoutMs: 10 * 60_000,
        maxAttempts: 1,
      },
      analysis: {
        baseUrl: process.env.VIDEO_VISION_BASE_URL,
        apiKeyEnv: 'VIDEO_VISION_API_KEY',
        model: process.env.VIDEO_VISION_MODEL,
        supportsAudio: false,
        timeoutMs: 3 * 60_000,
      },
      video: {
        baseUrl: process.env.GRSAI_BASE_URL,
        resultUrl: process.env.GRSAI_RESULT_URL,
        apiKeyEnv: videoApiKeyEnv,
        model: process.env.GRSAI_MODEL ?? 'minimax-h3',
        timeoutMs: 20 * 60_000,
        maxSourceBytes: 100 * 1024 * 1024,
        maxVideoBytes: 512 * 1024 * 1024,
      },
    },
  })

  const sourceBytes = await readFile(sourcePath)
  const productBytes = await readFile(productPath)
  const source = await context.attachments.saveFile({ data: sourceBytes, name: basename(sourcePath) })
  const product = await context.attachments.saveImage({
    data: productBytes,
    mediaType: imageMediaType(productPath),
    name: basename(productPath),
  })
  const startSeconds = Number(process.env.HAT_REMAKE_START_SECONDS ?? '0')
  const notes = process.env.HAT_REMAKE_NOTES ?? ''
  const progress: HatRemakeProgress[] = []
  const config = resolvedVideoConfig(ffmpegCommand, ffprobeCommand)
  controller = new AbortController()
  const result = await remakeHat(context, config, { source, product, startSeconds, notes },
    AbortSignal.any([controller.signal, AbortSignal.timeout(19 * 60_000)]), (value) => {
      const previous = progress.at(-1)
      progress.push(value)
      if (previous?.remake.stage !== value.remake.stage) console.info(`hat preview: ${value.remake.stage}`)
      if (outputPathSetting !== undefined) {
        writeFileSync(join(outputPathSetting, 'checkpoints.json'), JSON.stringify(progress, null, 2))
      }
    })

  const outputDir = outputPathSetting ?? root
  const outputRelativeToTemp = relative(root, outputDir)
  if (outputPathSetting !== undefined
    && (outputRelativeToTemp === '' || !outputRelativeToTemp.startsWith(`..${sep}`))) {
    throw new Error('HAT_REMAKE_OUTPUT_DIR must resolve outside the temporary test workspace')
  }
  await mkdir(outputDir, { recursive: true })
  const outputFile = join(outputDir, result.name)
  await writeFile(outputFile, await readAttachment(context, result))
  const productFile = join(outputDir, `product-input${extensionForMime(imageMediaType(productPath))}`)
  await writeFile(productFile, productBytes)

  const final = progress.at(-1)
  const referenceFiles: string[] = []
  const correctedReferences = progress.findLast(value => value.remake.stage === 'generating')?.references ?? []
  for (const [index, reference] of correctedReferences.entries()) {
    const stored = await context.attachments.readImage(reference)
    const file = join(outputDir, `corrected-reference-${String(index + 1)}${extensionForMime(stored.ref.mediaType)}`)
    await writeFile(file, stored.data)
    referenceFiles.push(file)
  }

  const inspected = await inspectVideo(ffprobeCommand, outputFile)
  const metadataFile = join(outputDir, 'metadata.json')
  await writeFile(metadataFile, `${JSON.stringify({
    templateId: 'hat-reference-v1',
    source: { path: sourcePath, bytes: sourceBytes.byteLength, startSeconds },
    product: { path: productPath, copiedTo: productFile },
    output: {
      path: outputFile,
      attachmentId: result.attachmentId,
      bytes: result.bytes,
      durationSeconds: inspected.format.duration,
      streams: inspected.streams.map(stream => stream.codec_type),
    },
    correctedReferences: referenceFiles,
    checkpoints: progress.map(value => ({
      stage: value.remake.stage,
      remake: value.remake,
      prompt: value.prompt,
      aspectRatio: value.aspectRatio,
      referenceAttachmentIds: value.references?.map(reference => reference.attachmentId),
    })),
  }, null, 2)}\n`)

  expect(final?.remake.stage).toBe('review')
  expect(final?.remake.sourceStartSeconds).toBe(startSeconds)
  expect(inspected.format.duration).toBeGreaterThanOrEqual(9.75)
  expect(inspected.format.duration).toBeLessThanOrEqual(10.25)
  expect(referenceFiles.length).toBeGreaterThan(0)
})

function resolvedVideoConfig(ffmpeg: string, ffprobe: string): ResolvedConfig {
  const baseUrl = process.env.GRSAI_BASE_URL ?? 'https://grsai.dakka.com.cn/v1/api/generate'
  const resultUrl = process.env.GRSAI_RESULT_URL ?? 'https://grsai.dakka.com.cn/v1/api/result'
  return {
    baseUrl,
    resultUrl,
    apiKeyEnv: videoApiKeyEnv,
    model: process.env.GRSAI_MODEL ?? 'minimax-h3',
    enabledModels: ['minimax-h3', 'wan-3.0'],
    replyType: 'async',
    timeoutMs: 20 * 60_000,
    submissionTimeoutMs: 120_000,
    pollIntervalMs: 5_000,
    maxSourceBytes: 100 * 1024 * 1024,
    maxVideoBytes: 512 * 1024 * 1024,
    maxReferenceVideoBytes: 32 * 1024 * 1024,
    maxRequestBytes: 128 * 1024 * 1024,
    ffmpegCommand: ffmpeg,
    ffprobeCommand: ffprobe,
    registerTool: true,
  }
}

function imageMediaType(path: string): 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' {
  switch (extname(path).toLowerCase()) {
    case '.jpg':
    case '.jpeg': return 'image/jpeg'
    case '.webp': return 'image/webp'
    case '.gif': return 'image/gif'
    default: return 'image/png'
  }
}

function extensionForMime(mediaType: string): string {
  switch (mediaType) {
    case 'image/jpeg': return '.jpg'
    case 'image/webp': return '.webp'
    case 'image/gif': return '.gif'
    default: return '.png'
  }
}

async function readAttachment(ctx: Context, ref: FileAttachmentRef): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of ctx.attachments.readFileStream(ref)) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

async function inspectVideo(executable: string, path: string): Promise<{
  format: { duration: number }
  streams: Array<{ codec_type: string }>
}> {
  const output = await runBinary(executable, [
    '-v', 'error', '-protocol_whitelist', 'file,pipe', '-show_format', '-show_streams', '-of', 'json', path,
  ])
  const data = JSON.parse(output.toString('utf8')) as {
    format: { duration: string | number }
    streams: Array<{ codec_type: string }>
  }
  return { format: { duration: Number(data.format.duration) }, streams: data.streams }
}

async function runBinary(executable: string, args: readonly string[]): Promise<Buffer> {
  return await new Promise<Buffer>((resolvePromise, reject) => {
    const child = spawn(executable, [...args], { stdio: ['ignore', 'pipe', 'pipe'] })
    const stdout: Uint8Array[] = []
    const stderr: Uint8Array[] = []
    child.stdout.on('data', (chunk: Uint8Array) => stdout.push(chunk))
    child.stderr.on('data', (chunk: Uint8Array) => stderr.push(chunk))
    child.once('error', reject)
    child.once('close', (code) => {
      if (code !== 0) reject(new Error(`${executable} exited ${String(code)}: ${Buffer.concat(stderr).toString('utf8')}`))
      else resolvePromise(Buffer.concat(stdout))
    })
  })
}
