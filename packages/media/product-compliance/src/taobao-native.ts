/** Chrome-native HTTPS requests with bounded response streams and an enforced CONNECT-proxy handshake. */
import { randomUUID } from 'node:crypto'
import type { Page } from 'playwright-core'
import { taobaoNetworkUrl, TaobaoCollectorError, type TaobaoTransportResponse } from './taobao-policy.ts'
import { taobaoTunnelControl, taobaoTunnelIdentity } from './taobao-tunnel.ts'

/** Page-owned budgets and evidence publication; callbacks must reject retired capture generations. */
export interface TaobaoNativeOptions {
  readonly timeoutMs: number
  readonly maxFileBytes: number
  readonly maxRequests: number
  readonly imageOnly: boolean
  /** Destination check. Omitted pages admit only Taobao and Tmall hosts. */
  readonly admit?: (input: string) => URL
  readonly generation: () => number
  readonly consume: (bytes: number, generation: number) => void
  readonly response: (url: URL, result: TaobaoTransportResponse, generation: number) => void
  readonly failure: (error: unknown, generation: number) => void
  readonly track: (pending: Promise<void>) => void
}

/**
 * Guard the page before navigation and prove Chrome uses the configured loopback tunnel.
 * Chrome owns TLS, HTTP negotiation, cookies and redirects; Node only reads bounded response streams.
 * @param page - newly created page in the authenticated browser context.
 * @param endpoint - validated loopback tunnel URL used by Chrome's proxy configuration.
 * @param options - page lifetime and decoded-response budgets.
 */
