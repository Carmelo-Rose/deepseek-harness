/** Windows rename retries reuse one fsynced temp file and keep the first error. */
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { KvUnit, KvUnitDescriptor } from '@deepseek-ai/dsh-storage'
import { JsonStorageBackend } from '../src/index.ts'
import { writeAtomic } from '../src/atomic.ts'

interface RenameHarness {
  opens: number
  writes: number
  syncs: number
  renameAttempts: number
  renameFrom: string[]
  renameFailures: unknown[]
  openFailure: unknown
  writeFailure: unknown
  syncFailure: unknown
  rmFailure: unknown
  mkdirFailure: unknown
}

const state = vi.hoisted((): RenameHarness => ({
  opens: 0,
  writes: 0,
  syncs: 0,
  renameAttempts: 0,
  renameFrom: [],
  renameFailures: [],
  openFailure: undefined,
  writeFailure: undefined,
  syncFailure: undefined,
  rmFailure: undefined,
  mkdirFailure: undefined,
}))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    mkdir: async (...args: Parameters<typeof actual.mkdir>) => {
      if (state.mkdirFailure !== undefined) {
        const error = state.mkdirFailure
        state.mkdirFailure = undefined
        throw error
      }
      return actual.mkdir(...args)
    },
    open: async (...args: Parameters<typeof actual.open>) => {
      state.opens += 1
      if (state.openFailure !== undefined) {
        const error = state.openFailure
        state.openFailure = undefined
        throw error
      }
      const handle = await actual.open(...args)
      const writeFile: typeof handle.writeFile = Reflect.get(handle, 'writeFile')
      const sync: typeof handle.sync = Reflect.get(handle, 'sync')
      handle.writeFile = async (...writeArgs: Parameters<typeof handle.writeFile>) => {
        state.writes += 1
        if (state.writeFailure !== undefined) {
          const error = state.writeFailure
          state.writeFailure = undefined
          throw error
        }
        return Reflect.apply(writeFile, handle, writeArgs)
      }
      handle.sync = async () => {
        state.syncs += 1
        if (state.syncFailure !== undefined) {
          const error = state.syncFailure
          state.syncFailure = undefined
          throw error
        }
        return Reflect.apply(sync, handle, [])
      }
      return handle
    },
    rename: async (...args: Parameters<typeof actual.rename>) => {
      state.renameAttempts += 1
      state.renameFrom.push(String(args[0]))
      const failure = state.renameFailures.shift()
      if (failure !== undefined) throw failure
      return actual.rename(...args)
    },
    rm: async (...args: Parameters<typeof actual.rm>) => {
      if (state.rmFailure !== undefined && String(args[0]).includes('.tmp')) {
        const error = state.rmFailure
        state.rmFailure = undefined
        throw error
      }
      return actual.rm(...args)
    },
  }
})

const UNITS = [
  { name: 'product_compliance', table: 'reports' },
  { name: 'product_compliance_delivery', table: 'deliveries' },
] as const

const roots: string[] = []

function platform(value: NodeJS.Platform): void {
  vi.spyOn(process, 'platform', 'get').mockReturnValue(value)
}

function resetCounts(): void {
  state.opens = 0
  state.writes = 0
  state.syncs = 0
  state.renameAttempts = 0
  state.renameFrom.length = 0
  state.renameFailures.length = 0
}

async function scratch(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-atomic-rename-'))
  roots.push(root)
  return root
}

function descriptor(unit: (typeof UNITS)[number]): KvUnitDescriptor {
  return { name: unit.name, version: 1, tables: [unit.table], hasGlobal: false }
}

function records(loaded: Awaited<ReturnType<KvUnit['loadAll']>>, table: string): Record<string, unknown> {
  const tableRecords = loaded.tables[table]
  if (tableRecords === undefined) throw new Error(`missing table ${table}`)
  return tableRecords
}

function sharingViolation(code: string, errno: number): Error {
  return Object.assign(new Error(`${code} sharing violation`), { code, errno, syscall: 'rename' })
}

