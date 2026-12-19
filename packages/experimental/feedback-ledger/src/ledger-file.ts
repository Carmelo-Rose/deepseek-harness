/** Serialized, restart-safe JSONL appends and legacy-compatible fold ordering. */
import { mkdir, open, readFile, truncate, type FileHandle } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { FeedbackLedgerLine } from './types.ts'

interface Position {
  readonly at: number
  readonly seq?: number
}

interface RecordedPosition extends Position {
  readonly seen: ReadonlySet<number>
}

function positionOf(text: string): { id: string; position: Position } {
  const value: unknown = JSON.parse(text)
  if (typeof value !== 'object' || value === null
    || !('v' in value) || value.v !== 1
    || !('id' in value) || typeof value.id !== 'string'
    || !('at' in value) || typeof value.at !== 'number' || !Number.isFinite(value.at)
    || !('op' in value) || (value.op !== 'put' && value.op !== 'delete')
    || !('kind' in value) || (value.kind !== 'message' && value.kind !== 'session')) {
    throw /* plain-error: positionOf throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('feedback-ledger: invalid ledger row')
  }
  if ('seq' in value) {
    if (typeof value.seq !== 'number' || !Number.isSafeInteger(value.seq) || value.seq < 0) {
      throw /* plain-error: positionOf throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('feedback-ledger: invalid ledger sequence')
    }
    return { id: value.id, position: { at: value.at, seq: value.seq } }
  }
  return { id: value.id, position: { at: value.at } }
}

/** Retain a complete final object; discard only an interrupted, unterminated suffix. */
async function repairTail(handle: FileHandle, path: string): Promise<void> {
  const { size } = await handle.stat()
  if (size === 0) return
  let start = size
  const chunks: Buffer[] = []
  while (start > 0) {
    const length = Math.min(start, 4096)
    start -= length
    const chunk = Buffer.alloc(length)
    await handle.read(chunk, 0, length, start)
    const newline = chunk.lastIndexOf(10)
    chunks.unshift(newline < 0 ? chunk : chunk.subarray(newline + 1))
    if (newline >= 0) {
      start += newline + 1
      break
    }
  }
  const suffix = Buffer.concat(chunks)
  if (suffix.length === 0) return
  try {
    positionOf(suffix.toString('utf8'))
  } catch (_error) {
    // An incomplete final JSON object never constituted a committed ledger row.
    // The append-mode handle has no write access on Windows (ftruncate => EPERM), so truncate by path.
    await truncate(path, start)
    return
  }
  await handle.appendFile('\n', 'utf8')
}

/** One process owns this file; callers must serialize writes and await them before disposal. */
export class LedgerFile {
  private positions: Map<string, RecordedPosition> | undefined

  constructor(private readonly path: string) {}

  /**
   * Append unseen events, using Session sequence for deduplication and preserving ordering for maximum-`at` readers.
   * New directories/files use POSIX 0700/0600; existing permissions are untouched.
   * Batches publish the greatest `at` first, so a complete partial batch cannot revive legacy deletions.
   * A failed append invalidates cached positions; the next attempt repairs its tail and rereads the file.
   * @param lines - Owned feedback events in Session log order, with their source sequence.
   * @returns Completion of the append; rejects on I/O or malformed complete rows. Session logs own restart recovery.
   */
  async write(lines: readonly FeedbackLedgerLine[]): Promise<void> {
    if (lines.length === 0) return
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 })
    const handle = await open(this.path, 'a+', 0o600)
    try {
      await repairTail(handle, this.path)
      if (this.positions === undefined) {
        this.positions = new Map()
        const text = await readFile(this.path, 'utf8')
        for (const row of text.split('\n').filter(row => row !== '')) {
          const { id, position } = positionOf(row)
          const previous = this.positions.get(id)
          const seen = new Set(previous?.seen)
          if (position.seq !== undefined) seen.add(position.seq)
          const winner = previous === undefined || position.at >= previous.at ? position : previous
          this.positions.set(id, { ...winner, seen })
        }
      }
      const next = new Map(this.positions)
      const pending: FeedbackLedgerLine[] = []
      for (const line of lines) {
        const previous = next.get(line.id)
        if (line.seq === undefined) throw /* plain-error: write throws this local domain validation failure to its caller; this plugin path has no coded HarnessError contract. */ new Error('feedback-ledger: source sequence required for append')
        if (previous?.seen.has(line.seq)) continue
        const older = previous?.seq !== undefined && line.seq < previous.seq
        let at = line.at
        if (previous !== undefined) at = older ? Math.min(line.at, previous.at - 1) : Math.max(line.at, previous.at + 1)
        pending.push({ ...line, at })
        const seen = new Set(previous?.seen)
        seen.add(line.seq)
        next.set(line.id, older ? { ...previous, seen } : { at, seq: line.seq, seen })
      }
      if (pending.length > 0) {
        pending.sort((left, right) => right.at - left.at)
        await handle.appendFile(pending.map(line => `${JSON.stringify(line)}\n`).join(''), 'utf8')
      }
      this.positions = next
    } catch (error) {
      this.positions = undefined
      throw error
    } finally {
      await handle.close()
    }
  }
}
