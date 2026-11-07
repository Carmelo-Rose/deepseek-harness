/**
 * One optional public-IPv4 observation at Host start.
 *
 * It runs only when `PRODUCT_COMPLIANCE_EGRESS_PROBE=1`, at most once per process. It requests
 * `https://api4.ipify.org/` only when the WeCom `fetch` is still the launch `fetch` and the
 * installed policy gives that URL and `qyapi.weixin.qq.com` the same route. An installed direct
 * route does not need a proxy dispatcher. No installed policy is not a direct route. It never
 * requests `qyapi.weixin.qq.com`.
 * @module @deepseek-ai/dsh-product-compliance/egress-probe
 */

import {
  describeInstalledProxyRoute,
  installedDispatcherIsGlobal,
  launchFetch,
  type ProxyRouteDescription,
} from '@deepseek-ai/dsh-http-proxy'

/** Why the probe stopped before the ipify request. */
type StopReason = 'fetch-replaced' | 'route-differs' | 'unconfirmed' | 'exception'

/** Written to stderr before any check, once the switch is exactly `1`. */
const CHECK_LINE = '出口诊断：即将检查'

/** Written to stderr immediately before the one ipify GET. */
const REQUEST_LINE = '出口诊断：即将请求'

/** Written to stderr when the probe promise rejects. The rejection value is not included. */
const ERROR_LINE = '出口诊断：异常'

const QYAPI = new URL('https://qyapi.weixin.qq.com/')
const IPIFY = new URL('https://api4.ipify.org/')
const TIMEOUT_MS = 5000
const MAX_BYTES = 64
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|[01]?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d?\d)$/

/** Hop fields that must agree. Credentials and the installed flag are not part of the comparison. */
type Hop =
  | { readonly kind: 'direct' }
  | { readonly kind: 'proxy'; readonly protocol: 'http' | 'https'; readonly host: string; readonly port: string }

type FailureReason = 'timeout' | 'redirect' | 'network' | 'status' | 'too-long' | 'invalid-ipv4'

type IpResult = { readonly kind: 'ok'; readonly ipv4: string } | { readonly kind: 'failed'; readonly reason: FailureReason }

/** Injected inputs. Production fills them from the process; tests supply fakes and make no connection. */
export interface EgressProbeInput {
  /** Receives the one result line. */
  readonly log: (line: string) => void
  /** The `fetch` the WeCom client calls. */
  readonly wecomFetch: typeof fetch
  /** `fetch` recorded at launch, or `undefined` when launch did not record one. */
  readonly launchFetch: typeof fetch | undefined
  /** The process `fetch` at the moment of the check. Called again immediately before the request. */
  readonly currentFetch: () => typeof fetch
  /** Whether undici's global dispatcher is the object this process installed. */
  readonly dispatcherIsGlobal: () => boolean | Promise<boolean>
  /**
   * Route of one URL under the installed policy. Must not open a connection.
   * `installed: true` means a policy is installed. A direct description without it is not a decision.
   */
  readonly describe: (url: URL) => ProxyRouteDescription & { readonly installed?: boolean }
}

let started = false

/**
 * Write one diagnostic line to stderr before returning.
 * The line starts with `出口诊断`, then an ISO-8601 time and the process id.
 * Callers pass a fixed sentence or the structured result. Error text is never appended.
 * @param body - the line, which already starts with `出口诊断`.
 */
function writeStderr(body: string): void {
  const rest = body.slice('出口诊断'.length)
  process.stderr.write(`出口诊断 time=${new Date().toISOString()} pid=${String(process.pid)}${rest}\n`)
}

/**
 * Start the probe when the environment switch is exactly `1`.
 * A second call in the same process does nothing. The returned promise is intentionally not exposed:
 * the caller must not wait on it. A rejection is written to stderr and not rethrown.
 * Any other switch value writes nothing.
 * @param log - receives the one result line for the Cordis logger.
 * @param wecomFetch - the `fetch` binding the WeCom client uses.
 */
export function probeEgressAtStartup(log: (line: string) => void, wecomFetch: typeof fetch): void {
  if (process.env.PRODUCT_COMPLIANCE_EGRESS_PROBE !== '1') return
  if (started) return
  started = true
  writeStderr(CHECK_LINE)
  void runEgressProbe({
    log,
    wecomFetch,
    launchFetch: launchFetch(),
    currentFetch: () => globalThis.fetch,
    dispatcherIsGlobal: installedDispatcherIsGlobal,
    describe: describeInstalledProxyRoute,
  }).catch((error: unknown) => {
    void error
    writeStderr(ERROR_LINE)
  })
}

function report(input: EgressProbeInput, body: string): void {
  writeStderr(body)
  input.log(body)
}

/**
 * Run the checks and, only when they pass, one ipify GET.
 * The result line goes to stderr and to `input.log`.
 * @param input - process observations and the fetch the checks cleared.
 * @returns when the one result line has been written.
 */
export async function runEgressProbe(input: EgressProbeInput): Promise<void> {
  const opened = await openProbe(input)
  if (opened.kind === 'stop') {
    report(input, opened.line)
    return
  }
  if (input.currentFetch() !== opened.fetch) {
    report(input, stopLine('fetch-replaced'))
    return
  }
  const outcome = await readIp(opened.fetch)
  const changed = confirmChanged(input, opened.hop)
  report(input, resultLine(opened.hop, outcome, changed))
}

