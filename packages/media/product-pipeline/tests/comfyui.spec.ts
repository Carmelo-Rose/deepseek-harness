import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  downloadComfyOutput,
  loadComfyWorkflow,
  resolveComfyClient,
  runComfyWorkflow,
  uploadComfyInput,
} from '../src/comfyui.ts'

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

describe('ComfyUI client', () => {
  let workflowsDir: string | undefined
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.unstubAllGlobals()
    if (workflowsDir !== undefined) rmSync(workflowsDir, { recursive: true, force: true })
    workflowsDir = undefined
  })

  it('fails loud when comfyUrl is missing', () => {
    expect(() => resolveComfyClient({ comfyUrl: undefined, timeoutMs: 1_000 })).toThrow('comfyUrl')
  })

  it('fills quoted and bare placeholders and rejects leftovers', async () => {
    workflowsDir = mkdtempSync(join(tmpdir(), 'dsh-comfy-workflows-'))
    writeFileSync(join(workflowsDir, 'whitefield-v1.json'), JSON.stringify({
      1: { inputs: { image: '{{IMAGE}}', seed: '{{SEED}}' } },
    }))
    await expect(loadComfyWorkflow(undefined, 'whitefield-v1', {})).rejects.toThrow('workflowsDir')
    await expect(loadComfyWorkflow(workflowsDir, '../escape', {})).rejects.toThrow('path segment')
    const filled = await loadComfyWorkflow(workflowsDir, 'whitefield-v1', { IMAGE: 'in.png', SEED: 7 })
    expect(filled).toEqual({ 1: { inputs: { image: 'in.png', seed: 7 } } })
    writeFileSync(join(workflowsDir, 'leftover.json'), '{"x":"{{MISSING}}"}')
    await expect(loadComfyWorkflow(workflowsDir, 'leftover', {})).rejects.toThrow('{{MISSING}}')
  })

  it('uploads, polls, and downloads over mock HTTP', async () => {
    const events: Array<{ stage: string; queueMs?: number; runMs?: number; polls?: number }> = []
    const { setPipelineTimingSink } = await import('../src/timing.ts')
    setPipelineTimingSink((event) => {
      events.push({
        stage: event.stage,
        ...event.queueMs === undefined ? {} : { queueMs: event.queueMs },
        ...event.runMs === undefined ? {} : { runMs: event.runMs },
        ...event.polls === undefined ? {} : { polls: event.polls },
      })
    })
    const client = resolveComfyClient({
      comfyUrl: 'http://comfy.example/',
      timeoutMs: 5_000,
      pollIntervalMs: 0,
    })
    const png = Uint8Array.from([137, 80, 78, 71])
    let historyCalls = 0
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      if (url.endsWith('/upload/image') && init?.method === 'POST') {
        return Response.json({ name: 'in.png' })
      }
      if (url.endsWith('/prompt') && init?.method === 'POST') {
        const body = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as { client_id?: string }
        expect(body.client_id).toMatch(/^dsh-product-pipeline-/u)
        return Response.json({ prompt_id: 'p1' })
      }
      if (url.endsWith('/history/p1')) {
        historyCalls += 1
        if (historyCalls === 1) return Response.json({})
        return Response.json({
          p1: {
            status: { completed: true, status_str: 'success' },
            outputs: { '9': { images: [{ filename: 'out.png', subfolder: '', type: 'output' }] } },
          },
        })
      }
      if (url.includes('/view?')) {
        return new Response(png, { status: 200 })
      }
      return new Response('not found', { status: 404 })
    }))
    const uploaded = await uploadComfyInput(client, png, 'source.png', 'image/png', new AbortController().signal)
    expect(uploaded).toBe('in.png')
    const result = await runComfyWorkflow(client, { 1: {} }, new AbortController().signal)
    expect(result.promptId).toBe('p1')
    expect(result.outputs[0]?.filename).toBe('out.png')
    const bytes = await downloadComfyOutput(client, result.outputs[0]!, new AbortController().signal)
    expect(Buffer.from(bytes)).toEqual(Buffer.from(png))
    expect(events.map(event => event.stage)).toEqual([
      'comfy.upload',
      'comfy.submit',
      'comfy.poll',
      'comfy.download',
    ])
    expect(events.find(event => event.stage === 'comfy.poll')).toMatchObject({ polls: 2 })
    setPipelineTimingSink(undefined)
  })

  it('times out when history never completes', async () => {
    const client = resolveComfyClient({
      comfyUrl: 'http://comfy.example',
      timeoutMs: 5,
      pollIntervalMs: 0,
    })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input)
      if (url.endsWith('/prompt')) return Response.json({ prompt_id: 'p1' })
      return Response.json({})
    }))
    await expect(runComfyWorkflow(client, {}, new AbortController().signal)).rejects.toThrow('timed out')
  })

  it('removes and interrupts its own abandoned prompt, never another caller\'s', async () => {
    const client = resolveComfyClient({ comfyUrl: 'http://comfy.example', timeoutMs: 5, pollIntervalMs: 0 })
    const posts: Array<{ path: string; body: unknown }> = []
    let running = 'p1'
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      if (init?.method === 'POST') {
        const path = new URL(url).pathname
        posts.push({ path, body: JSON.parse(typeof init.body === 'string' ? init.body : 'null') })
        if (path === '/prompt') return Response.json({ prompt_id: 'p1' })
        return Response.json({})
      }
      if (url.endsWith('/queue')) return Response.json({ queue_running: [[0, running, {}]], queue_pending: [] })
      return Response.json({})
    }))
    await expect(runComfyWorkflow(client, {}, new AbortController().signal)).rejects.toThrow('timed out')
    expect(posts.slice(1)).toEqual([
      { path: '/queue', body: { delete: ['p1'] } },
      { path: '/interrupt', body: { prompt_id: 'p1' } },
    ])

    posts.length = 0
    running = 'someone-else'
    await expect(runComfyWorkflow(client, {}, new AbortController().signal)).rejects.toThrow('timed out')
    expect(posts.map(post => post.path)).toEqual(['/prompt', '/queue'])
  })

  it('rejects an already-aborted signal during poll wait', async () => {
    const client = resolveComfyClient({
      comfyUrl: 'http://comfy.example',
      timeoutMs: 5_000,
      pollIntervalMs: 30_000,
    })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = requestUrl(input)
      if (url.endsWith('/prompt')) return Response.json({ prompt_id: 'p1' })
      return Response.json({})
    }))
    const controller = new AbortController()
    const run = runComfyWorkflow(client, {}, controller.signal)
    controller.abort()
    await expect(run).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('ComfyUI workflow file lookup', () => {
  it('names the missing workflow path', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-comfy-empty-'))
    try {
      await expect(loadComfyWorkflow(dir, 'missing', {})).rejects.toThrow(join(dir, 'missing.json'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
