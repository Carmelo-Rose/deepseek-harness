import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context, Service } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { readFileSync } from 'node:fs'
import ProductPipeline, { Config } from '../src/index.ts'
import { logoInpaintWorkflowTemplate, resolveComfyClient, runLogoInpaint } from '../src/comfyui.ts'
import { logoPageCopy, logoRemovalPageHtml } from '../src/logo-page.ts'
import {
  comfyLogoInpainter, LOGO_REMOVAL_PATH, LogoRemovalService, publishLogoRemovalResult, readLogoRemovalPublication,
} from '../src/logo-removal.ts'
import {
  countLogoRed, decodeLogoRaster, detectLogo, outsideRgbDiff, repairLogo,
  type LogoCrop, type LogoCropInpainter, type LogoPixelBox,
} from '../src/logo-pixels.ts'

const PATH = 'http://localhost' + LOGO_REMOVAL_PATH

type LogoBox = { x: number; y: number; width: number; height: number }
type PostJson = { ok: boolean; value?: Record<string, unknown>; error?: { code: string; message: string; limit?: number } }
type StatusItem = { id: string; name: string; status: string; box: LogoBox | null; width: number; height: number }
type PreparedItem = { id: string; name: string; verdict: string; ignored: boolean; box: LogoBox | null }

function fill(rgba: Uint8Array, width: number, x: number, y: number, w: number, h: number, color: readonly [number, number, number]): void {
  for (let row = y; row < y + h; row += 1) {
    for (let col = x; col < x + w; col += 1) {
      const index = (row * width + col) * 4
      rgba[index] = color[0]
      rgba[index + 1] = color[1]
      rgba[index + 2] = color[2]
      rgba[index + 3] = 255
    }
  }
}

async function rasterFile(width: number, height: number, format: 'png' | 'jpeg', paint: (rgba: Uint8Array) => void): Promise<Buffer> {
  const rgba = new Uint8Array(width * height * 4)
  rgba.fill(255)
  paint(rgba)
  const image = sharp(Buffer.from(rgba), { raw: { width, height, channels: 4 } }).removeAlpha()
  return format === 'png'
    ? await image.png().toBuffer()
    : await image.jpeg({ quality: 95, chromaSubsampling: '4:4:4', mozjpeg: false }).toBuffer()
}

function noise(width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4)
  for (let index = 0; index < rgba.length; index += 4) {
    rgba[index] = (index * 17) % 255
    rgba[index + 1] = (index * 3) % 255
    rgba[index + 2] = (index * 9) % 200
    rgba[index + 3] = 255
  }
  return rgba
}

function distanceTo(x: number, y: number, box: LogoPixelBox): number {
  const dx = x < box.x ? box.x - x : x >= box.x + box.width ? x - (box.x + box.width - 1) : 0
  const dy = y < box.y ? box.y - y : y >= box.y + box.height ? y - (box.y + box.height - 1) : 0
  return dx === 0 && dy === 0 ? 0 : Math.max(dx, dy)
}

function paintRing(
  rgba: Uint8Array, width: number, box: LogoPixelBox, from: number, to: number,
  colorAt: (x: number, y: number) => readonly [number, number, number],
): void {
  for (let y = box.y - to; y < box.y + box.height + to; y += 1) {
    for (let x = box.x - to; x < box.x + box.width + to; x += 1) {
      if (x < 0 || y < 0) continue
      const distance = distanceTo(x, y, box)
      if (distance < from || distance > to) continue
      const color = colorAt(x, y)
      const index = (y * width + x) * 4
      rgba[index] = color[0]
      rgba[index + 1] = color[1]
      rgba[index + 2] = color[2]
      rgba[index + 3] = 255
    }
  }
}

function flatFill(crop: LogoCrop): Uint8Array {
  const out = new Uint8Array(crop.rgba)
  for (let index = 0; index < crop.mask.length; index += 1) {
    if ((crop.mask[index] ?? 0) < 128) continue
    out[index * 4] = 180
    out[index * 4 + 1] = 180
    out[index * 4 + 2] = 180
    out[index * 4 + 3] = 255
  }
  return out
}

function service(storeDir: string, inpaint?: LogoCropInpainter, secondsPerImage = 1): LogoRemovalService {
  return new LogoRemovalService({
    storeDir, concurrency: 1, secondsPerImage, maxImages: 500, maxFileBytes: 2 * 1024 * 1024,
    ...(inpaint === undefined ? {} : { inpaint }),
  })
}

async function post(
  target: LogoRemovalService, query: string, body?: BodyInit, headers?: HeadersInit,
): Promise<{ status: number; json: PostJson }> {
  const init: RequestInit = {
    method: 'POST',
    ...(body === undefined ? {} : { body }),
    ...(headers === undefined ? {} : { headers }),
  }
  const response = await target.fetch(new Request(`${PATH}?${query}`, init))
  return { status: response.status, json: await response.json() as PostJson }
}

