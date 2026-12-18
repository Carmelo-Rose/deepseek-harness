/**
 * The writable-root derivation shared by every enforcement dialect that
 * expresses a mode as a canonical allow-list: `workspace-write` means "the
 * workspace root, explicit extra directories, and platform temp areas, except
 * this process's dsh program directory", and this module is that meaning's one
 * home. The Seatbelt profile (`@deepseek-ai/dsh-sandbox-local`) and the
 * in-process filesystem fence (`@deepseek-ai/dsh-fs-sandbox`) both derive
 * their allow-list here, so "the write tool cannot write /tmp but bash can"
 * asymmetries cannot arise between them. A program directory nested inside an
 * otherwise writable root is not expressible as an omitted allow-list entry;
 * those backends deny it separately. The bwrap and Landlock dialects keep their own grant spellings (an
 * ephemeral `/tmp` mount, launcher-owned flags) — the honest per-runner
 * differences recorded in the sandbox RFC — with parity pinned by test.
 *
 * @module dsh-sandbox/roots
 */

import { realpathSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { relative } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { SandboxExecutionPolicy } from './index.ts'
import { canonicalPath } from './canonical.ts'
import { isPathInsideProgram } from './program-roots.ts'

/** A workspace root or explicit directory grant cannot be enforced without changing the caller's selected path. */
export class SandboxInvalidRootError extends HarnessError {
  /**
   * @param path - the rejected path, as the caller spelled it.
   * @param detail - why the path cannot be enforced.
   * @param subject - the role of the path in the policy, as the message names it.
   */
  constructor(path: string, detail: string, subject = 'additional writable directory') {
    super(`Invalid ${subject} ${JSON.stringify(path)}: ${detail}`, 'SANDBOX_INVALID_ROOT')
    this.name = 'SandboxInvalidRootError'
  }
}

/** Resolve existing directories, rejecting aliases that differ under the host's path comparison. */
function additionalRoot(path: string): string {
  let physical: string
  let directory: boolean
  try {
    physical = realpathSync.native(path)
    directory = statSync(physical).isDirectory()
  } catch (error) {
    throw new SandboxInvalidRootError(path, `cannot read the directory: ${String(error)}`)
  }
  if (!directory) throw new SandboxInvalidRootError(path, 'expected an existing directory')
  if (relative(path, physical) !== '') {
    throw new SandboxInvalidRootError(path, `use the physical directory path ${JSON.stringify(physical)}; symlinked grants are not supported`)
  }
  return physical
}

export { canonicalPath } from './canonical.ts'

/**
 * The workspace-owned writable roots — the policy's workspace root plus its
 * explicit extra directories, as a canonical, deduplicated allow-list. Both
 * the workspace and every extra root are included by the filesystem fence and
 * POSIX process backends; Windows process confinement ignores extra roots.
 * This derivation is separate from each backend's platform temp policy (Seatbelt and the fs
 * fence use {@link writableRoots}; bwrap and Landlock add their own temp
 * grants).
 * @param policy - the file-effect policy to derive the allow-list from.
 * @returns the canonical workspace-owned roots; empty under `read-only`.
 * @throws {SandboxInvalidRootError} An extra root cannot be inspected, is not a directory, or uses a symlink.
 */
export function workspaceWritableRoots(policy: SandboxExecutionPolicy): string[] {
  if (policy.mode !== 'workspace-write') return []
  const additional = (policy.additionalWritableRoots ?? []).map(additionalRoot)
  return [...new Set([canonicalPath(policy.workspaceRoot), ...additional])]
}

/**
 * The roots one confined execution may WRITE under — the mode's meaning as a
 * canonical, deduplicated allow-list. `read-only` allows nothing;
 * `workspace-write` allows the policy's workspace root, its explicit extra
 * directories, the host `/tmp`, and the per-user platform temp dir
 * (`os.tmpdir()` — the real temp area for mkstemp-family tools; omitting it
 * would deny what the mode promises), except a root that is this process's dsh
 * program directory or lies inside it. A program directory nested inside a
 * remaining root is denied by the filesystem fence and by each backend's own
 * exclusion.
 * @param policy - the file-effect policy to derive the allow-list from.
 * @returns the canonical writable roots; empty exactly under `read-only`,
 *   and also empty of any root inside the program directory.
 */
export function writableRoots(policy: SandboxExecutionPolicy): string[] {
  if (policy.mode !== 'workspace-write') return []
  return [...new Set([...workspaceWritableRoots(policy), canonicalPath('/tmp'), canonicalPath(tmpdir())])]
    .filter(root => !isPathInsideProgram(root))
}
