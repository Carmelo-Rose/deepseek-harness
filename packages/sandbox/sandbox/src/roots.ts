/**
 * The writable-root derivation shared by every enforcement dialect that
 * expresses a mode as a canonical allow-list: `workspace-write` means "the
 * workspace root plus the platform temp areas, except this process's dsh
 * program directory", and this module is that meaning's one home. The
 * Seatbelt profile (`@deepseek-ai/dsh-sandbox-local`) and the in-process
 * filesystem fence (`@deepseek-ai/dsh-fs-sandbox`) both derive their
 * allow-list here, so "the write tool cannot write /tmp but bash can"
 * asymmetries cannot arise between them. A program directory nested inside
 * an otherwise writable root is not expressible as an omitted allow-list
 * entry; those backends deny it separately. The bwrap and Landlock dialects
 * keep their own grant spellings (an ephemeral `/tmp` mount, launcher-owned
 * flags) — the honest per-runner differences recorded in the sandbox RFC —
 * with parity pinned by test.
 *
 * @module dsh-sandbox/roots
 */

import { tmpdir } from 'node:os'
import type { SandboxExecutionPolicy } from './index.ts'
import { canonicalPath } from './canonical.ts'
import { isPathInsideProgram } from './program-roots.ts'

export { canonicalPath } from './canonical.ts'

/**
 * The roots one confined execution may WRITE under — the mode's meaning as a
 * canonical, deduplicated allow-list. `read-only` allows nothing;
 * `workspace-write` allows the policy's workspace root, the host `/tmp`, and
 * the per-user platform temp dir (`os.tmpdir()` — the real temp area for
 * mkstemp-family tools; omitting it would deny what the mode promises),
 * except a root that is this process's dsh program directory or lies inside
 * it. A program directory nested inside a remaining root is denied by the
 * filesystem fence and by each backend's own exclusion.
 * @param policy - the file-effect policy to derive the allow-list from.
 * @returns the canonical writable roots; empty exactly under `read-only`,
 *   and also empty of any root inside the program directory.
 */
export function writableRoots(policy: SandboxExecutionPolicy): string[] {
  if (policy.mode !== 'workspace-write') return []
  return [...new Set([policy.workspaceRoot, '/tmp', tmpdir()].map(canonicalPath))]
    .filter(root => !isPathInsideProgram(root))
}
