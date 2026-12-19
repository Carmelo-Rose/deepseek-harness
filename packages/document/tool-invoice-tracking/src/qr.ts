/** Decode a local invoice QR code and retrieve its PDF in an isolated Chrome context. */
import { Readable } from 'node:stream'
import jsQR from 'jsqr'
import sharp from 'sharp'
import { chromium, type CDPSession, type Page, type Route } from 'playwright'
import { isInvoiceEntry, isPdf, isTaxBlob, isTaxOrigin } from './qr-policy.ts'

const MAX_IMAGE_BYTES = 20 * 1024 * 1024
const MAX_IMAGE_PIXELS = 40_000_000
const MAX_PDF_BYTES = 20 * 1024 * 1024
const MAX_RESOURCE_BYTES = 20 * 1024 * 1024
const MAX_REQUESTS = 120
const MAX_REDIRECTS = 4
const MAX_POST_BYTES = 64 * 1024
const MAX_TOTAL_BYTES = 80 * 1024 * 1024
const OPERATION_TIMEOUT_MS = 60_000
const PAGE_TIMEOUT_MS = 15_000

class InvoiceQrError extends /* plain-error: package-local error class; no coded public contract. */ Error {}

function supportedImage(bytes: Uint8Array): boolean {
  const header = Buffer.from(bytes.subarray(0, 12))
  return (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff)
    || header.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    || (header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP')
}

async function decodeEntry(image: Uint8Array, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted()
  if (image.length > MAX_IMAGE_BYTES || !supportedImage(image)) {
    throw new InvoiceQrError('请提供不超过 20 MB 的 PNG、JPEG 或 WebP 发票图片。')
  }
  try {
    const input = sharp(image, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: 'error' })
    const metadata = await input.metadata()
    if ((metadata.pages ?? 1) !== 1) throw new InvoiceQrError('请提供单张发票图片。')
    const { data, info } = await input.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    signal.throwIfAborted()
    const pixels = new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength)
    const result = jsQR(pixels, info.width, info.height)
    if (!result || !isInvoiceEntry(result.data)) {
      throw new InvoiceQrError('未识别到受支持的浙江税务取票二维码。')
    }
    return result.data
  } catch (error) {
    if (error instanceof InvoiceQrError) throw error
    signal.throwIfAborted()
    throw new InvoiceQrError('无法读取发票图片，请检查图片格式和尺寸。')
  }
}

async function abortRoute(route: Route): Promise<void> {
  await route.abort('blockedbyclient').catch(() => {})
}

type Header = { name: string; value: string }
type PausedRequest = {
  requestId: string
  redirectedRequestId?: string
  request: { url: string; method: string; hasPostData?: boolean; postData?: string }
  responseStatusCode?: number
  responseErrorReason?: string
  responseHeaders?: Header[]
}

function headerValue(headers: Header[], name: string): string | undefined {
  return headers.find(header => header.name.toLowerCase() === name)?.value
}

async function failRequest(session: CDPSession, requestId: string): Promise<void> {
  await session.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {})
}

/** Read the browser's response stream without allowing an unbounded download. */
async function readResponse(
  session: CDPSession, requestId: string, limit: number, signal: AbortSignal, reserve: (size: number) => boolean,
): Promise<Buffer> {
  const { stream } = await session.send('Fetch.takeResponseBodyAsStream', { requestId })
  const chunks: Buffer[] = []
  let length = 0
  try {
    for (;;) {
      signal.throwIfAborted()
      const part = await session.send('IO.read', { handle: stream, size: 64 * 1024 })
      const bytes = Buffer.from(part.data, part.base64Encoded ? 'base64' : 'utf8')
      length += bytes.length
      if (length > limit || !reserve(bytes.length)) throw new InvoiceQrError('税务服务返回的文件超过大小限制。')
      chunks.push(bytes)
      if (part.eof) return Buffer.concat(chunks, length)
    }
  } finally {
    await session.send('IO.close', { handle: stream }).catch(() => {})
  }
}

