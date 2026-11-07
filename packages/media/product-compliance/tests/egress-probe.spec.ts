/**
 * The egress probe is exercised with injected fetch and route functions.
 * `globalThis.fetch` is stubbed to throw, and every case asserts it was not called.
 */
import { describeInstalledProxyRoute, installedDispatcherIsGlobal, launchFetch } from '@deepseek-ai/dsh-http-proxy'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { probeEgressAtStartup, runEgressProbe, type EgressProbeInput } from '../src/egress-probe.ts'

vi.mock('@deepseek-ai/dsh-http-proxy', () => ({
  describeInstalledProxyRoute: vi.fn(() => {
    throw new Error('installed route should not be read when the starter stops first')
  }),
  installedDispatcherIsGlobal: vi.fn(async () => false),
  launchFetch: vi.fn(() => undefined),
}))

const IPIFY = 'https://api4.ipify.org/'
const QYAPI = 'https://qyapi.weixin.qq.com/'
/** Just past the probe's five-second abort. */
const TIMEOUT_WAIT = 5000
const SECRET_USER = 'ops-user'
const SECRET_PASSWORD = 's3cret-token'
const SAMPLE_IP = '203.0.113.8'

let externalCalls = 0
let stderrText = ''

const STAMP = new RegExp(String.raw`^出口诊断 time=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z pid=${process.pid}(.*)$`)

function stderrBodies(): string[] {
  return stderrText.split('\n').filter(line => line.startsWith('出口诊断')).map((line) => {
    const match = STAMP.exec(line)
    expect(match, line).not.toBeNull()
    return match?.[1] ?? ''
  })
}

beforeEach(() => {
  externalCalls = 0
  stderrText = ''
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
    stderrText += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
    return true
  })
  vi.stubGlobal('fetch', () => {
    externalCalls += 1
    throw new Error('external fetch')
  })
})

afterEach(() => {
  try {
    expect(externalCalls).toBe(0)
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.useRealTimers()
  }
})

function harness(fetchImpl?: typeof fetch): {
  lines: string[]
  requests: ReturnType<typeof vi.fn<typeof fetch>>
  input: EgressProbeInput
  described: URL[]
} {
  const lines: string[] = []
  const described: URL[] = []
  const requests = vi.fn<typeof fetch>(fetchImpl ?? (async () => new Response(`${SAMPLE_IP}\n`)))
  const input: EgressProbeInput = {
    log: (line) => { lines.push(line) },
    wecomFetch: requests,
    launchFetch: requests,
    currentFetch: () => requests,
    dispatcherIsGlobal: async () => true,
    describe: (url) => {
      described.push(url)
      return installedDirect()
    },
  }
  return { lines, requests, input, described }
}

function proxy(port = '9') {
  return { kind: 'proxy' as const, protocol: 'http' as const, host: '127.0.0.1', port, authenticated: true, installed: true }
}

function installedDirect() {
  return { kind: 'direct' as const, installed: true }
}

