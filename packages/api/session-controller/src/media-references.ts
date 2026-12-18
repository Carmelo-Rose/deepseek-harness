/**
 * Authenticated media routes. `/api/file` reads bounded workspace paths; a
 * request without the current `v` version is redirected, uncached, to the
 * versioned URL, whose response is cacheable indefinitely.
 * `/api/session-attachment` streams immutable files only after proving the
 * requested Session log references the attachment id.
 * @module @deepseek-ai/dsh-api-session-controller/media-references
 */

import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { FsError, type FileSystem } from '@deepseek-ai/dsh-fs'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId, SessionEvent } from '@deepseek-ai/dsh-session'
import type { SessionInspection } from '@deepseek-ai/dsh-session-persistence'
import mime from 'mime-types'
import { ApiSessionNotFound } from './agent.ts'

const BASE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  // HTML and SVG files may be opened directly on the authenticated API origin.
  'Content-Security-Policy': "sandbox; default-src 'none'",
}
const NO_STORE = { ...BASE_HEADERS, 'Cache-Control': 'private, no-store' }
// A versioned URL names one file version, so its response never changes.
const VERSIONED = { ...BASE_HEADERS, 'Cache-Control': 'private, max-age=31536000, immutable' }

async function serveFile(request: Request, fs: FileSystem, maxBytes: number): Promise<Response> {
  const fail = (status: number, text: string): Response =>
    new Response(request.method === 'HEAD' ? null : text, { status, headers: NO_STORE })
  const params = new URL(request.url).searchParams
  const path = params.get('path')
  if (path === null || path.length === 0) return fail(400, 'missing path')
  if (path.includes('\0') || !isAbsolute(path)) return fail(400, 'absolute path required')
  try {
    const target = await fs.resolve(path, { signal: request.signal })
    const info = await fs.stat(target, request.signal)
    if (info === undefined) return fail(404, 'not found')
    if (info.type !== 'file') return fail(403, 'not a regular file')
    if (info.size !== undefined && info.size > maxBytes) return fail(413, 'file exceeds byte limit')
    if (params.get('v') !== info.version) {
      // Relative to the request URL, so deployment prefixes and the Desktop scheme are kept.
      const location = `?${new URLSearchParams({ path, v: info.version }).toString()}`
      return new Response(null, { status: 302, headers: { ...NO_STORE, Location: location } })
    }
    const headers: Record<string, string> = {
      ...VERSIONED,
      'Content-Type': mime.lookup(target.displayPath) || 'application/octet-stream',
    }
    if (request.method === 'HEAD') {
      if (info.size !== undefined) headers['Content-Length'] = String(info.size)
      return new Response(null, { headers })
    }
    const bytes = await fs.readBytes(target, request.signal, maxBytes)
    headers['Content-Length'] = String(bytes.byteLength)
    return new Response(bytes.slice(), { headers })
  } catch (error: unknown) {
    if (!(error instanceof FsError)) throw error
    const statuses: Partial<Record<FsError['code'], number>> = {
      FS_NOT_FOUND: 404,
      FS_NOT_REGULAR_FILE: 403,
      FS_PERMISSION_DENIED: 403,
      FS_SANDBOX_DENIED: 403,
      FS_TOO_LARGE: 413,
      FS_ABORTED: 499,
    }
    return fail(statuses[error.code] ?? 500, error.code)
  }
}

function fileRef(value: unknown): FileAttachmentRef | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const candidate = value as Partial<FileAttachmentRef>
  if (typeof candidate.attachmentId !== 'string' || candidate.attachmentId === '') return undefined
  if (typeof candidate.name !== 'string' || candidate.name === '') return undefined
  if (typeof candidate.bytes !== 'number' || !Number.isSafeInteger(candidate.bytes) || candidate.bytes < 0) return undefined
  return candidate as FileAttachmentRef
}

function fileInContent(content: unknown, attachmentId: string): FileAttachmentRef | undefined {
  if (!Array.isArray(content)) return undefined
  for (const value of content) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
    const block = value as { readonly type?: unknown; readonly attachment?: unknown; readonly content?: unknown }
    if (block.type === 'file') {
      const ref = fileRef(block.attachment)
      if (ref !== undefined && String(ref.attachmentId) === attachmentId) return ref
    }
    if (block.type === 'tool-result') {
      const nested = fileInContent(block.content, attachmentId)
      if (nested !== undefined) return nested
    }
  }
  return undefined
}

