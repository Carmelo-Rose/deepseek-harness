/**
 * Readonly shared directory source with strict path containment, symlink
 * rejection, and graceful offline degradation.
 * @module @deepseek-ai/dsh-media-library/src/readonly-dir-source
 */

import { lstat, readdir, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import type { ResolvedMediaLibraryConfig, ResolvedSharedRoot } from './config.ts'
import { mediaTypeFromFilename, type MediaContentStreamTarget, type MediaLibrarySource } from './source.ts'
import type {
  MediaAssetId,
  MediaAssetRecord,
  MediaBrowseRequest,
  MediaBrowseResult,
  MediaFolderEntry,
  MediaSourceInfo,
} from './types.ts'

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
    throw new Error('media-library: invalid control character in relative path')
  }
  const normalized = raw.replace(/\\/gu, '/').replace(/^\/+|\/+$/gu, '')
  if (normalized === '') return ''
  const segments = normalized.split('/')
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      throw new Error('media-library: path traversal is not allowed')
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
  ) {}

  /** @inheritdoc */
  info(): MediaSourceInfo {
    return {
      id: this.root.id,
      label: this.root.label,
      scope: 'shared-readonly',
      defaultRole: this.root.defaultRole,
      available: this.available,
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

    const dirFull = await this.resolveSafePath(rootReal, rel, true)
    const entries = await readdir(dirFull, { withFileTypes: true })
    const search = request.query?.trim().toLowerCase() ?? ''
    const folders: MediaFolderEntry[] = []
    const items: MediaAssetRecord[] = []

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const childRel = rel === '' ? entry.name : `${rel}/${entry.name}`
      const childFull = path.join(dirFull, entry.name)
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

      const version = `${Math.trunc(lst.mtimeMs)}:${lst.size}`
      items.push(this.buildRecord(childRel, entry.name, media.mediaType, media.kind, lst.size, lst.mtimeMs, version))
    }

    folders.sort((a, b) => a.name.localeCompare(b.name))
    items.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name))

    const limit = Math.max(1, Math.min(request.limit ?? this.config.defaultPageSize, this.config.maxPageSize))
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
    const rel = normalizeRelativePath(id)
    if (rel === '') return undefined
    const rootReal = await this.resolveRootReal()
    if (rootReal === undefined) return undefined
    const full = await this.resolveSafePath(rootReal, rel, false).catch(() => undefined)
    if (full === undefined) return undefined
    const lst = await lstat(full).catch(() => undefined)
    if (lst === undefined || !lst.isFile() || lst.isSymbolicLink()) return undefined
    const name = path.posix.basename(rel)
    const media = mediaTypeFromFilename(name)
    if (media === undefined) return undefined
    const version = `${Math.trunc(lst.mtimeMs)}:${lst.size}`
    return this.buildRecord(rel, name, media.mediaType, media.kind, lst.size, lst.mtimeMs, version)
  }

  /** @inheritdoc */
  async resolveContent(id: MediaAssetId): Promise<MediaContentStreamTarget | undefined> {
    const rel = normalizeRelativePath(id)
    if (rel === '') return undefined
    const rootReal = await this.resolveRootReal()
    if (rootReal === undefined) return undefined
    const full = await this.resolveSafePath(rootReal, rel, false).catch(() => undefined)
    if (full === undefined) return undefined
    const lst = await lstat(full).catch(() => undefined)
    if (lst === undefined || !lst.isFile() || lst.isSymbolicLink()) return undefined
    const name = path.posix.basename(rel)
    const media = mediaTypeFromFilename(name)
    if (media === undefined) return undefined
    return {
      mediaType: media.mediaType,
      filename: name,
      version: `${Math.trunc(lst.mtimeMs)}:${lst.size}`,
      hostPath: full,
    }
  }

  private async resolveRootReal(): Promise<string | undefined> {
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

  private async resolveSafePath(rootReal: string, rel: string, expectDir: boolean): Promise<string> {
    const segments = rel === '' ? [] : rel.split('/')
    let current = rootReal
    for (const seg of segments) {
      current = path.join(current, seg)
      const lst = await lstat(current)
      if (lst.isSymbolicLink()) {
        throw new Error('media-library: symbolic links are not permitted in readonly shared roots')
      }
    }
    const candidateReal = await realpath(current)
    if (!isPathInside(rootReal, candidateReal)) {
      throw new Error('media-library: resolved path escapes readonly shared root')
    }
    const st = await stat(candidateReal)
    if (expectDir && !st.isDirectory()) {
      throw new Error('media-library: target path is not a directory')
    }
    if (!expectDir && !st.isFile()) {
      throw new Error('media-library: target path is not a file')
    }
    return candidateReal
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
