/**
 * Forked Host: a parent graceful stop makes chunk and report delivery return
 * 503 before any write, and the process then exits 0.
 */
import { fork, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { PROXY_ENV_NAMES } from '@deepseek-ai/dsh-http-proxy/src/policy.ts'
import { COVERAGE_TEST_TIMEOUT_ENV, coverageTestTimeoutOptions } from '../../../../scripts/coverage-partitions.ts'
import { SessionId } from '@deepseek-ai/dsh-session'
import { SHARE_PROTOCOL } from '../src/gateway-share.ts'
import { RULES_VERSION } from '../src/rules.ts'
import type { ComplianceReport, ComplianceReportId } from '../src/types.ts'

const laneTimeout = coverageTestTimeoutOptions(process.env[COVERAGE_TEST_TIMEOUT_ENV]).testTimeout ?? 0
const testTimeout = Math.max(90_000, laneTimeout)
vi.setConfig({ testTimeout, hookTimeout: testTimeout })

const childPath = fileURLToPath(new URL('./fixtures/parent-ipc-share-child.ts', import.meta.url))
const tsconfigPath = fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url))
const token = 'share-token-value'
const children: ChildProcess[] = []

afterEach(async () => {
  const child = children.pop()
  if (child === undefined || child.exitCode !== null || child.signalCode !== null) return
  child.kill('SIGKILL')
  await once(child, 'exit')
})

