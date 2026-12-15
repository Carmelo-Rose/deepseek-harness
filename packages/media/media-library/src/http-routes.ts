/**
 * HTTP routes for `/api/media-library/content`, `/api/media-library/upload`,
 * and `/api/media-library/zip` with HTTP 206 byte-range seeking and safe headers.
 * @module @deepseek-ai/dsh-media-library/src/http-routes
 */

import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { zipSync } from 'fflate'
import type { AttachmentStore, ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type { ResolvedMediaLibraryConfig } from './config.ts'
import type { PersonalLibrarySource } from './personal-source.ts'
import { kindFromMediaType, mediaTypeFromFilename, type MediaContentStreamTarget, type MediaLibrarySource } from './source.ts'
import {
  DEFAULT_VIDEO_THUMB_EDGE,
  VIDEO_THUMB_CACHE_FORMAT,
  type MediaThumbCache,
  type VideoThumbEdge,
} from './thumb-cache.ts'
import {
  PERSONAL_SOURCE_ID,
  type MediaAssetId,
  type MediaAssetRecord,
  type MediaAssetRole,
  type MediaCollectionId,
  type MediaSourceId,
} from './types.ts'

const SUPPORTED_IMAGE_MIMES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
])

const VALID_ROLES: ReadonlySet<string> = new Set([
  'general', 'product', 'model', 'logo', 'footage', 'reference', 'output',
])

function resolveVideoThumbEdge(value: string | null): VideoThumbEdge | undefined {
  if (value === null) return DEFAULT_VIDEO_THUMB_EDGE
  if (value === '720') return 720
  if (value === '1080') return 1080
  return undefined
}

function videoThumbEtag(sourceId: MediaSourceId, assetId: MediaAssetId, version: string, edge: VideoThumbEdge): string {
  const digest = createHash('sha256')
    .update([sourceId, assetId, version, VIDEO_THUMB_CACHE_FORMAT, edge].join('\0'))
    .digest('hex')
  return `"${digest}"`
}

function imagePreviewEtag(sourceId: MediaSourceId, assetId: MediaAssetId, version: string, hostPath: string, edge: number): string {
  const digest = createHash('sha256')
    .update([sourceId, assetId, version, hostPath, 'image-preview-webp82', edge].join('\0'))
    .digest('hex')
  return `"${digest}"`
}

function matchesIfNoneMatch(request: Request, etag: string): boolean {
  const value = request.headers.get('if-none-match')
  if (value === null) return false
  return value.split(',').some((entry) => {
    const candidate = entry.trim()
    return candidate === '*' || candidate === etag || candidate === `W/${etag}`
  })
}

/** Dependencies required to serve media-library HTTP endpoints. */
export interface MediaLibraryHttpDeps {
  readonly config: ResolvedMediaLibraryConfig
  readonly attachments: AttachmentStore
  readonly personal: PersonalLibrarySource
  readonly thumbCache: MediaThumbCache
  readonly getSource: (id: MediaSourceId) => MediaLibrarySource | undefined
  readonly notifyChanged: (reason: 'upsert') => void
  /** Recheck the tenant authorization immediately before reading or writing private media. */
  readonly authorizeTenant?: () => void
}

