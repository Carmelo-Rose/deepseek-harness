/** PDF binary resources are exact-name, local data with independent transferable buffers. */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { createPdfBinaryDataFactory, type PdfAssetMap } from '../src/client/pdf/assets.ts'
import { PDF_PAYLOAD_PATH } from '../src/pdf-payload-path.ts'

const assets: PdfAssetMap = {
  cMapUrl: { 'sample.bcmap': 'AQID' },
  standardFontDataUrl: { 'font.pfb': 'BAU=' },
  wasmUrl: { 'decoder.wasm': 'BgcI' },
}

/** A body the payload parser accepts, with one file per kind. */
const payload = { workerSource: 'export const WorkerMessageHandler = {}', assets }

/**
 * Answer the global `fetch` with one payload response.
 * @param body - parsed JSON body the response resolves.
 * @param response - status overrides for the failure case.
 * @returns the installed fetch mock.
 */
function respondWith(body: unknown, response: { ok?: boolean; status?: number } = {}): Mock {
  const fetch = vi.fn(async () => ({
    ok: response.ok ?? true,
    status: response.status ?? 200,
    json: async () => body,
  }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

beforeEach(() => { vi.resetModules() })
afterEach(() => { vi.unstubAllGlobals() })

describe('PDF binary assets', () => {
  it('decodes every kind from the payload it was handed', async () => {
    const Factory = createPdfBinaryDataFactory(assets)
    const factory = new Factory()
    expect(Array.from(await factory.fetch({ kind: 'cMapUrl', filename: 'sample.bcmap' }))).toEqual([1, 2, 3])
    expect(Array.from(await factory.fetch({ kind: 'standardFontDataUrl', filename: 'font.pfb' }))).toEqual([4, 5])
    expect(Array.from(await factory.fetch({ kind: 'wasmUrl', filename: 'decoder.wasm' }))).toEqual([6, 7, 8])
  })

  it('never shares a buffer that PDF.js may transfer away', async () => {
    const Factory = createPdfBinaryDataFactory(assets)
    const factory = new Factory()
    const first = await factory.fetch({ kind: 'cMapUrl', filename: 'sample.bcmap' })
    structuredClone(first, { transfer: [first.buffer] })
    expect(first.byteLength).toBe(0)
    expect(Array.from(await factory.fetch({ kind: 'cMapUrl', filename: 'sample.bcmap' }))).toEqual([1, 2, 3])
  })

  it.each(['../font.pfb', 'missing.bcmap', 'toString'])('rejects unbundled filename %s without fetching', async (filename) => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const Factory = createPdfBinaryDataFactory(assets)
    await expect(new Factory().fetch({ kind: 'cMapUrl', filename })).rejects.toThrow('not bundled')
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('PDF payload loading', () => {
  /** The re-evaluated module, so each test starts with an empty payload cache. */
  async function freshAssets(): Promise<typeof import('../src/client/pdf/assets.ts')> {
    return await import('../src/client/pdf/assets.ts')
  }

  it('fetches the route once, then answers later opens from the parsed payload', async () => {
    const fetch = respondWith(payload)
    const { loadPdfPayload } = await freshAssets()
    const first = await loadPdfPayload()
    expect(await loadPdfPayload()).toBe(first)
    expect(fetch).toHaveBeenCalledExactlyOnceWith(PDF_PAYLOAD_PATH.slice(1))
    expect(first.workerSource).toBe(payload.workerSource)
    expect(first.assets).toEqual(assets)
  })

  it('shares one request between concurrent opens', async () => {
    const body = Promise.withResolvers<unknown>()
    const fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => body.promise }))
    vi.stubGlobal('fetch', fetch)
    const { loadPdfPayload } = await freshAssets()
    const both = Promise.all([loadPdfPayload(), loadPdfPayload()])
    body.resolve(payload)
    const [first, second] = await both
    expect(fetch).toHaveBeenCalledOnce()
    expect(second).toBe(first)
  })

  it('reports a failed response instead of parsing it', async () => {
    respondWith(payload, { ok: false, status: 503 })
    const { loadPdfPayload } = await freshAssets()
    await expect(loadPdfPayload()).rejects.toThrow('PDF.js payload HTTP 503')
  })

  it.each([
    ['a null body', null, 'not an object'],
    ['a text body', 'payload', 'not an object'],
    ['a missing worker source', { assets }, 'missing workerSource'],
    ['an empty worker source', { workerSource: '', assets }, 'missing workerSource'],
    ['missing assets', { workerSource: 'worker' }, 'missing assets'],
    ['an incomplete asset map', { workerSource: 'worker', assets: { cMapUrl: {} } }, 'missing assets'],
    ['a null asset map entry', { workerSource: 'worker', assets: { cMapUrl: null } }, 'missing assets'],
    [
      'a non-string asset',
      { workerSource: 'worker', assets: { cMapUrl: { 'sample.bcmap': 1 } } },
      'missing assets',
    ],
  ])('rejects %s', async (_case, body, message) => {
    respondWith(body)
    const { loadPdfPayload } = await freshAssets()
    await expect(loadPdfPayload()).rejects.toThrow(message)
  })

  it('rejects an already-aborted open without requesting the payload', async () => {
    const fetch = respondWith(payload)
    const { loadPdfPayload } = await freshAssets()
    const controller = new AbortController()
    controller.abort()
    await expect(loadPdfPayload(controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('keeps the shared request alive for a later open when one open aborts', async () => {
    const body = Promise.withResolvers<unknown>()
    const fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => body.promise }))
    vi.stubGlobal('fetch', fetch)
    const { loadPdfPayload } = await freshAssets()
    const controller = new AbortController()
    const aborted = loadPdfPayload(controller.signal)
    controller.abort()
    body.resolve(payload)
    await expect(aborted).rejects.toMatchObject({ name: 'AbortError' })
    await expect(loadPdfPayload()).resolves.toEqual(payload)
    expect(fetch).toHaveBeenCalledOnce()
  })
})