describe('logo removal pixels', () => {
  it('keeps a logo that starts in the top-left 30% and continues past it', () => {
    const width = 200
    const height = 200
    const rgba = new Uint8Array(width * height * 4)
    rgba.fill(255)
    fill(rgba, width, 10, 40, 20, 55, [220, 20, 30])
    const found = detectLogo(rgba, width, height)
    expect(found).not.toBeNull()
    expect(found!.pixelBox.y).toBeLessThanOrEqual(40)
    expect(found!.pixelBox.y + found!.pixelBox.height).toBeGreaterThan(94)
    expect(found!.uncertain).toBe(false)
  })

  it('ignores red that starts outside the top-left 30% or outside the corner', () => {
    const width = 200
    const height = 200
    const lower = new Uint8Array(width * height * 4)
    lower.fill(255)
    fill(lower, width, 10, 70, 20, 20, [220, 20, 30])
    expect(detectLogo(lower, width, height)).toBeNull()
    const side = new Uint8Array(width * height * 4)
    side.fill(255)
    fill(side, width, 120, 10, 20, 20, [220, 20, 30])
    expect(detectLogo(side, width, height)).toBeNull()
  })

  it('rejects a tiny search, a short raster, and a non PNG or JPEG', async () => {
    expect(detectLogo(new Uint8Array(4), 1, 1)).toBeNull()
    expect(() => detectLogo(new Uint8Array(4), 8, 8)).toThrow('shorter')
    const webp = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'white' } }).webp().toBuffer()
    await expect(decodeLogoRaster(webp)).rejects.toThrow('PNG and JPEG')
  })

  it('keeps the left edge of an L-shaped logo and marks a tiny component uncertain', () => {
    const width = 80
    const height = 80
    const rgba = new Uint8Array(width * height * 4)
    rgba.fill(255)
    fill(rgba, width, 20, 10, 1, 1, [220, 20, 30])
    fill(rgba, width, 12, 11, 9, 1, [220, 20, 30])
    const found = detectLogo(rgba, width, height)
    expect(found?.pixelBox.x).toBeLessThanOrEqual(8)
    expect(countLogoRed(rgba, width, height, found!.pixelBox)).toBeGreaterThan(0)
    const tiny = new Uint8Array(width * height * 4)
    tiny.fill(255)
    fill(tiny, width, 4, 4, 4, 4, [220, 20, 30])
    expect(detectLogo(tiny, width, height)?.uncertain).toBe(true)
  })

  it('fills a flat one-pixel box, feathers a light noisy plate, and rejects a resized crop', async () => {
    const signal = new AbortController().signal
    const flat = new Uint8Array(20 * 20 * 4)
    flat.fill(255)
    const one = await repairLogo(flat, 20, 20, { x: 5, y: 5, width: 1, height: 1 }, async () => { throw new Error('unused') }, signal)
    expect(one.method).toBe('coons')
    expect(outsideRgbDiff(flat, one.rgba, 20, 20, { x: 0, y: 0, width: 20, height: 20 })).toEqual({ count: 0, mean: 0, p99: 0, max: 0 })
    const noisy = noise(40, 40)
    await expect(repairLogo(noisy, 40, 40, { x: 0, y: 0, width: 40, height: 40 }, async () => new Uint8Array(8), signal)).rejects.toThrow('different crop size')
    const changed = new Uint8Array(flat)
    changed[0] = 10
    expect(outsideRgbDiff(flat, changed, 20, 20, { x: 5, y: 5, width: 1, height: 1 }).max).toBe(245)
    await repairLogo(noisy, 40, 40, { x: 0, y: 0, width: 40, height: 40 }, async crop => crop.rgba, signal)
    const same = await repairLogo(noisy, 40, 40, { x: 0, y: 0, width: 8, height: 8 }, async crop => crop.rgba, signal)
    expect(same.method).toBe('lama')
    const plate = new Uint8Array(200 * 200 * 4)
    plate.fill(40)
    const box = { x: 80, y: 80, width: 20, height: 20 }
    paintRing(plate, 200, box, 28, 48, () => [30, 30, 30])
    paintRing(plate, 200, box, 1, 6, (x, y) => [(x + y) % 2 === 0 ? 250 : 190, 220, 220])
    const feathered = await repairLogo(plate, 200, 200, box, async () => { throw new Error('unused') }, signal)
    expect(feathered.method).toBe('feather')
    for (const mean of [[100, 220, 220], [220, 100, 220], [220, 220, 100]] as const) {
      const raster = new Uint8Array(plate)
      paintRing(raster, 200, box, 1, 6, (x, y) => {
        const delta = (x + y) % 2 === 0 ? 30 : -30
        return [mean[0] + delta, mean[1] + delta, mean[2] + delta]
      })
      const repaired = await repairLogo(raster, 200, 200, box, async crop => crop.rgba, signal)
      expect(repaired.method).toBe('lama')
    }
  })

  it('marks a component that touches the search edge as uncertain', () => {
    const width = 200
    const height = 200
    const rgba = new Uint8Array(width * height * 4)
    rgba.fill(255)
    fill(rgba, width, 10, 20, 20, 90, [220, 20, 30])
    const found = detectLogo(rgba, width, height)
    expect(found?.uncertain).toBe(true)
  })
})

describe('logo removal page', () => {
  it('pairs Chinese and English and keeps watermark removal reserved', () => {
    expect(Object.keys(logoPageCopy.zh).sort()).toEqual(Object.keys(logoPageCopy.en).sort())
    expect(logoPageCopy.zh.watermarkState).toBe('预留，待定')
    expect(logoPageCopy.en.watermarkState).toBe('Reserved, not decided')
    const html = logoRemovalPageHtml(LOGO_REMOVAL_PATH)
    expect(html).toContain('预留，待定')
    expect(html).toContain('Reserved, not decided')
    expect(html).toContain('送去 Image2')
    expect(html).toContain('Send to Image2')
    expect(html).toContain(LOGO_REMOVAL_PATH)
    expect(html).toContain("URLSearchParams(location.search).get('batch')")
    expect(html).toContain("call('op=submit&batch='")
    expect(html).not.toContain('auto-submit')
  })

  it('matches the packaged LaMa workflow', () => {
    const file: unknown = JSON.parse(readFileSync(new URL('../workflows/logo-inpaint.json', import.meta.url), 'utf8'))
    expect(file).toEqual(logoInpaintWorkflowTemplate())
    expect(JSON.stringify(file)).toContain('LaMaInpaint')
    expect(JSON.stringify(file)).toContain('InpaintCrop')
    expect(JSON.stringify(file)).toContain('InpaintStitch')
    expect(JSON.stringify(file)).toContain('big-lama.pt')
  })
})

