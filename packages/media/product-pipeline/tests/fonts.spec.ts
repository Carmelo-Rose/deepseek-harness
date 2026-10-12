import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, vi } from 'vitest'

it('uses the exact packaged CN faces for mixed text and ignores an SVG cached before registration', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-product-fonts-'))
  try {
    const config = join(root, 'fonts.conf')
    await writeFile(config, '<?xml version="1.0"?><fontconfig></fontconfig>')
    const fixture = fileURLToPath(new URL('./fixtures/product-fonts.ts', import.meta.url))
    const run = (...args: string[]): string => execFileSync(process.execPath, [fixture, ...args], {
      env: { ...process.env, FONTCONFIG_FILE: config }, encoding: 'utf8',
    }).trim()
    const result: { fallback: string; hashes: string[] } = JSON.parse(run())
    expect(new Set(result.hashes).size).toBe(3)
    expect(result.hashes).not.toContain(result.fallback)
    for (const [index, weight] of [400, 500, 700].entries()) {
      // Each fresh control process has exactly one real face, so synthetic weights cannot pass.
      expect(result.hashes[index]).toBe(run(String(weight)))
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('refuses unavailable or changed packaged fonts before rendering', async () => {
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  try {
    for (const reason of ['missing', 'checksum']) {
      vi.resetModules()
      const read = vi.fn()
      vi.doMock('node:fs/promises', () => ({ ...actual, readFile: read }))
      if (reason === 'missing') read.mockRejectedValueOnce(new Error('fixture missing font'))
      else read.mockResolvedValueOnce(Buffer.from('fixture altered font'))
      const { rasterizeProductSvg } = await import('../src/fonts.ts')
      await expect(rasterizeProductSvg(Buffer.from('<svg/>')))
        .rejects.toThrow(reason === 'missing' ? 'fixture missing font' : 'packaged font checksum differs')
      vi.doUnmock('node:fs/promises')
    }
  } finally {
    vi.restoreAllMocks()
    vi.doUnmock('node:fs/promises')
    vi.resetModules()
  }
})

it('ships all font resources and the OFL with the published package', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  expect(pkg.files).toContain('fonts/**/*')
  const license = await readFile(new URL('../fonts/LICENSE.txt', import.meta.url), 'utf8')
  expect(license).toContain('SIL OPEN FONT LICENSE Version 1.1')
})

it('accounts for every callable template and preserves each blocked raster asset', async () => {
  const inventory: { complete: boolean; templates: { id: string; blockedText: { asset: string; sha256: string }[] }[] }
    = JSON.parse(await readFile(new URL('../fonts/template-coverage.json', import.meta.url), 'utf8'))
  const templates = new URL('../templates/', import.meta.url)
  const folders = (await readdir(templates, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name)
  expect(inventory.complete).toBe(false)
  expect(inventory.templates.map(template => template.id).sort()).toEqual(folders.sort())
  for (const template of inventory.templates) {
    for (const asset of template.blockedText) {
      const bytes = await readFile(new URL(`${template.id}/${asset.asset}`, templates))
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(asset.sha256)
    }
  }
})
