/**
 * Tenant-local image-preview and video-cover cache under `<DSH_HOME>/cache/media-library`.
 * @module @deepseek-ai/dsh-media-library/src/thumb-cache
 */

import { createHash, randomUUID } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { lstat, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

/** Supported maximum edges for cached video covers. */
export const VIDEO_THUMB_EDGES = [720, 1080] as const

/** Default maximum edge used when a video cover request omits `edge`. */
export const DEFAULT_VIDEO_THUMB_EDGE = VIDEO_THUMB_EDGES[0]

/** Supported maximum edge for a cached video cover. */
export type VideoThumbEdge = typeof VIDEO_THUMB_EDGES[number]

const VIDEO_THUMB_CACHE_FORMAT = 'video-cover-v2-lanczos-webp92'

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

/** Bounded, tenant-isolated WebP preview cache with in-flight deduplication and mtime LRU eviction. */
export class MediaThumbCache {
  private readonly inFlight = new Map<string, Promise<Buffer>>()
  private readonly videoInFlight = new Map<string, Promise<MediaVideoThumbnail>>()
  private readonly videoQueue: VideoJob[] = []
  private readonly videoProcesses = new Set<ChildProcess>()
  private activeVideoJobs = 0
  private disposed = false
  private ffmpegUnavailable: Error | undefined

  constructor(
    private readonly cacheDir: string,
    private readonly maxBytes: number,
    private readonly ffmpegPath: string,
    private readonly videoConcurrency: number,
    private readonly videoTimeoutMs: number,
  ) {}

  /**
   * Read or generate a rotated WebP thumbnail for a local image file.
   * @param sourcePath - absolute host path to the source image.
   * @param version - cache-busting version string (e.g. `mtimeMs:size`).
   * @param maxEdge - maximum pixel edge length.
   * @returns encoded WebP bytes.
   */
  async getOrCreate(sourcePath: string, version: string, maxEdge: number): Promise<Buffer> {
    const key = createHash('sha256').update(`${sourcePath}\0${version}\0${maxEdge}`).digest('hex')
    const filePath = path.join(this.cacheDir, key.slice(0, 2), `${key}.webp`)

    try {
      return await readFile(filePath)
    } catch {
      // Cache miss; generate below.
    }

    const pending = this.inFlight.get(key)
    if (pending !== undefined) return pending

    const task = this.generateAndStore(sourcePath, filePath, maxEdge).finally(() => {
      this.inFlight.delete(key)
    })
    this.inFlight.set(key, task)
    return task
  }

  /**
   * Read or generate a cached WebP cover from the first video frame.
   * @param sourcePath - absolute host path to the source video.
   * @param version - cache-busting source version.
   * @param maxEdge - maximum pixel edge length.
   * @returns encoded cover bytes and container duration when ffmpeg reports it.
   */
  async getVideoOrCreate(sourcePath: string, version: string, maxEdge: number): Promise<MediaVideoThumbnail> {
    return this.getOrCreateVideoAtPriority(sourcePath, version, maxEdge, 'request')
  }

  /**
   * Start a low-priority video cover generation without surfacing extraction failures.
   * @param sourcePath - absolute host path to the source video.
   * @param version - cache-busting source version.
   * @param maxEdge - maximum pixel edge length.
   * @returns whether the cover was available after the attempt.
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
   * Warm each supported video-cover size in ascending order.
   * @param sourcePath - absolute host path to the source video.
   * @param version - cache-busting source version.
   * @returns whether both cached covers are available after warming.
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
    for (const job of this.videoQueue.splice(0)) job.reject(new Error('media-library: thumbnail cache disposed'))
    for (const process of this.videoProcesses) process.kill('SIGKILL')
  }

  private async getOrCreateVideoAtPriority(
    sourcePath: string,
    version: string,
    maxEdge: number,
    priority: VideoJob['priority'],
  ): Promise<MediaVideoThumbnail> {
    const key = createHash('sha256')
      .update(`${VIDEO_THUMB_CACHE_FORMAT}\0${sourcePath}\0${version}\0${maxEdge}`)
      .digest('hex')
    const filePath = path.join(this.cacheDir, key.slice(0, 2), `${key}.webp`)
    const durationPath = path.join(this.cacheDir, key.slice(0, 2), `${key}.duration`)
    try {
      const bytes = await readFile(filePath)
      const rawDuration = await readFile(durationPath, 'utf8').catch(() => '')
      const durationSeconds = Number(rawDuration)
      return {
        bytes,
        ...Number.isFinite(durationSeconds) && durationSeconds > 0 ? { durationSeconds } : {},
      }
    } catch {
      // Cache miss; schedule one best-effort generation below.
    }
    const pending = this.videoInFlight.get(key)
    if (pending !== undefined) {
      if (priority === 'request') this.promoteVideoJob(key)
      return pending
    }
    const task = this.scheduleVideoJob(key, () => this.generateVideoAndStore(sourcePath, filePath, durationPath, maxEdge), priority)
      .finally(() => { this.videoInFlight.delete(key) })
    this.videoInFlight.set(key, task)
    return task
  }

  private scheduleVideoJob(
    key: string,
    operation: () => Promise<MediaVideoThumbnail>,
    priority: VideoJob['priority'],
  ): Promise<MediaVideoThumbnail> {
    if (this.disposed) return Promise.reject(new Error('media-library: thumbnail cache disposed'))
    if (this.ffmpegUnavailable !== undefined) return Promise.reject(this.ffmpegUnavailable)
    return new Promise((resolve, reject) => {
      const job = { key, operation, resolve, reject, priority }
      if (priority === 'request') this.videoQueue.unshift(job)
      else this.videoQueue.push(job)
      this.pumpVideoQueue()
    })
  }

  private promoteVideoJob(key: string): void {
    const index = this.videoQueue.findIndex((job) => job.key === key)
    if (index <= 0) return
    const [job] = this.videoQueue.splice(index, 1)
    if (job !== undefined) this.videoQueue.unshift(job)
  }

  private pumpVideoQueue(): void {
    while (this.activeVideoJobs < this.videoConcurrency && this.videoQueue.length > 0) {
      const job = this.videoQueue.shift()
      if (job === undefined) return
      if (this.disposed) {
        job.reject(new Error('media-library: thumbnail cache disposed'))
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

  private async generateVideoAndStore(
    sourcePath: string,
    filePath: string,
    durationPath: string,
    maxEdge: number,
  ): Promise<MediaVideoThumbnail> {
    const sourceInfo = await lstat(sourcePath)
    if (!sourceInfo.isFile()) throw new Error('media-library: video cover input is not a regular file')
    const frame = await this.extractVideoFrame(sourcePath, maxEdge)
    const buffer = await sharp(frame.png)
      .resize({
        width: maxEdge,
        height: maxEdge,
        fit: 'inside',
        withoutEnlargement: true,
        kernel: sharp.kernel.lanczos3,
      })
      .webp({ quality: 92 })
      .toBuffer()
    await mkdir(path.dirname(filePath), { recursive: true })
    const tmp = `${filePath}.${randomUUID()}.tmp`
    await writeFile(tmp, buffer, { flag: 'wx', mode: 0o600 })
    await rename(tmp, filePath)
    if (frame.durationSeconds !== undefined) {
      const durationTmp = `${durationPath}.${randomUUID()}.tmp`
      await writeFile(durationTmp, String(frame.durationSeconds), { flag: 'wx', mode: 0o600 })
      await rename(durationTmp, durationPath)
    }
    await this.evictIfNeeded()
    return { bytes: buffer, ...frame.durationSeconds === undefined ? {} : { durationSeconds: frame.durationSeconds } }
  }

  private extractVideoFrame(sourcePath: string, maxEdge: number): Promise<VideoFrame> {
    return new Promise((resolve, reject) => {
      if (this.disposed) {
        reject(new Error('media-library: thumbnail cache disposed'))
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
        child = spawn(this.ffmpegPath, args, {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          env,
        })
      } catch (error) {
        reject(error instanceof Error ? error : new Error('media-library: could not start ffmpeg'))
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
          reject(new Error(`media-library: ffmpeg exceeded ${this.videoTimeoutMs} ms`))
          return
        }
        if (outputTooLarge) {
          reject(new Error('media-library: ffmpeg thumbnail output exceeded the size limit'))
          return
        }
        if (code !== 0) {
          reject(new Error(`media-library: ffmpeg exited with ${String(code)} (${String(signal)})`))
          return
        }
        const png = Buffer.concat(output)
        if (png.byteLength === 0) {
          reject(new Error('media-library: ffmpeg did not produce a video frame'))
          return
        }
        const durationSeconds = parseVideoDuration(stderr)
        resolve({ png, ...durationSeconds === undefined ? {} : { durationSeconds } })
      })
    })
  }

  private async generateAndStore(sourcePath: string, filePath: string, maxEdge: number): Promise<Buffer> {
    const buffer = await sharp(sourcePath)
      .rotate()
      .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer()

    await mkdir(path.dirname(filePath), { recursive: true })
    const tmp = `${filePath}.${randomUUID()}.tmp`
    await writeFile(tmp, buffer)
    await rename(tmp, filePath)
    await this.evictIfNeeded()
    return buffer
  }

  private async evictIfNeeded(): Promise<void> {
    const entries: { readonly file: string; readonly size: number; readonly mtimeMs: number }[] = []
    let total = 0
    try {
      const shards = await readdir(this.cacheDir, { withFileTypes: true })
      for (const shard of shards) {
        if (!shard.isDirectory()) continue
        const shardDir = path.join(this.cacheDir, shard.name)
        const files = await readdir(shardDir, { withFileTypes: true })
        for (const f of files) {
          if (!f.isFile() || !f.name.endsWith('.webp')) continue
          const full = path.join(shardDir, f.name)
          const st = await stat(full).catch(() => undefined)
          if (st === undefined) continue
          total += st.size
          entries.push({ file: full, size: st.size, mtimeMs: st.mtimeMs })
        }
      }
    } catch {
      return
    }
    if (total <= this.maxBytes) return
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs)
    for (const entry of entries) {
      if (total <= this.maxBytes) break
      await unlink(entry.file).catch(() => undefined)
      await unlink(entry.file.slice(0, -'.webp'.length) + '.duration').catch(() => undefined)
      total -= entry.size
    }
  }
}

function parseVideoDuration(stderr: string): number | undefined {
  const match = /\bDuration:\s*(\d{2,}):(\d{2}):(\d{2}(?:\.\d+)?)/u.exec(stderr)
  if (match === null) return undefined
  const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined
}
