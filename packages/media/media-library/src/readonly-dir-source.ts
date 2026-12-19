/**
 * Readonly shared directory source with strict path containment, symlink
 * rejection, and graceful offline degradation.
 * @module @deepseek-ai/dsh-media-library/src/readonly-dir-source
 */

import type { Stats } from 'node:fs'
import { lstat, readdir, realpath, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import type { UnifiedStorage } from '@deepseek-ai/dsh-unified-storage'
import type { ResolvedMediaLibraryConfig, ResolvedSharedRoot } from './config.ts'
import { MEDIA_LIBRARY_EXTENSIONS, mediaTypeFromFilename, type MediaContentStreamTarget, type MediaLibrarySource } from './source.ts'
import type {
  MediaAssetId,
  MediaAssetRecord,
  MediaBrowseRequest,
  MediaBrowseResult,
  MediaFolderEntry,
  MediaSourceInfo,
} from './types.ts'

type MediaLibraryDirectoryAccess = Pick<UnifiedStorage, 'authorizeRoot' | 'browse'>

function fileVersion(metadata: {
  readonly dev: number
  readonly ino: number
  readonly size: number
  readonly mtimeMs: number
  readonly ctimeMs: number
}): string {
  const revision = createHash('sha256')
    .update([metadata.dev, metadata.ino, metadata.size, metadata.mtimeMs, metadata.ctimeMs].join(':'))
    .digest('hex')
  return `sha256:${revision}`
}

function indexedFileVersion(fileRevision: string | undefined, mtimeMs: number, size: number): string {
  return fileRevision === undefined ? `legacy:${Math.trunc(mtimeMs)}:${size}` : `sha256:${fileRevision}`
}

function isPathInside(rootReal: string, candidateReal: string): boolean {
  const normRoot = process.platform === 'win32' ? rootReal.toLowerCase() : rootReal
  const normCandidate = process.platform === 'win32' ? candidateReal.toLowerCase() : candidateReal
  if (normCandidate === normRoot) return true
  const prefix = normRoot.endsWith(path.sep) ? normRoot : `${normRoot}${path.sep}`
  return normCandidate.startsWith(prefix)
}

function normalizeRelativePath(raw: string | undefined): string {
  if (raw === undefined || raw.trim() === '') return ''
  if (/[\0\r\n]/u.test(raw)) {
    throw /* plain-error: normalizeRelativePath throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: invalid control character in relative path')
  }
  const normalized = raw.replace(/\\/gu, '/').replace(/^\/+|\/+$/gu, '')
  if (normalized === '') return ''
  const segments = normalized.split('/')
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      throw /* plain-error: normalizeRelativePath throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: path traversal is not allowed')
    }
  }
  return segments.join('/')
}

/** Readonly directory-backed media library source. */
export class ReadonlyDirSource implements MediaLibrarySource {
  private available = true

  constructor(
    private readonly root: ResolvedSharedRoot,
    private readonly config: ResolvedMediaLibraryConfig,
    private readonly unifiedStorage?: MediaLibraryDirectoryAccess,
  ) {}

  /** @inheritdoc */
  info(): MediaSourceInfo {
    let authorized = true
    try {
      this.unifiedStorage?.authorizeRoot(this.root.path)
    } catch (error: unknown) {
      // Hide availability after access is revoked; browse and content calls still reject.
      void error
      authorized = false
    }
    return {
      id: this.root.id,
      label: this.root.label,
      scope: 'shared-readonly',
      defaultRole: this.root.defaultRole,
      available: this.available && authorized,
      capabilities: {
        write: false,
        update: false,
        remove: false,
        organize: false,
        favorite: false,
        browseFolders: true,
      },
    }
  }

  /**
   * Probe root availability without throwing.
   * @returns true when the root exists as a directory, false when it is missing or unreadable; the probe refreshes reported availability.
   */
  async checkAvailability(): Promise<boolean> {
    try {
      this.unifiedStorage?.authorizeRoot(this.root.path)
      const st = await stat(this.root.path)
      this.available = st.isDirectory()
    } catch {
      this.available = false
    }
    return this.available
  }

  /** @inheritdoc */
  async browse(request: MediaBrowseRequest): Promise<MediaBrowseResult> {
    const rel = normalizeRelativePath(request.relativePath)
    this.unifiedStorage?.authorizeRoot(this.root.path)
    const limit = Math.max(1, Math.min(request.limit ?? this.config.defaultPageSize, this.config.maxPageSize))
    const indexed = await this.unifiedStorage?.browse(this.root.path, {
      relativePath: rel,
      limit,
      extensions: MEDIA_LIBRARY_EXTENSIONS,
      ...request.query === undefined ? {} : { query: request.query },
      ...request.cursor === undefined ? {} : { cursor: request.cursor },
    })
    if (indexed !== undefined) {
      const folders = indexed.folders.flatMap((folder) => {
        try {
          const relativePath = normalizeRelativePath(folder.relativePath)
          return relativePath === '' ? [] : [{ name: folder.name, relativePath }]
        } catch (error: unknown) {
          void error
          return []
        }
      })
      const items = indexed.items.flatMap((item) => {
        try {
          const relativePath = normalizeRelativePath(item.relativePath)
          const name = path.posix.basename(relativePath)
          const media = mediaTypeFromFilename(name)
          if (relativePath === '' || media === undefined || item.size < 0 || !Number.isSafeInteger(item.size)) return []
          const version = indexedFileVersion(item.fileRevision, item.mtimeMs, item.size)
          return [this.buildRecord(relativePath, name, media.mediaType, media.kind, item.size, item.mtimeMs, version)]
        } catch (error: unknown) {
          void error
          return []
        }
      })
      return {
        sourceId: this.root.id,
        relativePath: rel,
        available: true,
        folders,
        items,
        ...indexed.cursorExpired === true ? { cursorExpired: true } : {},
        total: indexed.total,
        ...indexed.nextCursor === undefined ? {} : { nextCursor: indexed.nextCursor },
      }
    }

    const rootReal = await this.resolveRootReal()
    if (rootReal === undefined) {
      return {
        sourceId: this.root.id,
        relativePath: rel,
        available: false,
        folders: [],
        items: [],
        total: 0,
      }
    }

    const dir = await this.resolveSafePath(rootReal, rel, true)
    const entries = await readdir(dir.path, { withFileTypes: true })
    const search = request.query?.trim().toLowerCase() ?? ''
    const folders: MediaFolderEntry[] = []
    const items: MediaAssetRecord[] = []

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const childRel = rel === '' ? entry.name : `${rel}/${entry.name}`
      const childFull = path.join(dir.path, entry.name)
      const lst = await lstat(childFull).catch(() => undefined)
      if (lst === undefined || lst.isSymbolicLink()) continue

      if (lst.isDirectory()) {
        if (search === '' || entry.name.toLowerCase().includes(search)) {
          folders.push({ name: entry.name, relativePath: childRel })
        }
        continue
      }
      if (!lst.isFile()) continue
      const media = mediaTypeFromFilename(entry.name)
      if (media === undefined) continue
      if (search !== '' && !entry.name.toLowerCase().includes(search)) continue

      const version = fileVersion(lst)
      items.push(this.buildRecord(childRel, entry.name, media.mediaType, media.kind, lst.size, lst.mtimeMs, version))
    }

    folders.sort((a, b) => a.name.localeCompare(b.name))
    items.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name))

    const offset = request.cursor !== undefined ? Math.max(0, Number.parseInt(request.cursor, 10) || 0) : 0
    const page = items.slice(offset, offset + limit)
    const nextCursor = offset + page.length < items.length ? String(offset + page.length) : undefined

    return {
      sourceId: this.root.id,
      relativePath: rel,
      available: true,
      folders,
      items: page,
      ...nextCursor === undefined ? {} : { nextCursor },
      total: items.length,
    }
  }

  /** @inheritdoc */
  async get(id: MediaAssetId): Promise<MediaAssetRecord | undefined> {
    return (await this.getWithContent(id))?.asset
  }

  /** @inheritdoc */
  async getWithContent(id: MediaAssetId): Promise<{
    readonly asset: MediaAssetRecord
    readonly content: MediaContentStreamTarget
  } | undefined> {
    this.unifiedStorage?.authorizeRoot(this.root.path)
    const rel = normalizeRelativePath(id)
    if (rel === '') return undefined
    const rootReal = await this.resolveRootReal()
    if (rootReal === undefined) return undefined
    const safe = await this.resolveSafePath(rootReal, rel, false).catch(() => undefined)
    if (safe === undefined) return undefined
    const { stats } = safe
    const name = path.posix.basename(rel)
    const media = mediaTypeFromFilename(name)
    if (media === undefined) return undefined
    const version = fileVersion(stats)
    return {
      asset: this.buildRecord(rel, name, media.mediaType, media.kind, stats.size, stats.mtimeMs, version),
      content: { mediaType: media.mediaType, filename: name, version, hostPath: safe.path },
    }
  }

  /** @inheritdoc */
  async resolveContent(id: MediaAssetId): Promise<MediaContentStreamTarget | undefined> {
    return (await this.getWithContent(id))?.content
  }

  private async resolveRootReal(): Promise<string | undefined> {
    this.unifiedStorage?.authorizeRoot(this.root.path)
    try {
      const real = await realpath(this.root.path)
      const st = await stat(real)
      this.available = st.isDirectory()
      return this.available ? real : undefined
    } catch {
      this.available = false
      return undefined
    }
  }

  private async resolveSafePath(
    rootReal: string, rel: string, expectDir: boolean,
  ): Promise<{ readonly path: string; readonly stats: Stats }> {
    const segments = rel === '' ? [] : rel.split('/')
    let current = rootReal
    for (const seg of segments) {
      current = path.join(current, seg)
      const lst = await lstat(current)
      if (lst.isSymbolicLink()) {
        throw /* plain-error: resolveSafePath throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: symbolic links are not permitted in readonly shared roots')
      }
    }
    const candidateReal = await realpath(current)
    if (!isPathInside(rootReal, candidateReal)) {
      throw /* plain-error: resolveSafePath throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: resolved path escapes readonly shared root')
    }
    const st = await lstat(candidateReal)
    if (st.isSymbolicLink()) {
      throw /* plain-error: resolveSafePath throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: symbolic links are not permitted in readonly shared roots')
    }
    if (expectDir && !st.isDirectory()) {
      throw /* plain-error: resolveSafePath throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: target path is not a directory')
    }
    if (!expectDir && !st.isFile()) {
      throw /* plain-error: resolveSafePath throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('media-library: target path is not a file')
    }
    return { path: candidateReal, stats: st }
  }

  private buildRecord(
    relativePath: string,
    name: string,
    mediaType: string,
    kind: MediaAssetRecord['kind'],
    bytes: number,
    mtimeMs: number,
    version: string,
  ): MediaAssetRecord {
    const ts = Math.trunc(mtimeMs)
    return {
      id: relativePath as MediaAssetId,
      sourceId: this.root.id,
      scope: 'shared-readonly',
      kind,
      role: this.root.defaultRole,
      origin: 'external-readonly',
      name,
      mediaType,
      bytes,
      contentKey: `ro:${this.root.id}:${relativePath}`,
      version,
      storage: {
        kind: 'readonly-path',
        rootId: this.root.id,
        relativePath,
        version,
      },
      favorite: false,
      pinnedSubject: false,
      tags: [],
      collectionIds: [],
      createdAt: ts,
      updatedAt: ts,
    }
  }
}
