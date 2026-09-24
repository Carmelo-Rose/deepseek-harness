/**
 * Coverage for CDP probe / auto-start of the human-logged-in 1688 Chrome.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ensureCdpBrowser,
  launchChromeStartCmd,
  probeCdpEndpoint,
  resolveChromeStartCmd,
  resolveSourcingConfig,
} from '@deepseek-ai/dsh-experimental-tool-dewu-sourcing'

let aliRoot: string

beforeEach(() => {
  aliRoot = mkdtempSync(join(tmpdir(), 'dsh-cdp-'))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  rmSync(aliRoot, { recursive: true, force: true })
})

function config(overrides: Record<string, unknown> = {}) {
  return resolveSourcingConfig({
    aliBridgeRoot: aliRoot,
    cdpEndpoint: 'http://127.0.0.1:19222',
    ...overrides,
  }, aliRoot)
}

function writeNoopStarter(path: string): void {
  writeFileSync(
    path,
    process.platform === 'win32' ? '@echo off\r\nexit /b 0\r\n' : '#!/bin/sh\nexit 0\n',
    { mode: 0o755 },
  )
}

describe('resolveChromeStartCmd', () => {
  it('defaults under aliBridgeRoot and honors an absolute override', () => {
    expect(resolveChromeStartCmd(config())).toBe(join(aliRoot, 'start-chrome-1688.cmd'))
    expect(resolveChromeStartCmd(config({ chromeStartCmd: '/tmp/custom-start.cmd' })))
      .toBe('/tmp/custom-start.cmd')
  })
})

describe('probeCdpEndpoint', () => {
  it('returns true on HTTP ok and false on network failure', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true })
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
    vi.stubGlobal('fetch', fetchMock)
    await expect(probeCdpEndpoint('http://127.0.0.1:19222', new AbortController().signal)).resolves.toBe(true)
    await expect(probeCdpEndpoint('http://127.0.0.1:19222/', new AbortController().signal)).resolves.toBe(false)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://127.0.0.1:19222/json/version')
  })
})

describe('ensureCdpBrowser', () => {
  it('skips when autoStartChrome is false', async () => {
    await expect(ensureCdpBrowser(config({ autoStartChrome: false }), new AbortController().signal))
      .resolves.toBe('disabled')
  })

  it('returns ready when CDP already answers', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }))
    await expect(ensureCdpBrowser(config(), new AbortController().signal)).resolves.toBe('ready')
  })

  it('returns unavailable when the starter script is missing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')))
    await expect(ensureCdpBrowser(config({ cdpReadyTimeoutMs: 50 }), new AbortController().signal))
      .resolves.toBe('unavailable')
  })

  it('launches the starter and reports started once CDP comes up', async () => {
    writeNoopStarter(join(aliRoot, 'start-chrome-1688.cmd'))
    let calls = 0
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => {
      calls += 1
      if (calls < 3) throw new Error('down')
      return { ok: true }
    }))
    await expect(ensureCdpBrowser(config({ cdpReadyTimeoutMs: 3_000 }), new AbortController().signal))
      .resolves.toBe('started')
    expect(calls).toBeGreaterThanOrEqual(3)
  })

  it('returns unavailable when CDP never answers after start', async () => {
    writeNoopStarter(join(aliRoot, 'start-chrome-1688.cmd'))
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')))
    await expect(ensureCdpBrowser(config({ cdpReadyTimeoutMs: 200 }), new AbortController().signal))
      .resolves.toBe('unavailable')
  })
})

describe('launchChromeStartCmd', () => {
  it('spawns a local starter script', async () => {
    const starter = join(aliRoot, 'noop-start' + (process.platform === 'win32' ? '.cmd' : '.sh'))
    writeNoopStarter(starter)
    await expect(launchChromeStartCmd(starter, aliRoot)).resolves.toBeUndefined()
  })
})
