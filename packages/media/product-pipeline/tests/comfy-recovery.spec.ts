import { afterEach, describe, expect, it, vi } from 'vitest'
import { comfyCheckpointSchema, resolveComfyClient, runComfyWorkflow } from '../src/comfyui.ts'
import type { ComfyCheckpoint } from '../src/comfyui.ts'
import { retryWhiteFieldRequest } from '../src/whitefield-retry.ts'
import { ProductPipelineStateFailure } from '../src/job-state-error.ts'

afterEach(() => vi.unstubAllGlobals())

function requestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : String(input)
}

function fixture(initial?: ComfyCheckpoint) {
  const saved = new Map<string, ComfyCheckpoint>()
  if (initial !== undefined) saved.set('sku:source', initial)
  const save = vi.fn(async (key: string, value: ComfyCheckpoint) => { saved.set(key, structuredClone(value)) })
  const checkpoint = { read: vi.fn(async (key: string) => saved.get(key)), save }
  const client = resolveComfyClient({ comfyUrl: 'http://comfy.example', timeoutMs: 5_000, pollIntervalMs: 0, checkpoint })
  return { client, saved, save }
}

function complete() {
  return Response.json({ p1: { status: { completed: true, status_str: 'success' },
    outputs: { '9': { text: ['product_delta_max=0.000'] }, '15': { images: [{ filename: 'sku.png', subfolder: '', type: 'output' }] } },
  } })
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

describe('durable Comfy prompt collection', () => {
  it('commits accepted prompt before polling and returns saved completion without HTTP after restart', async () => {
    const f = fixture()
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input)
      if (url.endsWith('/prompt')) {
        expect(f.saved.get('sku:source')?.state).toBe('submitting')
        return Response.json({ prompt_id: 'p1' })
      }
      expect(f.saved.get('sku:source')).toMatchObject({ state: 'accepted', promptId: 'p1' })
      return complete()
    })
    vi.stubGlobal('fetch', fetch)
    const first = await runComfyWorkflow(f.client, {}, new AbortController().signal, 'sku:source')
    expect(first.promptId).toBe('p1')
    expect(f.saved.get('sku:source')?.state).toBe('completed')
    fetch.mockClear()
    const restored = await runComfyWorkflow(f.client, {}, new AbortController().signal, 'sku:source')
    expect(restored).toEqual(first)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('recovers a polling disconnect using the accepted ID and original deadline', async () => {
    const deadline = Date.now() + 10_000
    const f = fixture({ state: 'accepted', promptId: 'p1', deadline })
    let calls = 0
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      expect(requestUrl(input)).toContain('/history/p1')
      calls += 1
      if (calls === 1) throw new Error('connection reset')
      return complete()
    })
    vi.stubGlobal('fetch', fetch)
    await expect(runComfyWorkflow(f.client, {}, new AbortController().signal, 'sku:source')).resolves.toMatchObject({ promptId: 'p1' })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(f.saved.get('sku:source')?.deadline).toBe(deadline)
  })

  it('retains submission intent when saving an accepted prompt fails and never submits it again', async () => {
    const f = fixture()
    f.save.mockImplementation(async (key, checkpoint) => {
      if (checkpoint.state === 'accepted') throw new Error('checkpoint disk unavailable')
      f.saved.set(key, structuredClone(checkpoint))
    })
    const fetch = vi.fn(async () => Response.json({ prompt_id: 'p1' }))
    vi.stubGlobal('fetch', fetch)
    const signal = new AbortController().signal
    const attempt = vi.fn(() => runComfyWorkflow(f.client, {}, signal, 'sku:source'))
    await expect(retryWhiteFieldRequest(signal, 'SKU', attempt)).rejects.toBeInstanceOf(ProductPipelineStateFailure)
    expect(f.saved.get('sku:source')?.state).toBe('submitting')
    expect(attempt).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(1)
    await expect(runComfyWorkflow(f.client, {}, signal, 'sku:source')).rejects.toMatchObject({ code: 'submission-outcome-unknown' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('does not retry an unknown submission through the outer WhiteField retry', async () => {
    const f = fixture({ state: 'submitting', deadline: Date.now() + 10_000 })
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const attempt = vi.fn(() => runComfyWorkflow(f.client, {}, new AbortController().signal, 'sku:source'))
    await expect(retryWhiteFieldRequest(new AbortController().signal, 'SKU', attempt)).rejects.toMatchObject({ code: 'submission-outcome-unknown' })
    expect(attempt).toHaveBeenCalledTimes(1)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('checkpoints a lost first submission response and prevents a second POST', async () => {
    const f = fixture()
    const fetch = vi.fn(async () => { throw new Error('response connection reset') })
    vi.stubGlobal('fetch', fetch)
    const signal = new AbortController().signal
    await expect(retryWhiteFieldRequest(signal, 'SKU', () => runComfyWorkflow(f.client, {}, signal, 'sku:source')))
      .rejects.toMatchObject({ code: 'submission-outcome-unknown' })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(f.saved.get('sku:source')?.state).toBe('unknown')
    await expect(runComfyWorkflow(f.client, {}, signal, 'sku:source')).rejects.toMatchObject({ code: 'submission-outcome-unknown' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('ends lost queue/history state as unknown without another submission or interruption', async () => {
    const f = fixture({ state: 'accepted', promptId: 'p1', deadline: Date.now() + 10_000 })
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method).not.toBe('POST')
      return requestUrl(input).endsWith('/queue') ? Response.json({ queue_running: [], queue_pending: [] }) : Response.json({})
    })
    vi.stubGlobal('fetch', fetch)
    await expect(runComfyWorkflow(f.client, {}, new AbortController().signal, 'sku:source')).rejects.toMatchObject({ code: 'accepted-outcome-unknown' })
    expect(f.saved.get('sku:source')?.state).toBe('unknown')
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('preserves an accepted prompt on process suspension and later collects the same prompt', async () => {
    const f = fixture()
    const polling = deferred()
    const controller = new AbortController()
    const posts: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      if (init?.method === 'POST') {
        posts.push(url)
        return Response.json({ prompt_id: 'p1' })
      }
      polling.resolve()
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const reason: unknown = init.signal?.reason
          reject(reason instanceof Error ? reason : new Error('aborted'))
        }, { once: true })
      })
    }))
    const running = runComfyWorkflow(f.client, {}, controller.signal, 'sku:source')
    await polling.promise
    const suspended = new Error('host stopping')
    suspended.name = 'ProductPipelineSuspended'
    controller.abort(suspended)
    await expect(running).rejects.toBe(suspended)
    expect(f.saved.get('sku:source')).toMatchObject({ state: 'accepted', promptId: 'p1' })
    expect(posts).toHaveLength(1)
    const restoredFetch = vi.fn(async (input: RequestInfo | URL) => {
      expect(requestUrl(input)).toContain('/history/p1')
      return complete()
    })
    vi.stubGlobal('fetch', restoredFetch)
    await expect(runComfyWorkflow(f.client, {}, new AbortController().signal, 'sku:source')).resolves.toMatchObject({ promptId: 'p1' })
    expect(restoredFetch).toHaveBeenCalledTimes(1)
  })

  it('keeps the original expired deadline and validates incomplete acceptance records', async () => {
    const deadline = Date.now() - 1
    const f = fixture({ state: 'accepted', promptId: 'p1', deadline })
    const fetch = vi.fn(async (input: RequestInfo | URL) => requestUrl(input).endsWith('/queue')
      ? Response.json({ queue_running: [], queue_pending: [] }) : Response.json({}))
    vi.stubGlobal('fetch', fetch)
    await expect(runComfyWorkflow(f.client, {}, new AbortController().signal, 'sku:source')).rejects.toMatchObject({ code: 'deadline-exceeded' })
    expect(f.saved.get('sku:source')?.deadline).toBe(deadline)
    expect(fetch.mock.calls.every(([input]) => !requestUrl(input).endsWith('/prompt'))).toBe(true)
    expect(() => comfyCheckpointSchema.parse({ state: 'accepted', deadline: Date.now() + 10_000 })).toThrow('requires promptId')
  })
})
