/** Shared logo-removal counts, stored reasons, and the finished-image archive. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { unzipSync } from 'fflate'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  containedBatchPath, LOGO_REMOVAL_PATH, LogoRemovalError, LogoRemovalService, logoStoredReason,
} from '../src/logo-removal.ts'
import {
  logoCountLine, logoItemFailureLine, logoRemovalCounts, readLogoRemovalPublication, selectLogoPageLanguage,
} from '../src/logo-removal-publication.ts'

const PATH = `http://localhost${LOGO_REMOVAL_PATH}`
const BATCH = '11111111-1111-4111-8111-111111111111'
const FIRST = '22222222-2222-4222-8222-222222222222'
const SECOND = '33333333-3333-4333-8333-333333333333'
const FAILED = '44444444-4444-4444-8444-444444444444'

const running: LogoRemovalService[] = []
const directories: string[] = []

afterEach(async () => {
  await Promise.allSettled(running.splice(0).map(service => service.close()))
  await Promise.all(directories.splice(0).map(root => rm(root, { recursive: true, force: true })))
  vi.restoreAllMocks()
})

describe('logo removal outcome', () => {
  it('counts unfinished images only after the batch ends, and shares one sentence', () => {
    const items = [
      { status: 'done', ignored: false },
      { status: 'skipped', ignored: false },
      { status: 'failed', ignored: false },
      { status: 'queued', ignored: false },
      { status: 'skipped', ignored: true },
    ]
    expect(logoRemovalCounts(items, 'running')).toEqual({ succeeded: 1, failed: 1, skipped: 1 })
    expect(logoRemovalCounts(items, 'done')).toEqual({ succeeded: 1, failed: 2, skipped: 1 })
    expect(logoCountLine({ succeeded: 1, failed: 2, skipped: 0 }, 'zh')).toBe('成功 1 张 · 未完成 2 张')
    expect(logoCountLine({ succeeded: 1, failed: 0, skipped: 0 }, 'en')).toBe('Succeeded 1 · Incomplete 0')
    expect(logoCountLine({ succeeded: 0, failed: 0, skipped: 1 }, 'zh')).toBe('成功 0 张 · 未完成 0 张 · 无 logo 1 张')
    expect(logoCountLine({ succeeded: 0, failed: 0, skipped: 1 }, 'en')).toBe('Succeeded 0 · Incomplete 0 · No logo 1')
  })

  it('maps stored English reasons without returning the English or a path', () => {
    const path = 'product-pipeline: ComfyUI workflow logo-inpaint is missing at /var/lib/secret/logo-inpaint.json'
    expect(logoItemFailureLine(path, 'zh')).toBe('高级修复服务配置不完整，请联系管理员')
    expect(logoItemFailureLine(path, 'en')).toBe('The advanced repair service is not fully configured. Contact an administrator.')
    expect(logoItemFailureLine('workflow placeholder mask has no value', 'en')).toBe('The advanced repair service is not fully configured. Contact an administrator.')
    expect(logoItemFailureLine(path, 'en')).not.toContain('/var/lib')
    expect(logoItemFailureLine('Logo location is uncertain; image was not changed', 'zh')).toBe('没认准 logo 位置，这张没改，原图已保留')
    expect(logoItemFailureLine('Logo location is uncertain; image was not changed', 'en')).toBe('The logo position was not certain, so this image was not changed. The original was kept.')
    expect(logoItemFailureLine('product-pipeline: logo box is missing', 'zh')).toBe('没找到 logo 位置，这张没改，原图已保留')
    expect(logoItemFailureLine('product-pipeline: logo box is missing', 'en')).toBe('No logo position was found, so this image was not changed. The original was kept.')
    expect(logoItemFailureLine('product-pipeline: logo red remains inside the box', 'zh')).toBe('logo 没去干净，已保留原图')
    expect(logoItemFailureLine('product-pipeline: logo red remains inside the box', 'en')).toBe('The logo was not fully removed. The original was kept.')
    expect(logoItemFailureLine('product-pipeline: ComfyUI is not configured for logo removal', 'zh')).toBe('这张背景有花纹，需要高级修复服务，当前未开启，请联系管理员')
    expect(logoItemFailureLine('product-pipeline: ComfyUI is not configured for logo removal', 'en')).toBe('This image has a patterned background and needs the advanced repair service, which is off. Contact an administrator.')
    expect(logoItemFailureLine('ComfyUI job timed out', 'zh')).toBe('高级修复服务超时，请稍后单张重试')
    expect(logoItemFailureLine('ComfyUI job timed out', 'en')).toBe('The advanced repair service timed out. Retry this image later.')
    expect(logoItemFailureLine('logo inpaint returned no image', 'zh')).toBe('高级修复服务没有完成这张，请稍后单张重试')
    expect(logoItemFailureLine('logo inpaint returned no image', 'en')).toBe('The advanced repair service did not finish this image. Retry this image later.')
    expect(logoItemFailureLine('accepts PNG and JPEG only', 'zh')).toBe('图片读不出来，请换成 JPG 或 PNG 原图再试')
    expect(logoItemFailureLine('could not read the image size', 'zh')).toBe('图片读不出来，请换成 JPG 或 PNG 原图再试')
    expect(logoItemFailureLine('raster is shorter than its size', 'en')).toBe('The image could not be read. Try the original JPG or PNG again.')
    expect(logoItemFailureLine('inpaint returned a different crop size', 'zh')).toBe('修复结果尺寸不对，已保留原图，请单张重试')
    expect(logoItemFailureLine('inpaint changed the crop size', 'en')).toBe('The repaired image has the wrong size. The original was kept. Retry this image.')
    expect(logoItemFailureLine('Could not export image; check output directory and retry', 'zh')).toBe('成品没能保存，请联系管理员')
    expect(logoItemFailureLine('Could not export image', 'en')).toBe('The finished image could not be saved. Contact an administrator.')
    expect(logoItemFailureLine('disk full', 'zh')).toBe('这张没处理成功，原图已保留，请单张重试')
    expect(logoItemFailureLine(undefined, 'ja')).toBe('这张没处理成功，原图已保留，请单张重试')
    expect(logoItemFailureLine('disk full', 'en')).toBe('This image was not processed. The original was kept. Retry this image.')
  })

  it('drops a workflow path from the stored reason and keeps an older publication readable', () => {
    const stored = logoStoredReason(new Error('product-pipeline: ComfyUI workflow logo-inpaint is missing at /home/secret/logo-inpaint.json'))
    expect(stored).toBe('product-pipeline: ComfyUI workflow logo-inpaint is missing')
    expect(logoStoredReason(new Error('product-pipeline: comfyUrl is not configured'))).toBe('ComfyUI is not configured for logo removal')
    expect(logoStoredReason(new Error('disk full'))).toBe('logo removal failed')
    expect(logoStoredReason('disk full')).toBe('logo removal failed')
    expect(logoStoredReason(new Error('product-pipeline: logo box is missing'))).toBe('product-pipeline: logo box is missing')
    expect(logoStoredReason(new LogoRemovalError('Could not export image; check output directory and retry', 500, 'export-failed'))).toBe('Could not export image; check output directory and retry')
    const publication = readLogoRemovalPublication({
      ok: true,
      value: {
        id: 'batch-1', phase: 'done', outputDir: '/store/batch-1',
        processCount: 1, estimateMinutes: 1, completedCount: 1, totalCount: 1, remainingMinutes: 0,
        concurrency: 1, secondsPerImage: 1,
        items: [{ id: 'item-1', name: '甲/done.png', ignored: false, verdict: 'has-logo', status: 'done' }],
      },
    })
    expect(publication?.items[0]).toEqual({ id: 'item-1', name: '甲/done.png', ignored: false, verdict: 'has-logo', status: 'done' })
    expect(publication?.outputDir).toBe('/store/batch-1')
  })

  it('prefers an explicit page language over the main interface, the link, and the browser', () => {
    expect(selectLogoPageLanguage({ page: 'en', main: 'zh', requested: 'zh', browser: 'zh-CN' })).toBe('en')
    expect(selectLogoPageLanguage({ page: null, main: 'zh-Hans', requested: 'en', browser: 'en-US' })).toBe('zh')
    expect(selectLogoPageLanguage({ requested: 'en-GB', browser: 'zh' })).toBe('en')
    expect(selectLogoPageLanguage({ browser: 'fr' })).toBe('zh')
    expect(selectLogoPageLanguage({ page: 'fr', browser: 'en-US' })).toBe('en')
  })

  it('reports no archive when the batch has no finished image', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-logo-empty-'))
    directories.push(root)
    await mkdir(join(root, BATCH), { recursive: true })
    await writeFile(join(root, BATCH, 'batch.json'), JSON.stringify({
      id: BATCH, phase: 'done', image2Ids: [],
      items: [item(FAILED, 'bad.png', 'failed', 'logo removal failed')],
    }))
    const service = new LogoRemovalService({
      storeDir: root, concurrency: 1, secondsPerImage: 1, maxImages: 10, maxFileBytes: 1024,
    })
    running.push(service)
    const archive = await service.fetch(new Request(`${PATH}?op=archive&batch=${BATCH}`))
    expect(archive.status).toBe(404)
    const body = await archive.json() as { error?: { code?: string } }
    expect(body.error?.code).toBe('not-found')
  })

  it('rejects a batch path that leaves the store', () => {
    expect(() => containedBatchPath('/store', '..', 'original', FIRST)).toThrow(/invalid logo removal file/u)
    expect(() => containedBatchPath('/store', BATCH, 'result', '../secret')).toThrow(/invalid logo removal file/u)
    expect(containedBatchPath('/store', BATCH, 'result', FIRST)).toBe(resolve('/store', BATCH, 'result', FIRST))
  })

  it('zips only finished images and serves a result preview', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-logo-outcome-'))
    directories.push(root)
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: { r: 20, g: 20, b: 20 } } }).png().toBuffer()
    await mkdir(join(root, BATCH, 'result'), { recursive: true })
    await writeFile(join(root, BATCH, 'result', FIRST), png)
    await writeFile(join(root, BATCH, 'result', SECOND), png)
    await writeFile(join(root, BATCH, 'batch.json'), JSON.stringify({
      id: BATCH, phase: 'done', image2Ids: [],
      items: [
        item(FIRST, 'shot.png', 'done'),
        item(SECOND, 'shot.png', 'done'),
        item(FAILED, 'bad.png', 'failed', 'product-pipeline: ComfyUI workflow logo-inpaint is missing at /var/lib/secret/logo-inpaint.json'),
      ],
    }))
    const service = new LogoRemovalService({
      storeDir: root, concurrency: 1, secondsPerImage: 1, maxImages: 10, maxFileBytes: 1024,
    })
    running.push(service)
    const preview = await service.fetch(new Request(`${PATH}?op=file&batch=${BATCH}&item=${FIRST}&kind=result-preview`))
    expect(preview.status).toBe(200)
    expect(preview.headers.get('content-type')).toBe('image/jpeg')
    expect((await preview.arrayBuffer()).byteLength).toBeGreaterThan(0)
    expect((await service.fetch(new Request(`${PATH}?op=file&batch=${BATCH}&item=${FAILED}&kind=result-preview`))).status).toBe(404)
    expect((await service.fetch(new Request(`${PATH}?op=file&batch=${BATCH}&item=../secret&kind=original`))).status).toBe(400)
    const archive = await service.fetch(new Request(`${PATH}?op=archive&batch=${BATCH}`))
    expect(archive.headers.get('content-type')).toBe('application/zip')
    const entries = unzipSync(new Uint8Array(await archive.arrayBuffer()))
    expect(Object.keys(entries).sort()).toEqual(['shot.png', `${SECOND.slice(0, 8)}-shot.png`].sort())
    const status = await (await service.fetch(new Request(`${PATH}?op=status&batch=${BATCH}`))).json() as {
      value: { outputDir: string; items: Array<{ name: string; error?: string }> }
    }
    expect(status.value.outputDir).toBe(join(root, BATCH))
    expect(status.value.items.find(row => row.name === 'bad.png')?.error).toContain('/var/lib/secret')
    expect(logoItemFailureLine(status.value.items.find(row => row.name === 'bad.png')?.error, 'zh')).not.toContain('/var/lib')
  })

  it('stores a workflow failure without its absolute path', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const root = await mkdtemp(join(tmpdir(), 'dsh-logo-reason-'))
    directories.push(root)
    const service = new LogoRemovalService({
      storeDir: root, concurrency: 1, secondsPerImage: 1, maxImages: 10, maxFileBytes: 1024 * 1024,
      inpaint: async () => { throw new Error('product-pipeline: ComfyUI workflow logo-inpaint is missing at /var/lib/secret/logo-inpaint.json') },
    })
    running.push(service)
    const created = await post(service, 'op=create')
    const id = String(created.value?.id)
    const logo = await texturedLogo()
    await post(service, `op=upload&batch=${id}&name=logo.png`, new Uint8Array(logo))
    await post(service, `op=prepare&batch=${id}`)
    await post(service, `op=submit&batch=${id}`)
    await waitUntil(service, id)
    const status = await (await service.fetch(new Request(`${PATH}?op=status&batch=${id}`))).json() as {
      value: { items: Array<{ error?: string }> }
    }
    expect(status.value.items[0]?.error).toBe('product-pipeline: ComfyUI workflow logo-inpaint is missing')
    expect(logged.mock.calls.some(call => call.some(part => part instanceof Error && part.message.includes('/var/lib/secret')))).toBe(true)
  })
})

function item(id: string, name: string, status: 'done' | 'failed', error?: string): Record<string, unknown> {
  return {
    id, name, index: 0, ignored: false, uncertain: false, manual: false,
    verdict: 'has-logo', box: null, width: 2, height: 2, format: 'png', status,
    ...(error === undefined ? {} : { error }),
  }
}

async function texturedLogo(): Promise<Buffer> {
  const width = 120
  const height = 100
  const rgba = new Uint8Array(width * height * 4)
  for (let index = 0; index < rgba.length; index += 4) {
    const gray = (index * 17) % 200
    rgba[index] = gray
    rgba[index + 1] = gray
    rgba[index + 2] = gray
    rgba[index + 3] = 255
  }
  for (let row = 8; row < 28; row += 1) {
    for (let col = 8; col < 32; col += 1) {
      const index = (row * width + col) * 4
      rgba[index] = 220
      rgba[index + 1] = 20
      rgba[index + 2] = 30
    }
  }
  return await sharp(Buffer.from(rgba), { raw: { width, height, channels: 4 } }).removeAlpha().png().toBuffer()
}

async function post(service: LogoRemovalService, query: string, body?: BodyInit): Promise<{ value?: { id?: string } }> {
  const response = await service.fetch(new Request(`${PATH}?${query}`, {
    method: 'POST',
    ...(body === undefined ? {} : { body }),
  }))
  return await response.json() as { value?: { id?: string } }
}

async function waitUntil(service: LogoRemovalService, id: string): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const response = await service.fetch(new Request(`${PATH}?op=status&batch=${id}`))
    const body = await response.json() as { value: { phase: string } }
    if (body.value.phase === 'done') return
    await new Promise((done) => { setTimeout(done, 20) })
  }
  throw new Error('logo batch did not finish')
}
