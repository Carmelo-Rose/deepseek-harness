/** A new reader sees subsequent commits and never fills a stale version with newer rows. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { MediaPageReader } from '../src/page-reader.ts'
import { MediaLibrarySqliteStore } from '../src/sqlite-store.ts'

it('refuses stale or inactive reads across the SQLite write barrier', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-media-worker-'))
  const file = join(dir, 'media.sqlite')
  const writer = new MediaLibrarySqliteStore(file)
  const reader = new MediaPageReader({ file, maximum: 200, fallback: 80 })
  try {
    expect(await reader.read(writer.revision, {})).toBeUndefined()
    writer.setActive(true, { ...writer.migrationState(), status: 'active' })
    const revision = writer.revision
    expect(await reader.read(revision, {})).toMatchObject({ total: 0, items: [] })
    writer.setBackfillState({ backfillVersion: 2, lastBackfillAt: 42 })
    expect(await reader.read(revision, {})).toBeUndefined()
    expect(await reader.read(writer.revision, {})).toMatchObject({ total: 0 })
    writer.setActive(false, { ...writer.migrationState(), status: 'rolled-back' })
    expect(await reader.read(writer.revision, {})).toBeUndefined()
  } finally {
    await reader.close()
    writer.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
