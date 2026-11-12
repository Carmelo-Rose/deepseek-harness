import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { resolveCutoutClient } from '../src/cutout.ts'
import { prepareFolder } from '../src/prepare.ts'

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

async function writeFrame(file: string): Promise<void> {
  const product = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#202020' } }).png().toBuffer()
  await sharp({ create: { width: 80, height: 80, channels: 3, background: '#ffffff' } })
    .composite([{ input: product, left: 20, top: 20 }])
    .png()
    .toFile(file)
}

describe('prepareFolder frame failures', () => {
  let root: string | undefined
  const originalFetch = globalThis.fetch

  afterEach(async () => {
    globalThis.fetch = originalFetch
    vi.unstubAllGlobals()
    if (root !== undefined) await rm(root, { recursive: true, force: true })
    root = undefined
  })

  async function setup(badDownloads: (name: string, attempt: number) => boolean): Promise<Awaited<ReturnType<typeof prepareFolder>>> {
    root = await mkdtemp(join(tmpdir(), 'dsh-prepare-'))
    const originals = join(root, '原图')
    await mkdir(originals, { recursive: true })
    await writeFrame(join(originals, 'cap1.png'))
    await writeFrame(join(originals, 'cap2.png'))
    const matte = await sharp({ create: { width: 80, height: 80, channels: 3, background: '#000000' } })
      .composite([{
        input: await sharp({ create: { width: 40, height: 40, channels: 3, background: '#ffffff' } }).png().toBuffer(),
        left: 20,
        top: 20,
      }])
      .removeAlpha()
      .png()
      .toBuffer()
    const attempts = new Map<string, number>()
    const jobNames = new Map<string, string>()
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      if (url.includes('/files/raw')) return Response.json({ file_id: new URL(url).searchParams.get('name') })
      if (url.endsWith('/jobs') && init?.method === 'POST') {
        const body = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as { inputs: { image: string } }
        const id = `job-${jobNames.size}`
        jobNames.set(id, body.inputs.image)
        return Response.json({ id })
      }
      const polled = /\/jobs\/(job-\d+)$/u.exec(url)
      if (polled !== null) return Response.json({ status: 'succeeded', artifacts: [{ path: 'mask.png' }] })
      const downloaded = /\/jobs\/(job-\d+)\/artifacts\//u.exec(url)
      if (downloaded?.[1] !== undefined) {
        const name = jobNames.get(downloaded[1]) ?? ''
        const attempt = (attempts.get(name) ?? 0) + 1
        attempts.set(name, attempt)
        return new Response(badDownloads(name, attempt) ? 'not an image' : matte, { status: 200 })
      }
      return new Response('not found', { status: 404 })
    }))
    return await prepareFolder(
      originals, join(root, 'masters'), 'brand/sku-1',
      resolveCutoutClient({ gatewayUrl: 'http://gw.example', token: 't', timeoutMs: 5_000, pollIntervalMs: 0 }),
      new AbortController().signal, 2,
    )
  }

  it('retries a frame whose cutout came back unreadable once', async () => {
    const result = await setup((name, attempt) => name === 'cap2.png' && attempt === 1)
    expect(result.prepared.map(item => item.source.name).sort()).toEqual(['cap1.png', 'cap2.png'])
    expect(result.warnings).toEqual([])
  })

  it('skips a frame that keeps failing instead of failing the whole folder', async () => {
    const result = await setup(name => name === 'cap2.png')
    expect(result.prepared.map(item => item.source.name)).toEqual(['cap1.png'])
    expect(result.warnings).toHaveLength(1)
    expect(result.warnings[0]).toContain('cap2.png')
    expect(result.warnings[0]).toContain('unreadable image')
  })

  it('still fails when no frame can be prepared', async () => {
    await expect(setup(() => true)).rejects.toThrow('unreadable image')
  })
})
