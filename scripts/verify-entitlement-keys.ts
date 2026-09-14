/**
 * Gate for entitlement keys that no consumer declares.
 *
 * A key configured under `allow:` or `dailyLimits:` that nothing ever passes to
 * `entitlementPolicy.declare()` does not fail at load: the service only sees
 * the keys consumers register, so a misspelled one is configuration that
 * silently narrows nothing. Cordis has no "every plugin has mounted" hook that
 * could catch it at runtime, so the check belongs here, against the declaration
 * merging that is the static registry of legal keys.
 * @module scripts/verify-entitlement-keys
 */

import { globSync, readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')

/** Sources whose declaration merging defines the legal key set. */
const DECLARATION_GLOBS = [
  'packages/*/*/src/**/*.ts',
  'packages/*/*/src/**/*.tsx',
]

/** Committed compositions whose entitlement configuration is checked. */
const COMPOSITION_GLOBS = [
  'packages/*/*/cordis.patch.yml',
  'apps/*/config/**/*.yml',
  'gateway/*.yml',
  'gateway/roles/*.yml',
]

/** The module whose interface merging declares entitlement keys. */
const DECLARE_MODULE = "declare module '@deepseek-ai/dsh-entitlement-policy/types'"

/** A quoted key line inside an `EntitlementMap` merge block. */
const DECLARED_KEY = /^\s*'([^']+)'\s*:/

/** The two configuration maps whose child keys name entitlement keys. */
const ENTITLEMENT_MAPS = new Set(['allow', 'dailyLimits'])

/**
 * Collect every entitlement key declared through interface merging.
 * @param root - repository root to scan under.
 * @returns the declared keys, in no particular order.
 */
export function collectDeclaredEntitlementKeys(root: string): Set<string> {
  const declared = new Set<string>()
  for (const glob of DECLARATION_GLOBS) {
    for (const file of globSync(glob, { cwd: root })) {
      const rel = file.split(sep).join('/')
      const lines = readFileSync(resolve(root, rel), 'utf8').split('\n')
      let depth = 0
      let inside = false
      for (const line of lines) {
        if (!inside && line.includes(DECLARE_MODULE)) {
          inside = true
          depth = 0
        }
        if (!inside) continue
        const match = DECLARED_KEY.exec(line)
        if (match?.[1] !== undefined) declared.add(match[1])
        depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length
        if (depth <= 0 && line.includes('}')) inside = false
      }
    }
  }
  return declared
}

/** One configured key that no declaration merging defines. */
export interface UnknownEntitlementKey {
  /** Repository-relative composition file. */
  readonly file: string
  /** One-based line the key appears on. */
  readonly line: number
  /** The configured key. */
  readonly key: string
}

/**
 * Collect every entitlement key a committed composition configures but nothing
 * declares. The scan is indentation-based rather than a YAML parse: an
 * entitlement map's children are exactly the lines indented one level under
 * `allow:` or `dailyLimits:`, which is enough to name the keys without
 * resolving the `!!js` tags these compositions may carry.
 * @param root - repository root to scan under.
 * @param declared - the legal key set.
 * @returns every configured key outside that set.
 */
export function collectUnknownEntitlementKeys(root: string, declared: Set<string>): UnknownEntitlementKey[] {
  const unknown: UnknownEntitlementKey[] = []
  for (const glob of COMPOSITION_GLOBS) {
    for (const file of globSync(glob, { cwd: root })) {
      const rel = file.split(sep).join('/')
      const lines = readFileSync(resolve(root, rel), 'utf8').split('\n')
      let mapIndent: number | undefined
      let keyIndent: number | undefined
      lines.forEach((line, index) => {
        if (line.trim() === '' || line.trim().startsWith('#')) return
        const indent = line.length - line.trimStart().length
        const key = /^\s*([A-Za-z0-9_.-]+)\s*:/.exec(line)?.[1]
        if (mapIndent !== undefined && indent <= mapIndent) {
          mapIndent = undefined
          keyIndent = undefined
        }
        if (mapIndent !== undefined && key !== undefined) {
          // Only the map's IMMEDIATE children name entitlement keys. Under
          // `dailyLimits` the next level down names values, which belong to
          // the consumer's vocabulary and are checked by `declare()` instead.
          keyIndent ??= indent
          if (indent === keyIndent && !declared.has(key)) {
            unknown.push({ file: rel, line: index + 1, key })
          }
        }
        if (key !== undefined && ENTITLEMENT_MAPS.has(key)) {
          mapIndent = indent
          keyIndent = undefined
        }
      })
    }
  }
  return unknown
}

if (process.argv[1] && import.meta.filename === resolve(process.argv[1])) {
  const declared = collectDeclaredEntitlementKeys(ROOT)
  const unknown = collectUnknownEntitlementKeys(ROOT, declared)
  if (unknown.length > 0) {
    process.stderr.write('verify-entitlement-keys: configured entitlement keys that no consumer declares:\n')
    for (const entry of unknown) {
      process.stderr.write(
        `  ${entry.file}:${String(entry.line)}: "${entry.key}" is configured but never passed to`
        + ' entitlementPolicy.declare(), so it narrows nothing at runtime.'
        + ` Declared keys: ${[...declared].sort().join(', ')}\n`,
      )
    }
    process.exit(1)
  }

  process.stdout.write(
    `verify-entitlement-keys: every configured entitlement key is declared (${String(declared.size)} key(s)).\n`,
  )
}
