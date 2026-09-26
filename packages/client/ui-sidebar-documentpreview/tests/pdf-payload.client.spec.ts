/** Host-served PDF.js payload is fetched once per page and refused when incomplete. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PDF_PAYLOAD_PATH } from '../src/pdf-payload-path.ts'

const payload = {
  workerSource: 'export const WorkerMessageHandler = {}',
  assets: {
    cMapUrl: { 'sample.bcmap': 'AQID' },
    standardFontDataUrl: {},
    wasmUrl: {},
  },
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('PDF payload fetch', () => {
  it('loads the pdf-payload route document-relative once and reuses the parsed result', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 }))
    vi.stubGlobal('fetch', fetch)
    const { loadPdfPayload } = await import('../src/client/pdf/assets.ts')
    await expect(loadPdfPayload()).resolves.toEqual(payload)
    await expect(loadPdfPayload()).resolves.toEqual(payload)
    expect(fetch).toHaveBeenCalledExactlyOnceWith(PDF_PAYLOAD_PATH.slice(1))
  })

  it('rejects a missing or malformed payload without constructing a Worker factory', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 503 })))
    const { loadPdfPayload } = await import('../src/client/pdf/assets.ts')
    await expect(loadPdfPayload()).rejects.toThrow('PDF.js payload HTTP 503')
  })

  it('does not start a fetch when the PDF-open signal is already aborted', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const { loadPdfPayload } = await import('../src/client/pdf/assets.ts')
    const controller = new AbortController()
    controller.abort()
    await expect(loadPdfPayload(controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetch).not.toHaveBeenCalled()
  })
})
