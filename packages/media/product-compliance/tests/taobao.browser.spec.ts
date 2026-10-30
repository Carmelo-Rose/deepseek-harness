import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import type { FileAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import { TaobaoCollector, type TaobaoCollectorOptions } from '../src/taobao.ts'
import type { TaobaoTransport, TaobaoTransportResponse } from '../src/taobao-policy.ts'
import type { ComplianceControlId, ComplianceReportId } from '../src/types.ts'

const executable = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  join(process.env.ProgramFiles ?? 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
].find(candidate => existsSync(candidate))

function response(body: string | Uint8Array, contentType = 'text/html', headers: Readonly<Record<string, string>> = {}): TaobaoTransportResponse {
  return { status: 200, headers: { 'content-type': contentType, ...headers }, body: typeof body === 'string' ? Buffer.from(body) : body }
}

function options(profileDir: string): TaobaoCollectorOptions {
  return { profileDir, channel: 'chrome', ...(executable === undefined ? {} : { executablePath: executable }), timeoutMs: 15_000, settleMs: 1000, maxFileBytes: 1024 * 1024, maxTotalBytes: 8 * 1024 * 1024, maxImagePixels: 1024 * 1024, maxAssets: 50, controlLeaseMs: 60_000 }
}

function evidenceStore(): { files: Uint8Array[]; saveFile: (data: Uint8Array, name: string) => Promise<FileAttachmentRef> } {
  const files: Uint8Array[] = []
  return { files, saveFile: async (data, name) => {
    files.push(data)
    return { attachmentId: createHash('sha256').update(data).digest('hex') as FileAttachmentRef['attachmentId'], name, bytes: data.byteLength }
  } }
}

describe.skipIf(executable === undefined)('Taobao browser with synthetic platform responses', { timeout: 30_000 }, () => {
  it('reads the current ICE payload and captures description loaded by a visible nested scroller', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-taobao-ice-context-'))
    const image = await sharp({ create: { width: 32, height: 24, channels: 3, background: 'red' } }).png().toBuffer()
    const title = '劳保手套建筑搬运高弹耐磨防割手套安全防护品质保障'
    const bootstrap = {
      loaderData: {
        home: { data: { res: {
          item: { itemId: '123456', title, images: ['https://img.alicdn.com/main.png'] },
          skuBase: { props: [{ name: '颜色', values: [{ name: '红色', image: 'https://img.alicdn.com/sku.png' }] }] },
        } } },
      },
    }
    const html = `<meta charset="utf-8"><div class="ItemTitle--n4_pxQxz"><div class="MainTitle--PiA4nmJz"><span class="mainTitle--R75fTcZL">${title}</span></div></div><div id="visible-desc-scroll" style="height:120px;overflow-y:auto"><div style="height:720px">详情滚动区</div></div><div id="hidden-desc-scroll" style="position:fixed;top:0;left:0;visibility:hidden;width:100px;height:120px;overflow-y:auto"><div style="height:720px">隐藏详情滚动区</div></div><script>let visibleLoaded=false;const visibleBox=document.querySelector('#visible-desc-scroll');visibleBox.addEventListener('scroll',()=>{if(!visibleLoaded&&visibleBox.scrollTop+visibleBox.clientHeight>=visibleBox.scrollHeight){visibleLoaded=true;void fetch('https://desc.alicdn.com/product.desc.html?windowY='+window.scrollY).catch(()=>{})}});const hiddenBox=document.querySelector('#hidden-desc-scroll');hiddenBox.addEventListener('scroll',()=>{void fetch('https://desc.alicdn.com/hidden.desc.html').catch(()=>{})});window.__ICE_APP_CONTEXT__ = ${JSON.stringify(bootstrap)}</script>`
    const calls: URL[] = []
    const transport: TaobaoTransport = async (request) => {
      const url = new URL(request.url)
      calls.push(url)
      if (url.pathname === '/item.htm') return response(html, 'text/html;charset=utf-8')
      if (url.hostname === 'desc.alicdn.com' && url.pathname === '/product.desc.html') return response('<p>真实商品详情</p><img src="https://img.alicdn.com/detail.png">', 'text/html;charset=utf-8')
      if (url.hostname === 'desc.alicdn.com' && url.pathname === '/hidden.desc.html') return response('<p>HIDDEN-SCROLLER-SENTINEL</p>', 'text/html;charset=utf-8')
      if (url.hostname === 'img.alicdn.com') return response(image, 'image/png')
      return { status: 404, headers: { 'content-type': 'text/plain' }, body: new Uint8Array() }
    }
    const collector = new TaobaoCollector(options(join(root, 'profile')), transport)
    try {
      const result = await collector.collect('report-ice-context' as ComplianceReportId, 'https://item.taobao.com/item.htm?id=123456', evidenceStore(), new AbortController().signal)
      expect(result.name).toBe(title)
      expect(calls.some(url => url.pathname === '/product.desc.html' && url.searchParams.get('windowY') === '0')).toBe(true)
      expect(calls.some(url => url.pathname === '/hidden.desc.html')).toBe(false)
      expect(result.coverage.map(part => part.status)).toEqual(['complete', 'complete', 'complete', 'complete'])
      expect(result.assets.filter(asset => asset.kind === 'image').map(asset => asset.part)).toEqual(expect.arrayContaining(['main', 'sku', 'detail']))
      expect(result.assets.filter(asset => asset.kind === 'image')).toHaveLength(3)
      expect(result.assets.flatMap(asset => asset.kind === 'text' ? asset.texts?.map(entry => entry.text) ?? [] : [])).toEqual(expect.arrayContaining([title, '颜色: 红色', '真实商品详情']))
      expect(JSON.stringify(result)).not.toContain('HIDDEN-SCROLLER-SENTINEL')
    } finally {
      await collector.close()
      await rm(root, { recursive: true, force: true })
    }
  })

  it('accepts human login in the same browser, preserves cookies, and captures all product sections', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-taobao-login-'))
    const image = await sharp({ create: { width: 32, height: 24, channels: 3, background: 'red' } }).png().toBuffer()
    const passwordSentinel = 'private-login-sentinel-只用于测试'
    const loggedIn = Promise.withResolvers<undefined>()
    const evidence = evidenceStore()
    const calls: string[] = []
    let receivedPassword = ''
    let authenticatedRequests = 0
    const transport: TaobaoTransport = async (request) => {
      calls.push(request.url)
      const url = new URL(request.url)
      if (url.pathname === '/login-commit') {
        receivedPassword = Buffer.from(request.body ?? []).toString('utf8')
        return response('{}', 'application/json', { 'set-cookie': 'inspection_session=valid; Path=/; Secure; HttpOnly; Max-Age=3600\ninspection_second=valid; Path=/; Secure; Max-Age=3600' })
      }
      if (url.pathname === '/item.htm') {
        const cookie = request.headers.cookie ?? ''
        if (!cookie.includes('inspection_session=valid') || !cookie.includes('inspection_second=valid')) {
          return response('<div id="nocaptcha" style="width:400px;height:160px"><input id="password" style="position:absolute;left:20px;top:20px;width:240px;height:28px"><button style="position:absolute;left:20px;top:80px;width:160px;height:32px" onclick="fetch(\'/login-commit\',{method:\'POST\',body:document.querySelector(\'#password\').value}).then(()=>location.assign(\'/item.htm?id=123456\'))">登录</button></div>')
        }
        authenticatedRequests += 1
        loggedIn.resolve(undefined)
        return response('<h1>名创优品 棉帽</h1><div class="mainPic"><img src="https://img.alicdn.com/main.png"></div><iframe src="https://desc.alicdn.com/product.desc.html"></iframe><script>fetch("https://h5api.m.taobao.com/h5/mtop.taobao.detail.get/1.0/")</script>')
      }
      if (url.pathname.includes('mtop.taobao.detail.get')) return response(JSON.stringify({ data: {
        item: { itemId: '123456', title: '名创优品 棉帽', images: ['https://img.alicdn.com/main.png'] },
        skuBase: { props: [{ name: '颜色', values: [{ name: '红色', image: 'https://img.alicdn.com/sku.png' }] }] },
      } }), 'application/json')
      if (url.hostname === 'desc.alicdn.com') return response('<p>详情文案</p><img src="https://img.alicdn.com/detail.png">')
      if (url.hostname === 'img.alicdn.com') return response(image, 'image/png')
      return { status: 404, headers: { 'content-type': 'text/plain' }, body: new Uint8Array() }
    }
    const reportId = 'report-login' as ComplianceReportId
    let collector = new TaobaoCollector(options(join(root, 'profile')), transport)
    try {
      const initial = await collector.collect(reportId, 'https://item.taobao.com/item.htm?id=123456', evidence, new AbortController().signal)
      expect(initial.requiresLogin).toBe(true)
      expect(initial.assets).toEqual([])
      expect(initial.coverage.every(part => part.status === 'missing')).toBe(true)
      const { controlId } = await collector.takeControl(reportId)
      const frame = await collector.frame(reportId, controlId)
      expect(frame.hostname).toBe('item.taobao.com')
      expect(frame.data.byteLength).toBeGreaterThan(0)
      await expect(collector.takeControl(reportId)).rejects.toMatchObject({ code: 'browser-busy' })
      await expect(collector.frame(reportId, 'wrong-lease' as ComplianceControlId)).rejects.toMatchObject({ code: 'control-expired' })
      expect(() => collector.collect('other-report' as ComplianceReportId, 'https://item.taobao.com/item.htm?id=123456', evidence, new AbortController().signal)).toThrow('Another product inspection')
      const invalidInput = await collector.input(reportId, controlId, { kind: 'key', key: passwordSentinel }).catch((error: unknown) => error)
      expect(invalidInput).toMatchObject({ code: 'invalid-input' })
      expect(invalidInput instanceof Error && invalidInput.message).not.toContain(passwordSentinel)
      expect(invalidInput instanceof Error && invalidInput.cause).toBeUndefined()
      await collector.input(reportId, controlId, { kind: 'move', x: 60, y: 30 })
      await collector.input(reportId, controlId, { kind: 'wheel', deltaX: 0, deltaY: 0 })
      await collector.input(reportId, controlId, { kind: 'down', x: 60, y: 30 })
      await collector.input(reportId, controlId, { kind: 'up', x: 60, y: 30 })
      await collector.input(reportId, controlId, { kind: 'key', key: 'ControlOrMeta+A' })
      await collector.input(reportId, controlId, { kind: 'text', text: passwordSentinel })
      await collector.input(reportId, controlId, { kind: 'down', x: 60, y: 95 })
      await collector.input(reportId, controlId, { kind: 'up', x: 60, y: 95 })
      await loggedIn.promise
      await collector.releaseControl(reportId, controlId)
      const complete = await collector.collect(reportId, 'https://item.taobao.com/item.htm?id=123456', evidence, new AbortController().signal)
      expect(receivedPassword).toBe(passwordSentinel)
      expect(complete.requiresLogin).toBe(false)
      expect(complete.name).toBe('名创优品 棉帽')
      expect(complete.assets.filter(asset => asset.kind === 'image').map(asset => asset.part)).toEqual(['main', 'sku', 'detail'])
      expect(complete.coverage.map(part => part.status)).toEqual(['complete', 'complete', 'complete', 'complete'])
      expect(JSON.stringify(complete)).not.toContain(passwordSentinel)
      expect(evidence.files).toHaveLength(3)
      expect(calls.every(url => new URL(url).protocol === 'https:')).toBe(true)
      await collector.close()
      collector = new TaobaoCollector(options(join(root, 'profile')), transport)
      const restored = await collector.collect(reportId, 'https://item.taobao.com/item.htm?id=123456', evidence, new AbortController().signal)
      expect(restored.requiresLogin).toBe(false)
      expect(authenticatedRequests).toBeGreaterThanOrEqual(3)
      await collector.release(reportId)
      const signingOut = collector.logout()
      expect(() => collector.collect(reportId, 'https://item.taobao.com/item.htm?id=123456', evidence, new AbortController().signal)).toThrow('Another product inspection')
      await signingOut
      expect(existsSync(join(root, 'profile'))).toBe(false)
    } finally {
      await collector.close()
      await rm(root, { recursive: true, force: true })
    }
  })

  it('blocks private destinations before transport and marks missing or oversized images incomplete', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-taobao-policy-'))
    const calls: string[] = []
    const transport: TaobaoTransport = async (request) => {
      calls.push(request.url)
      if (new URL(request.url).pathname === '/item.htm') return response('<h1>样品</h1><script>fetch("https://127.0.0.1/private");fetch("https://h5api.m.taobao.com/h5/mtop.taobao.detail.get/1.0/")</script>')
      if (request.url.includes('mtop.taobao.detail.get')) return response(JSON.stringify({ data: { item: { itemId: '123456', title: '样品', images: ['https://192.168.1.198/private.png', 'https://img.alicdn.com/large.png'] } } }), 'application/json')
      return response(new Uint8Array(1024 * 1024 + 1), 'image/png')
    }
    const collector = new TaobaoCollector(options(join(root, 'profile')), transport)
    try {
      const result = await collector.collect('report-partial' as ComplianceReportId, 'https://item.taobao.com/item.htm?id=123456', evidenceStore(), new AbortController().signal)
      expect(calls.some(url => /127\.0\.0\.1|192\.168/.test(url))).toBe(false)
      expect(result.assets.filter(asset => asset.kind === 'unsupported')).toHaveLength(2)
      expect(result.coverage.find(part => part.part === 'main')?.status).toBe('missing')
      expect(result.coverage.find(part => part.part === 'detail')?.status).toBe('missing')
    } finally {
      await collector.close()
      await rm(root, { recursive: true, force: true })
    }
  })

  it('pauses for a visible description-frame login without retaining its QR image or form', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-taobao-frame-login-'))
    const image = await sharp({ create: { width: 16, height: 16, channels: 3, background: 'white' } }).png().toBuffer()
    const transport: TaobaoTransport = async (request) => {
      const url = new URL(request.url)
      if (url.pathname === '/item.htm') return response('<h1>商品标题</h1><iframe src="https://desc.alicdn.com/product.desc.html" width="600" height="400"></iframe>')
      if (url.hostname === 'desc.alicdn.com') return { status: 302, headers: { location: 'https://login.taobao.com/member/login.jhtml' }, body: new Uint8Array() }
      if (url.hostname === 'login.taobao.com') return response('<title>登录淘宝</title><form><input type="password" value="PRIVATE-FORM-SENTINEL"><img src="https://img.alicdn.com/private-qr.png"></form>')
      return response(image, 'image/png')
    }
    const collector = new TaobaoCollector(options(join(root, 'profile')), transport)
    const evidence = evidenceStore()
    try {
      const result = await collector.collect('report-frame' as ComplianceReportId, 'https://item.taobao.com/item.htm?id=123456', evidence, new AbortController().signal)
      expect(result.requiresLogin).toBe(true)
      expect(result.assets).toEqual([])
      expect(evidence.files).toEqual([])
      expect(JSON.stringify(result)).not.toContain('PRIVATE-FORM-SENTINEL')
      expect(JSON.stringify(result)).not.toContain('private-qr')
    } finally {
      await collector.close()
      await rm(root, { recursive: true, force: true })
    }
  })

  it('cancels an active browser request and awaits its page shutdown', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-taobao-cancel-'))
    const started = Promise.withResolvers<undefined>()
    const stopped = Promise.withResolvers<undefined>()
    const transport: TaobaoTransport = async (request) => {
      if (new URL(request.url).pathname === '/slow') {
        started.resolve(undefined)
        return await new Promise<TaobaoTransportResponse>((_resolve, reject) => {
          const abort = (): void => { stopped.resolve(undefined); reject(new Error('Fixture request aborted.')) }
          if (request.signal.aborted) abort()
          else request.signal.addEventListener('abort', abort, { once: true })
        })
      }
      return response('<h1>样品</h1><script>fetch("/slow")</script>')
    }
    const collector = new TaobaoCollector(options(join(root, 'profile')), transport)
    try {
      const controller = new AbortController()
      const collecting = collector.collect('report-abort' as ComplianceReportId, 'https://item.taobao.com/item.htm?id=123456', evidenceStore(), controller.signal)
      await started.promise
      controller.abort()
      await expect(collecting).rejects.toMatchObject({ name: 'AbortError' })
      await stopped.promise
    } finally {
      await collector.close()
      await rm(root, { recursive: true, force: true })
    }
  })

  it('refuses a nonempty unowned profile and keeps sensitive input out of errors', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-taobao-profile-'))
    const collector = new TaobaoCollector(options(root), async () => response(''))
    try {
      const { writeFile } = await import('node:fs/promises')
      await writeFile(join(root, 'user-data'), 'unrelated')
      await expect(collector.collect('report-profile' as ComplianceReportId, 'https://item.taobao.com/item.htm?id=123456', evidenceStore(), new AbortController().signal)).rejects.toMatchObject({ code: 'browser-unavailable' })
      const error = await collector.input('other-report' as ComplianceReportId, 'other-control' as ComplianceControlId, { kind: 'text', text: 'password-sentinel' }).catch((value: unknown) => value)
      expect(error).toBeInstanceOf(Error)
      expect(error instanceof Error && error.message).not.toContain('password-sentinel')
      expect(error instanceof Error && error.cause).toBeUndefined()
      expect(existsSync(join(root, 'user-data'))).toBe(true)
    } finally {
      await collector.close()
      await rm(root, { recursive: true, force: true })
    }
  })
})
