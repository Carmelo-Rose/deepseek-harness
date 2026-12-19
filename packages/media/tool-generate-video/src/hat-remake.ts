/** Hat-reference preview: grounded plan, corrected frames, H3, and original audio. */
import { mkdtemp, open, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { FileAttachmentRef, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-subprocess'
import type {} from '@deepseek-ai/dsh-image-generation'
import type {} from '@deepseek-ai/dsh-tool-video-to-prompt'
import { z } from 'zod'
import { assertVideoConfigured, generateVideo, type GenerateVideoArgs, type ResolvedConfig } from './generation.ts'
import type { HatRemakeCheckpoint } from './direct-types.ts'
import type { VideoTrace } from './diagnostics.ts'

const planSchema = z.object({
  supported: z.boolean(), reason: z.string().max(1000),
  productDescription: z.string().min(1).max(2000), motionPrompt: z.string().min(1).max(5000),
  keyFrameSeconds: z.array(z.number().min(0).max(9.5)).max(2),
}).strict()
const probeSchema = z.object({
  format: z.object({ duration: z.coerce.number().positive() }),
  streams: z.array(z.object({ codec_type: z.string(), width: z.number().optional(), height: z.number().optional() })),
})

/**
 * Validate the vendor JSON plan before submitting image or video generation.
 * @param text - raw completion text containing the plan JSON.
 * @returns the validated supported plan.
 */
export function parseHatPlan(text: string): z.infer<typeof planSchema> {
  const json = text.trim().replace(/^```(?:json)?\s*/u, '').replace(/\s*```$/u, '')
  const plan = planSchema.parse(JSON.parse(json))
  if (!plan.supported) throw /* plain-error: parseHatPlan throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`hat-remake: unsupported source: ${plan.reason}`)
  return plan
}

/**
 * Build the prompt that preserves observed motion and limits product replacement.
 * @param product - validated product description from the analysis plan.
 * @param motion - observed source motion description.
 * @param count - number of corrected presenter-frame references.
 * @param notes - user requests that remain within the replacement scope.
 * @returns the complete vendor generation prompt.
 */
export function hatVideoPrompt(product: string, motion: string, count: number, notes: string): string {
  return `Make a continuous 10-second reference-style presenter video.\n${motion}\n`
    + `Authoritative replacement head-worn hat: ${product}. The original head hat's color and design are superseded.\n`
    + `References 1 through ${String(count)} are corrected chronological presenter frames; the last image is the product photograph. Start from reference 1. Preserve this exact replacement hat throughout all ten seconds, including after hand or held-object occlusion. Keep any handheld hats unchanged. Preserve the presenter's identity, outfit, background, lighting, framing and observed motion as closely as possible. No cuts or new objects. Product embroidery should follow the product photo, not invented lettering.\n`
    + 'Use the audio reference for speech timing if provided. Do not invent dialogue; generated audio will be replaced with the original recording.\n'
    + `Additional requests within this scope: ${notes}`
}

/** Data passed to each durable workflow checkpoint before the next operation starts. */
export interface HatRemakeProgress {
  readonly prompt?: string
  readonly aspectRatio?: 'landscape' | 'portrait'
  readonly references?: readonly ImageAttachmentRef[]
  readonly remake: HatRemakeCheckpoint
}

/**
 * Execute a fixed-size preview in a Host-shared execution filesystem.
 * @param ctx - Cordis context providing filesystem, analysis, image, and subprocess services.
 * @param config - resolved video-provider and media-command settings.
 * @param input - source video, product image, trim offset, and scoped user notes.
 * @param signal - cancellation signal for this preview.
 * @param checkpoint - callback that records each durable workflow checkpoint.
 * @param trace - backend-only video progress reporter.
 * @returns the generated video attachment with source audio restored when present.
 */
export async function remakeHat(ctx: Context, config: ResolvedConfig, input: {
  source: FileAttachmentRef
  product: ImageAttachmentRef
  startSeconds: number
  notes: string
}, signal: AbortSignal, checkpoint: (value: HatRemakeProgress) => void, trace?: VideoTrace): Promise<FileAttachmentRef> {
  const fs = ctx.get('fs')
  const subprocess = ctx.get('subprocess')
  const analysis = ctx.get('videoPromptAnalysis')
  const images = ctx.get('imageGeneration')
  if (fs === undefined || subprocess === undefined || analysis === undefined || images === undefined) {
    throw /* plain-error: remakeHat throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('hat-remake: filesystem, subprocess, video-analysis, and image-generation services are required')
  }
  if (input.source.bytes > config.maxSourceBytes) throw /* plain-error: remakeHat throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('hat-remake: source video exceeds the configured byte limit')
  assertVideoConfigured(config)
  if (!config.enabledModels.includes('minimax-h3')) throw /* plain-error: remakeHat throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('hat-remake: MiniMax H3 must be enabled')
  const root = await mkdtemp(join(tmpdir(), 'dsh-hat-remake-'))
  try {
    const map = (path: string): string => {
      const mapped = fs.processPathFromHostPath(path)
      if (mapped === undefined) throw /* plain-error: map throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('hat-remake: requires a filesystem shared with the Host; remote-only execution is unsupported')
      return mapped
    }
    const cwd = map(root)
    const ffmpeg = await subprocess.resolveExecutable(config.ffmpegCommand, undefined, signal)
    const ffprobe = await subprocess.resolveExecutable(config.ffprobeCommand, undefined, signal)
    const run = async (executable: string, args: string[]): Promise<string> => {
      signal.throwIfAborted()
      const child = subprocess.spawn({ argv: [executable, ...args], cwd, signal, graceMs: 1000,
        stdio: { stdin: 'ignore', stdout: { maxBytes: 1024 * 1024 }, stderr: { maxBytes: 16 * 1024 } },
      })
      const outcome = await child.done
      signal.throwIfAborted()
      if (outcome.exitCode !== 0 || outcome.signal !== null) {
        throw /* plain-error: run throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`hat-remake: media command failed: ${child.collected.stderr?.readFrom(0).text ?? String(outcome.exitCode)}`)
      }
      const output = child.collected.stdout?.readFrom(0)
      if (output?.lossy) throw /* plain-error: run throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('hat-remake: media inspection exceeded the output limit')
      return output?.text ?? ''
    }
    const writeStored = async (ref: FileAttachmentRef, name: string, limit: number): Promise<string> => {
      const path = join(root, name)
      const file = await open(path, 'wx', 0o600)
      try {
        let bytes = 0
        for await (const chunk of ctx.attachments.readFileStream(ref, signal)) {
          bytes += chunk.byteLength
          if (bytes > limit) throw /* plain-error: writeStored throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('hat-remake: stored media exceeds the byte limit')
          await file.writeFile(chunk)
        }
      } finally { await file.close() }
      return path
    }
    const inspect = async (path: string) => probeSchema.parse(JSON.parse(await run(ffprobe,
      ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-show_format', '-show_streams', '-of', 'json', map(path)])))
    const source = await writeStored(input.source, 'source.mp4', config.maxSourceBytes)
    const info = await inspect(source)
    const videoStream = info.streams.find(stream => stream.codec_type === 'video')
    if (videoStream?.width === undefined || videoStream.height === undefined) throw /* plain-error: remakeHat throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('hat-remake: source has no readable video stream')
    if (input.startSeconds + 10 > info.format.duration + 0.05) throw /* plain-error: remakeHat throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('hat-remake: source must contain ten seconds from the selected start')
    const aspectRatio = videoStream.height > videoStream.width ? 'portrait' : 'landscape'
    const hasAudio = info.streams.some(stream => stream.codec_type === 'audio')
    let remake: HatRemakeCheckpoint = { templateId: 'hat-reference-v1', stage: 'analyzing', audio: hasAudio ? 'original' : 'none', lipSync: 'unreviewed', sourceStartSeconds: input.startSeconds }
    const clip = join(root, 'analysis.mp4')
    await run(ffmpeg, ['-v', 'error', '-nostdin', '-protocol_whitelist', 'file,pipe', '-ss', String(input.startSeconds), '-i', map(source),
      '-t', '10', '-vf', 'scale=480:480:force_original_aspect_ratio=decrease:force_divisible_by=2', '-r', '15',
      '-c:v', 'libx264', '-preset', 'fast', '-crf', '28', '-c:a', 'aac', '-b:a', '64k', map(clip)])
    const clipBytes = await readFile(clip)
    checkpoint({ aspectRatio, remake })
    const product = await ctx.attachments.readImage(input.product, signal)
    // Product uploads can be camera originals. Bound the inline reference size
    // before sending it to either analysis or generation providers.
    const productInputPath = join(root, 'product-input')
    const productFile = await open(productInputPath, 'wx', 0o600)
    try { await productFile.writeFile(product.data) } finally { await productFile.close() }
    const productPath = join(root, 'product-reference.jpg')
    await run(ffmpeg, ['-v', 'error', '-nostdin', '-protocol_whitelist', 'file,pipe', '-i', map(productInputPath),
      '-frames:v', '1', '-vf', 'scale=1536:1536:force_original_aspect_ratio=decrease', '-q:v', '2', map(productPath)])
    const productBytes = await readFile(productPath)
    const productReference = await ctx.attachments.saveImage({ data: productBytes, mediaType: 'image/jpeg', name: 'hat-product-reference.jpg' })
    const text = await analysis.planHat(clipBytes,
      `data:image/jpeg;base64,${productBytes.toString('base64')}`, input.notes, signal)
    const plan = parseHatPlan(text)
    const times = [...new Set([0, ...plan.keyFrameSeconds])].sort((a, b) => a - b)
    remake = { ...remake, stage: 'references', analysis: text }
    const prompt = hatVideoPrompt(plan.productDescription, plan.motionPrompt, times.length, input.notes)
    checkpoint({ prompt, aspectRatio, remake })
    const references: ImageAttachmentRef[] = []
    for (const time of times) {
      const framePath = join(root, `frame-${String(time)}.png`)
      await run(ffmpeg, ['-v', 'error', '-nostdin', '-protocol_whitelist', 'file,pipe', '-ss', String(input.startSeconds + time), '-i', map(source),
        '-frames:v', '1', '-vf', 'scale=768:768:force_original_aspect_ratio=decrease', map(framePath)])
      const frame = await ctx.attachments.saveImage({ data: await readFile(framePath), mediaType: 'image/png', name: `source-frame-${String(time)}.png` })
      checkpoint({ references: [...references, frame], remake })
      const imagePrompt = `Edit image 1 using image 2 as the authoritative replacement hat product. Replace only the hat worn on the person's head with ${plan.productDescription}. Preserve face, hair outside the hat, body, clothing, background, lighting, framing, and all objects held in the hands. If a hand or held hat occludes the worn hat, preserve the occluder and replace only visible head-hat portions. Match perspective, fabric, shadows and embroidery from the product photo; do not invent hidden sides. Do not paste the product-photo background. No other edits.`
      remake = { ...remake, referencePrompt: imagePrompt }
      checkpoint({ references: [...references, frame], remake })
      const result = await images.generate({ prompt: imagePrompt, aspectRatio: aspectRatio === 'portrait' ? '9:16' : '16:9',
        variants: 1, referenceImages: [frame, productReference] }, { signal, onUpdate: (value) => {
        const taskId = value.slots[0]?.taskId
        if (taskId === undefined || taskId === remake.referenceTaskId) return
        remake = { ...remake, referenceTaskId: taskId }
        checkpoint({ remake })
      } }).result
      const corrected = result.slots[0]?.image
      if (corrected === undefined) throw /* plain-error: remakeHat throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error(`hat-remake: reference correction failed: ${result.slots[0]?.error ?? 'no image returned'}`)
      references.push(corrected)
      checkpoint({ references, remake })
    }
    let audioPath: string | undefined
    let audioUrl: string | undefined
    if (hasAudio) {
      audioPath = join(root, 'original.wav')
      await run(ffmpeg, ['-v', 'error', '-nostdin', '-protocol_whitelist', 'file,pipe', '-ss', String(input.startSeconds), '-i', map(source),
        '-t', '10', '-map', '0:a:0', '-ac', '1', '-ar', '24000', '-c:a', 'pcm_s16le', map(audioPath)])
      audioUrl = `data:audio/wav;base64,${(await readFile(audioPath)).toString('base64')}`
    }
    remake = { ...remake, stage: 'generating' }
    checkpoint({ references, remake })
    const args: GenerateVideoArgs = { model: 'minimax-h3', prompt, aspectRatio: aspectRatio === 'portrait' ? '9:16' : '16:9', resolution: '480p', duration: 10,
      referenceAudioUrls: audioUrl === undefined ? [] : [audioUrl] }
    const generated = await generateVideo(ctx, config, args, [...references, productReference], signal, undefined, trace)
    const native = await writeStored(generated.video, 'native.mp4', config.maxVideoBytes)
    remake = { ...remake, stage: 'audio' }
    checkpoint({ remake })
    const output = join(root, 'hat-reference-10s-480p.mp4')
    await run(ffmpeg, ['-v', 'error', '-nostdin', '-i', map(native),
      ...(audioPath === undefined ? ['-map', '0:v:0', '-an'] : ['-i', map(audioPath), '-map', '0:v:0', '-map', '1:a:0', '-c:a', 'aac']),
      '-c:v', 'copy', '-t', '10', '-movflags', '+faststart', map(output)])
    const preview = await inspect(output)
    if (Math.abs(preview.format.duration - 10) > 0.25) throw /* plain-error: remakeHat throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('hat-remake: generated preview does not cover ten seconds')
    if (hasAudio && !preview.streams.some(stream => stream.codec_type === 'audio')) throw /* plain-error: remakeHat throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('hat-remake: original-audio track is missing')
    const result = await ctx.attachments.saveFile({ data: await readFile(output), name: 'hat-reference-10s-480p.mp4' })
    checkpoint({ remake: { ...remake, stage: 'review' } })
    return result
  } finally { await rm(root, { recursive: true, force: true }) }
}
