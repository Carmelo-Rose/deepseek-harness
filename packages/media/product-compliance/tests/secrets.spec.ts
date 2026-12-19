/** Committed files must not contain a WeCom corp id or an app secret value. */
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '../../../..')
const SKIP = new Set(['.git', 'node_modules', 'lib', 'dist', 'coverage', '.pnpm-store'])
const corpId = new RegExp(String.raw`\bww[0-9a-fA-F]{16,}\b`)
const assigned = new RegExp(['PRODUCT', 'COMPLIANCE', 'WECOM', '(?:CORP_ID|SECRET)'].join('_').replace('CORP_ID\\|SECRET', '(?:CORP_ID|SECRET)') + String.raw`\s*=\s*\S`)

async function files(directory: string): Promise<string[]> {
  const found: string[] = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue
    const path = join(directory, entry.name)
    if (entry.isDirectory()) found.push(...await files(path))
    else if (/\.(?:ts|tsx|js|mjs|cjs|md|yml|yaml|json|css|html|txt|py)$/u.test(entry.name) && !entry.name.endsWith('.lock')) found.push(path)
  }
  return found
}

describe('committed WeCom credentials', () => {
  // The scan reads every tracked source file, which needs more than the five-second default.
  it('does not commit a corp id or an app secret value', async () => {
    const hits: string[] = []
    // Bound concurrent reads so Windows can overlap file opens without retaining the entire tree.
    const paths = await files(ROOT)
    const batchSize = 16
    for (let offset = 0; offset < paths.length; offset += batchSize) {
      const batch = paths.slice(offset, offset + batchSize)
      const results = await Promise.all(batch.map(async (path) => {
        const text = await readFile(path, 'utf8')
        return corpId.test(text) || assigned.test(text) ? relative(ROOT, path) : undefined
      }))
      for (const hit of results) if (hit !== undefined) hits.push(hit)
    }
    expect(hits).toEqual([])
  }, 120_000)
})
