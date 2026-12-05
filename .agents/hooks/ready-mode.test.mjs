/**
 * Mode `ready` stays distinct from `all`, and `authorize-check.mjs` only
 * verifies a lease. The production writer is the prompt hook. This file does
 * not spawn that hook or pass it a prompt.
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, normalize, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  READY_ROOT_COMMANDS,
  VALID_MODES,
  applyAuthorization,
  clearState,
  readState,
  statePath,
  writeState,
} from './check-state.mjs'

const authorizeScript = fileURLToPath(new URL('./authorize-check.mjs', import.meta.url))

/**
 * @returns {{ directory: string, root: string }} A temporary git worktree.
 */
function gitRepository() {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-ready-mode-'))
  const init = spawnSync('git', ['init'], { cwd: directory, encoding: 'utf8' })
  assert.equal(init.status, 0, init.stderr)
  const toplevel = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: directory,
    encoding: 'utf8',
  })
  assert.equal(toplevel.status, 0, toplevel.stderr)
  return { directory, root: normalize(resolve(toplevel.stdout.trim())) }
}

/**
 * @param {string} directory Temporary worktree.
 * @param {string} mode Mode argument passed to authorize-check.
 * @returns {import('node:child_process').SpawnSyncReturns<string>} The process result.
 */
function authorize(directory, mode) {
  return spawnSync(process.execPath, [authorizeScript, mode], {
    cwd: directory,
    encoding: 'utf8',
  })
}

test('ready is a separate mode from all', () => {
  assert.deepEqual([...VALID_MODES], ['all', 'quick', 'delivery', 'docs', 'cp', 'ready'])
  assert.equal(VALID_MODES.has('closure'), false)
  assert.deepEqual([...READY_ROOT_COMMANDS], [
    'pnpm run typecheck',
    'pnpm run lint',
    'pnpm run build:artifacts',
    'pnpm run build:check',
  ])
  for (const excluded of [
    'pnpm run test',
    'pnpm run test:coverage',
    'pnpm run test:web',
    'pnpm run doc-sync',
    'pnpm run build',
  ]) {
    assert.equal(READY_ROOT_COMMANDS.includes(excluded), false)
  }
})

test('a ready lease records ready and does not record HEAD', () => {
  const { directory, root } = gitRepository()
  try {
    assert.equal(applyAuthorization(root, 'ready'), 'ready')
    assert.equal(readState(root)?.mode, 'ready')
    const recorded = JSON.parse(readFileSync(statePath(root), 'utf8'))
    assert.deepEqual(
      Object.keys(recorded).sort(),
      ['expiresAt', 'mode', 'root', 'source', 'token'],
    )
    assert.equal(recorded.mode, 'ready')
    assert.equal(recorded.source, 'user-prompt')
    assert.equal(recorded.root, root)
    assert.equal('head' in recorded, false)
    clearState(root)
    assert.equal(applyAuthorization(root, 'all'), 'all')
    assert.equal(readState(root)?.mode, 'all')
    assert.throws(() => writeState(root, 'coverage'), /unsupported check mode/)
    assert.equal(readState(root)?.mode, 'all')
  } finally {
    clearState(root)
    rmSync(directory, { recursive: true, force: true })
  }
})

test('authorize-check verifies ready and does not create a lease', () => {
  const { directory, root } = gitRepository()
  try {
    assert.equal(existsSync(statePath(root)), false)
    const missing = authorize(directory, 'ready')
    assert.equal(missing.status, 1)
    assert.match(missing.stderr, /no matching current \/dsh-check user command was recorded/)
    assert.equal(existsSync(statePath(root)), false)
    const unknown = authorize(directory, 'coverage')
    assert.equal(unknown.status, 1)
    assert.match(unknown.stderr, /unsupported mode: coverage/)
    assert.equal(existsSync(statePath(root)), false)
    applyAuthorization(root, 'ready')
    const verified = authorize(directory, 'ready')
    assert.equal(verified.status, 0)
    assert.match(verified.stdout, /verified explicit \/dsh-check mode=ready/)
    const otherMode = authorize(directory, 'all')
    assert.equal(otherMode.status, 1)
    assert.equal(readState(root)?.mode, 'ready')
    const closure = authorize(directory, 'closure')
    assert.equal(closure.status, 0)
    assert.equal(readState(root), undefined)
    const afterClosure = authorize(directory, 'ready')
    assert.equal(afterClosure.status, 1)
    assert.equal(existsSync(statePath(root)), false)
  } finally {
    clearState(root)
    rmSync(directory, { recursive: true, force: true })
  }
})
