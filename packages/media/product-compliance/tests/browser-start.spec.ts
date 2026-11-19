/** Shared Chrome start helper: CDP probing, task triggering and bounded retry. */
import { afterEach, describe, expect, it, vi } from 'vitest'

const execFile = vi.hoisted(() => vi.fn<(
  file: string,
  args: readonly string[],
  options: { timeout?: number; windowsHide?: boolean },
  callback: (error: Error | null, stdout: string, stderr: string) => void,
) => void>())
vi.mock('node:child_process', () => ({ execFile }))

import { ensureCdpBrowser, probeCdpEndpoint, startScheduledTask } from '../src/browser-start.ts'

const cdpUrl = 'http://127.0.0.1:9333'
const down = () => new Response(null, { status: 503 })
const up = () => new Response(null, { status: 200 })

afterEach(() => {
  vi.unstubAllGlobals()
  execFile.mockReset()
})

describe('shared Chrome CDP probe', () => {
  it('strips a trailing slash and distinguishes reachable, failed and rejected endpoints', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(up())
      .mockResolvedValueOnce(down())
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
    vi.stubGlobal('fetch', fetchMock)
    const signal = new AbortController().signal
    await expect(probeCdpEndpoint(`${cdpUrl}/`, signal)).resolves.toBe(true)
    await expect(probeCdpEndpoint(cdpUrl, signal)).resolves.toBe(false)
    await expect(probeCdpEndpoint(cdpUrl, signal)).resolves.toBe(false)
    expect(fetchMock).toHaveBeenNthCalledWith(1, `${cdpUrl}/json/version`, { signal })
  })
})

describe('shared Chrome start task', () => {
  it('runs schtasks and reports whether it accepted the request', async () => {
    execFile.mockImplementationOnce((_file, _args, _options, callback) => { callback(null, '', '') })
    await expect(startScheduledTask('dsh-test-task')).resolves.toBe(true)
    expect(execFile).toHaveBeenCalledWith('schtasks', ['/Run', '/TN', 'dsh-test-task'],
      { timeout: 10_000, windowsHide: true }, expect.any(Function))
    execFile.mockImplementationOnce((_file, _args, _options, callback) => { callback(new Error('missing task'), '', '') })
    await expect(startScheduledTask('dsh-test-task')).resolves.toBe(false)
  })
})

describe('shared Chrome on-demand start', () => {
  it('returns ready without starting when CDP already answers', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => up()))
    await expect(ensureCdpBrowser({ cdpUrl, startTask: 'dsh-test-task', timeoutMs: 1000 }, new AbortController().signal)).resolves.toBe('ready')
    expect(execFile).not.toHaveBeenCalled()
  })

  it('returns disabled without a start task', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => down()))
    await expect(ensureCdpBrowser({ cdpUrl, startTask: '', timeoutMs: 1000 }, new AbortController().signal)).resolves.toBe('disabled')
    expect(execFile).not.toHaveBeenCalled()
  })

  it('returns unavailable when schtasks rejects the start', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => down()))
    execFile.mockImplementationOnce((_file, _args, _options, callback) => { callback(new Error('missing task'), '', '') })
    await expect(ensureCdpBrowser({ cdpUrl, startTask: 'dsh-test-task', timeoutMs: 1000 }, new AbortController().signal)).resolves.toBe('unavailable')
  })

  it('starts the task and returns once CDP answers', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(down()).mockResolvedValueOnce(up())
    vi.stubGlobal('fetch', fetchMock)
    execFile.mockImplementationOnce((_file, _args, _options, callback) => { callback(null, '', '') })
    await expect(ensureCdpBrowser({ cdpUrl, startTask: 'dsh-test-task', timeoutMs: 1000 }, new AbortController().signal)).resolves.toBe('started')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('returns unavailable after the wait budget expires', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => down()))
    execFile.mockImplementationOnce((_file, _args, _options, callback) => { callback(null, '', '') })
    await expect(ensureCdpBrowser({ cdpUrl, startTask: 'dsh-test-task', timeoutMs: 20 }, new AbortController().signal)).resolves.toBe('unavailable')
  })

  it('stops waiting when a probe consumes the whole budget', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      await new Promise(resolve => setTimeout(resolve, 20))
      return down()
    }))
    execFile.mockImplementationOnce((_file, _args, _options, callback) => { callback(null, '', '') })
    await expect(ensureCdpBrowser({ cdpUrl, startTask: 'dsh-test-task', timeoutMs: 5 }, new AbortController().signal)).resolves.toBe('unavailable')
  })

  it('does not start when the caller was already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    vi.stubGlobal('fetch', vi.fn(async () => down()))
    await expect(ensureCdpBrowser({ cdpUrl, startTask: 'dsh-test-task', timeoutMs: 1000 }, controller.signal)).resolves.toBe('unavailable')
    expect(execFile).not.toHaveBeenCalled()
  })

  it('does not start when the caller aborts during the probe', async () => {
    const controller = new AbortController()
    vi.stubGlobal('fetch', vi.fn(async () => {
      controller.abort()
      return down()
    }))
    await expect(ensureCdpBrowser({ cdpUrl, startTask: 'dsh-test-task', timeoutMs: 1000 }, controller.signal)).resolves.toBe('unavailable')
    expect(execFile).not.toHaveBeenCalled()
  })

  it('stops waiting when the caller aborts during the poll', async () => {
    const controller = new AbortController()
    vi.stubGlobal('fetch', vi.fn(async () => down()))
    execFile.mockImplementationOnce((_file, _args, _options, callback) => { callback(null, '', '') })
    const pending = ensureCdpBrowser({ cdpUrl, startTask: 'dsh-test-task', timeoutMs: 1000 }, controller.signal)
    await new Promise(resolve => setTimeout(resolve, 10))
    controller.abort()
    await expect(pending).resolves.toBe('unavailable')
  })
})
