/**
 * Reject `pnpm` commands in the root `AGENTS.md` that name no package script.
 * The command list duplicates `package.json`, so this gate catches a removed
 * or renamed script without forcing the prose to enumerate every script.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')

/** pnpm subcommands that are not package scripts. */
const PNPM_BUILTINS = new Set([
  'add',
  'audit',
  'bin',
  'completion',
  'config',
  'dedupe',
  'deploy',
  'dlx',
  'doctor',
  'env',
  'exec',
  'fetch',
  'filter',
  'import',
  'init',
  'install',
  'install-test',
  'licenses',
  'link',
  'list',
  'ls',
  'outdated',
  'pack',
  'patch',
  'patch-commit',
  'publish',
  'prune',
  'rebuild',
  'remove',
  'restart',
  'rm',
  'root',
  'run-script',
  'self-update',
  'server',
  'setup',
  'start',
  'stop',
  'store',
  'unlink',
  'update',
  'up',
  'why',
  'workspace',
  'workspaces',
])

/**
 * Report `pnpm` scripts referenced by Markdown that `package.json` does not
 * define.
 * @param markdown - root `AGENTS.md` text.
 * @param scriptNames - script keys from the root `package.json`.
 * @returns referenced script names that do not exist, sorted.
 */
export function findUnknownPnpmScripts(
  markdown: string,
  scriptNames: readonly string[],
): string[] {
  const known = new Set(scriptNames)
  const referenced = new Set<string>()
  for (const chunk of markdown.match(/```[\s\S]*?```|`[^`\n]+`/g) ?? []) {
    for (const match of chunk.matchAll(/\bpnpm (?:run )?([a-zA-Z0-9:@._-]+)/g)) {
      const name = match[1]
      if (name === undefined || name.startsWith('-') || PNPM_BUILTINS.has(name)) continue
      referenced.add(name)
    }
  }
  return [...referenced].filter(name => !known.has(name)).sort()
}

const invokedPath = process.argv[1]
const isMain = invokedPath !== undefined && import.meta.url === pathToFileURL(resolve(invokedPath)).href
if (isMain) {
  const markdown = readFileSync(resolve(root, 'AGENTS.md'), 'utf8')
  const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
    scripts?: Record<string, string>
  }
  const unknown = findUnknownPnpmScripts(markdown, Object.keys(manifest.scripts ?? {}))
  if (unknown.length === 0) {
    console.log('verify-agents-commands: every pnpm script named in AGENTS.md exists in package.json.')
  } else {
    console.error('verify-agents-commands: root AGENTS.md names missing package scripts:')
    for (const name of unknown) console.error(`  pnpm run ${name}`)
    process.exitCode = 1
  }
}
