/**
 * Unit coverage for exported helpers that the stub-bridge suite does not drive
 * in isolation: config defaults, JSON-line parsing, and subprocess failure
 * paths that LocalSubprocessRuntime cannot synthesize.
 */

import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import {
  BridgeCliError,
  parseBridgeJsonLine,
  readManifest,
  resolveConfig,
  runBridgeSearch,
  warmUpAdbServer,
} from '@deepseek-ai/dsh-experimental-tool-dewu-bridge'

const detachedSpawns: { file: string; args: readonly string[]; options: Record<string, unknown> }[] = []

vi.mock('node:child_process', () => ({
  spawn: (file: string, args: readonly string[], options: Record<string, unknown>) => {
    detachedSpawns.push({ file, args, options })
    const child = Object.assign(new EventEmitter(), { unref: () => {} })
    setImmediate(() => { child.emit('exit', 0, null) })
    return child
  },
}))
import type { ResolvedConfig } from '@deepseek-ai/dsh-experimental-tool-dewu-bridge'

const resolved: ResolvedConfig = {
  bridgeRoot: '/tmp/bridge',
  python: 'python',
  inboxDir: '/tmp/bridge/out/inbox',
  postCount: 3,
  waitTimeoutSec: 35,
  timeoutMs: 240_000,
  lockWaitMs: 1_000,
  lockRetryMs: 50,
  attachImages: 'never',
}

function mockSubprocess(outcome: {
  exitCode?: number | null
  signal?: NodeJS.Signals | null
  stdout?: string
  stderr?: string
  throwOnSpawn?: Error
  onSpawn?: () => void
  specs?: { env?: Record<string, string> }[]
}): Context {
  const ctx = new Context()
  ctx.provide('subprocess', {
    resolveExecutable: (name: string) => Promise.resolve(name),
    spawn: (spec: { env?: Record<string, string> }) => {
      outcome.specs?.push(spec)
      outcome.onSpawn?.()
      if (outcome.throwOnSpawn !== undefined) throw outcome.throwOnSpawn
      const stdout = outcome.stdout
      const stderr = outcome.stderr
      return {
        done: Promise.resolve({
          exitCode: outcome.exitCode === undefined ? 0 : outcome.exitCode,
          signal: outcome.signal === undefined ? null : outcome.signal,
        }),
        collected: {
          ...stdout === undefined ? {} : { stdout: { readFrom: () => ({ text: stdout }) } },
          ...stderr === undefined ? {} : { stderr: { readFrom: () => ({ text: stderr }) } },
        },
      }
    },
  } as never)
  return ctx
}

describe('resolveConfig', () => {
  it('applies every default including inboxDir under bridgeRoot', () => {
    expect(resolveConfig({})).toEqual({
      bridgeRoot: 'D:\\hyk_sort\\workspace\\dewu-bridge',
      python: 'python',
      inboxDir: join('D:\\hyk_sort\\workspace\\dewu-bridge', 'out', 'inbox'),
      postCount: 3,
      waitTimeoutSec: 35,
      timeoutMs: 240_000,
      lockWaitMs: 180_000,
      lockRetryMs: 3_000,
      attachImages: 'auto',
    })
  })

  it('refuses an attachImages value outside the enum', () => {
    expect(() => resolveConfig({ attachImages: 'sometimes' }))
      .toThrow("attachImages must be 'auto', 'always', or 'never'")
  })
})

describe('parseBridgeJsonLine', () => {
  it('returns the last JSON object line and skips noise', () => {
    expect(parseBridgeJsonLine('not json\n{"ok":true,"n":1}\ntrailing'))
      .toEqual({ ok: true, n: 1 })
    expect(parseBridgeJsonLine('{broken\n{"ok":false}'))
      .toEqual({ ok: false })
    expect(parseBridgeJsonLine('')).toBeUndefined()
    expect(parseBridgeJsonLine('no object here')).toBeUndefined()
  })
})

describe('readManifest', () => {
  let dir: string | undefined

  afterEach(() => {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
    dir = undefined
  })

  it('keeps optional card fields and drops malformed entries', async () => {
    dir = mkdtempSync(join(tmpdir(), 'dewu-manifest-'))
    const path = join(dir, 'manifest.json')
    writeFileSync(path, JSON.stringify({
      empty: true,
      top5: [
        { rank: 1, title: 'a', price: '¥1', original_price: '¥2', sales: '3人', image_path: 'x.jpg' },
        { rank: 2, title: 'b', price: '¥3' },
        { title: 'no-rank' },
        null,
      ],
      post_top3: [],
    }))
    await expect(readManifest(path)).resolves.toEqual({
      empty: true,
      top5: [
        { rank: 1, title: 'a', price: '¥1', originalPrice: '¥2', sales: '3人', imagePath: 'x.jpg' },
        { rank: 2, title: 'b', price: '¥3' },
      ],
      postTop3: [],
    })
  })
})

