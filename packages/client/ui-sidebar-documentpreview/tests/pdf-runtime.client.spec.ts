// @vitest-environment jsdom
/** Browser Worker ownership, handshake, and PDF.js teardown under controlled completions. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PdfDocument, PdfSession } from '../src/client/pdf/document.ts'

const api = vi.hoisted(() => ({ getDocument: vi.fn(), createWorker: vi.fn(), destroyBridge: vi.fn() }))
const payloadApi = vi.hoisted(() => ({ load: vi.fn(), factory: vi.fn() }))
vi.mock('pdfjs-dist', () => ({ getDocument: api.getDocument, PDFWorker: { create: api.createWorker } }))
vi.mock('../src/client/pdf/assets.ts', () => ({
  loadPdfPayload: payloadApi.load,
  createPdfBinaryDataFactory: payloadApi.factory,
}))
import { openPdf } from '../src/client/pdf/runtime.ts'
import { PdfWorkerFailure } from '../src/client/pdf/errors.ts'

/** Payload the Host route serves; both halves must reach PDF.js through the runtime. */
const PAYLOAD = {
  workerSource: 'export const WorkerMessageHandler = {}',
  assets: { cMapUrl: { 'sample.bcmap': 'AQID' }, standardFontDataUrl: {}, wasmUrl: {} },
} as const

/** The BinaryDataFactory the mocked payload module hands PDF.js. */
class FakeBinaryDataFactory {
  fetch(): Promise<Uint8Array> { return Promise.resolve(new Uint8Array()) }
}

const NativeURL = URL
const workers: ControlledWorker[] = []
const sessions: PdfSession[] = []
const releases: Array<() => void> = []
const createURL = vi.fn((_object: Blob | MediaSource) => 'blob:pdf-worker')
const revokeURL = vi.fn()

class ControlledWorker extends EventTarget {
  readonly terminate = vi.fn()
  constructor(readonly url: string, readonly options: WorkerOptions) {
    super()
    workers.push(this)
  }
  ready(): void { this.dispatchEvent(new MessageEvent('message', { data: { type: 'dsh-pdf-worker-ready' } })) }
}

/**
 * Startup awaits the payload, so the Worker exists only after that request
 * settles; every test that drives the Worker waits for it here.
 * @returns the Worker the open built.
 */
async function openedWorker(): Promise<ControlledWorker> {
  await vi.waitFor(() => { expect(workers).toHaveLength(1) })
  return workers[0]!
}

beforeEach(() => {
  workers.length = 0
  sessions.length = 0
  releases.length = 0
  vi.clearAllMocks()
  api.createWorker.mockReturnValue({ destroy: api.destroyBridge })
  payloadApi.load.mockResolvedValue(PAYLOAD)
  payloadApi.factory.mockReturnValue(FakeBinaryDataFactory)
  vi.stubGlobal('Worker', ControlledWorker)
  vi.stubGlobal('URL', class extends NativeURL {
    static override createObjectURL = createURL
    static override revokeObjectURL = revokeURL
  })
})

