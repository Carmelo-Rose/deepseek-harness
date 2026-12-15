/** Reopening after an unknown outcome must use the files the legacy backend actually read. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { KvFacet } from '@deepseek-ai/dsh-storage'
import { LegacyJournal } from '../src/journal.ts'

it('quarantines an uncertain write and takes a new verified backup on reopen', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-storage-journal-'))
  const assets = new Map<string, unknown>()
  const source: KvFacet = {
    open: async () => ({
      loadAll: async () => ({ tables: { assets: Object.fromEntries(assets) }, global: null }),
      putRecord: async (_table, key, value) => {
        assets.set(key, value)
        throw new Error('Lost acknowledgement')
      },
      deleteRecord: async (_table, key) => { assets.delete(key) },
      deleteRecords: async (_table, keys) => { for (const key of keys) assets.delete(key) },
      setGlobal: async () => {},
      close: async () => {},
    }),
  }
  const spec = { name: 'media_library', tables: ['assets'], version: 1, hasGlobal: false }
  const log = new LegacyJournal(root, source)
  try {
    const unit = await log.kv.open(spec)
    await unit.loadAll()
    expect(log.ready('media')).toBe(true)
    await expect(unit.putRecord('assets', 'a', { favorite: true })).rejects.toMatchObject({ code: 'unknown-state' })
    await expect(unit.deleteRecord('assets', 'a')).rejects.toMatchObject({ code: 'unknown-state' })
    expect(log.ready('media')).toBe(false)
    await unit.close()
    const reopened = await log.kv.open(spec)
    expect((await reopened.loadAll()).tables.assets).toEqual({ a: { favorite: true } })
    expect(log.ready('media')).toBe(true)
    expect(log.ready('jobs')).toBe(false)
  } finally {
    await log.close()
    rmSync(root, { recursive: true, force: true })
  }
})
