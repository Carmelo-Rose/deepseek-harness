/**
 * Internal platform-profile builders for the local sandbox provider.
 *
 * @module @deepseek-ai/dsh-sandbox-local/profiles
 */

import { grantArgs as landlockGrantArgs } from '@deepseek-ai/node-addon-system/landlock-run'
import { isPathInsideProgram, programRootsStrictlyInside, workspaceOverlapsProgram, writableRoots } from '@deepseek-ai/dsh-sandbox'
import type { SandboxPolicy } from '@deepseek-ai/dsh-sandbox'

/**
 * Build the bwrap profile arguments for one file-effect policy.
 * @param policy - file-effect policy to express as bwrap mounts.
 * @returns profile arguments before the trailing separator and command argv.
 */
export function bwrapProfileArgs(policy: SandboxPolicy): string[] {
  const args = ['--ro-bind', '/', '/', '--dev', '/dev', '--unshare-pid', '--proc', '/proc', '--die-with-parent']
  if (policy.mode === 'workspace-write') {
    args.push('--tmpfs', '/tmp')
    // A workspace that is the program directory stays on the initial read-only
    // bind. A program directory nested inside the workspace is remounted
    // read-only after the writable bind, which is the mount that wins.
    if (!isPathInsideProgram(policy.workspaceRoot)) {
      args.push('--bind', policy.workspaceRoot, policy.workspaceRoot)
      for (const program of programRootsStrictlyInside(policy.workspaceRoot)) {
        args.push('--ro-bind', program, program)
      }
    }
  }
  return args
}

/**
 * Build the Landlock launcher grants for one file-effect policy.
 * @param policy - file-effect policy to express as Landlock allow-list grants.
 * @returns launcher grant arguments before the trailing separator and command argv.
 */
export function landlockProfileArgs(policy: SandboxPolicy): string[] {
  const readWrite = ['/dev/null']
  if (policy.mode === 'workspace-write') {
    // Landlock rules cover a directory and every descendant, so a program
    // directory inside a grant cannot be subtracted. Omit the overlapping
    // root instead of granting it.
    for (const root of ['/tmp', policy.workspaceRoot]) {
      if (workspaceOverlapsProgram(root) || readWrite.includes(root)) continue
      readWrite.push(root)
    }
  }
  return landlockGrantArgs({ readOnly: ['/'], readWrite })
}

/** Quote one path as an SBPL string literal. */
function sbplString(path: string): string {
  return `"${path.replaceAll('\\', String.raw`\\`).replaceAll('"', String.raw`\"`)}"`
}

/**
 * Build the sandbox-exec arguments and SBPL profile for one policy. The
 * writable roots come from the shared {@link writableRoots} helper (canonical,
 * deduplicated) so the Seatbelt grant and the in-process fs fence
 * (`@deepseek-ai/dsh-fs-sandbox`) can never drift apart.
 * @param policy - file-effect policy to express as an SBPL profile.
 * @returns sandbox-exec arguments before the trailing separator and command argv.
 */
export function seatbeltProfileArgs(policy: SandboxPolicy): string[] {
  const forms = ['(version 1)', '(allow default)', '(deny file-write*)', `(allow file-write* (literal ${sbplString('/dev/null')}))`]
  const roots = writableRoots(policy)
  if (roots.length > 0) {
    forms.push(`(allow file-write* ${roots.map(root => `(subpath ${sbplString(root)})`).join(' ')})`)
  }
  // SBPL uses the last matching rule. A program directory inside an allowed
  // root is denied after that allow, so the rest of the root stays writable.
  const denied = roots.flatMap(root => programRootsStrictlyInside(root))
  if (denied.length > 0) {
    forms.push(`(deny file-write* ${[...new Set(denied)].map(root => `(subpath ${sbplString(root)})`).join(' ')})`)
  }
  return ['-p', forms.join(' ')]
}