describe('BridgeCliError', () => {
  it('records exit classification and optional blocked screenshot', () => {
    const withShot = new BridgeCliError('blocked', 2, '/tmp/blocked.png')
    expect(withShot.exitCode).toBe(2)
    expect(withShot.blockedScreenshot).toBe('/tmp/blocked.png')
    expect(withShot.deviceUnavailable).toBe(false)
    const device = new BridgeCliError('gone', 3, undefined, true)
    expect(device.deviceUnavailable).toBe(true)
    expect(device.blockedScreenshot).toBeUndefined()
  })
})

describe('warmUpAdbServer', () => {
  it('starts the daemon detached instead of through the managed subprocess seam', async () => {
    detachedSpawns.length = 0
    let managedSpawns = 0
    const ctx = mockSubprocess({ exitCode: 0, stdout: '', stderr: '', onSpawn: () => { managedSpawns += 1 } })
    await warmUpAdbServer(ctx, new AbortController().signal)
    // A managed spawn owns its target through a kill-on-close Job whose runner
    // waits for the Job to empty; the daemon outlives the call and would pin it.
    expect(managedSpawns).toBe(0)
    expect(detachedSpawns).toHaveLength(1)
    expect(detachedSpawns[0]?.args).toEqual(['start-server'])
    expect(detachedSpawns[0]?.options).toMatchObject({ detached: true, stdio: 'ignore' })
  })

  it('settles without throwing when the caller aborts before the child exits', async () => {
    detachedSpawns.length = 0
    const controller = new AbortController()
    controller.abort()
    const ctx = mockSubprocess({ exitCode: 0, stdout: '', stderr: '' })
    await expect(warmUpAdbServer(ctx, controller.signal)).resolves.toBeUndefined()
  })
})

describe('runBridgeSearch child environment', () => {
  it('forces UTF-8 stdio on bridge.py so non-ASCII diagnostics survive the pipe', async () => {
    const specs: { env?: Record<string, string> }[] = []
    const ctx = mockSubprocess({
      specs,
      exitCode: 0,
      stdout: JSON.stringify({ ok: true, run_id: 'r', run_dir: '/r', manifest: '/m' }),
      stderr: '',
    })
    await runBridgeSearch(ctx, resolved, new AbortController().signal, '/img.jpg', 0)
    expect(specs[0]?.env).toEqual({ PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' })
  })
})

describe('runBridgeSearch subprocess failures', () => {
  it('wraps a spawn throw as a start failure', async () => {
    const ctx = mockSubprocess({ throwOnSpawn: new Error('ENOENT') })
    await expect(runBridgeSearch(ctx, resolved, new AbortController().signal, '/img.jpg', 0))
      .rejects.toThrow(/could not start bridge\.py/)
  })

  it('treats missing collected streams as empty text', async () => {
    const ctx = mockSubprocess({
      exitCode: 2,
      // Neither stdout nor stderr collected → fallbacks to empty, then 'bridge.py 失败'
    })
    await expect(runBridgeSearch(ctx, resolved, new AbortController().signal, '/img.jpg', 0))
      .rejects.toThrow(/bridge\.py 失败/)
  })

  it('reports an unknown kill when exitCode is null without a signal name', async () => {
    const ctx = mockSubprocess({ exitCode: null, signal: null, stdout: '', stderr: '' })
    await expect(runBridgeSearch(ctx, resolved, new AbortController().signal, '/img.jpg', 0))
      .rejects.toThrow(/killed by signal \(unknown\)/)
  })

  it('fails when the caller signal is aborted after the child settles', async () => {
    const controller = new AbortController()
    const ctx = mockSubprocess({
      exitCode: 0,
      stdout: JSON.stringify({ ok: true, run_id: 'r', run_dir: '/r', manifest: '/m' }),
      stderr: '',
      onSpawn: () => { controller.abort() },
    })
    await expect(runBridgeSearch(ctx, resolved, controller.signal, '/img.jpg', 0))
      .rejects.toThrow(/aborted before completion/)
  })

  it('rejects immediately from delay when the signal is already aborted at entry', async () => {
    let abortedReads = 0
    const controller = new AbortController()
    const signal = controller.signal
    Object.defineProperty(signal, 'aborted', {
      configurable: true,
      get() {
        abortedReads += 1
        // Line 466 must see false; delay's already-aborted arm must see true.
        return abortedReads > 1
      },
    })
    const ctx = mockSubprocess({
      exitCode: 3,
      stdout: JSON.stringify({ ok: false, busy: true }),
      stderr: '',
    })
    await expect(runBridgeSearch(ctx, { ...resolved, lockWaitMs: 5_000 }, signal, '/img.jpg', 0))
      .rejects.toThrow(/aborted while waiting for the phone lock/)
  })
})

describe('parseBridgeJsonLine non-object JSON', () => {
  it('skips a JSON null line that begins with a brace-free token', () => {
    // `null` does not start with `{`; cover the no-match path beside valid objects.
    expect(parseBridgeJsonLine('null\ntrue')).toBeUndefined()
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})
