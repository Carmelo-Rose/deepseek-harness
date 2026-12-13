import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { registerImageClassification } from '../src/image-classification.ts'

afterEach(() => { vi.unstubAllEnvs() })

function fixture(resolveAgent: () => Promise<object>, saveFile: () => Promise<object> = async () => ({})) {
  let cleanup = async (): Promise<void> => { throw new Error('effect was not installed') }
  let handle = async (_request: Request): Promise<Response> => { throw new Error('route was not installed') }
  const ctx = new Context()
  Object.defineProperties(ctx, {
    effect: { value: (acquire: () => () => Promise<void>) => { cleanup = acquire() } },
    connection: { value: { fetch: { register(route: { fetch: typeof handle }) { handle = route.fetch; return async () => {} } } } },
    sessionController: { value: { resolveAgent } },
    attachments: { value: { saveFile } },
  })
  vi.stubEnv('DSH_REMAKE_TEST_KEY', 'fixture')
  vi.stubEnv('DSH_MODEL_ROUTING_FILE', '')
  registerImageClassification(ctx, { visionBaseUrl: 'http://127.0.0.1:1', visionApiKeyEnv: 'DSH_REMAKE_TEST_KEY',
    visionTimeoutMs: 1000, visionMaxImageBytes: 100 })
  return { cleanup: () => cleanup(), handle: (request: Request) => handle(request) }
}

function upload(body: ReadableStream<Uint8Array>): Request {
  return new Request('http://localhost/api/remake-image-classification', { method: 'POST',
    headers: { 'content-type': 'image/png', 'x-dsh-session-id': 'session' }, body, duplex: 'half' } as RequestInit)
}

it('cancels an unfinished upload before disposing the route', async () => {
  const resolveAgent = vi.fn(async () => ({ error: 'missing' }))
  const { handle, cleanup } = fixture(resolveAgent)
  let cancelled = false
  const stream = new ReadableStream<Uint8Array>({ cancel() { cancelled = true } })
  const response = handle(upload(stream))
  await cleanup()
  expect(cancelled).toBe(true)
  expect(resolveAgent).not.toHaveBeenCalled()
  expect((await response).status).toBe(502)
})

it('waits for an attachment save before finishing disposal', async () => {
  let release = (): void => { throw new Error('save did not start') }
  let started = (): void => { throw new Error('start listener missing') }
  const saving = new Promise<void>((resolve) => { release = resolve })
  const saveStarted = new Promise<void>((resolve) => { started = resolve })
  const { handle, cleanup } = fixture(async () => ({ agent: { session: {} } }), async () => {
    started()
    await saving
    return {}
  })
  const response = handle(upload(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([1])); controller.close() } })))
  await saveStarted
  let disposed = false
  const disposing = cleanup().then(() => { disposed = true })
  await new Promise<void>((resolve) => { setImmediate(resolve) })
  expect(disposed).toBe(false)
  release()
  await disposing
  expect((await response).status).toBe(502)
})
