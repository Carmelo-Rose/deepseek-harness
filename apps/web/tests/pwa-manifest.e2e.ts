import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const DIST_ROOT = fileURLToPath(new URL('../dist', import.meta.url))

it('ships install metadata with the built web application', async () => {
  const index = await readFile(join(DIST_ROOT, 'index.html'), 'utf8')
  expect(index).toContain('<link rel="manifest" href="/manifest.webmanifest" />')
  expect(index).toContain('<link rel="icon" type="image/png" href="/baoluo-logo.png" />')

  const manifest: unknown = JSON.parse(await readFile(join(DIST_ROOT, 'manifest.webmanifest'), 'utf8'))
  expect(manifest).toEqual({
    id: '/',
    name: 'Baoluo Harness',
    short_name: 'Baoluo',
    start_url: '/',
    scope: '/',
    display: 'fullscreen',
    icons: [{
      src: '/baoluo-logo.png',
      sizes: '128x128',
      type: 'image/png',
      purpose: 'any',
    }],
  })
})

it('ships the Baoluo PNG logo', async () => {
  const logo = await readFile(join(DIST_ROOT, 'baoluo-logo.png'))
  expect(logo.byteLength).toBeGreaterThan(0)
  expect(logo.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
})
