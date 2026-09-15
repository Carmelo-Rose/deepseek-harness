/**
 * Shared `.env` loading for the product-pipeline diagnostic scripts.
 *
 * These scripts run from a checkout, so each one reads the repository `.env`
 * before touching its own configuration. The body used to be copied into every
 * script; it lives here once so the duplication gate stays clean.
 * @module packages/media/product-pipeline/scripts/env.ts
 */
import { readFileSync } from 'node:fs'

/**
 * Load `KEY=value` lines from a `.env`-style file into `process.env`, leaving a
 * variable that is already set untouched. A missing or unreadable file is a
 * no-op, so a script can call this unconditionally before reading settings.
 *
 * Blank lines and `#` comments are skipped; a line without `=` is ignored.
 * @param envPath - path to the file to read.
 */
export function loadEnv(envPath: string): void {
  let text: string
  try {
    text = readFileSync(envPath, 'utf8')
  } catch {
    return
  }
  for (const line of text.split(/\r?\n/u)) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const index = trimmed.indexOf('=')
    if (index < 0) continue
    const key = trimmed.slice(0, index).trim()
    if (process.env[key] === undefined) process.env[key] = trimmed.slice(index + 1).trim()
  }
}
