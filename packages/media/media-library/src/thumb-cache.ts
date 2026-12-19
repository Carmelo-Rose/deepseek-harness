/**
 * Share tenant-scoped image previews and HD video covers through unified storage.
 * @module @deepseek-ai/dsh-media-library/src/thumb-cache
 */

import { createHash } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { lstat, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { UnifiedStorage } from '@deepseek-ai/dsh-unified-storage'
import { PreviewFiles } from '@deepseek-ai/dsh-unified-storage/preview-files'
import sharp from 'sharp'

/** Supported maximum edges for cached video covers. */
export const VIDEO_THUMB_EDGES = [720, 1080] as const

/** Default maximum edge used when a video cover request omits `edge`. */
export const DEFAULT_VIDEO_THUMB_EDGE = VIDEO_THUMB_EDGES[0]

/** Supported maximum edge for a video cover. */
export type VideoThumbEdge = typeof VIDEO_THUMB_EDGES[number]

/** Cache-key version tag for encoded video covers; bump when the encoder or output format changes. */
export const VIDEO_THUMB_CACHE_FORMAT = 'video-cover-v2-lanczos-webp92'

/** Encoded video cover and duration reported by the source container, when available. */
export interface MediaVideoThumbnail {
  readonly bytes: Buffer
  readonly durationSeconds?: number
}

interface VideoJob {
  readonly key: string
  readonly operation: () => Promise<MediaVideoThumbnail>
  readonly resolve: (value: MediaVideoThumbnail) => void
  readonly reject: (reason: Error) => void
  readonly priority: 'request' | 'prewarm'
}

interface VideoFrame {
  readonly png: Buffer
  readonly durationSeconds?: number
}

/** Tenant-scoped WebP preview cache with bounded video extraction and in-flight deduplication. */
export class MediaThumbCache {
  private readonly inFlight = new Map<string, Promise<Buffer>>()
  private readonly videoInFlight = new Map<string, Promise<MediaVideoThumbnail>>()
  private readonly videoQueue: VideoJob[] = []
  private readonly videoProcesses = new Set<ChildProcess>()
  private readonly files: Pick<PreviewFiles, 'get' | 'put'>
  private activeVideoJobs = 0
  private disposed = false
  private ffmpegUnavailable: Error | undefined

  constructor(
    private readonly cacheDir: string,
    maxBytes: number | (() => number),
    storage?: UnifiedStorage,
    private readonly ffmpegPath = 'ffmpeg',
    private readonly videoConcurrency = 2,
    private readonly videoTimeoutMs = 30_000,
  ) {
    this.files = storage?.previews ?? new PreviewFiles(cacheDir, maxBytes)
  }

  /**
   * Read or generate a rotated WebP thumbnail.
   * @param sourcePath - Authorized absolute path.
   * @param version - Current source version.
   * @param maxEdge - Maximum pixel edge length.
   * @returns Encoded WebP bytes.
   */
  async getOrCreate(sourcePath: string, version: string, maxEdge: number): Promise<Buffer> {
    const key = createHash('sha256').update(`${sourcePath}\0${version}\0${maxEdge}`).digest('hex')
    const pending = this.inFlight.get(key)
    if (pending) return pending
    const task = (async () => {
      const hit = await this.files.get(key)
      if (hit !== undefined && await isWebp(hit)) return hit
      // Preserve previews produced by older Hosts when the unified tenant cache is first mounted.
      let legacy: Buffer | undefined
      try {
        legacy = await readFile(this.legacyPreviewPath(key))
      } catch (_legacyMissing) {
        // No usable legacy preview; encode from the authorized original below.
      }
      if (legacy !== undefined && await isWebp(legacy)) {
        await this.files.put(key, legacy)
        return legacy
      }
      const bytes = await sharp(sourcePath).rotate().resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 }).toBuffer()
      await this.files.put(key, bytes)
      return bytes
    })().finally(() => this.inFlight.delete(key))
    this.inFlight.set(key, task)
    return task
  }

  /**
   * Read or generate a cached WebP cover from the first video frame.
   * @param sourcePath - Authorized absolute path to the source video.
   * @param version - Cache-busting source version.
   * @param maxEdge - Maximum pixel edge length.
   * @returns Encoded cover bytes and container duration when available.
   */
  async getVideoOrCreate(sourcePath: string, version: string, maxEdge: number): Promise<MediaVideoThumbnail> {
    return this.getOrCreateVideoAtPriority(sourcePath, version, maxEdge, 'request')
  }

  /**
   * Start a low-priority video cover generation without surfacing extraction failures.
   * @param sourcePath - Authorized absolute path to the source video.
   * @param version - Cache-busting source version.
   * @param maxEdge - Maximum pixel edge length.
   * @returns Whether the cover was available after the attempt.
   */
  async prewarmVideoThumb(sourcePath: string, version: string, maxEdge: number): Promise<boolean> {
    try {
      await this.getOrCreateVideoAtPriority(sourcePath, version, maxEdge, 'prewarm')
      return true
    } catch (error) {
      // Background warming is best effort; the request path reports extraction failures to callers.
      void error
      return false
    }
  }

  /**
   * Warm both supported cover sizes, starting with the smaller one.
   * @param sourcePath - Authorized absolute path to the source video.
   * @param version - Cache-busting source version.
   * @returns Whether both cached covers are available after warming.
   */
  async prewarmVideoThumbs(sourcePath: string, version: string): Promise<boolean> {
    let allWarmed = true
    for (const maxEdge of VIDEO_THUMB_EDGES) {
      const warmed = await this.prewarmVideoThumb(sourcePath, version, maxEdge)
      allWarmed = allWarmed && warmed
    }
    return allWarmed
  }

  /** Stop queued and active ffmpeg work when the owning media-library service is disposed. */
  dispose(): void {
    this.disposed = true
    for (const job of this.videoQueue.splice(0)) job.reject(/* plain-error: dispose constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('media-library: thumbnail cache disposed'))
    for (const process of this.videoProcesses) process.kill('SIGKILL')
  }

  private async getOrCreateVideoAtPriority(
    sourcePath: string,
    version: string,
    maxEdge: number,
    priority: VideoJob['priority'],
  ): Promise<MediaVideoThumbnail> {
    // Keep the old digest stable so valid posters from the legacy Host cache can be reused.
    const key = createHash('sha256')
      .update(`${VIDEO_THUMB_CACHE_FORMAT}\0${sourcePath}\0${version}\0${maxEdge}`)
      .digest('hex')
    const hit = await this.readVideoCache(key)
    if (hit !== undefined) return hit

    const pending = this.videoInFlight.get(key)
    if (pending !== undefined) {
      if (priority === 'request') this.promoteVideoJob(key)
      return pending
    }
    const task = this.scheduleVideoJob(key, () => this.generateVideoAndStore(sourcePath, key, maxEdge), priority)
      .finally(() => { this.videoInFlight.delete(key) })
    this.videoInFlight.set(key, task)
    return task
  }

  private async readVideoCache(key: string): Promise<MediaVideoThumbnail | undefined> {
    let bytes: Buffer | undefined
    try { bytes = await this.files.get(key) } catch (_cacheReadFailed) { /* Treat cache read failures as a miss. */ }
    let durationSeconds = await this.readCachedDuration(key)
    if (bytes !== undefined && await isWebp(bytes)) {
      if (durationSeconds === undefined) {
        durationSeconds = await this.readLegacyDuration(key)
        if (durationSeconds !== undefined) await this.writeCachedDuration(key, durationSeconds)
      }
      return { bytes, ...durationSeconds === undefined ? {} : { durationSeconds } }
    }

    // Unified storage may be newly mounted while an older Host cache still has valid covers.
    const legacyPath = this.legacyPreviewPath(key)
    try {
      const legacyBytes = await readFile(legacyPath)
      if (!await isWebp(legacyBytes)) return undefined
      const legacyDuration = durationSeconds ?? await this.readLegacyDuration(key)
      await this.files.put(key, legacyBytes)
      if (legacyDuration !== undefined) await this.writeCachedDuration(key, legacyDuration)
      return { bytes: legacyBytes, ...legacyDuration === undefined ? {} : { durationSeconds: legacyDuration } }
    } catch {
      return undefined
    }
  }

  private async readCachedDuration(key: string): Promise<number | undefined> {
    try { return parseDuration((await this.files.get(key, 'duration'))?.toString('utf8') ?? '') } catch { return undefined }
  }

  private async writeCachedDuration(key: string, durationSeconds: number): Promise<void> {
    await this.files.put(key, Buffer.from(String(durationSeconds)), 'duration')
  }

  private async readLegacyDuration(key: string): Promise<number | undefined> {
    try { return parseDuration(await readFile(this.legacyPreviewPath(key).replace(/\.webp$/u, '.duration'), 'utf8')) } catch { return undefined }
  }

  private legacyPreviewPath(key: string): string {
    return path.join(this.cacheDir, key.slice(0, 2), `${key}.webp`)
  }

  private scheduleVideoJob(
    key: string,
    operation: () => Promise<MediaVideoThumbnail>,
    priority: VideoJob['priority'],
  ): Promise<MediaVideoThumbnail> {
    if (this.disposed) return Promise.reject(/* plain-error: scheduleVideoJob constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('media-library: thumbnail cache disposed'))
    if (this.ffmpegUnavailable !== undefined) return Promise.reject(this.ffmpegUnavailable)
    return new Promise((resolve, reject) => {
      const job = { key, operation, resolve, reject, priority }
      if (priority === 'request') this.videoQueue.unshift(job)
      else this.videoQueue.push(job)
      this.pumpVideoQueue()
    })
  }

  private promoteVideoJob(key: string): void {
    const index = this.videoQueue.findIndex(job => job.key === key)
    if (index <= 0) return
    const [job] = this.videoQueue.splice(index, 1)
    if (job !== undefined) this.videoQueue.unshift(job)
  }

  private pumpVideoQueue(): void {
    while (this.activeVideoJobs < this.videoConcurrency && this.videoQueue.length > 0) {
      const job = this.videoQueue.shift()
      if (job === undefined) return
      if (this.disposed) {
        job.reject(/* plain-error: pumpVideoQueue constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('media-library: thumbnail cache disposed'))
        continue
      }
      if (this.ffmpegUnavailable !== undefined) {
        job.reject(this.ffmpegUnavailable)
        continue
      }
      this.activeVideoJobs++
      void job.operation().then(job.resolve, job.reject).finally(() => {
        this.activeVideoJobs--
        this.pumpVideoQueue()
      })
    }
  }

  private async generateVideoAndStore(sourcePath: string, key: string, maxEdge: number): Promise<MediaVideoThumbnail> {
    const sourceInfo = await lstat(sourcePath)
    if (!sourceInfo.isFile()) throw /* plain-error: generateVideoAndStore throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: video cover input is not a regular file')
    const frame = await this.extractVideoFrame(sourcePath, maxEdge)
    const bytes = await sharp(frame.png)
      .resize({
        width: maxEdge,
        height: maxEdge,
        fit: 'inside',
        withoutEnlargement: true,
        kernel: sharp.kernel.lanczos3,
      })
      .webp({ quality: 92 })
      .toBuffer()
    await this.files.put(key, bytes)
    if (frame.durationSeconds !== undefined) await this.writeCachedDuration(key, frame.durationSeconds)
    return { bytes, ...frame.durationSeconds === undefined ? {} : { durationSeconds: frame.durationSeconds } }
  }

  private extractVideoFrame(sourcePath: string, maxEdge: number): Promise<VideoFrame> {
    return new Promise((resolve, reject) => {
      if (this.disposed) {
        reject(/* plain-error: extractVideoFrame constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('media-library: thumbnail cache disposed'))
        return
      }
      const filter = `scale=w='min(iw\\,${maxEdge})':h='min(ih\\,${maxEdge})':force_original_aspect_ratio=decrease:flags=lanczos`
      const args = [
        '-nostdin', '-hide_banner', '-loglevel', 'info',
        '-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,avi', '-threads', '1', '-i', sourcePath,
        '-map', '0:v:0', '-frames:v', '1', '-vf', filter,
        '-threads', '1', '-filter_threads', '1', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1',
      ]
      const env = Object.fromEntries(Object.entries(process.env)
        .filter(([key]) => !/(KEY|SECRET|TOKEN|PASSWORD)/iu.test(key)))
      let child: ChildProcess
      try {
        child = spawn(this.ffmpegPath, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env })
      } catch (error) {
        reject(error instanceof Error ? error : /* plain-error: extractVideoFrame constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('media-library: could not start ffmpeg'))
        return
      }
      this.videoProcesses.add(child)
      const output: Buffer[] = []
      const maxOutputBytes = 32 * 1024 * 1024
      let outputBytes = 0
      let outputTooLarge = false
      let timedOut = false
      let processError: Error | undefined
      let stderr = ''
      const timeout = setTimeout(() => {
        timedOut = true
        child.kill('SIGKILL')
      }, this.videoTimeoutMs)
      child.stdout?.on('data', (chunk: Buffer) => {
        outputBytes += chunk.byteLength
        if (outputBytes > maxOutputBytes) {
          outputTooLarge = true
          child.kill('SIGKILL')
          return
        }
        output.push(chunk)
      })
      child.stderr?.on('data', (chunk: Buffer) => {
        if (stderr.length < 16_384) stderr += chunk.toString('utf8').slice(0, 16_384 - stderr.length)
      })
      child.once('error', (error: Error) => {
        processError = error
        if ('code' in error && error.code === 'ENOENT') this.ffmpegUnavailable = error
      })
      child.once('close', (code, signal) => {
        clearTimeout(timeout)
        this.videoProcesses.delete(child)
        if (processError !== undefined) {
          reject(processError)
          return
        }
        if (timedOut) {
          reject(/* plain-error: extractVideoFrame constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error(`media-library: ffmpeg exceeded ${this.videoTimeoutMs} ms`))
          return
        }
        if (outputTooLarge) {
          reject(/* plain-error: extractVideoFrame constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('media-library: ffmpeg thumbnail output exceeded the size limit'))
          return
        }
        if (code !== 0) {
          reject(/* plain-error: extractVideoFrame constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error(`media-library: ffmpeg exited with ${String(code)} (${String(signal)})`))
          return
        }
        const png = Buffer.concat(output)
        if (png.byteLength === 0) {
          reject(/* plain-error: extractVideoFrame constructs a local failure reported directly by this plugin path; no coded HarnessError contract exists here. */ new Error('media-library: ffmpeg did not produce a video frame'))
          return
        }
        const durationSeconds = parseVideoDuration(stderr)
        resolve({ png, ...durationSeconds === undefined ? {} : { durationSeconds } })
      })
    })
  }
}

async function isWebp(bytes: Buffer): Promise<boolean> {
  try {
    const metadata = await sharp(bytes).metadata()
    return metadata.format === 'webp' && metadata.width > 0 && metadata.height > 0
  } catch {
    return false
  }
}

function parseDuration(raw: string): number | undefined {
  const seconds = Number(raw)
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined
}

function parseVideoDuration(stderr: string): number | undefined {
  const match = /\bDuration:\s*(\d{2,}):(\d{2}):(\d{2}(?:\.\d+)?)/u.exec(stderr)
  if (match === null) return undefined
  return parseDuration(String(Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])))
}
