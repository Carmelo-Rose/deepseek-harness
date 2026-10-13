import { appendFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { LedgerFile } from '../src/ledger-file.ts'
import type { FeedbackLedgerLine } from '../src/types.ts'

let root: string | undefined
afterEach(async () => {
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

function deletion(seq: number, at: number): FeedbackLedgerLine {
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
