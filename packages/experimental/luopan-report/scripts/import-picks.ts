/**
 * Import one recommendation sheet into picks.db and optionally announce it.
 *
 *   pnpm luopan:import-picks <csv> --category 围巾 [--db <picks.db>] [--source grok]
 *                            [--compass <compass.db>] [--gateway <url> | --backend <url>] [--token-file <file>]
 *
 * --compass  Collector database the main images and product links are copied from
 *            (default LUOPAN_DB_PATH, then the server path); unreadable only leaves them empty.
 * --gateway  POST { version: 1, lane: "picks", batchId } to the gateway's luopan
 *            delivery endpoint, which fans the batch out to the picks lane's recipients.
 * --backend  POST a full delivery envelope straight to one tenant backend's
 *            /__luopan/internal/deliveries (local testing without a gateway).
 * Both send the shared internal token from --token-file in x-dsh-luopan-token.
 *
 * Exit codes: 0 imported (or already imported) and announced, 1 refused, 2 announce failed.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { PICKS_LANE, importPicks } from '../src/picks-import.ts'

const TOKEN_HEADER = 'x-dsh-luopan-token'
const DEFAULT_DB = 'D:\\hyk_sort\\apps\\luopan-picks\\picks.db'
const DEFAULT_COMPASS = 'D:\\hyk_sort\\apps\\luopan\\data\\compass.db'

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'category': { type: 'string' },
      'db': { type: 'string' },
      'source': { type: 'string' },
      'compass': { type: 'string' },
      'gateway': { type: 'string' },
      'backend': { type: 'string' },
      'token-file': { type: 'string' },
    },
  })
  const csvPath = positionals[0]
  if (csvPath === undefined || values.category === undefined) {
    console.error('usage: import-picks <csv> --category <品类> [--db <picks.db>] [--compass <compass.db>] [--gateway <url> | --backend <url>] [--token-file <file>]')
    return 1
  }
  // `pnpm run` starts scripts in the repository root; resolve user paths where the command was typed.
  const here = process.env.INIT_CWD ?? process.cwd()
  const dbPath = resolve(here, values.db ?? process.env.LUOPAN_PICKS_DB_PATH ?? DEFAULT_DB)
  let result
  try {
    result = importPicks({
      csvPath: resolve(here, csvPath),
      category: values.category,
      dbPath,
      compassPath: resolve(here, values.compass ?? process.env.LUOPAN_DB_PATH ?? DEFAULT_COMPASS),
      ...values.source === undefined ? {} : { source: values.source },
    })
  } catch (error) {
    console.error(`import refused: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
  console.log(`${result.duplicate ? 'already imported' : 'imported'}: ${result.batchId} (${result.category}, ${String(result.rowCount)} rows) → ${dbPath}`)
  console.log(`main images: ${String(result.imageCount)}/${String(result.rowCount)}`)
  if (result.collectorError !== undefined) console.warn(`collector database unreadable, images left empty: ${result.collectorError}`)

  const target = values.gateway ?? values.backend
  if (target === undefined) return 0
  // The default names the same repository-relative file the backend's `tokenFile` does.
  const tokenFile = values['token-file'] === undefined ? resolve('gateway/.luopan-internal-token') : resolve(here, values['token-file'])
  const token = readFileSync(tokenFile, 'utf8').trim()
  const body = values.gateway === undefined
    ? { version: 1, lane: PICKS_LANE, batchId: result.batchId, user: '', workspace: '', scopePrefixes: [] }
    : { version: 1, lane: PICKS_LANE, batchId: result.batchId }
  const url = values.gateway ?? new URL('/__luopan/internal/deliveries', values.backend).href
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [TOKEN_HEADER]: token },
    body: JSON.stringify(body),
  })
  const reply = await response.text()
  console.log(`announce ${String(response.status)}: ${reply}`)
  return response.ok ? 0 : 2
}

process.exitCode = await main()