function contentDisposition(filename: string): string {
  const leaf = path.basename(filename) || 'file'
  const fallback = leaf.replace(/[^\w.-]/gu, '_')
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(leaf)}`
}

function securityHeaders(extra: Record<string, string>): Record<string, string> {
  return {
    'x-content-type-options': 'nosniff',
    'content-security-policy': "sandbox; default-src 'none'",
    ...extra,
  }
}

async function streamFileWithRange(
  request: Request,
  filePath: string,
  mime: string,
  filename: string,
  immutable: boolean,
  download: boolean,
): Promise<Response> {
  const { size } = await stat(filePath)
  let start = 0
  let end = size > 0 ? size - 1 : 0
  const raw = request.headers.get('range')
  if (raw !== null) {
    const match = /^bytes=(\d*)-(\d*)$/u.exec(raw)
    if (match === null || (match[1] === '' && match[2] === '') || size === 0) {
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
    }
    if (match[1] === '') {
      start = Math.max(0, size - Number(match[2]))
    } else {
      start = Number(match[1])
      if (match[2] !== '') end = Math.min(end, Number(match[2]))
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) {
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
    }
  }

  const length = size === 0 ? 0 : end - start + 1
  const headers = securityHeaders({
    'content-type': mime,
    'accept-ranges': 'bytes',
    'content-length': String(length),
    'cache-control': immutable ? 'private, max-age=31536000, immutable' : 'no-store',
    ...raw !== null ? { 'content-range': `bytes ${start}-${end}/${size}` } : {},
    ...download ? { 'content-disposition': contentDisposition(filename) } : {},
  })

  if (request.method === 'HEAD') {
    return new Response(null, { status: raw === null ? 200 : 206, headers })
  }
  if (size === 0) {
    return new Response(new Uint8Array(0), { status: 200, headers })
  }

  const stream = createReadStream(filePath, { start, end })
  const cancel = (): void => { stream.destroy() }
  request.signal.addEventListener('abort', cancel, { once: true })
  stream.once('close', () => { request.signal.removeEventListener('abort', cancel) })
  if (request.signal.aborted) cancel()
  return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, {
    status: raw === null ? 200 : 206,
    headers,
  })
}

/**
 * Handle `GET` / `HEAD /api/media-library/content`.
 * @param request - incoming HTTP request.
 * @param deps - media library dependencies.
 * @returns HTTP response with bytes, 206 range, or error status.
 */
export async function handleContentRequest(request: Request, deps: MediaLibraryHttpDeps): Promise<Response> {
  deps.authorizeTenant?.()
  const url = new URL(request.url)
  const sourceId = (url.searchParams.get('source') ?? PERSONAL_SOURCE_ID) as MediaSourceId
  const assetId = url.searchParams.get('id') as MediaAssetId | null
  if (assetId === null || assetId.length === 0) {
    return new Response('Missing id parameter', { status: 400 })
  }

  const variant = url.searchParams.get('variant') ?? 'original'
  const versionParam = url.searchParams.get('v')
  const download = url.searchParams.get('download') === '1'

  const source = deps.getSource(sourceId)
  if (source === undefined) {
    return new Response('Unknown source', { status: 404 })
  }

  let asset: MediaAssetRecord | undefined
  let resolvedContent: MediaContentStreamTarget | undefined
  if (source.getWithContent !== undefined) {
    const resolved = await source.getWithContent(assetId)
    asset = resolved?.asset
    resolvedContent = resolved?.content
  } else {
    asset = await source.get(assetId)
  }
  if (asset === undefined) {
    return new Response('Asset not found', { status: 404 })
  }
  deps.authorizeTenant?.()

  const immutable = deps.authorizeTenant === undefined && versionParam !== null && versionParam === asset.version

  if (asset.kind === 'video' && variant === 'thumb') {
    const edge = resolveVideoThumbEdge(url.searchParams.get('edge'))
    if (edge === undefined) return new Response('Invalid video thumbnail edge', { status: 400 })
    let hostPath: string | undefined
    let sourceVersion = asset.version
    if (asset.storage.kind === 'file-attachment') {
      hostPath = deps.attachments.fileHostPath(asset.storage.ref)
    } else if (asset.storage.kind === 'readonly-path' && source.resolveContent !== undefined) {
      try {
        const target = resolvedContent ?? await source.resolveContent(assetId)
        hostPath = target?.hostPath
        sourceVersion = target?.version ?? asset.version
      } catch (error) {
        // A stale or inaccessible shared file must fall back to the original media path.
        void error
        return new Response('Video thumbnail unavailable', { status: 503 })
      }
    }
    if (hostPath === undefined) return new Response('Video thumbnail unavailable', { status: 404 })
    try {
      deps.authorizeTenant?.()
      const etag = deps.authorizeTenant !== undefined && versionParam !== null && versionParam === sourceVersion
        ? videoThumbEtag(sourceId, assetId, sourceVersion, edge)
        : undefined
      if (etag !== undefined && matchesIfNoneMatch(request, etag)) {
        if (asset.storage.kind === 'readonly-path' && source.resolveContent !== undefined) {
          const current = await source.resolveContent(assetId)
          if (current?.hostPath !== hostPath || current.version !== sourceVersion) {
            return new Response('Video thumbnail unavailable', { status: 503 })
          }
        }
        deps.authorizeTenant?.()
        return new Response(null, {
          status: 304,
          headers: securityHeaders({
            'cache-control': 'private, no-cache, must-revalidate',
            etag,
          }),
        })
      }
      const thumbnail = await deps.thumbCache.getVideoOrCreate(hostPath, sourceVersion, edge)
      deps.authorizeTenant?.()
      if (asset.storage.kind === 'readonly-path' && source.resolveContent !== undefined) {
        const current = await source.resolveContent(assetId)
        if (current?.hostPath !== hostPath || current.version !== sourceVersion) {
          return new Response('Video thumbnail unavailable', { status: 503 })
        }
      }
      const durationSeconds = thumbnail.durationSeconds ?? asset.durationSeconds
      return new Response(new Uint8Array(thumbnail.bytes), {
        status: 200,
        headers: securityHeaders({
          'content-type': 'image/webp',
          'content-length': String(thumbnail.bytes.byteLength),
          'cache-control': etag !== undefined ? 'private, no-cache, must-revalidate'
            : (immutable ? 'private, max-age=31536000, immutable' : 'no-store'),
          ...etag === undefined ? {} : { etag },
          ...durationSeconds === undefined ? {} : { 'x-media-duration-seconds': String(durationSeconds) },
        }),
      })
    } catch (error) {
      // Thumbnail generation is optional; original video playback stays available.
      void error
      return new Response('Video thumbnail unavailable', { status: 503 })
    }
  }

  if (asset.storage.kind === 'image-attachment') {
    const ref = asset.storage.ref
    if (variant === 'thumb' || variant === 'display') {
      deps.authorizeTenant?.()
      const edge = variant === 'thumb' ? deps.config.thumbMaxEdge : deps.config.displayMaxEdge
      const hostPath = deps.attachments.imageHostPath(ref)
      if (hostPath !== undefined) {
        const etag = deps.authorizeTenant !== undefined && versionParam === asset.version
          ? imagePreviewEtag(sourceId, assetId, asset.version, hostPath, edge) : undefined
        if (etag !== undefined && matchesIfNoneMatch(request, etag)) {
          deps.authorizeTenant?.()
          return new Response(null, { status: 304, headers: securityHeaders({ 'cache-control': 'private, no-cache, must-revalidate', etag }) })
        }
        const webp = await deps.thumbCache.getOrCreate(hostPath, asset.version, edge)
        deps.authorizeTenant?.()
        return new Response(new Uint8Array(webp), {
          status: 200,
          headers: securityHeaders({
            'content-type': 'image/webp',
            'content-length': String(webp.byteLength),
            'cache-control': etag !== undefined ? 'private, no-cache, must-revalidate' : (immutable ? 'private, max-age=31536000, immutable' : 'no-store'),
            ...etag === undefined ? {} : { etag },
          }),
        })
      }
    }
    const hostPath = deps.attachments.imageHostPath(ref)
    if (hostPath !== undefined) {
      deps.authorizeTenant?.()
      return streamFileWithRange(request, hostPath, asset.mediaType, asset.name, immutable, download)
    }
    deps.authorizeTenant?.()
    const stored = await deps.attachments.readImage(ref, request.signal)
    deps.authorizeTenant?.()
    return new Response(new Uint8Array(stored.data), {
      status: 200,
      headers: securityHeaders({
        'content-type': stored.ref.mediaType,
        'content-length': String(stored.data.byteLength),
        'cache-control': immutable ? 'private, max-age=31536000, immutable' : 'no-store',
        ...download ? { 'content-disposition': contentDisposition(asset.name) } : {},
      }),
    })
  }

  if (asset.storage.kind === 'file-attachment') {
    const ref = asset.storage.ref
    const hostPath = deps.attachments.fileHostPath(ref)
    if (hostPath !== undefined) {
      deps.authorizeTenant?.()
      return streamFileWithRange(request, hostPath, asset.mediaType, asset.name, immutable, download)
    }
    const chunks: Uint8Array[] = []
    deps.authorizeTenant?.()
    for await (const chunk of deps.attachments.readFileStream(ref, request.signal)) {
      chunks.push(chunk)
    }
    deps.authorizeTenant?.()
    const buf = Buffer.concat(chunks)
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: securityHeaders({
        'content-type': asset.mediaType,
        'content-length': String(buf.byteLength),
        'cache-control': immutable ? 'private, max-age=31536000, immutable' : 'no-store',
        ...download ? { 'content-disposition': contentDisposition(asset.name) } : {},
      }),
    })
  }

  if (asset.storage.kind === 'readonly-path' && source.resolveContent !== undefined) {
    const target = resolvedContent ?? await source.resolveContent(assetId)
    if (target === undefined || target.hostPath === undefined) {
      return new Response('Asset content unavailable', { status: 404 })
    }
    if (asset.kind === 'image' && (variant === 'thumb' || variant === 'display')) {
      deps.authorizeTenant?.()
      const edge = variant === 'thumb' ? deps.config.thumbMaxEdge : deps.config.displayMaxEdge
      const etag = deps.authorizeTenant !== undefined && versionParam === target.version
        ? imagePreviewEtag(sourceId, assetId, target.version, target.hostPath, edge) : undefined
      const notModified = etag !== undefined && matchesIfNoneMatch(request, etag)
      const webp = notModified ? undefined : await deps.thumbCache.getOrCreate(target.hostPath, target.version, edge)
      deps.authorizeTenant?.()
      let current: MediaContentStreamTarget | undefined
      try {
        current = await source.resolveContent(assetId)
      } catch (error: unknown) {
        // A preview is unavailable when its authorized source path changes during generation.
        void error
        return new Response('Asset content unavailable', { status: 503 })
      }
      if (current?.hostPath !== target.hostPath || current.version !== target.version) {
        return new Response('Asset content unavailable', { status: 503 })
      }
      if (notModified && etag !== undefined) {
        deps.authorizeTenant?.()
        return new Response(null, { status: 304, headers: securityHeaders({ 'cache-control': 'private, no-cache, must-revalidate', etag }) })
      }
      if (webp === undefined) throw new Error('Missing image preview')
      return new Response(new Uint8Array(webp), {
        status: 200,
        headers: securityHeaders({
          'content-type': 'image/webp',
          'content-length': String(webp.byteLength),
          'cache-control': etag !== undefined ? 'private, no-cache, must-revalidate' : (immutable ? 'private, max-age=31536000, immutable' : 'no-store'),
          ...etag === undefined ? {} : { etag },
        }),
      })
    }
    deps.authorizeTenant?.()
    return streamFileWithRange(request, target.hostPath, target.mediaType, target.filename, immutable, download)
  }

  return new Response('Asset content is hosted externally', { status: 404 })
}

/**
 * Handle `POST /api/media-library/upload` with streaming byte-limit enforcement.
 * @param request - incoming streaming upload request.
 * @param deps - media library dependencies.
 * @returns JSON `{ item, deduplicated }`.
 */
export async function handleUploadRequest(request: Request, deps: MediaLibraryHttpDeps): Promise<Response> {
  deps.authorizeTenant?.()
  const url = new URL(request.url)
  const rawName = url.searchParams.get('name') ?? 'upload'
  const name = path.basename(rawName).trim() || 'upload'
  const declaredMime = url.searchParams.get('mediaType')?.trim()
  const inferred = mediaTypeFromFilename(name)
  const mediaType = declaredMime && declaredMime.length > 0
    ? declaredMime
    : (inferred?.mediaType ?? 'application/octet-stream')
  const rawRole = url.searchParams.get('role') ?? 'general'
  const role: MediaAssetRole = VALID_ROLES.has(rawRole) ? (rawRole as MediaAssetRole) : 'general'
  const collectionId = url.searchParams.get('collectionId') as MediaCollectionId | null
  const pinnedSubject = url.searchParams.get('pinnedSubject') === '1'
  const favoriteParam = url.searchParams.get('favorite') === '1'
  const markFrequent = favoriteParam || pinnedSubject

  if (request.body === null) {
    return new Response('Missing request body', { status: 400 })
  }

  const maxBytes = deps.config.maxUploadBytes
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel()
        return new Response(`Upload exceeds maximum size of ${maxBytes} bytes`, { status: 413 })
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const data = Buffer.concat(chunks)
  deps.authorizeTenant?.()

  let result: { readonly item: MediaAssetRecord; readonly deduplicated: boolean } | undefined
  if (SUPPORTED_IMAGE_MIMES.has(mediaType)) {
    const [ref] = await deps.attachments.saveImages([{
      data,
      mediaType: mediaType as ImageMediaType,
      name,
    }])
    if (ref === undefined) {
      return new Response('Failed to save image', { status: 500 })
    }
    result = await deps.personal.upsert({
      kind: 'image',
      role,
      origin: 'manual-upload',
      name,
      mediaType: ref.mediaType,
      bytes: ref.bytes,
      width: ref.width,
      height: ref.height,
      contentKey: `img:${ref.attachmentId}`,
      version: ref.attachmentId,
      storage: { kind: 'image-attachment', ref },
      favorite: markFrequent,
      pinnedSubject: markFrequent,
      ...collectionId !== null && collectionId.length > 0 ? { collectionIds: [collectionId] } : {},
    }, 'explicit')
  } else {
    const ref = await deps.attachments.saveFile({ data, name })
    result = await deps.personal.upsert({
      kind: kindFromMediaType(mediaType),
      role,
      origin: 'manual-upload',
      name,
      mediaType,
      bytes: ref.bytes,
      contentKey: `file:${ref.attachmentId}`,
      version: ref.attachmentId,
      storage: { kind: 'file-attachment', ref, mediaType },
      favorite: markFrequent,
      pinnedSubject: false,
      ...collectionId !== null && collectionId.length > 0 ? { collectionIds: [collectionId] } : {},
    }, 'explicit')
  }

  if (result === undefined) {
    return new Response('Failed to index uploaded asset', { status: 500 })
  }
  if (result.item.kind === 'video' && result.item.storage.kind === 'file-attachment') {
    deps.authorizeTenant?.()
    const hostPath = deps.attachments.fileHostPath(result.item.storage.ref)
    if (hostPath !== undefined) {
      void deps.thumbCache.prewarmVideoThumbs(hostPath, result.item.version).catch((error: unknown) => {
        // Upload completion is independent from optional cover generation.
        void error
      })
    }
  }
  deps.notifyChanged('upsert')
  return new Response(JSON.stringify(result), {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

function uniqueZipFilename(raw: string, used: Set<string>): string {
  const leaf = path.basename(raw).replace(/[\\/]/gu, '_') || 'file'
  if (!used.has(leaf)) {
    used.add(leaf)
    return leaf
  }
  const ext = path.extname(leaf)
  const stem = ext.length > 0 ? leaf.slice(0, -ext.length) : leaf
  let n = 2
  while (true) {
    const candidate = `${stem} (${n})${ext}`
    if (!used.has(candidate)) {
      used.add(candidate)
      return candidate
    }
    n++
  }
}

/**
 * Handle `GET /api/media-library/zip?ids=a,b,c`.
 * @param request - incoming HTTP request.
 * @param deps - media library dependencies.
 * @returns ZIP archive response.
 */
export async function handleZipRequest(request: Request, deps: MediaLibraryHttpDeps): Promise<Response> {
  deps.authorizeTenant?.()
  const url = new URL(request.url)
  const rawIds = url.searchParams.get('ids') ?? ''
  const ids = rawIds.split(',').map(s => s.trim()).filter(Boolean) as MediaAssetId[]
  if (ids.length === 0) {
    return new Response('No asset ids provided', { status: 400 })
  }
  if (ids.length > deps.config.maxZipItems) {
    return new Response(`ZIP exceeds maximum of ${deps.config.maxZipItems} items`, { status: 400 })
  }

  const files: Record<string, Uint8Array> = {}
  const usedNames = new Set<string>()
  let totalBytes = 0

  for (const id of ids) {
    deps.authorizeTenant?.()
    const asset = await deps.personal.get(id)
    if (asset === undefined) continue
    deps.authorizeTenant?.()
    let bytes: Uint8Array | undefined
    if (asset.storage.kind === 'image-attachment') {
      const hostPath = deps.attachments.imageHostPath(asset.storage.ref)
      if (hostPath !== undefined) {
        deps.authorizeTenant?.()
        bytes = new Uint8Array(await readFile(hostPath))
      } else {
        deps.authorizeTenant?.()
        bytes = new Uint8Array((await deps.attachments.readImage(asset.storage.ref, request.signal)).data)
      }
      deps.authorizeTenant?.()
    } else if (asset.storage.kind === 'file-attachment') {
      const hostPath = deps.attachments.fileHostPath(asset.storage.ref)
      if (hostPath !== undefined) {
        deps.authorizeTenant?.()
        bytes = new Uint8Array(await readFile(hostPath))
      } else {
        const chunks: Uint8Array[] = []
        deps.authorizeTenant?.()
        for await (const chunk of deps.attachments.readFileStream(asset.storage.ref, request.signal)) {
          chunks.push(chunk)
        }
        deps.authorizeTenant?.()
        bytes = new Uint8Array(Buffer.concat(chunks))
      }
    }
    if (bytes === undefined) continue
    totalBytes += bytes.byteLength
    if (totalBytes > deps.config.maxZipBytes) {
      return new Response(`ZIP exceeds maximum size of ${deps.config.maxZipBytes} bytes`, { status: 413 })
    }
    const zipName = uniqueZipFilename(asset.name, usedNames)
    files[zipName] = bytes
  }

  const archive = zipSync(files, { level: 0 })
  return new Response(new Uint8Array(archive), {
    status: 200,
    headers: securityHeaders({
      'content-type': 'application/zip',
      'content-length': String(archive.byteLength),
      'cache-control': 'no-store',
      'content-disposition': contentDisposition('media-library.zip'),
    }),
  })
}
