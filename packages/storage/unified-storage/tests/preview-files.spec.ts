/** Preview quotas and administrator cleanup include video duration sidecars. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { CatalogWorker } from '../src/catalog.ts'
import { PreviewFiles } from '../src/preview-files.ts'

it('accounts for both files across restarts and clears only cached renditions', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-preview-quota-'))
  const worker = new CatalogWorker()
  try {
    const key = 'a'.repeat(64)
    const first = new PreviewFiles(dir, 8)
    await first.put(key, Buffer.from('image'))
    await first.put(key, Buffer.from('1.2'), 'duration')
    expect(await worker.run({ op: 'previews', dir, clear: false })).toBe(8)
    const second = new PreviewFiles(dir, 8)
    expect((await second.get(key))?.toString()).toBe('image')
    expect((await second.get(key, 'duration'))?.toString()).toBe('1.2')
    await second.put('b'.repeat(64), Buffer.alloc(8))
    expect(await second.get(key, 'duration')).toBeUndefined()
    await second.put(key, Buffer.from('1.2'), 'duration')
    await worker.run({ op: 'previews', dir, clear: true })
    expect(await second.get(key, 'duration')).toBeUndefined()
  } finally {
    await worker.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