/** Intercept each Chrome request and each redirect before Chrome follows it. */
async function guardNetwork(page: Page, signal: AbortSignal): Promise<() => Promise<void>> {
  const session = await page.context().newCDPSession(page)
  const redirects = new Map<string, number>()
  const pending = new Set<Promise<void>>()
  let requests = 0
  let totalBytes = 0

  async function handle(event: PausedRequest): Promise<void> {
    const { requestId, request, responseStatusCode: status } = event
    if (signal.aborted || event.responseErrorReason || !isTaxOrigin(request.url)) {
      await failRequest(session, requestId)
      return
    }
    if (status === undefined) {
      const count = event.redirectedRequestId ? (redirects.get(event.redirectedRequestId) ?? MAX_REDIRECTS) + 1 : 0
      requests += 1
      redirects.set(requestId, count)
      const postTooLarge = (request.hasPostData && request.postData === undefined)
        || (request.postData !== undefined && Buffer.byteLength(request.postData) >= MAX_POST_BYTES)
      if (requests > MAX_REQUESTS || count > MAX_REDIRECTS || postTooLarge || !['GET', 'POST'].includes(request.method)) {
        await failRequest(session, requestId)
      } else {
        await session.send('Fetch.continueRequest', { requestId })
      }
      return
    }
    const headers = event.responseHeaders ?? []
    if (status >= 300 && status < 400) {
      const location = headerValue(headers, 'location')
      if (!location || !isTaxOrigin(new URL(location, request.url).href)) {
        await failRequest(session, requestId)
      } else {
        await session.send('Fetch.continueResponse', { requestId })
      }
      return
    }
    if (status === 204) {
      await session.send('Fetch.continueResponse', { requestId })
      return
    }
    const mime = (headerValue(headers, 'content-type') ?? '').split(';', 1)[0]?.trim().toLowerCase()
    const attachment = (headerValue(headers, 'content-disposition') ?? '').toLowerCase().includes('attachment')
    const pdf = mime === 'application/pdf' || mime === 'application/octet-stream' || attachment
    const limit = Math.min(pdf ? MAX_PDF_BYTES : MAX_RESOURCE_BYTES, MAX_TOTAL_BYTES - totalBytes)
    const length = headerValue(headers, 'content-length')
    if (status < 200 || status >= 300 || status === 206 || limit <= 0 || (length !== undefined && Number(length) > limit)) {
      await failRequest(session, requestId)
      return
    }
    const body = await readResponse(session, requestId, limit, signal, (size) => {
      if (totalBytes + size > MAX_TOTAL_BYTES) return false
      totalBytes += size
      return true
    })
    signal.throwIfAborted()
    if (totalBytes > MAX_TOTAL_BYTES || (pdf && !isPdf(body))) {
      await failRequest(session, requestId)
      return
    }
    const responseHeaders = headers.filter(header =>
      !['content-length', 'content-encoding', 'transfer-encoding'].includes(header.name.toLowerCase()))
    if (mime === 'text/html') {
      responseHeaders.push({ name: 'content-security-policy', value: "worker-src 'none'; frame-src 'none'; object-src 'none'; connect-src 'self' blob:" })
    }
    responseHeaders.push({ name: 'content-length', value: String(body.length) })
    await session.send('Fetch.fulfillRequest', {
      requestId, responseCode: status, responseHeaders, body: body.toString('base64'),
    })
  }

  session.on('Fetch.requestPaused', (event: PausedRequest) => {
    const task = handle(event).catch(() => failRequest(session, event.requestId))
    pending.add(task)
    void task.then(() => pending.delete(task), () => pending.delete(task))
  })
  await session.send('Network.setCacheDisabled', { cacheDisabled: true })
  await session.send('Network.enable', { maxPostDataSize: MAX_POST_BYTES })
  await session.send('Fetch.enable', {
    patterns: [{ urlPattern: '*', requestStage: 'Request' }, { urlPattern: '*', requestStage: 'Response' }],
  })
  return async () => {
    await session.detach().catch(() => {})
    await Promise.allSettled(pending)
  }
}

