/** Contained, read-only shared-drive browsing and immutable source snapshots. */
import { lstat, open, readdir } from 'node:fs/promises'
import { constants, realpath as resolveRealPath } from 'node:fs'
import { promisify } from 'node:util'
import { isAbsolute, relative, resolve, sep, posix } from 'node:path'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import type { ComplianceRoot } from './config.ts'
import type { ComplianceDirectory, ComplianceLimits, ComplianceMaterialFile } from './types.ts'

// The callback resolver follows links without requiring virtual drives to support native realpath.
const realpath = promisify(resolveRealPath)

/** Expected source failure with no server paths in its public message. */
export class ComplianceSourceError extends /* plain-error: package-local error class; no coded public contract. */ Error {
  /** @param message - safe diagnostic without Host paths. */
  constructor(message: string) { super(message); this.name = 'ComplianceSourceError' }
}

/**
 * Reject absolute paths, traversal, Windows device syntax, and hidden relative identities.
 * @param value - browser-supplied source-relative path.
 * @returns normalized slash-separated path, with an empty root preserved.
 */
export function safeRelativePath(value: string): string {
  if (value.includes('\0') || /[:\\]/u.test(value) || isAbsolute(value)) throw new ComplianceSourceError('Invalid relative material path')
  const parts = value.split('/')
  if (parts.some(part => part === '..' || part === '.')) throw new ComplianceSourceError('Invalid relative material path')
  return parts.filter(Boolean).join('/')
}

/**
 * Resolve a configured directory while refusing symlinks that escape it.
 * @param root - trusted configured source root.
 * @param value - source-relative selection.
 * @returns canonical directory inside the configured root.
 */
export async function containedDirectory(root: ComplianceRoot, value: string): Promise<string> {
  const selected = safeRelativePath(value)
  try {
    const base = await realpath(root.path)
    const target = await realpath(resolve(base, selected))
    const difference = relative(base, target)
    if (difference === '..' || difference.startsWith(`..${sep}`) || isAbsolute(difference)) throw new ComplianceSourceError('Source selection leaves its configured folder')
    if (!(await lstat(target)).isDirectory()) throw new ComplianceSourceError('Source selection is not a folder')
    return target
  } catch (error) {
    if (error instanceof ComplianceSourceError) throw error
    throw new ComplianceSourceError('Source folder is unavailable; reconnect the shared drive and refresh')
  }
}

/**
 * List a single directory; source files are never changed.
 * @param root - trusted source root.
 * @param selected - source-relative folder.
 * @returns visible directory entries without absolute Host paths.
 */
export async function browseComplianceSource(root: ComplianceRoot, selected: string): Promise<ComplianceDirectory> {
  const relativePath = safeRelativePath(selected)
  const folder = await containedDirectory(root, relativePath)
  const entries = await readdir(folder, { withFileTypes: true })
  return {
    relativePath,
    entries: entries.filter(entry => !entry.isSymbolicLink()).map(entry => ({
      name: entry.name, relativePath: posix.join(relativePath, entry.name), directory: entry.isDirectory(),
    })).sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name)),
  }
}

/**
 * Freeze selected files in attachment storage before any model request.
 * @param root - trusted source root.
 * @param selected - source-relative folder.
 * @param limits - deployment intake bounds.
 * @param save - existing streamed attachment storage.
 * @param signal - user cancellation.
 * @returns path-preserving files for the shared material parser.
 */
export async function snapshotComplianceSource(
  root: ComplianceRoot, selected: string, limits: ComplianceLimits,
  save: (data: AsyncIterable<Uint8Array>, name: string, signal: AbortSignal) => Promise<FileAttachmentRef>,
  signal: AbortSignal,
): Promise<ComplianceMaterialFile[]> {
  const folder = await containedDirectory(root, selected)
  const files: ComplianceMaterialFile[] = []
  let totalBytes = 0
  let entriesSeen = 0
  const visit = async (directory: string, prefix: string): Promise<void> => {
    signal.throwIfAborted()
    const canonical = await realpath(directory)
    const directoryDifference = relative(folder, canonical)
    if (directoryDifference === '..' || directoryDifference.startsWith(`..${sep}`) || isAbsolute(directoryDifference)) {
      throw new ComplianceSourceError('Source directory changed while it was being read')
    }
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      signal.throwIfAborted()
      if (++entriesSeen > limits.maxFiles * 2) throw new ComplianceSourceError('Selected folder contains too many entries')
      const path = resolve(directory, entry.name)
      const relativePath = posix.join(prefix, entry.name)
      if (entry.isSymbolicLink()) {
        files.push({ relativePath, unavailableReason: '符号链接未读取，请选择原始素材文件' })
        continue
      }
      if (entry.isDirectory()) { await visit(path, relativePath); continue }
      if (!entry.isFile()) continue
      if (files.length >= limits.maxFiles) throw new ComplianceSourceError('Selected folder contains too many files')
      const before = await lstat(path)
      if (before.isSymbolicLink() || !before.isFile()) {
        files.push({ relativePath, unavailableReason: '素材路径已变化，未读取该文件' })
        continue
      }
      const canonicalFile = await realpath(path)
      const difference = relative(folder, canonicalFile)
      if (difference === '..' || difference.startsWith(`..${sep}`) || isAbsolute(difference)) {
        files.push({ relativePath, unavailableReason: '素材路径已离开所选目录，未读取该文件' })
        continue
      }
      /* v8 ignore next -- each platform covers one side: Windows has no O_NOFOLLOW, POSIX refuses a swapped-in symlink with it. */
      const handle = await open(path, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW))
      try {
        const stat = await handle.stat()
        const after = await lstat(path)
        const finalPath = await realpath(path)
        if (!stat.isFile() || after.isSymbolicLink() || before.dev !== stat.dev || before.ino !== stat.ino
          || after.dev !== stat.dev || after.ino !== stat.ino || finalPath !== canonicalFile) {
          files.push({ relativePath, unavailableReason: '素材路径已变化，未读取该文件' })
          continue
        }
        if (stat.size > limits.maxFileBytes) { files.push({ relativePath, unavailableReason: '文件超过检测大小限制，未读取' }); continue }
        if (totalBytes + stat.size > limits.maxTotalBytes) { files.push({ relativePath, unavailableReason: '批次素材总大小已达上限，该文件未读取' }); continue }
        totalBytes += stat.size
        let readBytes = 0
        const stream = async function* (): AsyncIterable<Uint8Array> {
          for await (const chunk of handle.createReadStream({ autoClose: false, signal })) {
            const bytes: unknown = chunk
            if (!(bytes instanceof Uint8Array)) throw new ComplianceSourceError('Source stream did not return file bytes')
            readBytes += bytes.length
            if (readBytes > stat.size || readBytes > limits.maxFileBytes) throw new ComplianceSourceError('Source file changed while it was being read')
            yield bytes
          }
        }
        const file = await save(stream(), entry.name, signal)
        if (file.bytes !== stat.size) throw new ComplianceSourceError('Source file changed while it was being read')
        files.push({ relativePath, file })
      } finally { await handle.close() }
    }
  }
  await visit(folder, '')
  return files
}