describe('logo removal batch', () => {
  let directory: string | undefined
  const running: LogoRemovalService[] = []

  afterEach(async () => {
    await Promise.all(running.splice(0).map(item => item.close()))
    if (directory !== undefined) await rm(directory, { recursive: true, force: true })
    directory = undefined
    vi.unstubAllGlobals()
  })

  async function open(inpaint?: LogoCropInpainter, secondsPerImage = 1): Promise<LogoRemovalService> {
    directory = await mkdtemp(join(tmpdir(), 'dsh-logo-removal-'))
    const batch = service(directory, inpaint, secondsPerImage)
    running.push(batch)
    return batch
  }

  it('repairs a solid PNG and JPEG inside the box and leaves the outside within the published limits', async () => {
    let calls = 0
    const batch = await open(async (crop) => {
      calls += 1
      return flatFill(crop)
    })
    const created = await post(batch, 'op=create')
    const id = String(created.json.value?.id)
    const png = await rasterFile(200, 160, 'png', (rgba) => { fill(rgba, 200, 20, 16, 30, 24, [220, 20, 30]) })
    const jpeg = await rasterFile(200, 160, 'jpeg', (rgba) => { fill(rgba, 200, 20, 16, 30, 24, [220, 20, 30]) })
    const plain = await rasterFile(80, 60, 'png', () => {})
    await post(batch, `op=upload&batch=${id}&name=${encodeURIComponent('logo.png')}`, new Uint8Array(png))
    await post(batch, `op=upload&batch=${id}&name=${encodeURIComponent('logo.jpg')}`, new Uint8Array(jpeg))
    await post(batch, `op=upload&batch=${id}&name=${encodeURIComponent('plain.png')}`, new Uint8Array(plain))
    await post(batch, `op=upload&batch=${id}&name=Thumbs.db`, new TextEncoder().encode('not an image'))
    const prepared = await post(batch, `op=prepare&batch=${id}`)
    const items = prepared.json.value?.items as PreparedItem[]
    expect(items[0]?.verdict).toBe('has-logo')
    expect(items.find(item => item.name === 'Thumbs.db')?.verdict).toBe('ignored')
    expect(items.find(item => item.name === 'plain.png')?.verdict).toBe('no-logo')
    expect(prepared.json.value?.processCount).toBe(2)
    expect(prepared.json.value?.estimateMinutes).toBe(1)
    const submitted = await post(batch, `op=submit&batch=${id}`)
    expect(submitted.json.value?.estimateMinutes).toBe(1)
    await waitUntil(batch, id)
    expect(calls).toBe(0)
    const done = await batch.fetch(new Request(`${PATH}?op=status&batch=${id}`))
    const status = await done.json() as { value: { phase: string; items: StatusItem[] } }
    expect(status.value.phase).toBe('done')
    for (const name of ['logo.png', 'logo.jpg']) {
      const item = status.value.items.find(entry => entry.name === name)
      expect(item?.status).toBe('done')
      const original = await fileBytes(batch, id, item!.id, 'original')
      const result = await fileBytes(batch, id, item!.id, 'result')
      const before = await decodeLogoRaster(original)
      const after = await decodeLogoRaster(result)
      expect(after.width).toBe(before.width)
      expect(after.height).toBe(before.height)
      expect(after.format).toBe(before.format)
      const box = {
        x: Math.round((item!.box?.x ?? 0) * before.width),
        y: Math.round((item!.box?.y ?? 0) * before.height),
        width: Math.max(1, Math.round((item!.box?.width ?? 0) * before.width)),
        height: Math.max(1, Math.round((item!.box?.height ?? 0) * before.height)),
      }
      expect(countLogoRed(after.rgba, after.width, after.height, box)).toBe(0)
      const diff = outsideRgbDiff(before.rgba, after.rgba, before.width, before.height, box)
      if (before.format === 'png') {
        expect(diff.max).toBe(0)
        expect(diff.mean).toBe(0)
        expect(diff.p99).toBe(0)
      } else {
        expect(diff.p99).toBeLessThanOrEqual(12)
        expect(diff.mean).toBeLessThanOrEqual(3)
        expect(diff.max).toBeLessThanOrEqual(40)
      }
    }
    const unchanged = status.value.items.find(entry => entry.name === 'plain.png')
    expect(unchanged?.status).toBe('skipped')
    const originalPlain = await fileBytes(batch, id, unchanged!.id, 'original')
    const resultPlain = await fileBytes(batch, id, unchanged!.id, 'result')
    expect(Buffer.from(resultPlain)).toEqual(Buffer.from(originalPlain))
  })

  it('replaces a light plate inside the box and does not change pixels outside it', async () => {
    const batch = await open(async () => { throw new Error('LaMa must not run on a light plate') })
    const created = await post(batch, 'op=create')
    const id = String(created.json.value?.id)
    const png = await rasterFile(240, 240, 'png', (rgba) => {
      fill(rgba, 240, 14, 10, 80, 76, [220, 220, 220])
      fill(rgba, 240, 40, 36, 28, 24, [220, 20, 30])
    })
    await post(batch, `op=upload&batch=${id}&name=plate.png`, new Uint8Array(png))
    await post(batch, `op=prepare&batch=${id}`)
    await post(batch, `op=submit&batch=${id}`)
    await waitUntil(batch, id)
    const status = await (await batch.fetch(new Request(`${PATH}?op=status&batch=${id}`))).json() as {
      value: { items: Array<{ status: string; box: { x: number; y: number; width: number; height: number }; error?: string }> }
    }
    const item = status.value.items[0]
    expect(item?.status, item?.error).toBe('done')
    const before = await decodeLogoRaster(await fileBytes(batch, id, (await itemId(batch, id)), 'original'))
    const after = await decodeLogoRaster(await fileBytes(batch, id, (await itemId(batch, id)), 'result'))
    const box = {
      x: Math.round(item!.box.x * before.width),
      y: Math.round(item!.box.y * before.height),
      width: Math.max(1, Math.round(item!.box.width * before.width)),
      height: Math.max(1, Math.round(item!.box.height * before.height)),
    }
    expect(outsideRgbDiff(before.rgba, after.rgba, before.width, before.height, box).max).toBe(0)
    expect(countLogoRed(after.rgba, after.width, after.height, box)).toBe(0)
    const center = ((box.y + Math.floor(box.height / 2)) * before.width + (box.x + Math.floor(box.width / 2))) * 4
    expect(after.rgba[center]).toBeGreaterThan(245)
  })

  it('flags a mismatched box, retries one failure, and zips the selected result', async () => {
    let fail = true
    const batch = await open(async (crop) => {
      if (fail) {
        fail = false
        throw new Error('forced failure')
      }
      return flatFill(crop)
    }, 60)
    const created = await post(batch, 'op=create')
    const id = String(created.json.value?.id)
    const first = await rasterFile(200, 160, 'png', (rgba) => { fill(rgba, 200, 20, 16, 36, 28, [210, 15, 20]) })
    const second = await rasterFile(200, 160, 'png', (rgba) => {
      for (let y = 0; y < 160; y += 1) {
        for (let x = 0; x < 200; x += 1) {
          const index = (y * 200 + x) * 4
          const noisy = ((x * 13 + y * 7) % 5) * 40
          rgba[index] = noisy
          rgba[index + 1] = 255 - noisy
          rgba[index + 2] = (noisy * 3) % 255
          rgba[index + 3] = 255
        }
      }
      fill(rgba, 200, 48, 40, 20, 16, [220, 10, 20])
    })
    await post(batch, `op=upload&batch=${id}&name=a.png`, new Uint8Array(first))
    await post(batch, `op=upload&batch=${id}&name=b.png`, new Uint8Array(second))
    const prepared = await post(batch, `op=prepare&batch=${id}`)
    const items = prepared.json.value?.items as Array<{ id: string; name: string; verdict: string }>
    expect(items.map(item => item.verdict)).toContain('needs-confirm')
    expect(items[0]?.verdict).toBe('needs-confirm')
    expect(prepared.json.value?.estimateMinutes).toBe(2)
    await post(batch, `op=submit&batch=${id}`)
    await waitUntil(batch, id)
    const midway = await (await batch.fetch(new Request(`${PATH}?op=status&batch=${id}`))).json() as {
      value: { items: Array<{ id: string; name: string; status: string; error?: string }> }
    }
    const failed = midway.value.items.find(item => item.status === 'failed')
    expect(failed).toBeDefined()
    await post(batch, `op=retry&batch=${id}&item=${failed!.id}`)
    await waitUntil(batch, id)
    const finished = await (await batch.fetch(new Request(`${PATH}?op=status&batch=${id}`))).json() as {
      value: { phase: string; remainingMinutes: number; items: Array<{ id: string; name: string; status: string }> }
    }
    expect(finished.value.phase).toBe('done')
    expect(finished.value.remainingMinutes).toBe(0)
    expect(finished.value.items.every(item => item.status === 'done')).toBe(true)
    const kept = finished.value.items[0]!.id
    const zip = await batch.fetch(new Request(`${PATH}?op=zip&batch=${id}&ids=${kept}`))
    expect(zip.status).toBe(200)
    expect(zip.headers.get('content-type')).toContain('application/zip')
    const entries = unzipSync(new Uint8Array(await zip.arrayBuffer()))
    expect(Object.keys(entries)).toHaveLength(1)
    const handed = await post(batch, `op=image2&batch=${id}`, JSON.stringify({ ids: [kept] }), { 'content-type': 'application/json' })
    expect(handed.json.value).toEqual({ count: 1 })
  })

  it('refuses a sixth image when the ceiling is two, and ignores a damaged store folder', async () => {
    directory = await mkdtemp(join(tmpdir(), 'dsh-logo-limit-'))
    await writeFile(join(directory, 'not-a-batch'), 'x')
    const bad = join(directory, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
    await mkdir(bad)
    await writeFile(join(bad, 'batch.json'), '{')
    const batch = new LogoRemovalService({
      storeDir: directory, concurrency: 1, secondsPerImage: 1, maxImages: 2, maxFileBytes: 1024, inpaint: async crop => flatFill(crop),
    })
    running.push(batch)
    const head = await batch.fetch(new Request(PATH, { method: 'HEAD' }))
    expect(head.status).toBe(200)
    const page = await batch.fetch(new Request(PATH))
    expect(await page.text()).toContain('批量去 logo')
    const created = await post(batch, 'op=create')
    const id = String(created.json.value?.id)
    const png = await rasterFile(32, 32, 'png', () => {})
    await post(batch, `op=upload&batch=${id}&name=1.png`, new Uint8Array(png))
    await post(batch, `op=upload&batch=${id}&name=2.png`, new Uint8Array(png))
    const third = await post(batch, `op=upload&batch=${id}&name=3.png`, new Uint8Array(png))
    expect(third.status).toBe(413)
    expect(third.json.error?.code).toBe('too-many-images')
    const empty = await post(batch, `op=upload&batch=${id}&name=empty.png`, new Uint8Array())
    expect(empty.status).toBe(400)
    const badName = await post(batch, `op=upload&batch=${id}&name=..`, new Uint8Array(png))
    expect(badName.status).toBe(400)
    expect((await post(batch, 'op=nope')).status).toBe(400)
    expect((await post(batch, `op=image2&batch=${id}`, '{', { 'content-type': 'application/json' })).status).toBe(400)
  })

  it('fails a textured image when ComfyUI is not configured', async () => {
    const batch = await open()
    const created = await post(batch, 'op=create')
    const id = String(created.json.value?.id)
    const noisy = await rasterFile(120, 100, 'png', (rgba) => {
      for (let index = 0; index < rgba.length; index += 4) {
        rgba[index] = (index * 17) % 255
        rgba[index + 1] = (index * 3) % 255
        rgba[index + 2] = (index * 9) % 200
        rgba[index + 3] = 255
      }
      fill(rgba, 120, 8, 8, 18, 16, [230, 10, 20])
    })
    await post(batch, `op=upload&batch=${id}&name=noise.png`, new Uint8Array(noisy))
    await post(batch, `op=prepare&batch=${id}`)
    await post(batch, `op=submit&batch=${id}`)
    await waitUntil(batch, id)
    const status = await (await batch.fetch(new Request(`${PATH}?op=status&batch=${id}`))).json() as {
      value: { items: Array<{ status: string; error?: string }> }
    }
    expect(status.value.items[0]?.status).toBe('failed')
    expect(status.value.items[0]?.error).toContain('ComfyUI is not configured')
  })

  it('downloads a same-size LaMa crop and rejects a resized one', async () => {
    const workflows = await mkdtemp(join(tmpdir(), 'dsh-logo-workflow-'))
    await writeFile(join(workflows, 'logo-inpaint.json'), JSON.stringify(logoInpaintWorkflowTemplate()))
    const png = await rasterFile(8, 8, 'png', () => {})
    const other = await rasterFile(4, 4, 'png', () => {})
    const client = resolveComfyClient({ comfyUrl: 'http://comfy.test', timeoutMs: 5_000, pollIntervalMs: 0 })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.endsWith('/upload/image')) return Response.json({ name: 'crop.png' })
      if (url.endsWith('/prompt') && init?.method === 'POST') return Response.json({ prompt_id: 'logo-1' })
      if (url.endsWith('/history/logo-1')) {
        return Response.json({ 'logo-1': { status: { completed: true, status_str: 'success' }, outputs: { '7': { images: [{ filename: 'out.png', subfolder: '', type: 'output' }] } } } })
      }
      if (url.includes('/view?')) return new Response(new Uint8Array(png))
      return new Response('missing', { status: 404 })
    }))
    const crop = { rgba: new Uint8Array(8 * 8 * 4), width: 8, height: 8, mask: new Uint8Array(8 * 8) }
    const filled = await comfyLogoInpainter(client, workflows)(crop, new AbortController().signal)
    expect(filled.length).toBe(8 * 8 * 4)
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.endsWith('/upload/image')) return Response.json({ name: 'crop.png' })
      if (url.endsWith('/prompt')) return Response.json({ prompt_id: 'logo-2' })
      if (url.endsWith('/history/logo-2')) {
        return Response.json({ 'logo-2': { status: { completed: true }, outputs: { '7': { images: [{ filename: 'out.png', subfolder: '', type: 'output' }] } } } })
      }
      if (url.includes('/view?')) return new Response(new Uint8Array(other))
      return new Response('missing', { status: 404 })
    }))
    await expect(comfyLogoInpainter(client, workflows)(crop, new AbortController().signal)).rejects.toThrow('crop size')
    await expect(runLogoInpaint(client, workflows, png, png, new AbortController().signal)).resolves.toBeInstanceOf(Buffer)
    await rm(workflows, { recursive: true, force: true })
  })

  it('covers overrides, skips, retries, and a batch restored after a stop', async () => {
    directory = await mkdtemp(join(tmpdir(), 'dsh-logo-edges-'))
    const pending: Array<() => void> = []
    const slow = new LogoRemovalService({
      storeDir: directory, concurrency: 8, secondsPerImage: 1, maxImages: 10, maxFileBytes: 100_000,
      inpaint: crop => new Promise((resolve) => { pending.push(() => { resolve(flatFill(crop)) }) }),
    })
    running.push(slow)
    const created = await post(slow, 'op=create')
    const id = String(created.json.value?.id)
    const logo = await rasterFile(120, 100, 'png', (rgba) => {
      for (let index = 0; index < rgba.length; index += 4) {
        rgba[index] = (index * 13) % 255
        rgba[index + 1] = (index * 5) % 255
        rgba[index + 2] = (index * 9) % 200
      }
      fill(rgba, 120, 8, 8, 24, 20, [220, 20, 30])
    })
    const plain = await rasterFile(40, 40, 'png', () => {})
    const broken = new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x11])
    await post(slow, `op=upload&batch=${id}&name=${encodeURIComponent('nested/a.png')}`, new Uint8Array(logo))
    await post(slow, `op=upload&batch=${id}&name=a.png`, new Uint8Array(logo))
    await post(slow, `op=upload&batch=${id}&name=plain.png`, new Uint8Array(plain))
    await post(slow, `op=upload&batch=${id}&name=photo`, new Uint8Array(logo))
    await post(slow, `op=upload&batch=${id}&name=photo`, new Uint8Array(logo))
    await post(slow, `op=upload&batch=${id}&name=broken.jpg`, broken)
    const unnamed = await post(slow, `op=upload&batch=${id}`)
    expect(unnamed.status).toBe(400)
    const blank = await post(slow, `op=upload&batch=${id}&name=${encodeURIComponent('   ')}`, new Uint8Array(logo))
    expect(blank.status).toBe(400)
    const huge = await post(slow, `op=upload&batch=${id}&name=huge.png`, new Uint8Array(100_001))
    expect(huge.status).toBe(413)
    const prepared = await post(slow, `op=prepare&batch=${id}`)
    const items = prepared.json.value?.items as Array<{ id: string; name: string; verdict: string; status: string }>
    expect(items.find(item => item.name === 'broken.jpg')?.verdict).toBe('ignored')
    const first = items.find(item => item.name === 'a.png' && item.verdict !== 'ignored')
    const skipped = items.find(item => item.name === 'plain.png')
    expect(first).toBeDefined()
    const updated = await post(slow, `op=update&batch=${id}&item=${skipped!.id}`, JSON.stringify({ verdict: 'no-logo' }), { 'content-type': 'application/json' })
    expect(updated.status).toBe(200)
    const boxed = await post(slow, `op=update&batch=${id}&item=${first!.id}`, JSON.stringify({ verdict: 'has-logo', box: { x: 0.05, y: 0.05, width: 0.3, height: 0.3 } }), { 'content-type': 'application/json' })
    expect(boxed.status).toBe(200)
    expect((await post(slow, `op=update&batch=${id}&item=${first!.id}`, JSON.stringify({ verdict: 'has-logo', box: null }), { 'content-type': 'application/json' })).status).toBe(200)
    expect((await post(slow, `op=update&batch=${id}&item=${skipped!.id}`, JSON.stringify({ verdict: 'has-logo' }), { 'content-type': 'application/json' })).status).toBe(400)
    expect((await slow.fetch(new Request(`${PATH}?op=update&batch=${id}&item=${first!.id}`, { method: 'POST' }))).status).toBe(400)
    const ignored = items.find(item => item.name === 'broken.jpg')
    expect((await post(slow, `op=update&batch=${id}&item=${ignored!.id}`, JSON.stringify({ verdict: 'no-logo' }), { 'content-type': 'application/json' })).status).toBe(400)
    const preview = await slow.fetch(new Request(`${PATH}?op=file&batch=${id}&item=${first!.id}&kind=preview`))
    expect(preview.headers.get('content-type')).toContain('image/jpeg')
    expect((await slow.fetch(new Request(`${PATH}?op=file&batch=${id}&item=${first!.id}&kind=result`))).status).toBe(404)
    expect((await slow.fetch(new Request(`${PATH}?op=file&batch=${id}&item=${first!.id}`))).status).toBe(400)
    expect((await slow.fetch(new Request(`${PATH}?op=file&batch=${id}&item=${ignored!.id}&kind=original`))).status).toBe(404)
    expect((await slow.fetch(new Request(`${PATH}?op=status&batch=aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa`))).status).toBe(404)
    expect((await post(slow, `op=retry&batch=${id}&item=bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb`)).status).toBe(404)
    expect((await slow.fetch(new Request(`${PATH}?op=status`))).status).toBe(400)
    expect((await slow.fetch(new Request(`${PATH}?op=status&batch=not-a-uuid`))).status).toBe(400)
    expect((await post(slow, `op=image2&batch=${id}`, JSON.stringify({ ids: [first!.id] }), { 'content-type': 'application/json' })).status).toBe(400)
    expect((await post(slow, `op=image2&batch=${id}`, JSON.stringify({ ids: [] }), { 'content-type': 'application/json' })).status).toBe(400)
    await post(slow, `op=submit&batch=${id}`)
    for (let attempt = 0; attempt < 50 && pending.length === 0; attempt += 1) {
      await new Promise((resolve) => { setTimeout(resolve, 10) })
    }
    expect(pending.length).toBeGreaterThan(0)
    const processing = items.filter(item => item.name === 'photo')[0]
    expect((await post(slow, `op=retry&batch=${id}&item=${processing!.id}`)).status).toBe(200)
    expect((await post(slow, `op=upload&batch=${id}&name=late.png`, new Uint8Array(logo))).status).toBe(409)
    expect((await post(slow, `op=prepare&batch=${id}`)).status).toBe(200)
    await slow.close()
    for (const finish of pending) finish()
    await new Promise((resolve) => { setTimeout(resolve, 30) })
    expect((await slow.fetch(new Request(`${PATH}?op=status&batch=${id}`))).status).toBe(409)
    const heldBatch = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
    const heldItem = 'dddddddd-dddd-dddd-dddd-dddddddddddd'
    await mkdir(join(directory, heldBatch, 'original'), { recursive: true })
    await writeFile(join(directory, heldBatch, 'original', heldItem), plain)
    await writeFile(join(directory, heldBatch, 'batch.json'), JSON.stringify({
      id: heldBatch, phase: 'running', image2Ids: [],
      items: [{
        id: heldItem, name: 'held.png', index: 0, ignored: false, uncertain: false, manual: true,
        verdict: 'has-logo', box: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
        width: 40, height: 40, format: 'png', status: 'processing',
      }],
    }))
    const resumed = new LogoRemovalService({
      storeDir: directory, concurrency: 1, secondsPerImage: 1, maxImages: 10, maxFileBytes: 1024,
      inpaint: async crop => flatFill(crop),
    })
    running.push(resumed)
    await waitUntil(resumed, id)
    const done = await (await resumed.fetch(new Request(`${PATH}?op=status&batch=${id}`))).json() as {
      value: { phase: string; items: Array<{ id: string; name: string; status: string }> }
    }
    expect(done.value.phase).toBe('done')
    await waitUntil(resumed, heldBatch)
    const ready = done.value.items.filter(item => item.status === 'done' || item.status === 'skipped').map(item => item.id)
    const zip = await resumed.fetch(new Request(`${PATH}?op=zip&batch=${id}&ids=${ready.join(',')}`))
    const names = Object.keys(unzipSync(new Uint8Array(await zip.arrayBuffer())))
    expect(names).toContain('nested/a.png')
    expect(names).toContain('a.png')
    expect(names).toContain('photo-2')
    expect((await resumed.fetch(new Request(`${PATH}?op=zip&batch=${id}`))).status).toBe(404)
    expect((await post(resumed, `op=submit&batch=${id}`)).status).toBe(200)
    expect((await post(resumed, `op=retry&batch=${id}&item=${skipped!.id}`)).status).toBe(400)
    expect((await post(resumed, `op=update&batch=${id}&item=${first!.id}`, JSON.stringify({ verdict: 'no-logo' }), { 'content-type': 'application/json' })).status).toBe(409)
    await rm(join(directory, id, 'original', first!.id))
    expect((await resumed.fetch(new Request(`${PATH}?op=file&batch=${id}&item=${first!.id}&kind=preview`))).status).toBe(500)
  })

  it('fails a repair that leaves logo red or throws an unexpected error, and skips a logo-free batch', async () => {
    const red = await open(async crop => crop.rgba)
    const created = await post(red, 'op=create')
    const id = String(created.json.value?.id)
    const logo = await rasterFile(120, 100, 'png', (rgba) => {
      for (let index = 0; index < rgba.length; index += 4) {
        rgba[index] = (index * 13) % 255
        rgba[index + 1] = (index * 5) % 255
        rgba[index + 2] = (index * 9) % 200
      }
      fill(rgba, 120, 8, 8, 24, 20, [220, 20, 30])
    })
    await post(red, `op=upload&batch=${id}&name=red.png`, new Uint8Array(logo))
    await post(red, `op=prepare&batch=${id}`)
    await post(red, `op=submit&batch=${id}`)
    await waitUntil(red, id)
    const failed = await (await red.fetch(new Request(`${PATH}?op=status&batch=${id}`))).json() as {
      value: { items: Array<{ status: string; error?: string }> }
    }
    expect(failed.value.items[0]?.error).toContain('logo red remains')
    const failedId = (await (await red.fetch(new Request(`${PATH}?op=status&batch=${id}`))).json() as { value: { items: Array<{ id: string }> } }).value.items[0]?.id
    expect((await red.fetch(new Request(`${PATH}?op=zip&batch=${id}&ids=${failedId}`))).status).toBe(404)
    const odd = await open(async () => { throw new Error('disk full') })
    const oddId = String((await post(odd, 'op=create')).json.value?.id)
    await post(odd, `op=upload&batch=${oddId}&name=odd.png`, new Uint8Array(logo))
    await post(odd, `op=prepare&batch=${oddId}`)
    await post(odd, `op=submit&batch=${oddId}`)
    await waitUntil(odd, oddId)
    const oddStatus = await (await odd.fetch(new Request(`${PATH}?op=status&batch=${oddId}`))).json() as {
      value: { items: Array<{ error?: string }> }
    }
    expect(oddStatus.value.items[0]?.error).toBe('logo removal failed')
    const rejection: unknown = new String('nope')
    // Reject with a non-Error so the fallback reason branch is exercised.
    const text = await open(async () => {
      await Promise.resolve()
      throw rejection
    })
    const textId = String((await post(text, 'op=create')).json.value?.id)
    await post(text, `op=upload&batch=${textId}&name=text.png`, new Uint8Array(logo))
    await post(text, `op=prepare&batch=${textId}`)
    await post(text, `op=submit&batch=${textId}`)
    await waitUntil(text, textId)
    const clean = await open()
    const cleanId = String((await post(clean, 'op=create')).json.value?.id)
    const plain = await rasterFile(32, 32, 'png', () => {})
    await post(clean, `op=upload&batch=${cleanId}&name=plain.png`, new Uint8Array(plain))
    const view = await post(clean, `op=prepare&batch=${cleanId}`)
    expect(view.json.value?.estimateMinutes).toBe(0)
    await post(clean, `op=submit&batch=${cleanId}`)
    await waitUntil(clean, cleanId)
  })

  it('keeps the same filename in two folders distinct', async () => {
    const batch = await open(async () => { throw new Error('plain images are not repaired') })
    const head = await batch.fetch(new Request(PATH, { method: 'HEAD' }))
    expect(head.status).toBe(200)
    expect(head.headers.get('x-dsh-logo-max-images')).toBe('500')
    const created = await post(batch, 'op=create')
    const id = String(created.json.value?.id)
    const plain = await rasterFile(32, 32, 'png', () => {})
    await post(batch, `op=upload&batch=${id}&name=${encodeURIComponent('folder-a/photo.png')}`, new Uint8Array(plain))
    await post(batch, `op=upload&batch=${id}&name=${encodeURIComponent('folder-b/photo.png')}`, new Uint8Array(plain))
    await post(batch, `op=upload&batch=${id}&name=${encodeURIComponent('folder\\nested\\photo.png')}`, new Uint8Array(plain))
    expect((await post(batch, `op=upload&batch=${id}&name=${encodeURIComponent('C:/photo.png')}`, new Uint8Array(plain))).status).toBe(400)
    expect((await post(batch, `op=upload&batch=${id}&name=${encodeURIComponent('folder/../photo.png')}`, new Uint8Array(plain))).status).toBe(400)
    expect((await post(batch, `op=upload&batch=${id}&name=${encodeURIComponent(`${'a'.repeat(201)}.png`)}`, new Uint8Array(plain))).status).toBe(400)
    const prepared = await post(batch, `op=prepare&batch=${id}`)
    const names = (prepared.json.value?.items as Array<{ name: string }>).map(item => item.name)
    expect(names).toEqual(['folder-a/photo.png', 'folder-b/photo.png', 'folder/nested/photo.png'])
    expect(String(prepared.json.value?.outputDir)).toContain(id)
    await post(batch, `op=submit&batch=${id}`)
    await waitUntil(batch, id)
    const status = await (await batch.fetch(new Request(`${PATH}?op=status&batch=${id}`))).json() as {
      value: { items: Array<{ id: string; status: string }> }
    }
    const ready = status.value.items.map(item => item.id)
    const zip = await batch.fetch(new Request(`${PATH}?op=zip&batch=${id}&ids=${ready.join(',')}`))
    expect(Object.keys(unzipSync(new Uint8Array(await zip.arrayBuffer()))).sort()).toEqual([
      'folder-a/photo.png', 'folder-b/photo.png', 'folder/nested/photo.png',
    ])
  })

  it('auto-submits only confident has-logo images and leaves needs-confirm pending', async () => {
    let calls = 0
    const batch = await open(async (crop) => {
      calls += 1
      return flatFill(crop)
    })
    const created = await post(batch, 'op=create')
    const id = String(created.json.value?.id)
    const first = await rasterFile(200, 160, 'png', (rgba) => { fill(rgba, 200, 20, 16, 36, 28, [210, 15, 20]) })
    const second = await rasterFile(200, 160, 'png', (rgba) => {
      for (let y = 0; y < 160; y += 1) {
        for (let x = 0; x < 200; x += 1) {
          const index = (y * 200 + x) * 4
          const noisy = ((x * 13 + y * 7) % 5) * 40
          rgba[index] = noisy
          rgba[index + 1] = 255 - noisy
          rgba[index + 2] = (noisy * 3) % 255
          rgba[index + 3] = 255
        }
      }
      fill(rgba, 200, 48, 40, 20, 16, [220, 10, 20])
    })
    const plain = await rasterFile(40, 40, 'png', () => {})
    await post(batch, `op=upload&batch=${id}&name=a.png`, new Uint8Array(first))
    await post(batch, `op=upload&batch=${id}&name=b.png`, new Uint8Array(second))
    await post(batch, `op=upload&batch=${id}&name=plain.png`, new Uint8Array(plain))
    const prepared = await post(batch, `op=prepare&batch=${id}`)
    const preparedItems = prepared.json.value?.items as Array<{ name: string; verdict: string }>
    expect(preparedItems.find(item => item.name === 'a.png')?.verdict).toBe('has-logo')
    expect(preparedItems.find(item => item.name === 'b.png')?.verdict).toBe('needs-confirm')
    expect(preparedItems.find(item => item.name === 'plain.png')?.verdict).toBe('no-logo')
    await post(batch, `op=auto-submit&batch=${id}`)
    await waitUntil(batch, id)
    const finished = await (await batch.fetch(new Request(`${PATH}?op=status&batch=${id}`))).json() as {
      value: { phase: string; items: Array<{ id: string; name: string; status: string }> }
    }
    const byName = (name: string) => finished.value.items.find(item => item.name === name)
    expect(finished.value.phase).toBe('done')
    expect(byName('a.png')?.status).toBe('done')
    expect(byName('b.png')?.status).toBe('pending')
    expect(byName('plain.png')?.status).toBe('skipped')
    expect(calls).toBe(0)
    const confirmId = byName('b.png')?.id ?? ''
    expect((await batch.fetch(new Request(`${PATH}?op=file&batch=${id}&item=${confirmId}&kind=result`))).status).toBe(404)
    const plainId = byName('plain.png')?.id ?? ''
    const originalPlain = await fileBytes(batch, id, plainId, 'original')
    const copiedPlain = await fileBytes(batch, id, plainId, 'result')
    expect(Buffer.from(copiedPlain)).toEqual(Buffer.from(originalPlain))
    expect((await post(batch, `op=auto-submit&batch=${id}`)).status).toBe(200)
    const again = await (await batch.fetch(new Request(`${PATH}?op=status&batch=${id}`))).json() as {
      value: { items: Array<{ name: string; status: string }> }
    }
    expect(again.value.items.find(item => item.name === 'b.png')?.status).toBe('pending')

    const manual = await open(async crop => flatFill(crop))
    const manualId = String((await post(manual, 'op=create')).json.value?.id)
    await post(manual, `op=upload&batch=${manualId}&name=a.png`, new Uint8Array(first))
    await post(manual, `op=upload&batch=${manualId}&name=b.png`, new Uint8Array(second))
    await post(manual, `op=prepare&batch=${manualId}`)
    await post(manual, `op=submit&batch=${manualId}`)
    const queued = await (await manual.fetch(new Request(`${PATH}?op=status&batch=${manualId}`))).json() as {
      value: { items: Array<{ name: string; status: string }> }
    }
    expect(queued.value.items.find(item => item.name === 'b.png')?.status).not.toBe('pending')
    await waitUntil(manual, manualId)
  })
})

