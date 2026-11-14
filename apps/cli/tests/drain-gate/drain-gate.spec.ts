/**
 * The test entry holds shutdown after the share route is draining and before
 * the web server closes. Report posts in that window are real 503s and are
 * absent from recipient storage after release.
 */
import { fork, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { PROXY_ENV_NAMES } from '@deepseek-ai/dsh-http-proxy/src/policy.ts'
import { SessionId } from '@deepseek-ai/dsh-session'
import { COVERAGE_TEST_TIMEOUT_ENV, coverageTestTimeoutOptions } from '../../../../scripts/coverage-partitions.ts'
import { SHARE_DELIVERIES_PATH } from '../../../../packages/media/product-compliance/src/gateway-share.ts'
import { RULES_VERSION } from '../../../../packages/media/product-compliance/src/rules.ts'
import type { ComplianceReport, ComplianceReportId } from '../../../../packages/media/product-compliance/src/types.ts'
import { profileShutdownTestHold } from '../../src/profile-boot.ts'
import { PROCESS_SHUTDOWN_TIMEOUT_MS } from '../../src/process-shutdown.ts'
import {
  DRAIN_GATE_LISTENING_PREFIX, DRAIN_GATE_READY_LINE, DRAIN_GATE_RELEASE_LINE, DRAIN_GATE_SHUTDOWN_BUDGET_MS,
} from './hold.ts'
import {
  acceptanceStop, deliverAcceptanceStop, refuseWindowsProcessStop, runDrainGateParent, WINDOWS_REFUSED_STOPS,
} from './parent-driver.ts'

const laneTimeout = coverageTestTimeoutOptions(process.env[COVERAGE_TEST_TIMEOUT_ENV]).testTimeout ?? 0
const testTimeout = Math.max(120_000, laneTimeout)
vi.setConfig({ testTimeout, hookTimeout: testTimeout })

const entryPath = fileURLToPath(new URL('./entry.ts', import.meta.url))
const tsconfigPath = fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url))
const cliRoot = fileURLToPath(new URL('../..', import.meta.url))
const token = 'drain-gate-token'
const children: ChildProcess[] = []

afterEach(async () => {
  const child = children.pop()
  if (child === undefined || child.exitCode !== null || child.signalCode !== null) return
  child.kill('SIGKILL')
  await once(child, 'exit')
})

it('keeps the drain gate out of the official launcher inputs', () => {
  expect(profileShutdownTestHold.current).toBeUndefined()
  expect(profileShutdownTestHold.timeoutMs).toBeUndefined()
  expect(profileShutdownTestHold.launch).toBeUndefined()
  expect(PROCESS_SHUTDOWN_TIMEOUT_MS).toBe(5_000)
  expect(DRAIN_GATE_SHUTDOWN_BUDGET_MS).toBe(120_000)
  const boot = readFileSync(join(cliRoot, 'src/profile-boot.ts'), 'utf8')
  const bundle = readFileSync(join(cliRoot, 'tsdown.config.ts'), 'utf8')
  const manifest = readFileSync(join(cliRoot, 'package.json'), 'utf8')
  expect(boot).toContain('profileShutdownTestHold')
  expect(boot).not.toContain('DRAIN_GATE_')
  expect(boot).not.toContain('process.env.DRAIN')
  expect(bundle).not.toContain('drain-gate')
  expect(manifest).not.toContain('drain-gate')
  const files = JSON.parse(manifest) as { files?: unknown; bin?: unknown }
  expect(files.files).toEqual(['lib/*.js', 'lib/*.js.map', 'lib/types/*.d.ts', 'lib/types/*.d.ts.map', 'docs', 'src'])
  expect(files.bin).toEqual({ dsh: 'lib/bin.js' })
})

it('uses parent IPC for an injected win32 stop and refuses process termination', () => {
  const sent: unknown[] = []
  deliverAcceptanceStop({
    send(message) {
      sent.push(message)
      return true
    },
  }, 'win32')
  expect(sent).toEqual([{ type: 'dsh-graceful-stop' }])
  expect(acceptanceStop('win32')).toEqual({ kind: 'parent-ipc', message: { type: 'dsh-graceful-stop' } })
  expect(acceptanceStop('linux')).toEqual(acceptanceStop('win32'))
  for (const action of WINDOWS_REFUSED_STOPS) {
    expect(() => {
      refuseWindowsProcessStop('win32', action)
    }).toThrow(/win32/)
  }
  expect(() => {
    refuseWindowsProcessStop('linux', 'SIGTERM')
  }).not.toThrow()
  const driver = readFileSync(join(cliRoot, 'tests/drain-gate/parent-driver.ts'), 'utf8')
  expect(driver).not.toContain("kill('SIGTERM'")
  expect(driver).not.toContain("kill('SIGINT'")
  expect(driver.match(/kill\('SIGKILL'\)/g)).toEqual(["kill('SIGKILL')"])
})