it('refuses chunk and report writes after the parent stop, then exits 0', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-parent-ipc-share-'))
  const stderr: Buffer[] = []
  const stdout: Buffer[] = []
  let child: ChildProcess | undefined
  try {
    const hosted = fork(childPath, [root], {
      execArgv: ['--import', import.meta.resolve('tsx/esm')],
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: childEnv(root),
    })
    child = hosted
    children.push(hosted)
    child.stdout?.on('data', (chunk: Buffer) => { stdout.push(chunk) })
    child.stderr?.on('data', (chunk: Buffer) => { stderr.push(chunk) })
    const port = await readReady(hosted, () => output(stdout, stderr))
    const before = await snapshot(root)
    const stopped = waitFor(hosted, isDrainingNotice, () => output(stdout, stderr))
    send(hosted, { type: 'tenant-stop', id: randomUUID(), token })
    send(hosted, { type: 'dsh-graceful-stop' })
    send(hosted, { type: 'dsh-graceful-stop' })
    await stopped
    const base = `http://127.0.0.1:${String(port)}/__share/internal/deliveries`
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}` }
    const reportId = randomUUID() as ComplianceReportId
    const shareId = randomUUID()
    const picture = Buffer.from(PNG_BASE64, 'base64')
    const chunked = await fetch(base, {
      method: 'POST', headers, body: JSON.stringify({
        kind: 'attachment-chunk', protocol: SHARE_PROTOCOL, shareId,
        from: { name: 'sender', displayName: '发送人' }, reportId,
        attachmentId: `sha256:${createHash('sha256').update(picture).digest('hex')}`,
        index: 0, total: 1, dataB64: picture.toString('base64'),
      }),
    })
    const delivered = await fetch(base, {
      method: 'POST', headers, body: JSON.stringify({
        from: { name: 'sender', displayName: '发送人' },
        report: { id: reportId, title: '帽子', payload: reportBody(reportId, SessionId('owner'), '帽子') },
      }),
    })
    const chunkBody: unknown = await chunked.json()
    const reportBodyJson: unknown = await delivered.json()
    expect(chunked.status, JSON.stringify(chunkBody)).toBe(503)
    expect(chunkBody).toEqual({ error: 'recipient_unavailable', reason: 'recipient_unavailable' })
    expect(delivered.status, JSON.stringify(reportBodyJson)).toBe(503)
    expect(reportBodyJson).toEqual({ error: 'recipient_unavailable', reason: 'recipient_unavailable' })
    expect(await snapshot(root)).toBe(before)
    expect(hosted.exitCode).toBeNull()
    send(hosted, { type: 'dsh-probes-done' })
    const [code, signal] = await new Promise<[number | null, NodeJS.Signals | null]>((resolve) => {
      hosted.once('exit', (exitCode, exitSignal) => { resolve([exitCode, exitSignal]) })
    })
    const logs = output(stdout, stderr)
    expect(code, logs).toBe(0)
    expect(signal, logs).toBeNull()
    expect(logs).toContain('ignored parent IPC message (unexpected-fields)')
    expect(logs).not.toContain(token)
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
  'PRODUCT_COMPLIANCE_EGRESS_PROBE',
])

/** @param root - private home for this child. @returns an environment without proxy or API credentials. */
function childEnv(root: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string' && !OMITTED_CHILD_ENV.has(key)) env[key] = value
  }
  env.DSH_HOME = root
  env.DSH_PARENT_IPC_SHUTDOWN = '1'
  env.DSH_GATEWAY_USER = 'alice'
  env.DSH_GATEWAY_SHARE_TOKEN = token
  env.TSX_TSCONFIG_PATH = tsconfigPath
  return env
}

/** @param child - forked Host. @param message - parent IPC value. */
function send(
  child: ChildProcess,
  message: { readonly type: string; readonly id?: string; readonly token?: string },
): void {
  const sent = child.send(message)
  if (!sent) throw new Error('parent IPC send failed')
}

/**
 * @param child - forked Host.
 * @param logs - current child output.
 * @returns the listening port.
 */
function readReady(child: ChildProcess, logs: () => string): Promise<number> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { reject(new Error(`child did not become ready\n${logs()}`)) }, 45_000)
    const finish = (error?: Error, port?: number): void => {
      clearTimeout(timer)
      child.off('message', onMessage)
      child.off('exit', onExit)
      if (error !== undefined || port === undefined) reject(error ?? new Error('missing port'))
      else resolve(port)
    }
    const onMessage = (message: unknown): void => {
      const port = readyPort(message)
      if (port !== undefined) finish(undefined, port)
    }
    const onExit = (code: number | null, signal: NodeJS.Signals | null): void => {
      finish(new Error(`child exited before ready (code ${String(code)} signal ${String(signal)})\n${logs()}`))
    }
    child.on('message', onMessage)
    child.on('exit', onExit)
  })
}

/**
 * @param child - forked Host.
 * @param accept - returns true for the message to wait for.
 * @param logs - current child output.
 */
function waitFor(child: ChildProcess, accept: (message: unknown) => boolean, logs: () => string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { reject(new Error(`timed out waiting for child IPC\n${logs()}`)) }, 45_000)
    const onMessage = (message: unknown): void => {
      if (!accept(message)) return
      clearTimeout(timer)
      child.off('message', onMessage)
      child.off('exit', onExit)
      resolve()
    }
    const onExit = (code: number | null, signal: NodeJS.Signals | null): void => {
      clearTimeout(timer)
      reject(new Error(`child exited before IPC (code ${String(code)} signal ${String(signal)})\n${logs()}`))
    }
    child.on('message', onMessage)
    child.on('exit', onExit)
  })
}

/** @param message - child IPC value. @returns the bound port when the Host is ready. */
function readyPort(message: unknown): number | undefined {
  if (message === null || typeof message !== 'object' || Array.isArray(message)) return undefined
  if (Reflect.get(message, 'type') !== 'ready') return undefined
  const port: unknown = Reflect.get(message, 'port')
  if (typeof port !== 'number' || !Number.isInteger(port) || port <= 0) return undefined
  return port
}

/** @param message - child IPC value. @returns whether share drain has started. */
function isDrainingNotice(message: unknown): boolean {
  if (message === null || typeof message !== 'object' || Array.isArray(message)) return false
  const keys = Object.keys(message)
  return keys.length === 1 && keys[0] === 'type' && Reflect.get(message, 'type') === 'dsh-draining'
}

/** @param stdout - captured child stdout. @param stderr - captured child stderr. @returns both streams. */
function output(stdout: readonly Buffer[], stderr: readonly Buffer[]): string {
  return `stdout:\n${Buffer.concat(stdout).toString('utf8')}\nstderr:\n${Buffer.concat(stderr).toString('utf8')}`
}

/** @param root - directory to fingerprint. @returns one sha256 line per file. */
async function snapshot(root: string): Promise<string> {
  const lines: string[] = []
  const walk = async (dir: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true })
    for (const entry of [...entries].sort((left, right) => left.name.localeCompare(right.name))) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) await walk(path)
      else if (entry.isFile()) {
        const digest = createHash('sha256').update(await readFile(path)).digest('hex')
        lines.push(`${relative(root, path)} ${digest}`)
      }
    }
  }
  await walk(root)
  return lines.join('\n')
}

/**
 * @param id - report id.
 * @param owner - owning session id.
 * @param name - product name.
 * @returns a completed report body.
 */
function reportBody(id: ComplianceReportId, owner: ComplianceReport['owner'], name: string): ComplianceReport {
  return {
    version: 1, id, owner, createdAt: 1, updatedAt: 2, rulesVersion: RULES_VERSION,
    model: 'test', state: 'completed',
    products: [{
      id: 'product-1' as ComplianceReport['products'][number]['id'], name, state: 'completed', assets: [], coverage: [], findings: [],
    }],
  }
}

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