function stopLine(reason: StopReason, detail?: string): string {
  return `出口诊断 outcome=stopped reason=${reason}${detail === undefined ? '' : ` ${detail}`}`
}

async function openProbe(
  input: EgressProbeInput,
): Promise<{ readonly kind: 'stop'; readonly line: string } | { readonly kind: 'go'; readonly hop: Hop; readonly fetch: typeof fetch }> {
  try {
    const remembered = input.launchFetch
    if (remembered === undefined) return { kind: 'stop', line: stopLine('unconfirmed', 'basis=no-launch-fetch') }
    const current = input.currentFetch()
    if (input.wecomFetch !== remembered || current !== remembered) return { kind: 'stop', line: stopLine('fetch-replaced') }
    const qyapi = input.describe(QYAPI)
    const ipify = input.describe(IPIFY)
    if (qyapi.installed !== true || ipify.installed !== true) return { kind: 'stop', line: stopLine('unconfirmed', 'basis=no-policy') }
    const qyapiHop = hop(qyapi)
    const ipifyHop = hop(ipify)
    if (!sameHop(qyapiHop, ipifyHop)) {
      return { kind: 'stop', line: stopLine('route-differs', `qyapi=${summarize(qyapiHop)} ipify=${summarize(ipifyHop)}`) }
    }
    if (qyapiHop.kind === 'proxy') {
      const dispatcherOk = await input.dispatcherIsGlobal()
      if (!dispatcherOk) return { kind: 'stop', line: stopLine('unconfirmed', 'basis=dispatcher') }
    }
    return { kind: 'go', hop: qyapiHop, fetch: current }
  } catch (error: unknown) {
    // A thrown fetch, route, or dispatcher check is not a route. The caller logs it without the thrown text.
    void error
    return { kind: 'stop', line: stopLine('exception') }
  }
}

function confirmChanged(input: EgressProbeInput, before: Hop): boolean {
  try {
    return !sameHop(before, hop(input.describe(QYAPI))) || !sameHop(before, hop(input.describe(IPIFY)))
  } catch (error: unknown) {
    // The request already happened. Losing the route afterwards invalidates the address.
    void error
    return true
  }
}

function hop(route: ProxyRouteDescription): Hop {
  if (route.kind === 'direct') return { kind: 'direct' }
  return { kind: 'proxy', protocol: route.protocol, host: route.host, port: route.port }
}

function sameHop(left: Hop, right: Hop): boolean {
  if (left.kind === 'direct' || right.kind === 'direct') return left.kind === right.kind
  return left.protocol === right.protocol && left.host === right.host && left.port === right.port
}

function summarize(route: Hop): string {
  return route.kind === 'direct' ? 'direct' : `${route.protocol} ${route.host}:${route.port}`
}

function resultLine(route: Hop, outcome: IpResult, changed: boolean): string {
  const dispatcher = route.kind === 'direct' ? 'none' : 'same'
  const head = `出口诊断 outcome=${changed ? 'invalid' : outcome.kind} route=${summarize(route)} dispatcher=${dispatcher} fetch=same routeChanged=${changed ? 'yes' : 'no'}`
  if (changed) return `${head} reason=route-changed`
  if (outcome.kind === 'ok') return `${head} ipv4=${outcome.ipv4}`
  return `${head} reason=${outcome.reason}`
}

async function readIp(fetchImpl: typeof fetch): Promise<IpResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, TIMEOUT_MS)
  timer.unref()
  writeStderr(REQUEST_LINE)
  try {
    const response = await fetchImpl(IPIFY, {
      method: 'GET',
      redirect: 'error',
      credentials: 'omit',
      signal: controller.signal,
    })
    if (response.status >= 300 && response.status < 400) return { kind: 'failed', reason: 'redirect' }
    if (!response.ok) return { kind: 'failed', reason: 'status' }
    const body = await readAtMost(response, MAX_BYTES)
    if (body.limited) return { kind: 'failed', reason: 'too-long' }
    const text = body.text.trim()
    if (!IPV4.test(text)) return { kind: 'failed', reason: 'invalid-ipv4' }
    return { kind: 'ok', ipv4: text }
  } catch (error: unknown) {
    return { kind: 'failed', reason: classify(error) }
  } finally {
    clearTimeout(timer)
  }
}

function classify(error: unknown): 'timeout' | 'redirect' | 'network' {
  if (error instanceof Error && error.name === 'AbortError') return 'timeout'
  if (error instanceof Error && error.message.toLowerCase().includes('redirect')) return 'redirect'
  return 'network'
}

async function readAtMost(
  response: Response,
  limit: number,
): Promise<{ readonly limited: true } | { readonly limited: false; readonly text: string }> {
  const body = response.body
  if (body === null) return { limited: false, text: '' }
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  let tooLong = false
  try {
    while (true) {
      const step = await reader.read()
      if (step.done) break
      total += step.value.byteLength
      if (total > limit) {
        tooLong = true
        break
      }
      chunks.push(step.value)
    }
  } finally {
    try {
      await reader.cancel()
    } catch (error: unknown) {
      // Cancel can reject after the length verdict is already known. The verdict stands.
      void error
    }
  }
  if (tooLong) return { limited: true }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { limited: false, text: new TextDecoder().decode(merged) }
}
