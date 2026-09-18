#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import { clearState, readState, worktreeRoot } from './check-state.mjs'

const [hookName, ...commandParts] = process.argv.slice(2)
const command = commandParts.join(' ')
const root = worktreeRoot()
const state = root === undefined ? undefined : readState(root)

if (state?.mode !== 'cp') {
  console.warn(`[run-checked-git-hook-job] skipped ${hookName ?? 'Git hook'}: use /dsh-check cp to authorize checks`)
  process.exit(0)
}
if (command === '') {
  console.error('[run-checked-git-hook-job] missing hook command')
  process.exit(1)
}

// Job commands are POSIX shell commands (`node_modules/.bin/tsx …`). Windows
// `shell: true` would hand them to cmd.exe, which cannot run an extensionless
// bin shim, so prefer a POSIX shell there and keep the platform shell otherwise.
const cwd = process.cwd()
const posixShell = process.platform === 'win32'
  && spawnSync('sh', ['-c', 'exit 0'], { cwd, encoding: 'utf8' }).status === 0

const result = posixShell
  ? spawnSync('sh', ['-c', command], { cwd, encoding: 'utf8', stdio: 'inherit' })
  : spawnSync(command, { cwd, encoding: 'utf8', shell: true, stdio: 'inherit' })

if (result.error !== undefined) {
  console.error(`[run-checked-git-hook-job] ${result.error.message}`)
  process.exit(1)
}
if (result.status === 0 && hookName === 'pre-push' && root !== undefined) clearState(root)
process.exit(result.status ?? 1)