describe('logo removal publication', () => {
  it('records a session event only for a matching auto-submit body', async () => {
    const appended: unknown[] = []
    const warnings: string[] = []
    const errors: string[] = []
    const sessions = {
      get(id: ReturnType<typeof SessionId>) {
        if (id !== SessionId('owner-session')) return undefined
        return { append: (_type: 'productPipeline/logo-removal', data: unknown) => { appended.push(data) } }
      },
    }
    const log = {
      warn: (message: string) => { warnings.push(message) },
      error: (message: string) => { errors.push(message) },
    }
    const snapshot = {
      id: 'batch-1', phase: 'running', outputDir: '/store/batch-1', processCount: 1, estimateMinutes: 1,
      completedCount: 0, totalCount: 2, remainingMinutes: 1, concurrency: 1, secondsPerImage: 1,
      items: [{ id: 'item-1', name: 'folder-a/a.png', verdict: 'has-logo', status: 'queued', ignored: false }],
    }
    const ok = new Response(JSON.stringify({ ok: true, value: snapshot }), { status: 200 })
    await publishLogoRemovalResult(new Request(`${PATH}?op=auto-submit&batch=batch-1&session=owner-session`, { method: 'POST' }), ok, sessions, log)
    expect(appended).toEqual([snapshot])
    expect(readLogoRemovalPublication({ ok: true })).toBeUndefined()
    expect(readLogoRemovalPublication({ ok: true, value: { ...snapshot, items: [{ id: 1 }] } })).toBeUndefined()
    await publishLogoRemovalResult(new Request(`${PATH}?op=status`, { method: 'GET' }), ok, sessions, log)
    await publishLogoRemovalResult(new Request(`${PATH}?op=create`, { method: 'POST' }), ok, sessions, log)
    await publishLogoRemovalResult(new Request(`${PATH}?op=auto-submit`, { method: 'POST' }), ok, sessions, log)
    await publishLogoRemovalResult(
      new Request(`${PATH}?op=auto-submit&session=missing`, { method: 'POST' }),
      new Response(JSON.stringify({ ok: true, value: snapshot }), { status: 200 }),
      sessions, log,
    )
    await publishLogoRemovalResult(
      new Request(`${PATH}?op=auto-submit&session=owner-session`, { method: 'POST' }),
      new Response('not-json', { status: 200, headers: { 'content-type': 'text/plain' } }),
      sessions, log,
    )
    await publishLogoRemovalResult(
      new Request(`${PATH}?op=auto-submit&session=owner-session`, { method: 'POST' }),
      new Response(JSON.stringify({ ok: true, value: { id: 'batch-1' } }), { status: 200 }),
      sessions, log,
    )
    expect(appended).toHaveLength(1)
    expect(warnings).toEqual(['Logo removal batch batch-1 has no session'])
    expect(errors).toEqual([
      'Logo removal auto-submit did not return JSON',
      'Logo removal auto-submit JSON did not match the result card',
    ])
  })
})

