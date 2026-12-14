/** Exercise the shipped Web Loader and cookie-protected release directory without a model turn. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { launchWebScaffold } from './scaffold.ts'

it('serves release media to the authenticated Web client outside the built assets', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-release-media-'))
  try {
    const path = '2026-12-14/product-set/demo.mp4'
    await mkdir(join(root, '2026-12-14', 'product-set'), { recursive: true })
    await writeFile(join(root, path), '0123456789')
    const app = await launchWebScaffold({ releaseMediaDir: root })
    try {
      const browser = await chromium.launch()
      try {
        const page = await browser.newPage()
        await page.goto(app.authenticatedUrl, { waitUntil: 'domcontentloaded' })
        const media = new URL('release-media/' + path, page.url()).href
        const response = await page.request.get(media, { headers: { Range: 'bytes=3-6' } })
        expect(response.status()).toBe(206)
        expect(response.headers()['content-type']).toBe('video/mp4')
        expect(response.headers()['content-range']).toBe('bytes 3-6/10')
        expect(await response.text()).toBe('3456')
        expect((await page.request.get(media + '.missing')).status()).toBe(404)
      } finally {
        await browser.close()
      }
    } finally {
      await app.close()
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 120_000)
