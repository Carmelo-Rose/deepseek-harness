#!/usr/bin/env node

/**
 * Agent-neutral authorization for `/dsh-check`.
 *
 * Any agent that follows the dsh-check skill runs this before checks or
 * git commit/push, so lefthook and shell blockers do not depend on a
 * Cursor-only prompt hook.
 *
 * Usage: node .agents/hooks/authorize-check.mjs <mode>
 * Modes: all | quick | delivery | docs | cp | closure
 */

import {
  applyAuthorization,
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

const result = applyAuthorization(root, mode)
if (result === 'cleared') {
  console.log('[authorize-check] cleared check authorization (closure)')
} else {
  console.log(`[authorize-check] authorized mode=${result}`)
}
