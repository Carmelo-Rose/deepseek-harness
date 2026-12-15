/** Byte budgets cover concurrent encodes and survive a cache restart. */
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { expect, it } from 'vitest'
import type { UnifiedStorage } from '@deepseek-ai/dsh-unified-storage'
import { MediaThumbCache } from '../src/thumb-cache.ts'

it('admits only one rendition under a one-image quota and keeps serving when writes are disabled', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-preview-'))
  try {
    const source = join(root, 'sample.png')
    const dir = join(root, 'preview')
    await sharp({ create: { width: 16, height: 16, channels: 3, background: '#685639' } }).png().toFile(source)
    const bytes = await new MediaThumbCache(dir, 0).getOrCreate(source, 'first', 8)
    const cache = new MediaThumbCache(dir, bytes.length)
    const renders = await Promise.all(['a', 'a', 'b'].map(version => cache.getOrCreate(source, version, 8)))
    expect(renders).toEqual([bytes, bytes, bytes])
    const files = async () => (await readdir(dir, { recursive: true })).filter(file => file.endsWith('.webp'))
    expect(await files()).toHaveLength(1)
    await new MediaThumbCache(dir, bytes.length).getOrCreate(source, 'c', 8)
    expect(await files()).toHaveLength(1)
  } finally { await rm(root, { recursive: true, force: true }) }
})

it('moves valid legacy image and HD video previews into tenant preview storage with cached duration', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-preview-migration-'))
  try {
    const source = join(root, 'sample.mp4')
    const cacheDir = join(root, 'legacy-preview')
    const edge = 720
    const poster = await sharp({ create: { width: 20, height: 12, channels: 3, background: '#324a64' } })
      .webp({ quality: 90 }).toBuffer()
    await writeFile(source, 'video bytes are never opened when a valid legacy poster exists')

    const imageVersion = 'image-source-v1'
    const imageKey = createHash('sha256').update(`${source}\0${imageVersion}\0${edge}`).digest('hex')
    const videoVersion = 'video-source-v1'
    const videoKey = createHash('sha256')
      .update(`video-cover-v2-lanczos-webp92\0${source}\0${videoVersion}\0${edge}`).digest('hex')
    for (const key of [imageKey, videoKey]) {
      const shard = join(cacheDir, key.slice(0, 2))
      await mkdir(shard, { recursive: true })
      await writeFile(join(shard, `${key}.webp`), poster)
    }
    await writeFile(join(cacheDir, videoKey.slice(0, 2), `${videoKey}.duration`), '12.5')

    const values = new Map<string, Buffer>()
    const writes: string[] = []
    const laneKey = (key: string, lane?: string) => `${key}:${lane ?? 'preview'}`
    const storage = {
      previews: {
        get: async (key: string, lane?: string) => values.get(laneKey(key, lane)),
        put: async (key: string, bytes: Buffer, lane?: string) => {
          writes.push(laneKey(key, lane))
          values.set(laneKey(key, lane), Buffer.from(bytes))
        },
      },
    } as unknown as UnifiedStorage
    const cache = new MediaThumbCache(cacheDir, 1024 * 1024, storage, 'missing-ffmpeg')

    await expect(cache.getOrCreate(source, imageVersion, edge)).resolves.toEqual(poster)
    await expect(cache.getVideoOrCreate(source, videoVersion, edge)).resolves.toEqual({
      bytes: poster,
      durationSeconds: 12.5,
    })
    expect(values.get(laneKey(imageKey))).toEqual(poster)
    expect(values.get(laneKey(videoKey))).toEqual(poster)
    expect(values.get(laneKey(videoKey, 'duration'))?.toString()).toBe('12.5')

    writes.length = 0
    await expect(cache.getVideoOrCreate(source, videoVersion, edge)).resolves.toEqual({
      bytes: poster,
      durationSeconds: 12.5,
    })
    expect(writes).toEqual([])
    cache.dispose()
  } finally { await rm(root, { recursive: true, force: true }) }
})
