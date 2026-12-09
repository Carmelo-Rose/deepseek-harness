/**
 * Reject package groups listed in the root `AGENTS.md` layout that no longer
 * exist under `packages/`. The block is hand-maintained, so a rename or
 * deletion can leave a dead orientation entry; a missing group is allowed
 * because the block need not enumerate every group.
 */

import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')

/**
 * Extract the two-space-indented group entries from the Repository layout
 * fenced block.
 * @param markdown - root `AGENTS.md` text.
 * @returns unique group names in source order.
 */
export function parseLayoutGroups(markdown: string): string[] {
  const lines = markdown.split('\n')
  const start = lines.findIndex(line => line.trim() === '## Repository layout')
  if (start < 0) return []
  const groups = new Set<string>()
  let inFence = false
  for (let index = start + 1; index < lines.length; index++) {
    const line = lines[index] ?? ''
    if (line.startsWith('```')) {
      inFence = !inFence
      continue
    }
    if (!inFence) continue
    const match = /^ {2}([a-z0-9-]+)\/\s{2,}/.exec(line)
    if (match?.[1] !== undefined) groups.add(match[1])
  }
  return [...groups]
}

/**
 * Report layout groups with no matching directory under `packages/`.
 * @param groups - group names parsed from the layout block.
 * @param packageGroups - directory names that exist under `packages/`.
 * @returns missing group names, sorted.
 */
export function findMissingLayoutGroups(
  groups: readonly string[],
  packageGroups: readonly string[],
): string[] {
  const existing = new Set(packageGroups)
  return groups.filter(group => !existing.has(group)).sort()
}

const invokedPath = process.argv[1]
const isMain = invokedPath !== undefined && import.meta.url === pathToFileURL(resolve(invokedPath)).href
if (isMain) {
  const groups = parseLayoutGroups(readFileSync(resolve(root, 'AGENTS.md'), 'utf8'))
  const packageGroups = readdirSync(resolve(root, 'packages'), { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
  const missing = findMissingLayoutGroups(groups, packageGroups)
  if (missing.length === 0) {
    console.log(`verify-agents-layout: ${groups.length} listed group(s) all exist under packages/.`)
  } else {
    console.error('verify-agents-layout: root AGENTS.md lists missing package groups:')
    for (const group of missing) console.error(`  packages/${group}/`)
    process.exitCode = 1
  }
}
