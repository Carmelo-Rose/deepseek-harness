/**
 * Parent acceptance driver for the drain-gate test entry.
 * It is not a `dsh` profile, package bin, or `build:artifacts` output.
 * The stop is the existing parent IPC message. This file does not add an
 * environment variable, CLI flag, or profile configuration, and it does not
 * read `profileShutdownTestHold` from any of those.
 */
import { fork, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readdir } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { PROXY_ENV_NAMES } from '@deepseek-ai/dsh-http-proxy/src/policy.ts'
import { SessionId } from '@deepseek-ai/dsh-session'
import { SHARE_DELIVERIES_PATH } from '../../../../packages/media/product-compliance/src/gateway-share.ts'
import { RULES_VERSION } from '../../../../packages/media/product-compliance/src/rules.ts'
import type { ComplianceReport, ComplianceReportId } from '../../../../packages/media/product-compliance/src/types.ts'
import { PARENT_GRACEFUL_STOP_TYPE, PARENT_IPC_SHUTDOWN_ENV } from '../../src/parent-ipc-shutdown.ts'
import {
  DRAIN_GATE_LISTENING_PREFIX, DRAIN_GATE_READY_LINE, DRAIN_GATE_RELEASE_LINE,
} from './hold.ts'

/** Child handle the acceptance stop is allowed to use. */
export interface DrainStopTarget {
  /** Send one parent IPC message. @param message - the exact graceful-stop object. @returns whether the channel accepted it. */
  send(message: { readonly type: typeof PARENT_GRACEFUL_STOP_TYPE }): boolean
}

/** The only acceptance stop. Windows and every other platform use this message. */
export interface AcceptanceStop {
  readonly kind: 'parent-ipc'
  readonly message: { readonly type: typeof PARENT_GRACEFUL_STOP_TYPE }
}

/** Process stops that do not reach the drain gate on Windows. */
export const WINDOWS_REFUSED_STOPS = ['SIGTERM', 'SIGINT', 'SIGKILL', 'Stop-Process', 'taskkill'] as const

const entryPath = fileURLToPath(new URL('./entry.ts', import.meta.url))
const tsconfigPath = fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url))

/**
 * Select the acceptance stop for one platform.
 * `win32` and every other platform use the same parent IPC message.
 * An OS signal is not an acceptance stop.
 * @param platform - `win32` or the platform where the parent is running.
 * @returns the exact `{type:'dsh-graceful-stop'}` message.
 */
export function acceptanceStop(platform: NodeJS.Platform): AcceptanceStop {
  switch (platform) {
    case 'win32':
      return { kind: 'parent-ipc', message: { type: PARENT_GRACEFUL_STOP_TYPE } }
    default:
      return parentIpcStop()
  }
}

/**
 * Reject a Windows process stop that cannot enter the drain gate.
 * @param platform - injected platform. Only `win32` rejects.
 * @param action - the stop the caller proposed.
 * @throws when `platform` is `win32` and `action` is one of {@link WINDOWS_REFUSED_STOPS}.
 */
export function refuseWindowsProcessStop(platform: NodeJS.Platform, action: string): void {
  if (platform !== 'win32') return
  if (!(WINDOWS_REFUSED_STOPS as readonly string[]).includes(action)) return
  throw new Error(`drain gate refuses ${action} on win32; the parent sends ${PARENT_GRACEFUL_STOP_TYPE}`)
}

/**
 * Send the acceptance stop. This does not signal the child.
 * @param child - forked test entry with an IPC channel.
 * @param platform - `win32` selects the Windows arm; any other value selects the same message.
 * @throws when the IPC channel does not accept the message.
 */
export function deliverAcceptanceStop(child: DrainStopTarget, platform: NodeJS.Platform): void {
  sendParentStop(child, acceptanceStop(platform))
}

/** Options for one acceptance run. */
export interface DrainGateParentOptions {
  /** Empty private data directory. Not the official home. */
  readonly root: string
  /** Existing share token. It is not a latch switch. */
  readonly token: string
  /** Existing gateway user. It is not a latch switch. */
  readonly user: string
  /** Platform whose stop arm to use. The default is this process. */
  readonly platform?: NodeJS.Platform
  /** How many unique probe ids to post after READY. The default is 3. */
  readonly probeCount?: number
  /** Receives child stdout and stderr when the driver is started from a terminal. */
  readonly mirror?: NodeJS.WritableStream
}

