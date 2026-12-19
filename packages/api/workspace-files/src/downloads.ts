/**
 * Authenticated streaming file-download and directory ZIP archive routes for
 * Session workspaces. Runs inside Connection's authentication fence without
 * buffering whole files or archives in memory.
 * @module @deepseek-ai/dsh-api-workspace-files/downloads
 */

import { basename, posix, win32 } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type { FsTarget } from '@deepseek-ai/dsh-fs'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate'
import { workspaceDescent } from './descent.ts'
import type { WorkspaceFileScope } from './index.ts'
import {
  WORKSPACE_DIRECTORY_ARCHIVE_PATH,
  WORKSPACE_FILE_DOWNLOAD_PATH,
} from './types.ts'

/** Streaming download limits configurable from `cordis.yml`. */
export interface WorkspaceDownloadLimits {
  /** Maximum byte size for one single-file streaming download. */
  readonly maxFileBytes: number
}

/** Streaming directory-archive limits configurable from `cordis.yml`. */
export interface WorkspaceArchiveLimits {
  /** Maximum regular files included in one directory ZIP archive. */
  readonly maxFiles: number
  /** Maximum cumulative uncompressed bytes included in one directory ZIP archive. */
  readonly maxBytes: number
}

/** Subset of {@link WorkspaceFiles} needed by the download routes. */
export interface WorkspaceDownloadHost {
  scopeOf(sessionId: SessionId, signal?: AbortSignal): Promise<WorkspaceFileScope | undefined>
}

/** Chunk size for streaming reads through `ctx.fs.readByteRange`. */
const STREAM_CHUNK_BYTES = 64 * 1024

/** Extensions that are already compressed; store without spending Host CPU on deflate. */
const STORED_EXTENSIONS = new Set([
  '.zip', '.gz', '.bz2', '.xz', '.7z', '.rar',
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif',
  '.mp4', '.mov', '.mkv', '.webm', '.mp3', '.aac', '.ogg',
  '.pdf', '.docx', '.xlsx', '.pptx', '.woff2',
])

const BASE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'private, no-store',
  'Content-Security-Policy': "sandbox; default-src 'none'",
}

interface ArchiveEntry {
  readonly entryPath: string
  readonly target: FsTarget
  readonly size: number
}

function safeDownloadName(raw: string, fallback: string): string {
  const leaf = basename(raw.replaceAll('\\', '/')).replace(/[\r\n\0]/g, '').trim()
  return leaf.length > 0 && leaf !== '.' && leaf !== '..' ? leaf : fallback
}

function encodeRfc5987(value: string): string {
  return encodeURIComponent(value).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
}

function contentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_')
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeRfc5987(filename)}`
}

function isStoredExtension(name: string): boolean {
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return false
  return STORED_EXTENSIONS.has(name.slice(dot).toLowerCase())
}

function joinChildPath(parent: string, name: string): string {
  if (parent.includes('\\') && !parent.includes('/')) return win32.join(parent, name)
  return posix.join(parent, name)
}

function fail(status: number, message: string): Response {
  return new Response(message, { status, headers: BASE_HEADERS })
}

/** Pull-driven wait so a slow browser bounds how much output is buffered in memory. */
class CapacityGate {
  private release: (() => void) | undefined

  async wait(controller: ReadableStreamDefaultController<Uint8Array>, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    if (controller.desiredSize === null || controller.desiredSize > 0) return
    await new Promise<void>((resolve) => {
      const done = (): void => {
        this.release = undefined
        signal.removeEventListener('abort', done)
        resolve()
      }
      this.release = done
      signal.addEventListener('abort', done, { once: true })
    })
    signal.throwIfAborted()
  }

  pulled(): void {
    this.release?.()
  }
}

function streamFileBytes(
  ctx: Context,
  target: FsTarget,
  maxBytes: number,
  requestSignal: AbortSignal,
): ReadableStream<Uint8Array> {
  const consumerAbort = new AbortController()
  const signal = AbortSignal.any([requestSignal, consumerAbort.signal])
  const capacity = new CapacityGate()
  return new ReadableStream<Uint8Array>({
    start(controller) {
      void (async () => {
        try {
          let offset = 0
          while (true) {
            signal.throwIfAborted()
            const chunk = await ctx.fs.readByteRange(target, { offset, length: STREAM_CHUNK_BYTES }, signal)
            if (chunk.byteLength === 0) break
            offset += chunk.byteLength
            if (offset > maxBytes) {
              controller.error(new Error(`File exceeds ${maxBytes} byte download limit`))
              return
            }
            controller.enqueue(chunk.slice())
            if (chunk.byteLength < STREAM_CHUNK_BYTES) break
            await capacity.wait(controller, signal)
          }
          controller.close()
        } catch (error: unknown) {
          controller.error(error instanceof Error ? error : /* plain-error: stream transport failure. */ new Error(String(error)))
        }
      })()
    },
    pull() {
      capacity.pulled()
    },
    cancel() {
      consumerAbort.abort()
    },
  })
}

function streamZipArchive(
  ctx: Context,
  entries: readonly ArchiveEntry[],
  maxBytes: number,
  requestSignal: AbortSignal,
): ReadableStream<Uint8Array> {
  const consumerAbort = new AbortController()
  const signal = AbortSignal.any([requestSignal, consumerAbort.signal])
  const capacity = new CapacityGate()
  let zip: Zip | undefined
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const archive = new Zip((error, data, final) => {
        if (error) {
          controller.error(error)
          return
        }
        if (data.byteLength > 0) controller.enqueue(data)
        if (final) controller.close()
      })
      zip = archive
      void (async () => {
        try {
          let totalBytes = 0
          for (const item of entries) {
            signal.throwIfAborted()
            const entry = isStoredExtension(item.entryPath)
              ? new ZipPassThrough(item.entryPath)
              : new ZipDeflate(item.entryPath, { level: 1 })
            archive.add(entry)
            let offset = 0
            while (true) {
              signal.throwIfAborted()
              const chunk = await ctx.fs.readByteRange(item.target, { offset, length: STREAM_CHUNK_BYTES }, signal)
              if (chunk.byteLength === 0) break
              offset += chunk.byteLength
              totalBytes += chunk.byteLength
              if (totalBytes > maxBytes) {
                throw new Error(`Archive exceeds ${maxBytes} byte limit`)
              }
              entry.push(chunk, false)
              if (chunk.byteLength < STREAM_CHUNK_BYTES) break
              await capacity.wait(controller, signal)
            }
            entry.push(new Uint8Array(), true)
          }
          archive.end()
        } catch (error: unknown) {
          archive.terminate()
          controller.error(error instanceof Error ? error : /* plain-error: archive stream failure. */ new Error(String(error)))
        }
      })()
    },
    pull() {
      capacity.pulled()
    },
    cancel() {
      consumerAbort.abort()
      zip?.terminate()
    },
  })
}

async function handleFileDownload(
  ctx: Context,
  host: WorkspaceDownloadHost,
  request: Request,
  limits: WorkspaceDownloadLimits,
): Promise<Response> {
  const params = new URL(request.url).searchParams
  const sessionId = params.get('sessionId')
  const requestedPath = params.get('path')
  if (!sessionId || !requestedPath || requestedPath.includes('\0')) {
    return fail(400, 'sessionId and non-empty path are required')
  }
  try {
    const scope = await host.scopeOf(sessionId as SessionId, request.signal)
    if (scope === undefined) return fail(404, 'Session not found')
    const inspected = await ctx.fs.lstat(requestedPath, { cwd: scope.workspaceRoot }, request.signal)
    if (inspected === undefined) return fail(404, 'File not found')
    if (inspected.type !== 'file') return fail(403, 'Target is not a regular file')
    const target = await ctx.fs.resolve(requestedPath, { cwd: scope.workspaceRoot, signal: request.signal })
    const info = await ctx.fs.stat(target, request.signal)
    if (info === undefined) return fail(404, 'File not found')
    if (info.type !== 'file') return fail(403, 'Target is not a regular file')
    if (info.size !== undefined && info.size > limits.maxFileBytes) {
      return fail(413, `File exceeds ${limits.maxFileBytes} byte download limit`)
    }
    const filename = safeDownloadName(target.displayPath, 'download')
    const headers: Record<string, string> = {
      ...BASE_HEADERS,
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': contentDisposition(filename),
    }
    if (info.size !== undefined) headers['Content-Length'] = String(info.size)
    const body = streamFileBytes(ctx, target, limits.maxFileBytes, request.signal)
    return new Response(body, { status: 200, headers })
  } catch (error: unknown) {
    request.signal.throwIfAborted()
    return fail(500, error instanceof Error ? error.message : 'Download failed')
  }
}

async function collectArchiveEntries(
  ctx: Context,
  root: FsTarget,
  workspaceRoot: string,
  dirTarget: FsTarget,
  dirPath: string,
  prefix: string,
  includeHidden: boolean,
  limits: WorkspaceArchiveLimits,
  entries: ArchiveEntry[],
  state: { totalBytes: number },
  signal: AbortSignal,
): Promise<Response | undefined> {
  const children = await ctx.fs.listDir(dirTarget, signal)
  children.sort((left, right) => left.name.localeCompare(right.name, 'en', { numeric: true }))
  for (const child of children) {
    signal.throwIfAborted()
    if (!includeHidden && child.name.startsWith('.')) continue
    const childPath = joinChildPath(dirPath, child.name)
    const lstatInfo = await ctx.fs.lstat(childPath, { cwd: workspaceRoot }, signal)
    // Never follow symlinks inside an archive walk.
    if (lstatInfo === undefined || lstatInfo.type === 'symlink' || lstatInfo.type === 'other') continue
    const entryPath = prefix.length === 0 ? child.name : `${prefix}/${child.name}`
    if (lstatInfo.type === 'directory') {
      if (!ctx.fs.contains(root, child.target) && workspaceDescent(root.displayPath, child.target.displayPath) === undefined) {
        continue
      }
      const refused = await collectArchiveEntries(
        ctx, root, workspaceRoot, child.target, childPath, entryPath, includeHidden, limits, entries, state, signal,
      )
      if (refused !== undefined) return refused
    } else if (lstatInfo.type === 'file') {
      if (entries.length >= limits.maxFiles) {
        return fail(413, `Archive exceeds ${limits.maxFiles} file limit`)
      }
      const size = child.size ?? 0
      state.totalBytes += size
      if (state.totalBytes > limits.maxBytes) {
        return fail(413, `Archive exceeds ${limits.maxBytes} byte limit`)
      }
      entries.push({ entryPath, target: child.target, size })
    }
  }
  return undefined
}

async function handleDirectoryArchive(
  ctx: Context,
  host: WorkspaceDownloadHost,
  request: Request,
  limits: WorkspaceArchiveLimits,
): Promise<Response> {
  const params = new URL(request.url).searchParams
  const sessionId = params.get('sessionId')
  if (!sessionId) return fail(400, 'sessionId is required')
  const requestedPath = params.get('path')
  const targetPath = requestedPath && requestedPath.length > 0 ? requestedPath : '.'
  if (targetPath.includes('\0')) return fail(400, 'Invalid path')
  const includeHidden = params.get('includeHidden') === '1'
  try {
    const scope = await host.scopeOf(sessionId as SessionId, request.signal)
    if (scope === undefined) return fail(404, 'Session not found')
    const root = await ctx.fs.resolve(scope.workspaceRoot, { signal: request.signal })
    const inspected = await ctx.fs.lstat(targetPath, { cwd: scope.workspaceRoot }, request.signal)
    if (inspected === undefined) return fail(404, 'Directory not found')
    if (inspected.type !== 'directory') return fail(400, 'Target is not a directory')
    const target = await ctx.fs.resolve(targetPath, { cwd: scope.workspaceRoot, signal: request.signal })
    if (!ctx.fs.contains(root, target) && workspaceDescent(root.displayPath, target.displayPath) === undefined) {
      return fail(403, 'Directory is outside the workspace')
    }
    const entries: ArchiveEntry[] = []
    const state = { totalBytes: 0 }
    const refused = await collectArchiveEntries(
      ctx, root, scope.workspaceRoot, target, target.displayPath, '', includeHidden, limits, entries, state, request.signal,
    )
    if (refused !== undefined) return refused
    const baseName = safeDownloadName(target.displayPath, 'workspace')
    const zipName = baseName.toLowerCase().endsWith('.zip') ? baseName : `${baseName}.zip`
    const body = streamZipArchive(ctx, entries, limits.maxBytes, request.signal)
    return new Response(body, {
      status: 200,
      headers: {
        ...BASE_HEADERS,
        'Content-Type': 'application/zip',
        'Content-Disposition': contentDisposition(zipName),
      },
    })
  } catch (error: unknown) {
    request.signal.throwIfAborted()
    return fail(500, error instanceof Error ? error.message : 'Archive failed')
  }
}

/**
 * Register authenticated streaming file download and directory ZIP archive routes
 * whenever `connection` is present in the composition.
 * @param ctx - Host context carrying `fs` and optionally `connection`.
 * @param host - scope resolver for Session workspace roots.
 * @param config - configured download and archive limits.
 */
export function registerWorkspaceDownloadRoutes(
  ctx: Context,
  host: WorkspaceDownloadHost,
  config: { readonly download: WorkspaceDownloadLimits; readonly archive: WorkspaceArchiveLimits },
): void {
  ctx.inject(['connection'], (scope) => {
    const lifetime = new AbortController()
    const pending = new Set<Promise<Response>>()
    scope.effect(() => async () => {
      lifetime.abort()
      await Promise.allSettled(pending)
    }, 'workspace-files: download routes lifetime')

    const register = (
      path: string,
      handler: (request: Request) => Promise<Response>,
    ): void => {
      scope.connection.fetch.register({
        path,
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: (request) => {
          const bound = new Request(request, {
            signal: AbortSignal.any([request.signal, lifetime.signal]),
          })
          const task = handler(bound)
          pending.add(task)
          void task.then(() => { pending.delete(task) }, () => { pending.delete(task) })
          return task
        },
      })
    }

    register(WORKSPACE_FILE_DOWNLOAD_PATH, request => handleFileDownload(scope, host, request, config.download))
    register(WORKSPACE_DIRECTORY_ARCHIVE_PATH, request => handleDirectoryArchive(scope, host, request, config.archive))
  })
}
