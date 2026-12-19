/** Controlled filesystem responses place source races between their verified observations. */
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AttachmentId, FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import { Config } from '../src/config.ts'
import { browseComplianceSource, containedDirectory, snapshotComplianceSource } from '../src/sources.ts'

const filesystem = vi.hoisted(() => ({
  root: '', outside: '', defect: '', realpaths: 0, lstats: 0, closed: 0, flags: 0,
  streamBytes: 1, declaredBytes: 1, names: ['a.txt'],
}))

vi.mock('node:fs', async original => ({
  ...await original<typeof import('node:fs')>(),
  realpath: vi.fn((path: string, callback: (error: null, result: string) => void) => {
    filesystem.realpaths++
    let result: string
    if (filesystem.defect === 'directory-moved' && filesystem.realpaths === 3) result = filesystem.outside
    else if (filesystem.defect === 'file-escaped' && path.endsWith('a.txt')) result = join(filesystem.outside, 'a.txt')
    else if (filesystem.defect === 'final-path' && filesystem.realpaths === 5) result = join(filesystem.root, 'other.txt')
    else result = path
    callback(null, result)
  }),
}))

vi.mock('node:fs/promises', () => {
  const stats = (file = true, symbolic = false, dev = 1, ino = 1) => ({
    isFile: () => file, isDirectory: () => !file && !symbolic, isSymbolicLink: () => symbolic,
    dev, ino, size: filesystem.declaredBytes,
  })
  return {
    lstat: vi.fn(async (path: string) => {
      if (path === filesystem.root) return stats(false)
      filesystem.lstats++
      if (filesystem.lstats === 1 && filesystem.defect === 'before-link') return stats(false, true)
      if (filesystem.lstats === 1 && filesystem.defect === 'before-directory') return stats(false)
      if (filesystem.lstats === 2 && filesystem.defect === 'after-link') return stats(false, true)
      if (filesystem.lstats === 2 && filesystem.defect === 'after-device') return stats(true, false, 2)
      if (filesystem.lstats === 2 && filesystem.defect === 'after-inode') return stats(true, false, 1, 2)
      return stats()
    }),
    readdir: vi.fn(async () => filesystem.names.map(name => ({ name,
      isFile: () => filesystem.defect !== 'special-entry' && filesystem.defect !== 'many-directories',
      isDirectory: () => filesystem.defect === 'many-directories', isSymbolicLink: () => false,
    }))),
    open: vi.fn(async (_path: string, flags: number) => {
      filesystem.flags = flags
      return {
        stat: async () => stats(filesystem.defect !== 'opened-directory', false,
          filesystem.defect === 'opened-device' ? 2 : 1, filesystem.defect === 'opened-inode' ? 2 : 1),
        createReadStream: () => (async function* () {
          if (filesystem.defect === 'string-stream') yield 'not file bytes'
          else yield new Uint8Array(filesystem.streamBytes)
        })(),
        close: async () => { filesystem.closed++ },
      }
    }),
  }
})

beforeEach(() => {
  Object.assign(filesystem, { root: resolve('virtual-source'), outside: resolve('virtual-outside'), defect: '', realpaths: 0,
    lstats: 0, closed: 0, flags: 0, streamBytes: 1, declaredBytes: 1, names: ['a.txt'] })
})
afterEach(() => { vi.restoreAllMocks() })

const source = () => ({ id: 'p', label: 'P', path: filesystem.root })
const signal = () => new AbortController().signal
const save = async (data: AsyncIterable<Uint8Array>, name: string): Promise<FileAttachmentRef> => {
  let bytes = 0
  for await (const chunk of data) bytes += chunk.length
  return { attachmentId: name as AttachmentId, name, bytes }
}

describe('shared-drive filesystem races and budgets', () => {
  it.each(['before-link', 'before-directory', 'after-link', 'opened-directory', 'opened-device', 'opened-inode', 'after-device', 'after-inode', 'final-path', 'file-escaped'])('refuses changed file identity %s without reading bytes', async (defect) => {
    filesystem.defect = defect
    let saved = false
    const files = await snapshotComplianceSource(source(), '', Config().limits, async () => { saved = true; throw new Error('must not read') }, signal())
    expect(saved).toBe(false)
    expect(files).toHaveLength(1)
    expect(files[0]?.unavailableReason).toMatch(/变化|离开/u)
    expect(filesystem.closed).toBe(['before-link', 'before-directory', 'file-escaped'].includes(defect) ? 0 : 1)
  })

  it('stops when a directory moves outside the selected tree before enumeration', async () => {
    filesystem.defect = 'directory-moved'
    await expect(snapshotComplianceSource(source(), '', Config().limits, save, signal())).rejects.toThrow('directory changed')
    expect(filesystem.closed).toBe(0)
  })

  it('counts directory entries as well as files to bound empty-tree scans', async () => {
    filesystem.defect = 'many-directories'
    await expect(snapshotComplianceSource(source(), '', { ...Config().limits, maxFiles: 1 }, save, signal())).rejects.toThrow('too many entries')
  })

  it('does not send special filesystem entries to attachment storage', async () => {
    filesystem.defect = 'special-entry'
    expect(await snapshotComplianceSource(source(), '', Config().limits, save, signal())).toEqual([])
  })

  it.each(['string-stream', 'grown-file', 'short-save'])('releases the open handle when stream verification fails: %s', async (defect) => {
    filesystem.defect = defect
    if (defect === 'grown-file') filesystem.streamBytes = 2
    await expect(snapshotComplianceSource(source(), '', Config().limits,
      defect === 'short-save' ? async () => ({ attachmentId: 'bad' as AttachmentId, name: 'a.txt', bytes: 0 }) : save, signal())).rejects.toThrow(/stream did not return|file changed/u)
    expect(filesystem.closed).toBe(1)
  })

  it('verifies stream size against the per-file limit independently of the initial stat', async () => {
    const limits = { ...Config().limits, maxFileBytes: 1 }
    filesystem.streamBytes = 2
    await expect(snapshotComplianceSource(source(), '', limits, save, signal())).rejects.toThrow('file changed')
    expect(filesystem.closed).toBe(1)
  })

  it('supports Windows read-only flags without depending on POSIX no-follow support', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')
    if (descriptor === undefined) throw new Error('platform descriptor missing')
    try {
      Object.defineProperty(process, 'platform', { ...descriptor, value: 'win32' })
      expect(await snapshotComplianceSource(source(), '', Config().limits, save, signal())).toHaveLength(1)
      expect(filesystem.flags).toBe(0)
    } finally { Object.defineProperty(process, 'platform', descriptor) }
  })

  it('returns sorted browser entries and treats the selected root itself as contained', async () => {
    filesystem.names = ['b.txt', 'a.txt']
    expect((await browseComplianceSource(source(), '')).entries.map(entry => entry.name)).toEqual(['a.txt', 'b.txt'])
    expect(await containedDirectory(source(), '')).toBe(filesystem.root)
    expect(dirname(join(filesystem.root, 'a.txt'))).toBe(filesystem.root)
  })
})
