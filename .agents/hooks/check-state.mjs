import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, normalize, resolve } from 'node:path'

const STATE_TTL_MS = 2 * 60 * 60 * 1000

/** Modes that authorize repository checks or git-hook jobs. */
export const VALID_MODES = new Set(['all', 'quick', 'delivery', 'docs', 'cp', 'ready'])

/**
 * Root commands for `/dsh-check ready`, in run order.
 *
 * Each command is a root `package.json` script and applies to the whole
 * repository. `pnpm run build:check` runs only after `pnpm run build:artifacts`
 * exits 0. Related unit tests are absent: the pull request under check must
 * already name their paths, and a missing path is not guessed here.
 *
 * @type {readonly string[]}
 */
export const READY_ROOT_COMMANDS = Object.freeze([
  'pnpm run typecheck',
  'pnpm run lint',
  'pnpm run build:artifacts',
  'pnpm run build:check',
])

/**
 * Resolve the worktree root so all hooks use one state key.
 *
 * @returns {string | undefined} The normalized worktree root.
 */
export function worktreeRoot() {
  const result = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: process.cwd(),
    encoding: 'utf8',
  })
  if (result.status !== 0 || typeof result.stdout !== 'string') return undefined
  const root = result.stdout.trim()
  return root === '' ? undefined : normalize(resolve(root))
}

/**
 * Return the state file used by this worktree.
 *
 * @param {string} root The normalized worktree root.
 * @returns {string} The state file path.
 */
export function statePath(root) {
  const key = createHash('sha256').update(root).digest('hex')
  return join(tmpdir(), `dsh-check-${key}.json`)
}

/**
 * Read and validate the current worktree's check authorization.
 *
 * @param {string} root The normalized worktree root.
 * @returns {{ mode: string, token: string, expiresAt: number } | undefined} The authorization.
 */
export function readState(root) {
  const path = statePath(root)
  if (!existsSync(path)) return undefined
  let parsed
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    // Invalid state cannot authorize checks.
    return undefined
  }
  if (
    typeof parsed !== 'object'
    || parsed === null
    || parsed.root !== root
    || parsed.source !== 'user-prompt'
    || typeof parsed.mode !== 'string'
    || !VALID_MODES.has(parsed.mode)
    || typeof parsed.token !== 'string'
    || parsed.token.length < 32
    || typeof parsed.expiresAt !== 'number'
    || parsed.expiresAt <= Date.now()
  ) {
    return undefined
  }
  return {
    mode: parsed.mode,
    token: parsed.token,
    expiresAt: parsed.expiresAt,
  }
}

/**
 * Authorize one check mode for the current worktree.
 *
 * @param {string} root The normalized worktree root.
 * @param {string} mode The check mode.
 * @returns {void}
 */
export function writeState(root, mode) {
  if (!VALID_MODES.has(mode)) throw new Error(`unsupported check mode: ${mode}`)
  const path = statePath(root)
  writeFileSync(
    path,
    `${JSON.stringify({
      root,
      source: 'user-prompt',
      mode,
      token: randomUUID() + randomUUID(),
      expiresAt: Date.now() + STATE_TTL_MS,
    })}\n`,
    { mode: 0o600 },
  )
}

/**
 * Remove the current worktree's check authorization.
 *
 * @param {string} root The normalized worktree root.
 * @returns {void}
 */
export function clearState(root) {
  rmSync(statePath(root), { force: true })
}

/**
 * Apply a `/dsh-check` mode to the worktree authorization file.
 *
 * `closure` clears authorization because that mode runs no check commands.
 * Every other valid mode writes a fresh lease.
 *
 * @param {string} root The normalized worktree root.
 * @param {string} mode The requested check mode, including `closure`.
 * @returns {'cleared' | string} `cleared` after a clear, otherwise the written mode.
 */
export function applyAuthorization(root, mode) {
  if (mode === 'closure') {
    clearState(root)
    return 'cleared'
  }
  writeState(root, mode)
  return mode
}