describe('logo removal route', () => {
  let directory: string | undefined
  let fiber: Awaited<ReturnType<Context['plugin']>> | undefined

  afterEach(async () => {
    if (fiber !== undefined) await fiber.dispose()
    fiber = undefined
    if (directory !== undefined) await rm(directory, { recursive: true, force: true })
    directory = undefined
  })

  it('serves the page from the product plugin and answers 503 without a store', async () => {
    directory = await mkdtemp(join(tmpdir(), 'dsh-logo-route-'))
    const routes = new Map<string, (request: Request) => Promise<Response>>()
    class Attachments extends Service { constructor(ctx: Context) { super(ctx, 'attachments') } }
    class Images extends Service { constructor(ctx: Context) { super(ctx, 'imageGeneration') } }
    class Sessions extends Service { constructor(ctx: Context) { super(ctx, 'sessions') } }
    class ConnectionStub extends Service {
      constructor(ctx: Context) { super(ctx, 'connection') }
      readonly fetch = {
        register: (route: { path: string; fetch: (request: Request) => Promise<Response> }): (() => Promise<void>) => {
          routes.set(route.path, route.fetch)
          return async () => { routes.delete(route.path) }
        },
      }
    }
    const ctx = new Context()
    await ctx.plugin(Attachments)
    await ctx.plugin(Images)
    await ctx.plugin(Sessions)
    await ctx.plugin(ConnectionStub)
    fiber = await ctx.plugin(ProductPipeline, { logoStoreDir: directory, comfyUrl: 'http://comfy.test' })
    const page = await routes.get(LOGO_REMOVAL_PATH)?.(new Request(PATH))
    expect(page?.status).toBe(200)
    expect((await routes.get(LOGO_REMOVAL_PATH)?.(new Request(PATH)))?.status).toBe(200)
    expect(await page?.text()).toContain('批量去 logo')
    expect(Config({}).logoRemovalConcurrency).toBe(1)
    expect(() => Config({ logoRemovalConcurrency: 5 })).toThrow()
    await fiber.dispose()
    fiber = undefined
    const bare = new Context()
    await bare.plugin(Attachments)
    await bare.plugin(Images)
    await bare.plugin(Sessions)
    await bare.plugin(ConnectionStub)
    fiber = await bare.plugin(ProductPipeline, {})
    const missing = await routes.get(LOGO_REMOVAL_PATH)?.(new Request(PATH))
    expect(missing?.status).toBe(503)
    await fiber.dispose()
    fiber = undefined
    const invalid = new Context()
    await invalid.plugin(Attachments)
    await invalid.plugin(Images)
    await invalid.plugin(Sessions)
    await expect(invalid.plugin(ProductPipeline, { logoStoreDir: 'relative/store' })).rejects.toThrow('logoStoreDir')
    fiber = undefined
    const stored = new Context()
    await stored.plugin(Attachments)
    await stored.plugin(Images)
    await stored.plugin(Sessions)
    await stored.plugin(ConnectionStub)
    fiber = await stored.plugin(ProductPipeline, { logoStoreDir: directory })
    expect((await routes.get(LOGO_REMOVAL_PATH)?.(new Request(PATH)))?.status).toBe(200)
    await fiber.dispose()
    fiber = undefined
    const rooted = new Context()
    await rooted.plugin(Attachments)
    await rooted.plugin(Images)
    await rooted.plugin(Sessions)
    await rooted.plugin(ConnectionStub)
    fiber = await rooted.plugin(ProductPipeline, { detailRoot: directory })
    expect((await routes.get(LOGO_REMOVAL_PATH)?.(new Request(PATH)))?.status).toBe(200)
    await fiber.dispose()
    fiber = undefined
    const emptyRoot = new Context()
    await emptyRoot.plugin(Attachments)
    await emptyRoot.plugin(Images)
    await emptyRoot.plugin(Sessions)
    await emptyRoot.plugin(ConnectionStub)
    fiber = await emptyRoot.plugin(ProductPipeline, { detailRoot: '' })
    expect((await routes.get(LOGO_REMOVAL_PATH)?.(new Request(PATH)))?.status).toBe(503)
  })

  it('appends the conversation event when auto-submit names an open session', async () => {
    directory = await mkdtemp(join(tmpdir(), 'dsh-logo-route-'))
    const routes = new Map<string, (request: Request) => Promise<Response>>()
    const appended: Array<{
      type: string
      data: { outputDir?: string; items?: Array<{ name: string; verdict: string; status: string }> }
    }> = []
    class Attachments extends Service { constructor(ctx: Context) { super(ctx, 'attachments') } }
    class Images extends Service { constructor(ctx: Context) { super(ctx, 'imageGeneration') } }
    class Sessions extends Service {
      constructor(ctx: Context) { super(ctx, 'sessions') }
      get(id: ReturnType<typeof SessionId>) {
        if (id !== SessionId('owner-session')) return undefined
        return {
          append: (type: string, data: { outputDir?: string; items?: Array<{ name: string; verdict: string; status: string }> }) => {
            appended.push({ type, data })
          },
        }
      }
    }
    class ConnectionStub extends Service {
      constructor(ctx: Context) { super(ctx, 'connection') }
      readonly fetch = {
        register: (route: { path: string; fetch: (request: Request) => Promise<Response> }): (() => Promise<void>) => {
          routes.set(route.path, route.fetch)
          return async () => { routes.delete(route.path) }
        },
      }
    }
    const ctx = new Context()
    await ctx.plugin(Attachments)
    await ctx.plugin(Images)
    await ctx.plugin(Sessions)
    await ctx.plugin(ConnectionStub)
    fiber = await ctx.plugin(ProductPipeline, { logoStoreDir: directory })
    const fetchRoute = routes.get(LOGO_REMOVAL_PATH)
    if (fetchRoute === undefined) throw new Error('expected the logo route')
    const created = await fetchRoute(new Request(`${PATH}?op=create`, { method: 'POST' }))
    const createdBody = await created.json() as { value: { id: string } }
    const id = createdBody.value.id
    const plain = await rasterFile(32, 32, 'png', () => {})
    await fetchRoute(new Request(`${PATH}?op=upload&batch=${id}&name=${encodeURIComponent('folder-a/photo.png')}`, {
      method: 'POST', body: new Uint8Array(plain),
    }))
    await fetchRoute(new Request(`${PATH}?op=prepare&batch=${id}`, { method: 'POST' }))
    const submitted = await fetchRoute(new Request(`${PATH}?op=auto-submit&batch=${id}&session=owner-session`, { method: 'POST' }))
    expect(submitted.status).toBe(200)
    expect(appended).toHaveLength(1)
    expect(appended[0]?.type).toBe('productPipeline/logo-removal')
    expect(appended[0]?.data.outputDir).toBe(join(directory, id))
    expect(appended[0]?.data.items?.[0]).toMatchObject({ name: 'folder-a/photo.png', verdict: 'no-logo', status: 'skipped' })
    const missing = await fetchRoute(new Request(`${PATH}?op=auto-submit&batch=${id}&session=other`, { method: 'POST' }))
    expect(missing.status).toBe(200)
    expect(appended).toHaveLength(1)
  })
})

async function waitUntil(batch: LogoRemovalService, id: string): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const response = await batch.fetch(new Request(`${PATH}?op=status&batch=${id}`))
    const body = await response.json() as { value: { phase: string } }
    if (body.value.phase === 'done') return
    await new Promise((resolve) => { setTimeout(resolve, 20) })
  }
  throw new Error('logo batch did not finish')
}

async function fileBytes(batch: LogoRemovalService, id: string, item: string, kind: string): Promise<Uint8Array> {
  const response = await batch.fetch(new Request(`${PATH}?op=file&batch=${id}&item=${item}&kind=${kind}`))
  expect(response.status).toBe(200)
  return new Uint8Array(await response.arrayBuffer())
}

async function itemId(batch: LogoRemovalService, id: string): Promise<string> {
  const response = await batch.fetch(new Request(`${PATH}?op=status&batch=${id}`))
  const body = await response.json() as { value: { items: Array<{ id: string }> } }
  return body.value.items[0]?.id ?? ''
}
