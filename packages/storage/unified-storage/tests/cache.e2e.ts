/** Opt in with an isolated local Redis port. Each case owns one random environment. */
import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { Cache } from '../src/cache.ts'
import { digest, tuning } from '../src/settings.ts'

it.skipIf(!process.env.DSH_TEST_REDIS_PORT)('shares public pages without letting one tenant evict another', async () => {
  const config = tuning.parse({ redisPort: Number(process.env.DSH_TEST_REDIS_PORT), ttlSeconds: 60 })
  const cache = new Cache(randomUUID(), () => config)
  const key = digest('same local id')
  const read = (scope: string) => cache.execute(scope, 700, 'get', key)
  try {
    await vi.waitFor(async () => { await read('a'); expect(cache.ready).toBe(true) }, { timeout: 3000 })
    await cache.execute('a', 700, 'put', key, 'first')
    await cache.execute('b', 700, 'put', key, 'second')
    await cache.execute('global', 700, 'put', key, 'catalog')
    expect(await read('a')).toBe('first')
    expect(await read('b')).toBe('second')
    await cache.execute('a', 700, 'put', digest('replacement'), 'another')
    expect(await read('a')).toBeNull()
    expect(await read('b')).toBe('second')
    expect(await read('global')).toBe('catalog')
    await cache.execute('b', 700, 'clear')
    expect(await read('b')).toBeNull()
    expect(await read('global')).toBe('catalog')
  } finally {
    try {
      if (cache.ready) for (const scope of ['a', 'b', 'global']) await cache.execute(scope, 0, 'clear')
    } finally { cache.close() }
  }
})