function fileInEvent(event: SessionEvent, attachmentId: string): FileAttachmentRef | undefined {
  const data = event.data as {
    readonly content?: unknown
    readonly message?: { readonly content?: unknown }
    readonly inserted?: readonly { readonly content?: unknown }[]
    readonly meta?: unknown
  }
  const direct = fileInContent(data.content, attachmentId) ?? fileInContent(data.message?.content, attachmentId)
  if (direct !== undefined) return direct
  for (const inserted of data.inserted ?? []) {
    const found = fileInContent(inserted.content, attachmentId)
    if (found !== undefined) return found
  }
  if (event.type !== 'tool/result' || typeof data.meta !== 'object' || data.meta === null || Array.isArray(data.meta)) {
    return undefined
  }
  const files = (data.meta as { readonly files?: unknown }).files
  if (!Array.isArray(files)) return undefined
  for (const value of files) {
    const ref = fileRef(value)
    if (ref !== undefined && String(ref.attachmentId) === attachmentId) return ref
  }
  return undefined
}

function referencedFile(events: readonly SessionEvent[], attachmentId: string): FileAttachmentRef | undefined {
  for (const event of events) {
    const ref = fileInEvent(event, attachmentId)
    if (ref !== undefined) return ref
  }
  return undefined
}

function readableFile(ctx: Context, ref: FileAttachmentRef, signal: AbortSignal): ReadableStream<Uint8Array> {
  const iterator = ctx.attachments.readFileStream(ref, signal)[Symbol.asyncIterator]()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await iterator.next()
        if (next.done) controller.close()
        else controller.enqueue(next.value)
      } catch (error) {
        controller.error(error)
      }
    },
    async cancel() {
      await iterator.return?.()
    },
  })
}

/** Session inspection needed to authorize a durable attachment read. */
export interface SessionMediaReferencesConfig {
  /** Read one Session without activating its Agent. */
  inspect?: (sessionId: SessionId, signal: AbortSignal) => Promise<SessionInspection>
}

async function serveSessionAttachment(
  request: Request,
  ctx: Context,
  inspect: NonNullable<SessionMediaReferencesConfig['inspect']>,
): Promise<Response> {
  const fail = (status: number, text: string): Response =>
    new Response(request.method === 'HEAD' ? null : text, { status, headers: NO_STORE })
  const params = new URL(request.url).searchParams
  const rawSessionId = params.get('sessionId')
  const attachmentId = params.get('attachmentId')
  if (rawSessionId === null || rawSessionId === '' || attachmentId === null || attachmentId === '') {
    return fail(400, 'missing sessionId or attachmentId')
  }
  let inspection: SessionInspection
  try {
    inspection = await inspect(brandString<SessionId>(rawSessionId), request.signal)
  } catch (error) {
    if (!(error instanceof ApiSessionNotFound)) throw error
    return fail(404, 'session not found')
  }
  const ref = referencedFile(inspection.events, attachmentId)
  if (ref === undefined) return fail(404, 'attachment not referenced')
  const headers = {
    ...NO_STORE,
    'Content-Type': mime.lookup(ref.name) || 'application/octet-stream',
    'Content-Length': String(ref.bytes),
    'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(ref.name)}`,
  }
  if (request.method === 'HEAD') return new Response(null, { headers })
  return new Response(readableFile(ctx, ref, request.signal), { headers })
}

/**
 * File-display contribution. The connection service supplies authentication;
 * `ctx.fs` supplies the execution world's paths, reads, and access policy.
 */
export const SessionMediaReferences = {
  inject: ['connection', 'fs', 'attachments'],
  apply(ctx: Context, config: SessionMediaReferencesConfig = {}): void {
    const maxBytes = ctx.attachments.imageLimits.maxImageBytes
    ctx.effect(() => ctx.connection.fetch.register({
      path: '/api/file',
      methods: ['GET', 'HEAD'],
      requestBody: 'buffered',
      fetch: request => serveFile(request, ctx.fs, maxBytes),
    }), 'session-controller: /api/file')
    if (config.inspect !== undefined) {
      ctx.effect(() => ctx.connection.fetch.register({
        path: '/api/session-attachment',
        methods: ['GET', 'HEAD'],
        requestBody: 'buffered',
        fetch: request => serveSessionAttachment(request, ctx, config.inspect as NonNullable<typeof config.inspect>),
      }), 'session-controller: /api/session-attachment')
    }
  },
}
