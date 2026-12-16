/** A recent branch refresh cannot hide a missed event in another branch. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, vi } from 'vitest'
import { Publisher } from '../src/publisher.ts'
import { readPolicy, tuning } from '../src/settings.ts'

it('repairs missed changes after restart even when the latest publication was recent', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-reconcile-'))
  const settings = { dir: join(dir, 'state'), environment: 'lab', principal: '', port: 1 }
  const root = join(dir, 'products')
  const config = () => tuning.parse({ watch: false, reconcileSeconds: 900 })
  const db = new DatabaseSync(':memory:')
  let publisher = new Publisher(db, settings, config)
  try {
    mkdirSync(join(root, 'first', '原图'), { recursive: true })
    mkdirSync(settings.dir)
    writeFileSync(join(settings.dir, 'policy.json'), JSON.stringify({
      revision: 1, sources: [{ id: 'styles', root, kind: 'products' }], tenants: [],
    }))
    const sources = readPolicy(settings).sources
    const describe = () => publisher.describe(sources[0]!)
    publisher.tick(sources)
    await vi.waitFor(() =>{  expect(describe()).toMatchObject({ status: 'completed', count: 1 }) }, { timeout: 10000 })
    const first = describe().taskId
    await publisher.close()
    publisher = new Publisher(db, settings, config)
    publisher.tick(sources)
    expect(describe().taskId).toBe(first)
    mkdirSync(join(root, 'missed', '原图'), { recursive: true })
    // Leave scans.updated fresh, as after a successful incremental publication.
    db.exec('UPDATE reconciliations SET completed=0')
    publisher.tick(sources)
    await vi.waitFor(() =>{  expect(describe()).toMatchObject({ status: 'completed', count: 2 }) }, { timeout: 10000 })
    expect(describe().taskId).not.toBe(first)
  } finally {
    await publisher.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 25000)
