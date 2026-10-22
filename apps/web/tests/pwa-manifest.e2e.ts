import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const DIST_ROOT = fileURLToPath(new URL('../dist', import.meta.url))

it('ships install metadata with the built web application', async () => {
  const index = await readFile(join(DIST_ROOT, 'index.html'), 'utf8')
  // Relative, like `start_url` and `scope` below: the build uses `base: './'` so one output mounts under any directory.
  expect(index).toContain('<link rel="manifest" href="./manifest.webmanifest" />')
  expect(index).toContain('<link rel="icon" type="image/png" href="./baoluo-logo.png" />')

  const manifest: unknown = JSON.parse(await readFile(join(DIST_ROOT, 'manifest.webmanifest'), 'utf8'))
  // No `id`: a browser resolves an explicit `id` against the start URL's origin,
  // so only an absent `id`, which defaults to the resolved `start_url`, gives
  // each mount its own identity. `public-mount.e2e.ts` reads the resolved form.
  expect(manifest).toEqual({
    name: 'Baoluo Harness',
    short_name: 'Baoluo',
    start_url: './',
    scope: './',
    display: 'fullscreen',
    icons: [{
      src: 'baoluo-logo.png',
      sizes: '128x128',
      type: 'image/png',
      purpose: 'any',
    }],
  })
})

it('ships the Baoluo PNG logo', async () => {
  const index = await readFile(join(DIST_ROOT, 'index.html'), 'utf8')
  expect(index).toContain('<link rel="icon" type="image/png" href="./baoluo-logo.png" />')
  const logo = await readFile(join(DIST_ROOT, 'baoluo-logo.png'))
  expect(logo.byteLength).toBeGreaterThan(0)
  expect(logo.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
})
