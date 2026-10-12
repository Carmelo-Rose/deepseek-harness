import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { z } from 'zod'

it('uses the exact packaged CN faces for mixed text and ignores an SVG cached before registration', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-product-fonts-'))
  try {
    const config = join(root, 'fonts.conf')
    await writeFile(config, '<?xml version="1.0"?><fontconfig></fontconfig>')
    const fixture = fileURLToPath(new URL('./fixtures/product-fonts.ts', import.meta.url))
    const run = (...args: string[]): string => execFileSync(process.execPath, [fixture, ...args], {
      env: { ...process.env, FONTCONFIG_FILE: config, DISABLE_SYSTEM_FONTS_LOAD: '1', UV_THREADPOOL_SIZE: '1' }, encoding: 'utf8',
    }).trim()
    const result = z.object({ fallback: z.string(), hashes: z.array(z.string()) }).parse(JSON.parse(run()))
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
      read.mockResolvedValueOnce(await actual.readFile(new URL('../fonts/manifest.json', import.meta.url), 'utf8'))
      if (reason === 'missing') read.mockRejectedValueOnce(new Error('fixture missing font'))
      else read.mockResolvedValueOnce(Buffer.from('fixture altered font'))
      const { rasterizeProductSvg } = await import('../src/fonts.ts')
      await expect(rasterizeProductSvg(Buffer.from('<svg width="10" height="10"/>')))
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
  const pkg = z.object({ files: z.array(z.string()) }).parse(JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')))
  expect(pkg.files).toContain('fonts/**/*')
  const license = await readFile(new URL('../fonts/LICENSE.txt', import.meta.url), 'utf8')
  expect(license).toContain('SIL OPEN FONT LICENSE Version 1.1')
})

it('rejects a face that the SVG font provider cannot register', async () => {
  const actual = await vi.importActual<typeof import('@napi-rs/canvas')>('@napi-rs/canvas')
  try {
    vi.resetModules()
    vi.doMock('@napi-rs/canvas', () => ({ ...actual, GlobalFonts: { ...actual.GlobalFonts, register: () => null } }))
    const { prepareProductFonts } = await import('../src/fonts.ts')
    await expect(prepareProductFonts()).rejects.toThrow('cannot register packaged font: SourceHanSansCN-Regular.otf')
  } finally {
    vi.doUnmock('@napi-rs/canvas')
    vi.resetModules()
  }
})

it('accounts for every callable template and preserves each blocked raster asset', async () => {
  const inventory = z.object({ complete: z.boolean(), templates: z.array(z.object({
    id: z.string(), blockedText: z.array(z.object({ asset: z.string(), sha256: z.string() })),
  })) }).parse(JSON.parse(await readFile(new URL('../fonts/template-coverage.json', import.meta.url), 'utf8')))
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

it('preserves translucent scrims, gradient opacity and scaled geometry during outlining', async () => {
  const { rasterizeProductSvg } = await import('../src/fonts.ts')
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 40 40">'
    + '<defs><linearGradient id="fade" x2="0" y2="1"><stop stop-color="#000" stop-opacity="0.62"/>'
    + '<stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient></defs>'
    + '<rect width="40" height="10" fill="#00000044"/><rect y="10" width="40" height="10" fill="#00000055" fill-opacity="0.5"/>'
    + '<rect y="20" width="40" height="20" fill="url(#fade)"/></svg>')
  const actual = await sharp(await rasterizeProductSvg(svg)).raw().toBuffer({ resolveWithObject: true })
  const expected = await sharp(svg).raw().toBuffer({ resolveWithObject: true })
  expect(actual.info).toMatchObject({ width: 80, height: 80, channels: 4 })
  for (const y of [5, 25, 45, 65]) {
    const offset = (y * 80 + 5) * 4
    const alpha = actual.data[offset + 3]!
    expect(Math.abs(alpha - expected.data[offset + 3]!)).toBeLessThanOrEqual(1)
  }
})
