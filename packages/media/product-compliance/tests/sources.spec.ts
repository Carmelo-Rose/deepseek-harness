/** Shared-drive snapshots cannot follow paths changed after directory enumeration. */
import { mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { AttachmentId, FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import { browseComplianceSource, containedDirectory, safeRelativePath, snapshotComplianceSource } from '../src/sources.ts'
import { Config } from '../src/config.ts'

const roots: string[] = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })

it.each(['\0file', 'C:/file', 'folder\\file', '/absolute', '../outside', 'folder/./file'])('rejects an unsafe shared-drive selection %j', (path) => {
  expect(() => safeRelativePath(path)).toThrow('Invalid relative')
})

it('lists directories before named files and retains relative hierarchy in immutable snapshots', async () => {
  const path = await mkdtemp(join(tmpdir(), 'compliance-source-'))
  roots.push(path)
  await mkdir(join(path, 'folder'))
  await writeFile(join(path, 'folder', 'nested.txt'), 'C')
  await writeFile(join(path, 'a.txt'), 'A')
  await writeFile(join(path, 'b.txt'), 'B')
  const source = { id: 'p', label: 'P', path }
  const directory = await browseComplianceSource(source, '')
  expect(directory.entries.map(entry => [entry.name, entry.directory])).toEqual([['folder', true], ['a.txt', false], ['b.txt', false]])
  expect(safeRelativePath('folder//nested.txt')).toBe('folder/nested.txt')
  const files = await snapshotComplianceSource(source, '', Config().limits, async (stream, name) => {
    let bytes = 0
    for await (const chunk of stream) bytes += chunk.length
    return { attachmentId: name as AttachmentId, name, bytes }
  }, new AbortController().signal)
  expect(files.map(file => file.relativePath).sort()).toEqual(['a.txt', 'b.txt', 'folder/nested.txt'])
  await expect(containedDirectory(source, 'a.txt')).rejects.toThrow('not a folder')
  await expect(containedDirectory(source, 'missing')).rejects.toThrow('unavailable')
})

it('omits symbolic links from browsing and lists them as unread during snapshot', async () => {
  const path = await mkdtemp(join(tmpdir(), 'compliance-source-link-'))
  const outside = await mkdtemp(join(tmpdir(), 'compliance-outside-'))
  roots.push(path, outside)
  // A directory junction needs no special privilege on Windows, so the containment checks run there too.
  await symlink(outside, join(path, 'outside'), process.platform === 'win32' ? 'junction' : 'dir')
  const source = { id: 'p', label: 'P', path }
  expect((await browseComplianceSource(source, '')).entries).toEqual([])
  await expect(containedDirectory(source, 'outside')).rejects.toThrow('leaves')
  const files = await snapshotComplianceSource(source, '', Config().limits, async () => { throw new Error('must not read') }, new AbortController().signal)
  expect(files).toEqual([{ relativePath: 'outside', unavailableReason: '符号链接未读取，请选择原始素材文件' }])
})

it('refuses a folder link that climbs to the parent of the configured root', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'compliance-parent-'))
  const path = join(parent, 'root')
  roots.push(parent)
  await mkdir(path)
  await symlink(parent, join(path, 'up'), process.platform === 'win32' ? 'junction' : 'dir')
  await expect(containedDirectory({ id: 'p', label: 'P', path }, 'up')).rejects.toThrow('leaves')
})

it('lists per-file and aggregate size omissions without reading their content', async () => {
  const path = await mkdtemp(join(tmpdir(), 'compliance-source-budget-'))
  roots.push(path)
  await writeFile(join(path, 'a.txt'), 'AAAA')
  await writeFile(join(path, 'b.txt'), 'BBBB')
  const source = { id: 'p', label: 'P', path }
  const saved: string[] = []
  const save = async (stream: AsyncIterable<Uint8Array>, name: string): Promise<FileAttachmentRef> => {
    let bytes = 0
    for await (const chunk of stream) bytes += chunk.length
    saved.push(name)
    return { attachmentId: name as AttachmentId, name, bytes }
  }
  const oversized = await snapshotComplianceSource(source, '', { ...Config().limits, maxFileBytes: 3 }, save, new AbortController().signal)
  expect(oversized.every(file => file.unavailableReason?.includes('文件超过'))).toBe(true)
  expect(saved).toEqual([])
  const aggregate = await snapshotComplianceSource(source, '', { ...Config().limits, maxTotalBytes: 4 }, save, new AbortController().signal)
  expect(saved).toHaveLength(1)
  expect(aggregate.filter(file => file.unavailableReason?.includes('总大小'))).toHaveLength(1)
  await expect(snapshotComplianceSource(source, '', { ...Config().limits, maxFiles: 1 }, save, new AbortController().signal)).rejects.toThrow('too many files')
})

it.skipIf(process.platform === 'win32')('refuses a later file swapped to an outside symlink before its open', async () => {
  const root = await mkdtemp(join(tmpdir(), 'compliance-source-race-'))
  const outside = await mkdtemp(join(tmpdir(), 'compliance-outside-'))
  roots.push(root, outside)
  await writeFile(join(root, 'a.txt'), 'A')
  await writeFile(join(root, 'b.txt'), 'B')
  await writeFile(join(outside, 'outside.txt'), 'OUTSIDE-ROOT-MARKER')
  const saved: string[] = []
  let replaced = false
  const files = await snapshotComplianceSource({ id: 'p', label: 'P', path: root }, '', Config({} as never).limits,
    async (stream, name): Promise<FileAttachmentRef> => {
      const chunks: Uint8Array[] = []
      for await (const chunk of stream) chunks.push(chunk)
      saved.push(Buffer.concat(chunks).toString('utf8'))
      if (!replaced) {
        replaced = true
        const other = name === 'a.txt' ? 'b.txt' : 'a.txt'
        await unlink(join(root, other))
        await symlink(join(outside, 'outside.txt'), join(root, other))
      }
      return { attachmentId: name as AttachmentId, name, bytes: Buffer.concat(chunks).length }
    }, new AbortController().signal)
  expect(saved).not.toContain('OUTSIDE-ROOT-MARKER')
  expect(files.some(file => file.unavailableReason !== undefined)).toBe(true)
  expect(await readFile(join(outside, 'outside.txt'), 'utf8')).toBe('OUTSIDE-ROOT-MARKER')
})
