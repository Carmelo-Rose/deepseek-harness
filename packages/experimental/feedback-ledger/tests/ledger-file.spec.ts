import { appendFile, mkdir, mkdtemp, open, readFile, rename, rm, stat, writeFile, type FileHandle } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LedgerFile } from '../src/ledger-file.ts'
import type { FeedbackLedgerLine } from '../src/types.ts'

let root: string | undefined
afterEach(async () => {
  vi.restoreAllMocks()
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

async function location(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), 'dsh-ledger-file-'))
  return join(root, 'private', 'nested', 'ledger.jsonl')
}

function put(seq: number, at: number): FeedbackLedgerLine {
  return {
    v: 1, kind: 'message', op: 'put', id: 'm:s:m', sessionId: 's', messageId: 'm',
    seq, at, createdAt: at, updatedAt: at, rating: 'positive', note: '合成反馈',
  }
}

function deletion(seq: number, at: number): Extract<FeedbackLedgerLine, { op: 'delete' }> {
  return { v: 1, kind: 'message', op: 'delete', id: 'm:s:m', sessionId: 's', messageId: 'm', seq, at, deletedAt: at }
}

async function rows(path: string): Promise<FeedbackLedgerLine[]> {
  return (await readFile(path, 'utf8')).trim().split('\n').map(row => JSON.parse(row) as FeedbackLedgerLine)
}

function current(all: FeedbackLedgerLine[]): FeedbackLedgerLine | undefined {
  return all.reduce<FeedbackLedgerLine | undefined>((winner, row) =>
    winner === undefined || row.at >= winner.at ? row : winner, undefined)
}

describe('ledger filesystem recovery', () => {
  it.skipIf(process.platform === 'win32')('creates owner-only directories and files without chmod of existing paths', async () => {
    const path = await location()
    const originalUmask = process.umask(0o022)
    try {
      await new LedgerFile(path).write([put(1, 200)])
    } finally {
      process.umask(originalUmask)
    }
    expect((await stat(path)).mode & 0o777).toBe(0o600)
    expect((await stat(join(root ?? '', 'private'))).mode & 0o777).toBe(0o700)
    expect((await stat(join(root ?? '', 'private', 'nested'))).mode & 0o777).toBe(0o700)
    const existing = join(root ?? '', 'existing.jsonl')
    await writeFile(existing, '', { mode: 0o640 })
    const mode = (await stat(existing)).mode
    await new LedgerFile(existing).write([put(1, 200)])
    expect((await stat(existing)).mode).toBe(mode)
  })

  it('keeps deletion and rerating effective across clock rollback, replay, and legacy rows', async () => {
    const path = await location()
    const writer = new LedgerFile(path)
    await writer.write([put(1, 200)])
    await writer.write([deletion(2, 150)])
    expect(current(await rows(path))).toMatchObject({ op: 'delete', seq: 2, at: 201, deletedAt: 150 })
    await writer.write([put(3, 100)])
    expect(current(await rows(path))).toMatchObject({ op: 'put', seq: 3, at: 202, updatedAt: 100 })
    await new LedgerFile(path).write([put(1, 200), deletion(2, 150), put(3, 100)])
    expect(await rows(path)).toHaveLength(3)
    const legacy = join(root ?? '', 'legacy.jsonl')
    const { seq: _seq, ...old } = put(1, 900)
    await writeFile(legacy, `${JSON.stringify(old)}\n`)
    await new LedgerFile(legacy).write([put(1, 200), deletion(2, 150)])
    expect(current(await rows(legacy))).toMatchObject({ op: 'delete', seq: 2, at: 902 })
  })

  it('recovers missed older events without reviving a later deletion', async () => {
    const path = await location()
    await new LedgerFile(path).write([deletion(3, 150)])
    await new LedgerFile(path).write([put(1, 300), put(2, 200), deletion(3, 150)])
    expect((await rows(path)).map(row => row.seq).sort()).toEqual([1, 2, 3])
    expect(current(await rows(path))).toMatchObject({ op: 'delete', seq: 3 })
    await new LedgerFile(path).write([put(1, 300), put(2, 200), deletion(3, 150)])
    expect(await rows(path)).toHaveLength(3)
  })

  it.each(['same writer', 'restart'])('preserves a legacy deletion after a partial migration append and %s recovery', async (recovery) => {
    const path = await location()
    await mkdir(join(root ?? '', 'private', 'nested'), { recursive: true })
    const { seq: _seq, deletedAt: _deletedAt, ...legacyDelete } = deletion(2, 200)
    await writeFile(path, `${JSON.stringify(legacyDelete)}\n`)
    const probe = await open(path, 'a+')
    const prototype = Object.getPrototypeOf(probe) as FileHandle
    await probe.close()
    const append = Reflect.get(prototype, 'appendFile')
    // Keep real file I/O, but fail after publishing exactly one complete batch row.
    const fault = vi.spyOn(prototype, 'appendFile').mockImplementationOnce(async function (this: FileHandle, data, options) {
      if (typeof data !== 'string') throw new Error('expected serialized ledger batch')
      await append.call(this, data.slice(0, data.indexOf('\n') + 1), options)
      throw new Error('synthetic append failure after first complete row')
    })
    const writer = new LedgerFile(path)
    const source = [put(1, 100), deletion(2, 200)]
    try {
      await expect(writer.write(source)).rejects.toThrow('synthetic append failure after first complete row')
    } finally {
      fault.mockRestore()
    }
    expect(await rows(path)).toHaveLength(2)
    expect(current(await rows(path))).toMatchObject({ op: 'delete' })
    const retry = recovery === 'restart' ? new LedgerFile(path) : writer
    await retry.write(source)
    expect(await rows(path)).toHaveLength(3)
    expect(current(await rows(path))).toMatchObject({ op: 'delete', seq: 2 })
    await retry.write(source)
    expect(await rows(path)).toHaveLength(3)
  })

  it.each(['{"v":1,"note":"断尾', '{', ''])('repairs interrupted suffix %j before the next append', async (suffix) => {
    const path = await location()
    const writer = new LedgerFile(path)
    await writer.write([put(1, 200)])
    const prefix = await readFile(path, 'utf8')
    await appendFile(path, suffix)
    await writer.write([deletion(2, 150)])
    expect((await readFile(path, 'utf8')).startsWith(prefix)).toBe(true)
    expect(await rows(path)).toHaveLength(2)
    expect(current(await rows(path))).toMatchObject({ op: 'delete', seq: 2 })
  })

  it('preserves a complete final row without a newline, including its fold position', async () => {
    const path = await location()
    await mkdir(join(root ?? '', 'private', 'nested'), { recursive: true })
    await writeFile(path, JSON.stringify(put(1, 200)))
    await new LedgerFile(path).write([deletion(2, 150)])
    expect(await rows(path)).toMatchObject([{ seq: 1, note: '合成反馈' }, { seq: 2, at: 201 }])
  })

  it('retries after an actual filesystem append failure and an existing marker', async () => {
    const path = await location()
    const writer = new LedgerFile(path)
    await writer.write([put(1, 200)])
    await writeFile(`${path}.backfill.json`, '{"v":1,"completedAt":1,"failed":[]}\n')
    await rename(path, `${path}.saved`)
    await mkdir(path)
    await expect(writer.write([deletion(2, 150)])).rejects.toThrow()
    await rm(path, { recursive: true })
    await rename(`${path}.saved`, path)
    await new LedgerFile(path).write([put(1, 200), deletion(2, 150)])
    expect(current(await rows(path))).toMatchObject({ op: 'delete', seq: 2 })
    expect(await rows(path)).toHaveLength(2)
  })
})