export async function installTaobaoNative(page: Page, endpoint: string, options: TaobaoNativeOptions): Promise<void> {
  const identity = await taobaoTunnelIdentity(endpoint, options.timeoutMs)
  const probe = `http://dsh-taobao-tunnel.invalid/${identity}`
  const nonce = randomUUID()
  const secureProbe = `https://${nonce}.dsh-taobao-tunnel.invalid/`
  const probeFavicons = new Set([new URL('/favicon.ico', probe).toString(), new URL('/favicon.ico', secureProbe).toString()])
  const session = await page.context().newCDPSession(page)
  const generations = new Map<string, number>()
  let verified = false
  session.on('Fetch.requestPaused', (event) => {
    const responseStage = event.responseStatusCode !== undefined || event.responseErrorReason !== undefined
    const generation = generations.get(event.requestId) ?? options.generation()
    const pending = (async () => {
      const { requestId, request } = event
      let stream: string | undefined
      const timer = setTimeout(() => { void page.close().catch(() => undefined) }, options.timeoutMs)
      try {
        if (probeFavicons.has(request.url)) {
          if (responseStage) await session.send('Fetch.fulfillRequest', { requestId, responseCode: 204 })
          else await session.send('Fetch.continueRequest', { requestId, interceptResponse: true })
          return
        }
        if (!verified) {
          if (request.url !== probe && request.url !== secureProbe) throw new TaobaoCollectorError('blocked-network')
          await session.send('Fetch.continueRequest', { requestId })
          return
        }
        const admit = options.admit ?? taobaoNetworkUrl
        const url = admit(request.url)
        if (event.responseErrorReason !== undefined) throw new TaobaoCollectorError('browser-operation')
        if (event.responseStatusCode === undefined) {
          if (generations.size >= options.maxRequests) throw new TaobaoCollectorError('download-limit')
          const entries = request.postDataEntries
          if (entries?.some(entry => entry.bytes === undefined)) throw new TaobaoCollectorError('download-limit')
          const bytes = entries === undefined ? Buffer.byteLength(request.postData ?? '')
            : entries.reduce((total, entry) => total + Buffer.from(entry.bytes ?? '', 'base64').byteLength, 0)
          if (request.hasPostData && request.postData === undefined && entries === undefined) throw new TaobaoCollectorError('download-limit')
          if (bytes > options.maxFileBytes) throw new TaobaoCollectorError('download-limit')
          generations.set(requestId, generation)
          await session.send('Fetch.continueRequest', { requestId, interceptResponse: true })
          return
        }
        const headers = event.responseHeaders ?? []
        const location = headers.find(header => header.name.toLowerCase() === 'location')?.value
        if (event.responseStatusCode >= 300 && event.responseStatusCode < 400) {
          if (location !== undefined) admit(new URL(location, url).toString())
          await session.send('Fetch.continueRequest', { requestId })
          return
        }
        if (request.method === 'HEAD' || [204, 205, 304].includes(event.responseStatusCode)) {
          await session.send('Fetch.continueRequest', { requestId })
          return
        }
        if (options.imageOnly && !/^image\/(?:png|jpe?g|webp)(?:;|$)/iu.test(headers.find(header => header.name.toLowerCase() === 'content-type')?.value ?? '')) {
          throw new TaobaoCollectorError('browser-operation')
        }
        const declared = headers.find(header => header.name.toLowerCase() === 'content-length')?.value
        if (declared !== undefined && Number(declared) > options.maxFileBytes) throw new TaobaoCollectorError('download-limit')
        stream = (await session.send('Fetch.takeResponseBodyAsStream', { requestId })).stream
        const chunks: Buffer[] = []
        let bytes = 0
        while (true) {
          const chunk = await session.send('IO.read', { handle: stream, size: Math.min(64 * 1024, options.maxFileBytes - bytes + 1) })
          const data = Buffer.from(chunk.data, chunk.base64Encoded === true ? 'base64' : 'utf8')
          bytes += data.byteLength
          if (bytes > options.maxFileBytes) throw new TaobaoCollectorError('download-limit')
          options.consume(data.byteLength, generation)
          chunks.push(data)
          if (chunk.eof) break
        }
        const body = Buffer.concat(chunks, bytes)
        if (generation !== options.generation()) throw new TaobaoCollectorError('browser-operation')
        const responseHeaders = headers.filter(header => !['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'keep-alive'].includes(header.name.toLowerCase()))
        options.response(url, {
          status: event.responseStatusCode,
          headers: Object.fromEntries(responseHeaders.map(header => [header.name.toLowerCase(), header.value])), body,
        }, generation)
        await session.send('Fetch.fulfillRequest', { requestId, responseCode: event.responseStatusCode, responseHeaders, body: body.toString('base64') })
      } catch (error) {
        generations.delete(requestId)
        options.failure(error, generation)
        await session.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => undefined)
      } finally {
        if (responseStage) generations.delete(requestId)
        clearTimeout(timer)
        if (stream !== undefined) await session.send('IO.close', { handle: stream }).catch(() => undefined)
      }
    })()
    options.track(pending)
  })
  await session.send('Network.enable', { maxPostDataSize: options.maxFileBytes })
  if (options.imageOnly) await session.send('Emulation.setScriptExecutionDisabled', { value: true })
  await session.send('Network.setBypassServiceWorker', { bypass: true })
  await session.send('Network.setBlockedURLs', { urls: ['ws://*', 'wss://*'] })
  await session.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }, { urlPattern: '*', requestStage: 'Response' }] })
  try {
    const response = await page.goto(probe, { waitUntil: 'domcontentloaded', timeout: options.timeoutMs })
    if (response === null || response.status() !== 200 || await response.text() !== `${identity}:native`) throw new TaobaoCollectorError('browser-proxy')
    if (await taobaoTunnelControl(endpoint, `/probe/${nonce}`, options.timeoutMs) !== 'registered') throw new TaobaoCollectorError('browser-proxy')
    await page.evaluate(async (url) => {
      try { await fetch(url, { mode: 'no-cors' }) }
      catch (error) {
        // The listener closes this synthetic CONNECT without TLS; its control record establishes use of the proxy.
        void error
      }
    }, secureProbe)
    if (await taobaoTunnelControl(endpoint, `/probe/${nonce}/result`, options.timeoutMs) !== 'seen') throw new TaobaoCollectorError('browser-proxy')
    verified = true
  } catch (error) {
    await page.close().catch(() => undefined)
    throw error instanceof TaobaoCollectorError ? error : new TaobaoCollectorError('browser-proxy')
  }
}
