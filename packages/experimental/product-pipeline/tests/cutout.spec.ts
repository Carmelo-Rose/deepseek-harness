import { afterEach, describe, expect, it, vi } from 'vitest'
import { readGatewayToken, requestCutoutBytes, resolveCutoutClient } from '../src/cutout.ts'

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

function requestHeaders(init: RequestInit | undefined): Headers {
  return new Headers(init?.headers)
}

describe('product_cutout client', () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.unstubAllGlobals()
  })

  it('fails loud when gatewayUrl or token is missing', () => {
    expect(() => resolveCutoutClient({ gatewayUrl: undefined, token: 't' })).toThrow('gatewayUrl')
    expect(() => resolveCutoutClient({ gatewayUrl: 'http://gw.example', token: '' })).toThrow('token')
    expect(() => readGatewayToken('TOOLBOX_TOKEN', {})).toThrow('TOOLBOX_TOKEN')
    expect(readGatewayToken('TOOLBOX_TOKEN', { TOOLBOX_TOKEN: 'secret' })).toBe('secret')
    const defaulted = resolveCutoutClient({ gatewayUrl: 'http://gw.example', token: 't' })
    expect(defaulted.workspaceId).toBe('deepseek-harness')
    expect(defaulted.userId).toBe('product-pipeline')
  })

  it('uploads, creates, polls, and downloads PNG over mock HTTP with tenant headers', async () => {
    const client = resolveCutoutClient({
      gatewayUrl: 'http://gw.example/',
      token: 'secret-token',
      workspaceId: 'ws-1',
      userId: 'user-1',
      timeoutMs: 5_000,
      pollIntervalMs: 0,
    })
    const png = Uint8Array.from([137, 80, 78, 71, 1])
    let polls = 0
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      const headers = requestHeaders(init)
      expect(headers.get('x-toolbox-token')).toBe('secret-token')
      expect(headers.get('x-workbench-workspace-id')).toBe('ws-1')
      expect(headers.get('x-workbench-user-id')).toBe('user-1')
      if (url.includes('/files/raw') && init?.method === 'POST') {
        expect(url).toContain('name=source.png')
        return Response.json({ file_id: 'file-1' })
      }
      if (url.endsWith('/jobs') && init?.method === 'POST') {
        const body = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as {
          capability: string
          params: { productFolderKey: string }
          inputs: { image: string }
        }
        expect(body).toEqual({
          capability: 'product_cutout',
          params: { productFolderKey: 'sku-opaque' },
          inputs: { image: 'file-1' },
        })
        return Response.json({ id: 'job-1' })
      }
      if (url.endsWith('/jobs/job-1')) {
        polls += 1
        if (polls === 1) return Response.json({ status: 'running' })
        return Response.json({
          status: 'succeeded',
          artifacts: [{ path: 'cutouts/mask.png' }],
        })
      }
      if (url.endsWith('/jobs/job-1/artifacts/cutouts/mask.png')) {
        return new Response(png, { status: 200 })
      }
      return new Response('not found', { status: 404 })
    }))
    const bytes = await requestCutoutBytes(
      client,
      png,
      'source.png',
      'sku-opaque',
      new AbortController().signal,
    )
    expect(Buffer.from(bytes)).toEqual(Buffer.from(png))
  })

  it('fails when the job succeeds without a PNG artifact', async () => {
    const client = resolveCutoutClient({
      gatewayUrl: 'http://gw.example',
      token: 't',
      timeoutMs: 5_000,
      pollIntervalMs: 0,
    })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      if (url.includes('/files/raw')) return Response.json({ file_id: 'file-1' })
      if (url.endsWith('/jobs') && init?.method === 'POST') return Response.json({ id: 'job-1' })
      return Response.json({ status: 'succeeded', artifacts: [{ path: 'log.txt' }] })
    }))
    await expect(requestCutoutBytes(client, new Uint8Array([1]), 'a.png', 'k', new AbortController().signal))
      .rejects.toThrow('PNG artifact')
  })

  it('propagates a failed job error', async () => {
    const client = resolveCutoutClient({
      gatewayUrl: 'http://gw.example',
      token: 't',
      timeoutMs: 5_000,
      pollIntervalMs: 0,
    })
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input)
      if (url.includes('/files/raw')) return Response.json({ file_id: 'file-1' })
      if (url.endsWith('/jobs') && init?.method === 'POST') return Response.json({ id: 'job-1' })
      return Response.json({ status: 'failed', error: 'gpu OOM' })
    }))
    await expect(requestCutoutBytes(client, new Uint8Array([1]), 'a.png', 'k', new AbortController().signal))
      .rejects.toThrow('gpu OOM')
  })
})