async function fetchPdf(entry: string, signal: AbortSignal): Promise<Uint8Array> {
  if (process.env.PWDEBUG || /(?:^|[,\s])(?:\*|pw(?:[:*]|$))/i.test(process.env.DEBUG ?? '')) {
    throw new InvoiceQrError('请关闭浏览器调试日志后重试。')
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/key|secret|token|password|credential/i.test(key)))
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: false,
    args: ['--no-proxy-server'],
    env,
    timeout: PAGE_TIMEOUT_MS,
  })
  let closing: Promise<void> | undefined
  const close = () => closing ??= browser.close().catch(() => {})
  const onAbort = () => { void close() }
  let stopGuard: (() => Promise<void>) | undefined
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    signal.throwIfAborted()
    const context = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block' })
    const page = await context.newPage()
    await context.route('**/*', async (route) => {
      try {
        const request = route.request()
        if (signal.aborted || request.frame() !== page.mainFrame() || !isTaxOrigin(request.url())) {
          await abortRoute(route)
          return
        }
        await route.continue()
      } catch {
        await abortRoute(route)
      }
    })
    await context.routeWebSocket('**/*', (socket) => { void socket.close() })
    stopGuard = await guardNetwork(page, signal)
    await page.goto(entry, { waitUntil: 'domcontentloaded', timeout: PAGE_TIMEOUT_MS })
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: PAGE_TIMEOUT_MS }),
      page.getByText(/PDF\s*下载/i).click({ timeout: PAGE_TIMEOUT_MS }),
    ])
    if (!isTaxOrigin(download.url()) && !isTaxBlob(download.url())) {
      await download.cancel().catch(() => {})
      throw new InvoiceQrError('税务服务返回了不允许的下载地址。')
    }
    const stream = await download.createReadStream()
    if (!(stream instanceof Readable)) throw new InvoiceQrError('无法读取税务服务返回的文件。')
    const chunks: Buffer[] = []
    let length = 0
    for await (const chunk of stream as AsyncIterable<unknown>) {
      signal.throwIfAborted()
      if (typeof chunk !== 'string' && !(chunk instanceof Uint8Array)) throw new InvoiceQrError('税务服务返回了无效的数据流')
      const bytes = Buffer.from(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk)
      length += bytes.length
      if (length > MAX_PDF_BYTES) {
        await download.cancel().catch(() => {})
        throw new InvoiceQrError('发票 PDF 超过 20 MB。')
      }
      chunks.push(bytes)
    }
    const pdf = Buffer.concat(chunks, length)
    if (!isPdf(pdf)) throw new InvoiceQrError('税务服务返回的文件不是有效的 PDF。')
    return pdf
  } finally {
    signal.removeEventListener('abort', onAbort)
    await close()
    await stopGuard?.()
  }
}

/**
 * Download the PDF referenced by a Zhejiang tax invoice QR code.
 * The URL stays within this operation and is omitted from errors.
 * @param image - PNG, JPEG, or WebP bytes containing the QR code.
 * @param signal - Cancels the download and closes the isolated browser.
 * @returns The validated PDF bytes.
 */
export async function downloadInvoice(image: Uint8Array, signal: AbortSignal): Promise<Uint8Array> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(OPERATION_TIMEOUT_MS)])
  try {
    const entry = await decodeEntry(image, deadline)
    deadline.throwIfAborted()
    const pdf = await fetchPdf(entry, deadline)
    deadline.throwIfAborted()
    return pdf
  } catch (error) {
    signal.throwIfAborted()
    if (deadline.aborted) throw new InvoiceQrError('发票下载超时，请稍后重试。')
    if (error instanceof InvoiceQrError) throw error
    throw new InvoiceQrError('发票下载失败，请检查税务服务和本机 Chrome 后重试。')
  }
}