/** Evidence from one acceptance run that reached exit 0. */
export interface DrainGateParentResult {
  readonly listening: { readonly pid: number; readonly port: number }
  readonly ready: { readonly pid: number; readonly port: number }
  readonly controlId: string
  readonly probeIds: readonly string[]
  readonly controlStatus: number
  readonly controlBody: unknown
  readonly probes: readonly { readonly id: string; readonly status: number; readonly body: unknown }[]
  readonly exitCode: number | null
  readonly signal: NodeJS.Signals | null
  readonly reportKeys: readonly string[]
  readonly deliveryKeys: readonly string[]
  readonly residue: readonly string[]
  readonly logs: string
}

/**
 * Fork the test entry, stop it with parent IPC, and check recipient storage.
 * Timeouts fail the run. A hung child is killed only after that failure is recorded.
 * @param options - data directory, existing share identity, and the stop platform.
 * @returns the listening line, the ready line, each response, and the table keys.
 * @throws when a required event, status, exit code, or storage key is wrong.
 */
export async function runDrainGateParent(options: DrainGateParentOptions): Promise<DrainGateParentResult> {
  const platform = options.platform ?? process.platform
  const probeCount = options.probeCount ?? 3
  const stdout: Buffer[] = []
  const stderr: Buffer[] = []
  const logs = (): string => `stdout:\n${Buffer.concat(stdout).toString('utf8')}\nstderr:\n${Buffer.concat(stderr).toString('utf8')}`
  let child: ChildProcess | undefined
  try {
    const hosted = fork(entryPath, [options.root], {
      execArgv: ['--import', import.meta.resolve('tsx/esm')],
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
      env: childEnv(options.root, options.user, options.token),
    })
    child = hosted
    hosted.stdout?.on('data', (chunk: Buffer) => {
      stdout.push(chunk)
      options.mirror?.write(chunk)
    })
    hosted.stderr?.on('data', (chunk: Buffer) => {
      stderr.push(chunk)
      options.mirror?.write(chunk)
    })
    const listening = await waitForGate(hosted, stdout, DRAIN_GATE_LISTENING_PREFIX, logs)
    if (listening.pid !== hosted.pid) throw new Error(`LISTENING pid ${String(listening.pid)} is not the child\n${logs()}`)
    const controlId = randomUUID()
    const stored = await postReport(listening.port, controlId, options.token)
    if (stored.status !== 200 || !sameJson(stored.body, { ok: true })) {
      throw new Error(`control post returned ${String(stored.status)} ${JSON.stringify(stored.body)}\n${logs()}`)
    }
    const readyWait = waitForGate(hosted, stdout, DRAIN_GATE_READY_LINE, logs)
    deliverAcceptanceStop(hosted, platform)
    const ready = await readyWait
    if (ready.pid !== listening.pid || ready.port !== listening.port) {
      throw new Error(`READY ${String(ready.pid)}:${String(ready.port)} does not match LISTENING\n${logs()}`)
    }
    const probeIds = Array.from({ length: probeCount }, () => randomUUID())
    const probes: { id: string; status: number; body: unknown }[] = []
    for (const id of probeIds) {
      const response = await postReport(ready.port, id, options.token)
      probes.push({ id, status: response.status, body: response.body })
      if (response.status !== 503 || !sameJson(response.body, { error: 'recipient_unavailable', reason: 'recipient_unavailable' })) {
        throw new Error(`probe ${id} returned ${String(response.status)} ${JSON.stringify(response.body)}\n${logs()}`)
      }
    }
    if (hosted.stdin === null) throw new Error('drain gate child has no stdin')
    hosted.stdin.write(`${DRAIN_GATE_RELEASE_LINE}\n`)
    const [exitCode, signal] = await waitForExit(hosted, logs)
    if (exitCode !== 0 || signal !== null) throw new Error(`child exit ${String(exitCode)} signal ${String(signal)}\n${logs()}`)
    if (logs().includes(options.token)) throw new Error('child logs include the share token')
    const storage = join(options.root, 'storage')
    const residue = (await readdir(storage)).filter(name => name.endsWith('.tmp') || name.endsWith('.lock'))
    if (residue.length > 0) throw new Error(`storage residue ${residue.join(',')}`)
    const reportKeys = tableKeys(join(storage, 'product_compliance.json'), 'reports')
    const deliveryKeys = tableKeys(join(storage, 'product_compliance_delivery.json'), 'deliveries')
    if (!reportKeys.includes(controlId) || !deliveryKeys.includes(controlId)) {
      throw new Error('control id is missing from recipient storage')
    }
    for (const id of probeIds) {
      if (reportKeys.includes(id) || deliveryKeys.includes(id)) throw new Error(`probe ${id} was stored`)
    }
    return {
      listening, ready, controlId, probeIds, controlStatus: stored.status, controlBody: stored.body, probes,
      exitCode, signal, reportKeys, deliveryKeys, residue, logs: logs(),
    }
  } finally {
    if (child !== undefined && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await once(child, 'exit')
    }
  }
}