afterEach(async () => {
  try {
    for (const release of releases) release()
    await Promise.allSettled(sessions.map(session => session.dispose()))
  } finally {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
})

function setup(controller = new AbortController(), failed = vi.fn()) {
  const loading = Promise.withResolvers<PdfDocument>()
  const entered = Promise.withResolvers<unknown>()
  const destroy = vi.fn(async () => {})
  api.getDocument.mockImplementation((options: unknown) => {
    entered.resolve(options)
    return { promise: loading.promise, destroy }
  })
  const data = new TextEncoder().encode('%PDF-test')
  const session = openPdf(data, controller.signal, failed)
  sessions.push(session)
  void session.document.catch(() => {})
  return { loading, entered, destroy, controller, failed, session, data }
}

describe('PDF Worker lifecycle', () => {
  it('starts a real module-worker port before calling getDocument with complete bytes and local assets', async () => {
    const h = setup()
    const w = await openedWorker()
    expect(w.options).toEqual({ type: 'module', name: 'dsh-pdf' })
    expect(api.getDocument).not.toHaveBeenCalled()
    w.ready()
    const options = await h.entered.promise as { data: Uint8Array<ArrayBuffer>; BinaryDataFactory: unknown }
    expect(api.createWorker).toHaveBeenCalledWith({ port: w })
    expect(options).toMatchObject({
      useWorkerFetch: false, enableXfa: false, cMapPacked: true, isEvalSupported: false,
    })
    expect(typeof options.BinaryDataFactory).toBe('function')
    expect(Array.from(options.data)).toEqual([37, 80, 68, 70, 45, 116, 101, 115, 116])
    expect(options.data).not.toBe(h.data)
    expect(options.data.buffer).not.toBe(h.data.buffer)
    const transferred = structuredClone(options.data, { transfer: [options.data.buffer] })
    expect(options.data.byteLength).toBe(0)
    expect(Array.from(h.data)).toEqual(Array.from(transferred))
    expect(new TextDecoder().decode(h.data)).toBe('%PDF-test')
    const document = { numPages: 2, getPage: vi.fn() }
    h.loading.resolve(document)
    await expect(h.session.document).resolves.toBe(document)
    await h.session.dispose()
    await h.session.dispose()
    expect(h.destroy).toHaveBeenCalledOnce()
    expect(api.destroyBridge).toHaveBeenCalledOnce()
    expect(w.terminate).toHaveBeenCalledOnce()
    expect(revokeURL).toHaveBeenCalledExactlyOnceWith('blob:pdf-worker')
  })

  it('waits for the payload before it builds the Worker and hands both halves to PDF.js', async () => {
    const pending = Promise.withResolvers<typeof PAYLOAD>()
    payloadApi.load.mockReturnValue(pending.promise)
    const h = setup()
    expect(workers).toEqual([])
    expect(createURL).not.toHaveBeenCalled()
    expect(payloadApi.load).toHaveBeenCalledOnce()
    pending.resolve(PAYLOAD)
    const w = await openedWorker()
    expect(payloadApi.factory).toHaveBeenCalledExactlyOnceWith(PAYLOAD.assets)
    const blob = createURL.mock.calls[0]![0] as Blob
    expect(await blob.text()).toContain(PAYLOAD.workerSource)
    expect(w.url).toBe('blob:pdf-worker')
    w.ready()
    await h.entered.promise
    h.loading.resolve({ numPages: 1, getPage: vi.fn() })
    await h.session.document
  })

  it('cancels startup before the payload lands, building no Worker and no Blob', async () => {
    const h = setup()
    h.controller.abort()
    await expect(h.session.document).rejects.toMatchObject({ name: 'AbortError' })
    await h.session.dispose()
    expect(api.getDocument).not.toHaveBeenCalled()
    expect(workers).toEqual([])
    expect(createURL).not.toHaveBeenCalled()
    expect(revokeURL).not.toHaveBeenCalled()
  })

  it('awaits document destruction before terminating a healthy worker and rejects a late load', async () => {
    const h = setup()
    const w = await openedWorker()
    w.ready()
    await h.entered.promise
    const destruction = Promise.withResolvers<undefined>()
    const destroying = Promise.withResolvers<undefined>()
    releases.push(() => { destruction.resolve(undefined) })
    h.destroy.mockImplementation(async () => { destroying.resolve(undefined); await destruction.promise })
    h.controller.abort()
    await destroying.promise
    expect(w.terminate).not.toHaveBeenCalled()
    h.loading.resolve({ numPages: 99, getPage: vi.fn() })
    destruction.resolve(undefined)
    await expect(h.session.document).rejects.toMatchObject({ name: 'AbortError' })
    await h.session.dispose()
    expect(w.terminate).toHaveBeenCalledOnce()
  })

  it('reports worker startup failure and releases its Blob without a fake-worker fallback', async () => {
    const h = setup()
    const w = await openedWorker()
    const error = new ErrorEvent('error', { message: 'worker blocked' })
    w.dispatchEvent(error)
    await expect(h.session.document).rejects.toMatchObject({ kind: 'worker', cause: error })
    expect(h.failed).toHaveBeenCalledOnce()
    expect(api.getDocument).not.toHaveBeenCalled()
    expect(w.terminate).toHaveBeenCalledOnce()
    expect(revokeURL).toHaveBeenCalledOnce()
  })

  it('reports a worker crash after loading and releases the document and worker', async () => {
    const h = setup()
    const w = await openedWorker()
    w.ready()
    await h.entered.promise
    h.loading.resolve({ numPages: 1, getPage: vi.fn() })
    await h.session.document
    const error = new ErrorEvent('error', { message: 'worker crashed' })
    w.dispatchEvent(error)
    await h.session.dispose()
    expect(h.failed).toHaveBeenCalledWith(expect.objectContaining({ kind: 'worker', cause: error }))
    expect(h.destroy).toHaveBeenCalledOnce()
    expect(api.destroyBridge).toHaveBeenCalledOnce()
    expect(w.terminate).toHaveBeenCalledOnce()
  })

  it('allocates nothing for an already-ended document lifetime', async () => {
    const controller = new AbortController()
    controller.abort()
    const h = setup(controller)
    await expect(h.session.document).rejects.toMatchObject({ name: 'AbortError' })
    await h.session.dispose()
    expect(workers).toEqual([])
    expect(createURL).not.toHaveBeenCalled()
    expect(api.getDocument).not.toHaveBeenCalled()
    expect(payloadApi.load).not.toHaveBeenCalled()
  })

  it('ignores unrelated Worker wire messages until its own startup acknowledgement', async () => {
    const h = setup()
    const w = await openedWorker()
    for (const data of [null, 'noise', { action: 'ready', sourceName: 'worker' }, { type: 'other-worker' }]) {
      w.dispatchEvent(new MessageEvent('message', { data }))
    }
    expect(api.getDocument).not.toHaveBeenCalled()
    w.ready()
    await h.entered.promise
    h.loading.resolve({ numPages: 1, getPage: vi.fn() })
    await h.session.document
  })

  it('terminates after messageerror even when the failure callback throws', async () => {
    const callbackError = new Error('listener failed')
    const failed = vi.fn(() => { throw callbackError })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const h = setup(new AbortController(), failed)
    const w = await openedWorker()
    w.dispatchEvent(new MessageEvent('messageerror'))
    await expect(h.session.document).rejects.toBeInstanceOf(PdfWorkerFailure)
    await h.session.dispose()
    expect(log).toHaveBeenCalledExactlyOnceWith('[pdf] failure callback threw', callbackError)
    expect(w.terminate).toHaveBeenCalledOnce()
    expect(revokeURL).toHaveBeenCalledOnce()
  })

  it('suppresses late failure reports and finishes abort cleanup when the worker crashes', async () => {
    const h = setup()
    const w = await openedWorker()
    w.ready()
    await h.entered.promise
    h.loading.resolve({ numPages: 1, getPage: vi.fn() })
    await h.session.document
    const destruction = Promise.withResolvers<undefined>()
    const destroying = Promise.withResolvers<undefined>()
    releases.push(() => { destruction.resolve(undefined) })
    h.destroy.mockImplementation(async () => { destroying.resolve(undefined); await destruction.promise })
    h.controller.abort()
    await destroying.promise
    w.dispatchEvent(new MessageEvent('messageerror'))
    await h.session.dispose()
    expect(h.failed).not.toHaveBeenCalled()
    expect(w.terminate).toHaveBeenCalledOnce()
    destruction.resolve(undefined)
  })

  it('logs a library teardown rejection after releasing the bridge, Worker, and Blob', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const h = setup()
    const w = await openedWorker()
    w.ready()
    await h.entered.promise
    h.loading.resolve({ numPages: 1, getPage: vi.fn() })
    await h.session.document
    const failure = new Error('terminate RPC rejected')
    h.destroy.mockRejectedValueOnce(failure)
    await expect(h.session.dispose()).resolves.toBeUndefined()
    expect(log).toHaveBeenCalledExactlyOnceWith('[pdf] cleanup failed', failure)
    expect(api.destroyBridge).toHaveBeenCalledOnce()
    expect(w.terminate).toHaveBeenCalledOnce()
    expect(revokeURL).toHaveBeenCalledOnce()
  })

  it('revokes its source URL when browser policy refuses Worker construction', async () => {
    vi.stubGlobal('Worker', vi.fn(function blockedWorker() {
      throw new DOMException('Worker blocked by policy', 'SecurityError')
    }))
    const h = setup()
    await expect(h.session.document).rejects.toMatchObject({ name: 'SecurityError' })
    expect(revokeURL).toHaveBeenCalledOnce()
    expect(api.getDocument).not.toHaveBeenCalled()
  })
})
