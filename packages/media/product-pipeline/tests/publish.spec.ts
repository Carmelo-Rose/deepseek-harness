import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { atomicPublish, publishNamedFiles } from '../src/publish.ts'

describe('atomicPublish', () => {
  let root: string | undefined

  afterEach(async () => {
    if (root !== undefined) await rm(root, { recursive: true, force: true })
    root = undefined
  })

  it('replaces the destination and deletes staging', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-publish-'))
    const stage = join(root, 'stage')
    const dest = join(root, 'dest')
    await mkdir(stage)
    await writeFile(join(stage, 'a.txt'), 'new')
    await mkdir(dest)
    await writeFile(join(dest, 'old.txt'), 'old')
    await atomicPublish(stage, dest)
    await expect(readFile(join(dest, 'a.txt'), 'utf8')).resolves.toBe('new')
    await expect(readFile(join(dest, 'old.txt'), 'utf8')).rejects.toThrow()
    await expect(readFile(join(stage, 'a.txt'), 'utf8')).rejects.toThrow()
  })

  it('overlays only named files onto an existing destination', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-publish-'))
    const stage = join(root, 'stage')
    const dest = join(root, 'dest')
    await mkdir(stage)
    await mkdir(dest)
    await writeFile(join(stage, 'keep-me.txt'), 'updated')
    await writeFile(join(dest, 'keep-me.txt'), 'stale')
    await writeFile(join(dest, 'other.txt'), 'stay')
    await publishNamedFiles(stage, dest, new Set(['keep-me.txt']))
    await expect(readFile(join(dest, 'keep-me.txt'), 'utf8')).resolves.toBe('updated')
    await expect(readFile(join(dest, 'other.txt'), 'utf8')).resolves.toBe('stay')
  })
})
