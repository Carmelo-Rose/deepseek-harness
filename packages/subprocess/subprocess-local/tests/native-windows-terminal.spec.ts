import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

it.skipIf(process.platform !== 'win32')('releases naturally exited Windows terminal resources', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'dsh-terminal-natural-'))
  try {
    const fixture = fileURLToPath(new URL('./fixtures/windows-terminal-natural.ts', import.meta.url))
    const { stdout, stderr } = await promisify(execFile)(process.execPath, ['--import', 'tsx/esm', fixture, scratch], {
      cwd: process.cwd(),
      timeout: 60_000,
      windowsHide: true,
    })
    expect(stdout).toContain('WINDOWS_TERMINALS_CLEANED')
    expect(stderr).toBe('')
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}, 90_000)

it.skipIf(process.platform !== 'win32')('closes an exited PTY that never became ready', async () => {
  const fixture = fileURLToPath(new URL('./fixtures/windows-terminal-unready.cjs', import.meta.url))
  const { stdout, stderr } = await promisify(execFile)(process.execPath, [fixture], { timeout: 30_000, windowsHide: true })
  expect(stdout).toContain('UNREADY_TERMINAL_CLEANED')
  expect(stderr).toBe('')
}, 90_000)

it.skipIf(process.platform !== 'win32')('waits for both sockets and reports worker failure', async () => {
  const fixture = fileURLToPath(new URL('./fixtures/windows-terminal-resources.cjs', import.meta.url))
  const { stdout, stderr } = await promisify(execFile)(process.execPath, [fixture], { timeout: 30_000, windowsHide: true })
  expect(stdout).toContain('CONPTY_RESOURCES_CLOSED')
  expect(stderr).toBe('')
}, 90_000)

it.skipIf(process.platform !== 'win32')('reports abnormal worker exits during cleanup', async () => {
  const fixture = fileURLToPath(new URL('./fixtures/windows-conpty-worker-exit.cjs', import.meta.url))
  const { stdout, stderr } = await promisify(execFile)(process.execPath, [fixture], { timeout: 30_000, windowsHide: true })
  expect(stdout).toContain('CONPTY_WORKER_EXIT_CHECKED')
  expect(stderr).toBe('')
}, 90_000)

it.skipIf(process.platform !== 'win32')('closes the native PTY once when connection fails', async () => {
  const fixture = fileURLToPath(new URL('./fixtures/windows-conpty-native-close.cjs', import.meta.url))
  const { stdout, stderr } = await promisify(execFile)(process.execPath, [fixture], { timeout: 30_000, windowsHide: true })
  expect(stdout).toContain('CONPTY_NATIVE_CLOSED_ONCE')
  expect(stderr).toBe('')
}, 90_000)

it.skipIf(process.platform !== 'win32')('closes an unready PTY synchronously on host exit', async () => {
  const fixture = fileURLToPath(new URL('./fixtures/windows-terminal-host-exit.mjs', import.meta.url))
  const { stdout, stderr } = await promisify(execFile)(process.execPath, ['--import', 'tsx/esm', fixture], {
    timeout: 30_000,
    windowsHide: true,
  })
  expect(stdout).toContain('UNREADY_HOST_EXIT_CLEANED')
  expect(stderr).toBe('')
}, 90_000)