/** @returns the exact parent graceful-stop message. */
function parentIpcStop(): AcceptanceStop {
  return { kind: 'parent-ipc', message: { type: PARENT_GRACEFUL_STOP_TYPE } }
}

/**
 * @param child - forked entry.
 * @param stop - acceptance stop selected for this platform.
 * @throws when `send` returns false.
 */
function sendParentStop(child: DrainStopTarget, stop: AcceptanceStop): void {
  const sent = child.send(stop.message)
  if (!sent) throw new Error('parent IPC send failed')
}

const OMITTED_CHILD_ENV = new Set<string>([
  ...PROXY_ENV_NAMES,
  'DEEPSEEK_API_KEY',
  'DEEPSEEK_BASE_URL',
  'NODE_OPTIONS',
  'NODE_CHANNEL_FD',
  'PRODUCT_COMPLIANCE_EGRESS_PROBE',
])

/**
 * @param root - private data directory.
 * @param user - existing gateway user.
 * @param token - existing share token.
 * @returns the child environment. The parent-stop switch is the existing one.
 */
function childEnv(root: string, user: string, token: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string' && !OMITTED_CHILD_ENV.has(key)) env[key] = value
  }
  env.DSH_HOME = root
  env.DSH_GATEWAY_USER = user
  env.DSH_GATEWAY_SHARE_TOKEN = token
  env[PARENT_IPC_SHUTDOWN_ENV] = '1'
  env.TSX_TSCONFIG_PATH = tsconfigPath
  return env
}

/**
 * @param port - listening loopback port.
 * @param id - report id to send once.
 * @param token - bearer token for this post.
 * @returns the status and one parsed JSON body.
 */