async function seeded(unit: (typeof UNITS)[number]): Promise<{
  root: string
  backend: JsonStorageBackend
  opened: KvUnit
  before: string
}> {
  const root = await scratch()
  const backend = new JsonStorageBackend(root)
  const opened = await backend.kv.open(descriptor(unit))
  await opened.putRecord(unit.table, 'kept', { text: 'kept-record' })
  const before = await readFile(join(root, `${unit.name}.json`), 'utf8')
  resetCounts()
  return { root, backend, opened, before }
}

async function flush(pending: Promise<unknown>): Promise<void> {
  await vi.waitFor(() => { expect(state.renameAttempts).toBeGreaterThan(0) })
  await vi.runAllTimersAsync()
  await pending
}

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  resetCounts()
  state.openFailure = undefined
  state.writeFailure = undefined
  state.syncFailure = undefined
  state.rmFailure = undefined
  state.mkdirFailure = undefined
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

describe('atomic Windows rename retry', () => {
  it.each(UNITS)('commits $name after three Windows sharing violations and removes the temp file', async (unit) => {
    const { root, opened } = await seeded(unit)
    platform('win32')
    vi.useFakeTimers()
    state.renameFailures.push(sharingViolation('EACCES', -13), sharingViolation('EBUSY', -16), sharingViolation('EPERM', -4048))
    const pending = opened.putRecord(unit.table, 'new', { text: 'new-record' })
    await flush(pending)
    vi.useRealTimers()
    expect(state.renameAttempts).toBe(4)
    expect(state.writes).toBe(1)
    expect(state.syncs).toBe(1)
    expect(state.opens).toBe(1)
    const temp = state.renameFrom[0]
    if (temp === undefined) throw new Error('expected a temp path')
    expect(temp).toContain('.tmp')
    expect(state.renameFrom.every(path => path === temp)).toBe(true)
    const text = await readFile(join(root, `${unit.name}.json`), 'utf8')
    expect(text).toContain('kept-record')
    expect(text).toContain('new-record')
    expect(records(await opened.loadAll(), unit.table)).toEqual({
      kept: { text: 'kept-record' }, new: { text: 'new-record' },
    })
    expect((await readdir(root)).filter(name => name.includes('.tmp'))).toEqual([])
  })

  it.each(UNITS)('stops $name at the attempt cap, restores memory, and leaves a cold start without the failed record', async (unit) => {
    const { root, backend, opened, before } = await seeded(unit)
    platform('win32')
    vi.useFakeTimers()
    const errors = Array.from({ length: 9 }, (_, index) => sharingViolation('EPERM', -4048 - index))
    const first = errors[0]
    if (first === undefined) throw new Error('expected the first rename error')
    state.renameFailures.push(...errors)
    const pending = opened.putRecord(unit.table, 'failed', { text: 'failed-record' })
    await vi.waitFor(() => { expect(state.renameAttempts).toBeGreaterThan(0) })
    await vi.runAllTimersAsync()
    await expect(pending).rejects.toBe(first)
    vi.useRealTimers()
    expect(Reflect.get(first, 'dshFsStep')).toBe('rename')
    expect(Object.keys(first)).not.toContain('dshFsStep')
    expect(state.renameAttempts).toBe(9)
    expect(state.writes).toBe(1)
    expect(state.syncs).toBe(1)
    const temp = state.renameFrom[0]
    if (temp === undefined) throw new Error('expected a temp path')
    expect(state.renameFrom.every(path => path === temp)).toBe(true)
    expect(await readFile(join(root, `${unit.name}.json`), 'utf8')).toBe(before)
    expect(records(await opened.loadAll(), unit.table)).toEqual({ kept: { text: 'kept-record' } })
    expect((await readdir(root)).filter(name => name.includes('.tmp'))).toEqual([])
    await backend.close()
    const cold = new JsonStorageBackend(root)
    const reopened = await cold.kv.open(descriptor(unit))
    expect(records(await reopened.loadAll(), unit.table)).toEqual({ kept: { text: 'kept-record' } })
    await cold.close()
  })

  it.each([
    { name: 'ENOENT', failure: Object.assign(new Error('enoent'), { code: 'ENOENT', errno: -2, syscall: 'rename' }) },
    { name: 'a plain Error', failure: new Error('plain') },
    { name: 'a numeric code', failure: Object.assign(new Error('numeric'), { code: 13 }) },
  ])('does not retry a Windows rename for $name', async ({ failure }) => {
    platform('win32')
    const root = await scratch()
    state.renameFailures.push(failure)
    await expect(writeAtomic(join(root, 'doc.json'), 'next')).rejects.toBe(failure)
    expect(state.renameAttempts).toBe(1)
    expect(Reflect.get(failure, 'dshFsStep')).toBe('rename')
    expect((await readdir(root)).filter(name => name.includes('.tmp'))).toEqual([])
  })

  it.each([
    { name: 'a string', failure: 'disk' },
    { name: 'null', failure: null },
  ])('does not retry a Windows rename that throws $name', async ({ failure }) => {
    platform('win32')
    const root = await scratch()
    state.renameFailures.push(failure)
    await expect(writeAtomic(join(root, 'doc.json'), 'next')).rejects.toBe(failure)
    expect(state.renameAttempts).toBe(1)
  })

  it('does not retry a sharing violation outside Windows', async () => {
    platform('linux')
    const root = await scratch()
    const failure = sharingViolation('EPERM', -4048)
    state.renameFailures.push(failure)
    await expect(writeAtomic(join(root, 'doc.json'), 'next')).rejects.toBe(failure)
    expect(state.renameAttempts).toBe(1)
    expect(Reflect.get(failure, 'dshFsStep')).toBe('rename')
  })

  it('keeps the rename error when temp removal fails', async () => {
    platform('linux')
    const root = await scratch()
    const failure = sharingViolation('EPERM', -4048)
    const cleanup = Object.assign(new Error('cleanup'), { code: 'EBUSY', errno: -16, syscall: 'unlink' })
    state.renameFailures.push(failure)
    state.rmFailure = cleanup
    await expect(writeAtomic(join(root, 'doc.json'), 'next')).rejects.toBe(failure)
    expect(Reflect.get(failure, 'dshFsStep')).toBe('rename')
    expect(Reflect.get(cleanup, 'dshFsStep')).toBeUndefined()
  })

  it('stamps mkdir, open, write, and fsync failures', async () => {
    const root = await scratch()
    const mkdirError = Object.assign(new Error('mkdir'), { code: 'EACCES', errno: -13, syscall: 'mkdir' })
    state.mkdirFailure = mkdirError
    const backend = new JsonStorageBackend(join(root, 'missing'))
    await expect(backend.kv.open({ name: 'product_compliance', version: 1, tables: ['reports'], hasGlobal: false })).rejects.toBe(mkdirError)
    expect(Reflect.get(mkdirError, 'dshFsStep')).toBe('mkdir')

    const openError = Object.assign(new Error('open'), { code: 'EACCES', errno: -13, syscall: 'open' })
    state.openFailure = openError
    await expect(writeAtomic(join(root, 'open.json'), 'x')).rejects.toBe(openError)
    expect(Reflect.get(openError, 'dshFsStep')).toBe('open')
    expect(state.writes).toBe(0)

    const writeError = Object.assign(new Error('write'), { code: 'ENOSPC', errno: -28, syscall: 'write' })
    state.writeFailure = writeError
    await expect(writeAtomic(join(root, 'write.json'), 'x')).rejects.toBe(writeError)
    expect(Reflect.get(writeError, 'dshFsStep')).toBe('write')
    expect(state.syncs).toBe(0)
    expect((await readdir(root)).filter(name => name.includes('.tmp'))).toEqual([])

    const syncError = Object.assign(new Error('fsync'), { code: 'EIO', errno: -5, syscall: 'fsync' })
    state.syncFailure = syncError
    await expect(writeAtomic(join(root, 'sync.json'), 'x')).rejects.toBe(syncError)
    expect(Reflect.get(syncError, 'dshFsStep')).toBe('fsync')
    expect(state.renameAttempts).toBe(0)
    expect((await readdir(root)).filter(name => name.includes('.tmp'))).toEqual([])
  })
})
