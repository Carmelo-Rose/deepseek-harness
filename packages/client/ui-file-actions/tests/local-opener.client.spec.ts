// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import {
  LocalOpenerBridge,
  pathLeafName,
  workspaceArchiveUrl,
  workspaceDownloadUrl,
} from '../src/client/local-opener.ts'

describe('local opener bridge and URL builders', () => {
  it('builds origin-rooted download and archive URLs safe on nested SPA routes', () => {
    const base = 'http://192.0.2.10:3080/sessions/abc'
    expect(workspaceDownloadUrl(base, 's1', 'docs/a b.pdf'))
      .toBe('http://192.0.2.10:3080/api/workspace-files/download?sessionId=s1&path=docs%2Fa+b.pdf')
    expect(workspaceArchiveUrl(base, 's1', 'D:\\work\\proj'))
      .toBe('http://192.0.2.10:3080/api/workspace-files/archive?sessionId=s1&path=D%3A%5Cwork%5Cproj')
  })

  it('extracts clean leaf names across POSIX and Windows paths', () => {
    expect(pathLeafName('D:\\work\\报告.xlsx', 'fallback')).toBe('报告.xlsx')
    expect(pathLeafName('/workspace/dir/', 'fallback')).toBe('dir')
    expect(pathLeafName('', 'workspace')).toBe('workspace')
  })

  it('probes health and forwards authorized files and archives to the loopback opener', async () => {
    const calls: { url: string; method: string }[] = []
    const fetcher: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input)
      calls.push({ url, method: init?.method ?? 'GET' })
      if (url.endsWith('/health')) return new Response(JSON.stringify({ ok: true }), { status: 200 })
      if (url.includes('/api/workspace-files/')) return new Response('payload', { status: 200 })
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    })
    const opener = new LocalOpenerBridge(fetcher)
    expect(await opener.probe(true)).toBe(true)
    expect(opener.available.getSnapshot()).toBe(true)

    await opener.openFile('http://host/api/workspace-files/download?sessionId=s1&path=a.txt', 'a.txt', 's1', 'open', new AbortController().signal)
    await opener.openDirectory('http://host/api/workspace-files/archive?sessionId=s1&path=dir', 'dir', 's1', new AbortController().signal)

    expect(calls.some(c => c.method === 'POST' && c.url.startsWith('http://127.0.0.1:38492/open?'))).toBe(true)
    expect(calls.some(c => c.method === 'POST' && c.url.startsWith('http://127.0.0.1:38492/open-archive?'))).toBe(true)
  })
})