async function postReport(port: number, id: string, token: string): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`http://127.0.0.1:${String(port)}${SHARE_DELIVERIES_PATH}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({
      from: { name: 'sender', displayName: '发送人' },
      report: { id, title: '帽子', payload: reportBody(id as ComplianceReportId) },
    }),
  })
  const body: unknown = await response.json()
  return { status: response.status, body }
}

/**
 * @param child - test entry.
 * @param stdout - captured stdout chunks.
 * @param prefix - listening or ready line prefix.
 * @param logs - current child output.
 * @returns pid and port from the matching line.
 */
function waitForGate(
  child: ChildProcess,
  stdout: readonly Buffer[],
  prefix: string,
  logs: () => string,
): Promise<{ pid: number; port: number }> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (error?: Error, parsed?: { pid: number; port: number }): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.stdout?.off('data', onData)
      child.off('exit', onExit)
      if (error !== undefined || parsed === undefined) reject(error ?? new Error(`missing ${prefix}`))
      else resolve(parsed)
    }
    const timer = setTimeout(() => { finish(new Error(`timed out waiting for ${prefix}\n${logs()}`)) }, 60_000)
    const scan = (): void => {
      if (settled) return
      for (const line of Buffer.concat(stdout).toString('utf8').split('\n')) {
        const parsed = gateLine(line, prefix)
        if (parsed === undefined) continue
        finish(undefined, parsed)
        return
      }
    }
    const onData = (): void => { scan() }
    const onExit = (code: number | null, signal: NodeJS.Signals | null): void => {
      finish(new Error(`child exited before ${prefix} (code ${String(code)} signal ${String(signal)})\n${logs()}`))
    }
    child.stdout?.on('data', onData)
    child.on('exit', onExit)
    scan()
  })
}

/**
 * @param child - test entry that has been released.
 * @param logs - current child output.
 * @returns the exit code and signal.
 */
function waitForExit(child: ChildProcess, logs: () => string): Promise<[number | null, NodeJS.Signals | null]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { reject(new Error(`child did not exit\n${logs()}`)) }, 30_000)
    child.once('exit', (exitCode, exitSignal) => {
      clearTimeout(timer)
      resolve([exitCode, exitSignal])
    })
  })
}

/**
 * @param line - one stdout line.
 * @param prefix - expected event name.
 * @returns pid and port when the line is that event.
 */
function gateLine(line: string, prefix: string): { pid: number; port: number } | undefined {
  const match = new RegExp(`^${prefix} pid=(\\d+) port=(\\d+)$`).exec(line)
  if (match === null) return undefined
  const pid = Number(match[1])
  const port = Number(match[2])
  if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(port) || port <= 0) return undefined
  return { pid, port }
}

/**
 * @param file - authoritative unit document.
 * @param table - table name inside `tables`.
 * @returns record keys.
 */
function tableKeys(file: string, table: string): string[] {
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (typeof parsed !== 'object' || parsed === null) throw new Error(`${file} is not a storage document`)
  const tables: unknown = Reflect.get(parsed, 'tables')
  if (typeof tables !== 'object' || tables === null) throw new Error(`${file} has no tables object`)
  const rows: unknown = Reflect.get(tables, table)
  if (rows === undefined) return []
  if (typeof rows !== 'object' || rows === null || Array.isArray(rows)) {
    throw new Error(`${file} table ${table} is not an object`)
  }
  return Object.keys(rows)
}

/**
 * @param id - report id.
 * @returns a completed report body with no attachments.
 */
function reportBody(id: ComplianceReportId): ComplianceReport {
  return {
    version: 1, id, owner: SessionId('owner'), createdAt: 1, updatedAt: 2, rulesVersion: RULES_VERSION,
    model: 'test', state: 'completed',
    products: [{
      id: 'product-1' as ComplianceReport['products'][number]['id'],
      name: '帽子', state: 'completed', assets: [], coverage: [], findings: [],
    }],
  }
}

/**
 * @param left - parsed response.
 * @param right - required JSON value.
 * @returns whether both values have the same JSON text.
 */
function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

/**
 * Run one acceptance from the command line.
 * argv is an existing private data directory. The share user and token are the
 * existing product variables.
 */
async function main(): Promise<void> {
  const user = process.env.DSH_GATEWAY_USER
  const token = process.env.DSH_GATEWAY_SHARE_TOKEN
  if (user === undefined || user === '' || token === undefined || token === '') {
    throw new Error('drain gate parent requires the existing DSH_GATEWAY_USER and DSH_GATEWAY_SHARE_TOKEN')
  }
  const root = process.argv[2]
  if (root === undefined || root === '') throw new Error('drain gate parent requires a private data directory')
  const result = await runDrainGateParent({ root, token, user, platform: process.platform, mirror: process.stderr })
  const summary = {
    listening: result.listening,
    ready: result.ready,
    controlId: result.controlId,
    controlStatus: result.controlStatus,
    probeIds: result.probeIds,
    probes: result.probes.map(probe => ({ id: probe.id, status: probe.status, body: probe.body })),
    exitCode: result.exitCode,
    signal: result.signal,
    reportKeys: result.reportKeys,
    deliveryKeys: result.deliveryKeys,
    residue: result.residue,
  }
  process.stdout.write(`DRAIN_GATE_PARENT_RESULT ${JSON.stringify(summary)}\n`)
}

const invoked = process.argv[1]
if (invoked !== undefined && import.meta.url === pathToFileURL(invoked).href) {
  try {
    await main()
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.stack ?? error.message : 'drain gate parent failed'
    process.stderr.write(`drain-gate parent: ${detail}\n`)
    process.exit(1)
  }
}
