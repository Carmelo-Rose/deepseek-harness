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

const result = spawnSync(command, {
  cwd: process.cwd(),
  encoding: 'utf8',
  shell: true,
  stdio: 'inherit',
})

if (result.error !== undefined) {
  console.error(`[run-checked-git-hook-job] ${result.error.message}`)
  process.exit(1)
}
if (result.status === 0 && hookName === 'pre-push' && root !== undefined) clearState(root)
process.exit(result.status ?? 1)