it('stops through parent IPC and stores none of the probe ids', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-drain-gate-ipc-'))
  try {
    const result = await runDrainGateParent({ root, token, user: 'alice', platform: 'win32', probeCount: 3 })
    expect(result.ready).toEqual(result.listening)
    expect(result.controlStatus).toBe(200)
    expect(result.controlBody).toEqual({ ok: true })
    expect(result.probes).toHaveLength(3)
    expect(new Set(result.probeIds).size).toBe(3)
    expect(result.probeIds).not.toContain(result.controlId)
    for (const probe of result.probes) {
      expect(probe.status).toBe(503)
      expect(probe.body).toEqual({ error: 'recipient_unavailable', reason: 'recipient_unavailable' })
      expect(result.reportKeys).not.toContain(probe.id)
      expect(result.deliveryKeys).not.toContain(probe.id)
    }
    expect(result.reportKeys).toContain(result.controlId)
    expect(result.deliveryKeys).toContain(result.controlId)
    expect(result.exitCode).toBe(0)
    expect(result.signal).toBeNull()
    expect(result.residue).toEqual([])
    expect(result.logs).not.toContain(token)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it.skipIf(process.platform === 'win32')('refuses unique report shares while draining and stores none of them', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-drain-gate-'))
  const stdout: Buffer[] = []
  const stderr: Buffer[] = []
  let child: ChildProcess | undefined
  try {
    const hosted = fork(entryPath, [root], {
      execArgv: ['--import', import.meta.resolve('tsx/esm')],
      // Node fork requires an IPC slot. The child env does not set the parent-stop
      // switch, so that slot does not install the production listener.
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
      env: childEnv(root),
    })
    child = hosted
    children.push(hosted)
    hosted.stdout?.on('data', (chunk: Buffer) => { stdout.push(chunk) })
    hosted.stderr?.on('data', (chunk: Buffer) => { stderr.push(chunk) })
    const logs = (): string => `stdout:\n${Buffer.concat(stdout).toString('utf8')}\nstderr:\n${Buffer.concat(stderr).toString('utf8')}`
    const listening = await waitForGate(hosted, stdout, DRAIN_GATE_LISTENING_PREFIX, logs)
    expect(listening.pid).toBe(hosted.pid)
    const controlId = randomUUID() as ComplianceReportId
    const stored = await postReport(listening.port, controlId)
    expect(stored.status, JSON.stringify(stored.body)).toBe(200)
    expect(stored.body).toEqual({ ok: true })
    const stopped = waitForGate(hosted, stdout, DRAIN_GATE_READY_LINE, logs)
    // POSIX-only coverage. Windows process.kill(pid, 'SIGTERM') terminates the process.
    // The acceptance path is parent-driver.ts.
    const signaled = hosted.kill('SIGTERM')
    expect(signaled).toBe(true)
    const ready = await stopped
    expect(ready).toEqual({ pid: listening.pid, port: listening.port })
    const probeIds = [randomUUID(), randomUUID(), randomUUID()] as ComplianceReportId[]
    const refused = await Promise.all(probeIds.map(id => postReport(ready.port, id)))
    for (const response of refused) {
      expect(response.status, JSON.stringify(response.body)).toBe(503)
      expect(response.body).toEqual({ error: 'recipient_unavailable', reason: 'recipient_unavailable' })
    }
    if (hosted.stdin === null) throw new Error('drain gate child has no stdin')
    hosted.stdin.write(`${DRAIN_GATE_RELEASE_LINE}\n`)
    const [code, signal] = await new Promise<[number | null, NodeJS.Signals | null]>((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error(`child did not exit\n${logs()}`)) }, 30_000)
      hosted.once('exit', (exitCode, exitSignal) => {
        clearTimeout(timer)
        resolve([exitCode, exitSignal])
      })
    })
    expect(code, logs()).toBe(0)
    expect(signal, logs()).toBeNull()
    expect(logs()).not.toContain(token)
    const storage = join(root, 'storage')
    const names = await readdir(storage)
    expect(names.filter(name => name.endsWith('.tmp') || name.endsWith('.lock'))).toEqual([])
    const reports = tableKeys(join(storage, 'product_compliance.json'), 'reports')
    const deliveries = tableKeys(join(storage, 'product_compliance_delivery.json'), 'deliveries')
    expect(reports).toContain(controlId)
    expect(deliveries).toContain(controlId)
    for (const id of probeIds) {
      expect(reports).not.toContain(id)
      expect(deliveries).not.toContain(id)
    }
  } finally {
    if (child !== undefined && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await once(child, 'exit')
    }
    await rm(root, { recursive: true, force: true })
  }
})

const OMITTED_CHILD_ENV = new Set<string>([
  ...PROXY_ENV_NAMES,
  'DEEPSEEK_API_KEY',
  'DEEPSEEK_BASE_URL',
  'NODE_OPTIONS',
  'NODE_CHANNEL_FD',
  'DSH_PARENT_IPC_SHUTDOWN',
  'PRODUCT_COMPLIANCE_EGRESS_PROBE',
])

/** @param root - private data directory for this child. @returns an environment without proxy or API credentials. */
function childEnv(root: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string' && !OMITTED_CHILD_ENV.has(key)) env[key] = value
  }
  env.DSH_HOME = root
  env.DSH_GATEWAY_USER = 'alice'
  env.DSH_GATEWAY_SHARE_TOKEN = token
  env.TSX_TSCONFIG_PATH = tsconfigPath
  return env
}

/**
 * @param port - listening loopback port.
 * @param id - report id to send once.
 * @returns the status and one parsed JSON body.
 */
async function postReport(port: number, id: ComplianceReportId): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`http://127.0.0.1:${String(port)}${SHARE_DELIVERIES_PATH}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({
      from: { name: 'sender', displayName: '发送人' },
      report: { id, title: '帽子', payload: reportBody(id) },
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
 * @returns the pid and port from the matching line.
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
 * @returns record keys. A missing table is empty. A missing document throws.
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