describe('probeEgressAtStartup', () => {
  it('does nothing unless the switch is exactly 1', () => {
    const lines: string[] = []
    probeEgressAtStartup((line) => { lines.push(line) }, globalThis.fetch)
    vi.stubEnv('PRODUCT_COMPLIANCE_EGRESS_PROBE', 'true')
    probeEgressAtStartup((line) => { lines.push(line) }, globalThis.fetch)
    expect(lines).toEqual([])
    expect(stderrText).not.toContain('出口诊断')
    expect(installedDispatcherIsGlobal).not.toHaveBeenCalled()
  })

  it('stops once without a request when the process cannot prove the route', async () => {
    vi.stubEnv('PRODUCT_COMPLIANCE_EGRESS_PROBE', '1')
    const lines: string[] = []
    probeEgressAtStartup((line) => { lines.push(line) }, globalThis.fetch)
    probeEgressAtStartup((line) => { lines.push(line) }, globalThis.fetch)
    await vi.waitFor(() => { expect(lines).toEqual(['出口诊断 outcome=stopped reason=unconfirmed basis=no-launch-fetch']) })
    expect(stderrBodies()).toEqual(['：即将检查', ' outcome=stopped reason=unconfirmed basis=no-launch-fetch'])
    expect(stderrText).not.toContain('即将请求')
    expect(describeInstalledProxyRoute).not.toHaveBeenCalled()
    expect(launchFetch).toHaveBeenCalled()
  })

  it('writes check, request, and the result to stderr in that order', async () => {
    vi.resetModules()
    vi.stubEnv('PRODUCT_COMPLIANCE_EGRESS_PROBE', '1')
    const localFetch = vi.fn<typeof fetch>(async () => new Response(`${SAMPLE_IP}\n`))
    vi.stubGlobal('fetch', localFetch)
    const probe = await import('../src/egress-probe.ts')
    const proxy = await import('@deepseek-ai/dsh-http-proxy')
    vi.mocked(proxy.launchFetch).mockReturnValue(localFetch)
    vi.mocked(proxy.installedDispatcherIsGlobal).mockResolvedValue(true)
    vi.mocked(proxy.describeInstalledProxyRoute).mockReturnValue({ kind: 'direct', installed: true })
    const lines: string[] = []
    probe.probeEgressAtStartup((line) => { lines.push(line) }, localFetch)
    await vi.waitFor(() => { expect(lines).toHaveLength(1) })
    expect(stderrBodies()).toEqual([
      '：即将检查',
      '：即将请求',
      ` outcome=ok route=direct dispatcher=none fetch=same routeChanged=no ipv4=${SAMPLE_IP}`,
    ])
    expect(lines[0]).toBe(`出口诊断 outcome=ok route=direct dispatcher=none fetch=same routeChanged=no ipv4=${SAMPLE_IP}`)
    expect(localFetch).toHaveBeenCalledTimes(1)
  })

  it('writes an exception line and does not reject out of the starter', async () => {
    vi.resetModules()
    vi.stubEnv('PRODUCT_COMPLIANCE_EGRESS_PROBE', '1')
    const unhandled: unknown[] = []
    const onUnhandled = (error: unknown): void => { unhandled.push(error) }
    process.on('unhandledRejection', onUnhandled)
    try {
      const probe = await import('../src/egress-probe.ts')
      probe.probeEgressAtStartup(() => {
        throw new Error(`http://${SECRET_USER}:${SECRET_PASSWORD}@127.0.0.1:9`)
      }, globalThis.fetch)
      await vi.waitFor(() => { expect(stderrText).toContain('：异常') })
      expect(stderrBodies()[0]).toBe('：即将检查')
      expect(stderrText).not.toContain('即将请求')
      expect(stderrText).not.toContain(SECRET_USER)
      expect(stderrText).not.toContain(SECRET_PASSWORD)
      await new Promise<void>((resolve) => { setImmediate(resolve) })
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })
})

describe('runEgressProbe', () => {
  it('records one direct address when no proxy dispatcher is stored', async () => {
    const { lines, requests, input, described } = harness()
    let dispatcherReads = 0
    await runEgressProbe({
      ...input,
      dispatcherIsGlobal: () => {
        dispatcherReads += 1
        return false
      },
    })
    expect(lines).toEqual([
      `出口诊断 outcome=ok route=direct dispatcher=none fetch=same routeChanged=no ipv4=${SAMPLE_IP}`,
    ])
    expect(requests).toHaveBeenCalledTimes(1)
    expect(dispatcherReads).toBe(0)
    expect(described.map(url => url.href)).toEqual([QYAPI, IPIFY, QYAPI, IPIFY])
    expect(JSON.stringify(requests.mock.calls)).not.toContain('qyapi')
  })

  it('stops a proxy route when the installed dispatcher is no longer global', async () => {
    const { lines, requests, input, described } = harness()
    await runEgressProbe({
      ...input,
      dispatcherIsGlobal: () => false,
      describe: (url) => {
        described.push(url)
        return proxy()
      },
    })
    expect(lines).toEqual(['出口诊断 outcome=stopped reason=unconfirmed basis=dispatcher'])
    expect(requests).not.toHaveBeenCalled()
    expect(described.map(url => url.href)).toEqual([QYAPI, IPIFY])
  })

  it('does not treat a missing policy as direct', async () => {
    const { lines, requests, input } = harness()
    await runEgressProbe({
      ...input,
      describe: () => ({ kind: 'direct' }),
    })
    expect(lines).toEqual(['出口诊断 outcome=stopped reason=unconfirmed basis=no-policy'])
    expect(requests).not.toHaveBeenCalled()
  })

  it('stops when launch did not record fetch', async () => {
    const { lines, requests, input, described } = harness()
    await runEgressProbe({ ...input, launchFetch: undefined })
    expect(lines).toEqual(['出口诊断 outcome=stopped reason=unconfirmed basis=no-launch-fetch'])
    expect(requests).not.toHaveBeenCalled()
    expect(described).toEqual([])
  })

  it('stops when WeCom fetch is not the launch fetch', async () => {
    const { lines, requests, input, described } = harness()
    const other: typeof fetch = async () => new Response(SAMPLE_IP)
    await runEgressProbe({ ...input, wecomFetch: other })
    expect(lines).toEqual(['出口诊断 outcome=stopped reason=fetch-replaced'])
    expect(requests).not.toHaveBeenCalled()
    expect(described).toEqual([])
  })

  it('stops when the current global fetch is not the launch fetch', async () => {
    const { lines, requests, input } = harness()
    const other: typeof fetch = async () => new Response(SAMPLE_IP)
    await runEgressProbe({ ...input, currentFetch: () => other })
    expect(lines).toEqual(['出口诊断 outcome=stopped reason=fetch-replaced'])
    expect(requests).not.toHaveBeenCalled()
  })

  it('stops when the global fetch changes after the route check and before the request', async () => {
    const { lines, requests, input } = harness()
    const other: typeof fetch = async () => new Response(SAMPLE_IP)
    let reads = 0
    await runEgressProbe({
      ...input,
      currentFetch: () => {
        reads += 1
        return reads === 1 ? requests : other
      },
    })
    expect(lines).toEqual(['出口诊断 outcome=stopped reason=fetch-replaced'])
    expect(requests).not.toHaveBeenCalled()
    expect(reads).toBe(2)
  })

  it('stops when the two targets would use different routes', async () => {
    const mismatches = [
      (url: URL) => url.hostname === 'qyapi.weixin.qq.com' ? proxy('9') : proxy('10'),
      (url: URL) => url.hostname === 'qyapi.weixin.qq.com' ? proxy('9') : installedDirect(),
      (url: URL) => url.hostname === 'qyapi.weixin.qq.com'
        ? { kind: 'proxy' as const, protocol: 'https' as const, host: 'proxy.example', port: '443', authenticated: false, installed: true }
        : proxy('9'),
      (url: URL) => url.hostname === 'qyapi.weixin.qq.com' ? proxy('9') : { ...proxy('9'), host: '10.0.0.8' },
    ]
    for (const describe of mismatches) {
      const { lines, requests, input, described } = harness()
      await runEgressProbe({ ...input, describe: (url) => { described.push(url); return describe(url) } })
      expect(lines[0]).toContain('outcome=stopped reason=route-differs')
      expect(lines[0]).not.toContain('authenticated')
      expect(requests).not.toHaveBeenCalled()
      expect(described.map(url => url.href)).toEqual([QYAPI, IPIFY])
    }
  })

  it('stops when the route cannot be read', async () => {
    const { lines, requests, input } = harness()
    await runEgressProbe({
      ...input,
      describe: () => { throw new Error(`route ${SECRET_USER}:${SECRET_PASSWORD}`) },
    })
    expect(lines).toEqual(['出口诊断 outcome=stopped reason=exception'])
    expect(lines.join('\n')).not.toContain(SECRET_USER)
    expect(lines.join('\n')).not.toContain(SECRET_PASSWORD)
    expect(requests).not.toHaveBeenCalled()
  })

  it('stops when the proxy dispatcher check throws', async () => {
    const { lines, requests, input } = harness()
    await runEgressProbe({
      ...input,
      dispatcherIsGlobal: () => { throw new Error(`proxy ${SECRET_USER}:${SECRET_PASSWORD}`) },
      describe: () => proxy(),
    })
    expect(lines).toEqual(['出口诊断 outcome=stopped reason=exception'])
    expect(lines.join('\n')).not.toContain(SECRET_USER)
    expect(lines.join('\n')).not.toContain(SECRET_PASSWORD)
    expect(requests).not.toHaveBeenCalled()
  })

  it('records a direct ipify address when every check agrees', async () => {
    const { lines, requests, input, described } = harness()
    await runEgressProbe(input)
    expect(lines).toEqual([
      `出口诊断 outcome=ok route=direct dispatcher=none fetch=same routeChanged=no ipv4=${SAMPLE_IP}`,
    ])
    expect(requests).toHaveBeenCalledTimes(1)
    const [url, init] = requests.mock.calls[0] ?? []
    expect(url instanceof URL ? url.href : undefined).toBe(IPIFY)
    expect(init).toMatchObject({ method: 'GET', redirect: 'error', credentials: 'omit' })
    expect(init?.headers).toBeUndefined()
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    expect(JSON.stringify(requests.mock.calls)).not.toContain('qyapi')
    expect(described.map(url => url.href)).toEqual([QYAPI, IPIFY, QYAPI, IPIFY])
  })

  it('logs only the proxy protocol, host, and port', async () => {
    const { lines, requests, input } = harness()
    await runEgressProbe({
      ...input,
      describe: () => proxy(),
    })
    expect(lines).toEqual([
      `出口诊断 outcome=ok route=http 127.0.0.1:9 dispatcher=same fetch=same routeChanged=no ipv4=${SAMPLE_IP}`,
    ])
    expect(lines.join('\n')).not.toContain(SECRET_USER)
    expect(lines.join('\n')).not.toContain(SECRET_PASSWORD)
    expect(lines.join('\n')).not.toContain('authenticated')
    expect(requests).toHaveBeenCalledTimes(1)
  })

  it('invalidates the address when the route changes after the request', async () => {
    const { lines, requests, input } = harness()
    let reads = 0
    await runEgressProbe({
      ...input,
      describe: () => {
        reads += 1
        return reads <= 2 ? installedDirect() : proxy()
      },
    })
    expect(lines).toEqual([
      '出口诊断 outcome=invalid route=direct dispatcher=none fetch=same routeChanged=yes reason=route-changed',
    ])
    expect(lines.join('\n')).not.toContain(SAMPLE_IP)
    expect(requests).toHaveBeenCalledTimes(1)
  })

  it('invalidates a failed request when the route changes afterwards', async () => {
    const { lines, requests, input } = harness(async () => { throw new Error('socket') })
    let reads = 0
    await runEgressProbe({
      ...input,
      describe: () => {
        reads += 1
        return reads <= 2 ? installedDirect() : proxy()
      },
    })
    expect(lines).toEqual([
      '出口诊断 outcome=invalid route=direct dispatcher=none fetch=same routeChanged=yes reason=route-changed',
    ])
    expect(requests).toHaveBeenCalledTimes(1)
  })

  it('invalidates the address when the route cannot be reread', async () => {
    const { lines, input } = harness()
    let reads = 0
    await runEgressProbe({
      ...input,
      describe: () => {
        reads += 1
        if (reads > 2) throw new Error(`later ${SECRET_PASSWORD}`)
        return installedDirect()
      },
    })
    expect(lines).toEqual([
      '出口诊断 outcome=invalid route=direct dispatcher=none fetch=same routeChanged=yes reason=route-changed',
    ])
    expect(lines.join('\n')).not.toContain(SAMPLE_IP)
    expect(lines.join('\n')).not.toContain(SECRET_PASSWORD)
  })

  it('fails a redirect without following it or logging the error', async () => {
    const { lines, requests, input } = harness(async () => {
      throw new Error(`unexpected redirect via http://${SECRET_USER}:${SECRET_PASSWORD}@127.0.0.1:9`)
    })
    await runEgressProbe(input)
    expect(lines).toEqual([
      '出口诊断 outcome=failed route=direct dispatcher=none fetch=same routeChanged=no reason=redirect',
    ])
    expect(lines.join('\n')).not.toContain(SECRET_USER)
    expect(lines.join('\n')).not.toContain(SECRET_PASSWORD)
    expect(requests).toHaveBeenCalledTimes(1)
  })

  it('fails an HTTP redirect response without reading it as an address', async () => {
    const { lines, requests, input } = harness(async () => new Response(SAMPLE_IP, { status: 302 }))
    await runEgressProbe(input)
    expect(lines).toEqual([
      '出口诊断 outcome=failed route=direct dispatcher=none fetch=same routeChanged=no reason=redirect',
    ])
    expect(lines.join('\n')).not.toContain(SAMPLE_IP)
    expect(requests).toHaveBeenCalledTimes(1)
  })

  it('fails a non-ok response without logging the body', async () => {
    const { lines, input } = harness(async () => new Response(SAMPLE_IP, { status: 500 }))
    await runEgressProbe(input)
    expect(lines).toEqual([
      '出口诊断 outcome=failed route=direct dispatcher=none fetch=same routeChanged=no reason=status',
    ])
    expect(lines.join('\n')).not.toContain(SAMPLE_IP)
  })

  it('fails when the body is longer than 64 bytes', async () => {
    const { lines, input } = harness(async () => new Response(new Uint8Array(65).fill(0x31)))
    await runEgressProbe(input)
    expect(lines).toEqual([
      '出口诊断 outcome=failed route=direct dispatcher=none fetch=same routeChanged=no reason=too-long',
    ])
  })

  it('keeps the too-long verdict when cancelling the body throws', async () => {
    const { lines, input } = harness(async () => {
      const response = new Response(new Uint8Array(65).fill(0x31))
      const reader = response.body?.getReader()
      if (reader === undefined) throw new Error('missing body')
      Object.defineProperty(response, 'body', {
        value: {
          getReader: () => ({
            read: () => reader.read(),
            cancel: () => Promise.reject(new Error('cancel failed')),
          }),
        },
      })
      return response
    })
    await runEgressProbe(input)
    expect(lines).toEqual([
      '出口诊断 outcome=failed route=direct dispatcher=none fetch=same routeChanged=no reason=too-long',
    ])
  })

  it('fails an illegal or empty address and accepts the octet bounds', async () => {
    const cases = ['', '1.2.3', '1.2.3.4.5', '256.1.1.1', '999.1.1.1', new Uint8Array(64).fill(0x31)]
    for (const body of cases) {
      const { lines, input } = harness(async () => new Response(body))
      await runEgressProbe(input)
      expect(lines).toEqual([
        '出口诊断 outcome=failed route=direct dispatcher=none fetch=same routeChanged=no reason=invalid-ipv4',
      ])
    }
    for (const body of ['0.0.0.0', '255.255.255.255', `  ${SAMPLE_IP}  `]) {
      const { lines, input } = harness(async () => new Response(body))
      await runEgressProbe(input)
      expect(lines[0]).toContain('outcome=ok')
      expect(lines[0]).toContain(`ipv4=${body.trim()}`)
    }
  })

  it('fails a timeout from the abort signal and does not retry', async () => {
    vi.useFakeTimers()
    const { lines, requests, input } = harness((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        const error = new Error('The operation was aborted')
        error.name = 'AbortError'
        reject(error)
      })
    }))
    const pending = runEgressProbe(input)
    await vi.advanceTimersByTimeAsync(TIMEOUT_WAIT)
    await pending
    expect(lines).toEqual([
      '出口诊断 outcome=failed route=direct dispatcher=none fetch=same routeChanged=no reason=timeout',
    ])
    expect(requests).toHaveBeenCalledTimes(1)
  })

  it('fails a network error without logging the thrown text', async () => {
    const { lines, requests, input } = harness(() => { throw SECRET_PASSWORD })
    await runEgressProbe(input)
    expect(lines).toEqual([
      '出口诊断 outcome=failed route=direct dispatcher=none fetch=same routeChanged=no reason=network',
    ])
    expect(lines.join('\n')).not.toContain(SECRET_PASSWORD)
    expect(requests).toHaveBeenCalledTimes(1)
  })

  it('fails when the response body is missing', async () => {
    const { lines, input } = harness(async () => {
      const response = new Response(SAMPLE_IP)
      Object.defineProperty(response, 'body', { value: null })
      return response
    })
    await runEgressProbe(input)
    expect(lines).toEqual([
      '出口诊断 outcome=failed route=direct dispatcher=none fetch=same routeChanged=no reason=invalid-ipv4',
    ])
    expect(lines.join('\n')).not.toContain(SAMPLE_IP)
  })
})
