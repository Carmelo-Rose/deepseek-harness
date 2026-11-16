#!/usr/bin/env node

/**
 * Agent-neutral verification for `/dsh-check` authorization.
 *
 * The prompt hook is the only writer. Agents run this before checks or
 * git commit/push so they cannot mint their own authorization lease.
 *
 * Usage: node .agents/hooks/authorize-check.mjs <mode>
 * Modes: all | quick | delivery | docs | cp | ready | closure
 */

import {
  clearState,
  readState,
  VALID_MODES,
  worktreeRoot,
} from './check-state.mjs'

const mode = process.argv[2]
const root = worktreeRoot()

if (root === undefined) {
  console.error('[authorize-check] not inside a git worktree')
  process.exit(1)
}

if (mode === undefined || mode === '') {
  console.error('[authorize-check] usage: node .agents/hooks/authorize-check.mjs <mode>')
  console.error(`[authorize-check] modes: ${[...VALID_MODES, 'closure'].join(' | ')}`)
  process.exit(1)
}

if (mode !== 'closure' && !VALID_MODES.has(mode)) {
  console.error(`[authorize-check] unsupported mode: ${mode}`)
  console.error(`[authorize-check] modes: ${[...VALID_MODES, 'closure'].join(' | ')}`)
  process.exit(1)
}

if (mode === 'closure') {
  clearState(root)
  console.log('[authorize-check] cleared check authorization (closure)')
  process.exit(0)
}

const state = readState(root)
if (state?.mode !== mode) {
  console.error(`[authorize-check] refused mode=${mode}: no matching current /dsh-check user command was recorded`)
  process.exit(1)
}

console.log(`[authorize-check] verified explicit /dsh-check mode=${mode}`)
