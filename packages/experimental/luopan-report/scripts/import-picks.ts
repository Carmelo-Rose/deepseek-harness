/**
 * Import one recommendation sheet into picks.db and optionally announce it.
 *
 *   pnpm luopan:import-picks <csv> --category 围巾 [--date YYYY-MM-DD] [--db <picks.db>]
 *                            [--compass <compass.db>] [--gateway <url> | --backend <url>] [--token-file <file>]
 *   pnpm luopan:import-picks --algorithm --category 围巾 --date YYYY-MM-DD --copy <report-copy.db>
 *                            [--db <picks.db>] [--gateway <url> | --backend <url>] [--token-file <file>]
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
import type { RecommendationTunables } from '../src/picks-sources.ts'

const TOKEN_HEADER = 'x-dsh-luopan-token'
const DEFAULT_DB = 'D:\\hyk_sort\\apps\\luopan-picks\\picks.db'
const DEFAULT_COMPASS = 'D:\\hyk_sort\\apps\\luopan\\data\\compass.db'
const SCORE_FLAGS = {
  'limit': 'limit', 'history-rounds': 'historyRounds', 'surge-delta-threshold': 'surgeDeltaThreshold',
  'low-price-ceiling': 'lowPriceCeiling', 'high-price-floor': 'highPriceFloor', 'ultra-low-price-max': 'ultraLowPriceMax',
} as const

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'category': { type: 'string' },
      'date': { type: 'string' },
      'algorithm': { type: 'boolean' },
      'copy': { type: 'string' },
      ...Object.fromEntries(Object.keys(SCORE_FLAGS).map(key => [key, { type: 'string' as const }])),
      'db': { type: 'string' },
      'source': { type: 'string' },
      'compass': { type: 'string' },
      'gateway': { type: 'string' },
      'backend': { type: 'string' },
      'token-file': { type: 'string' },
    },
  })
  const csvPath = positionals[0]
  if (values.category === undefined) {
    console.error('usage: import-picks <csv> --category <品类> [--date YYYY-MM-DD]\n'
      + '   or: import-picks --algorithm --date YYYY-MM-DD --category <品类> --copy <report-copy.db>')
    return 1
  }
  // `pnpm run` starts scripts in the repository root; resolve user paths where the command was typed.
  const here = process.env.INIT_CWD ?? process.cwd()
  const dbPath = resolve(here, values.db ?? process.env.LUOPAN_PICKS_DB_PATH ?? DEFAULT_DB)
  let result
  try {
    if (values.gateway !== undefined && values.backend !== undefined) throw new Error('choose one delivery destination')
    const tunables: Partial<RecommendationTunables> = {}
    for (const [flag, setting] of Object.entries(SCORE_FLAGS)) {
      const value = (values as Record<string, string | boolean | undefined>)[flag]
      if (typeof value === 'string') tunables[setting] = Number(value)
    }
    if (values.algorithm) {
      if (values.date === undefined || !values.copy || positionals.length > 0) {
        throw new Error('--algorithm requires --date and --copy without a CSV')
      }
      if (values.source !== undefined || values.compass !== undefined) throw new Error('--source and --compass apply only to CSV import')
      const { publishAlgorithmPicks } = await import('../src/picks-algorithm.ts')
      result = publishAlgorithmPicks({
        dbPath, category: values.category, businessDate: values.date, recommendationDbPath: resolve(here, values.copy), tunables,
      })
      if (result === undefined) {
        console.log(`no recommendations: ${values.date} ${values.category}`)
        return 0
      }
    } else {
      if (csvPath === undefined || positionals.length !== 1 || values.copy !== undefined || Object.keys(tunables).length > 0) {
        throw new Error('expected one CSV input without algorithm options')
      }
      result = importPicks({
        csvPath: resolve(here, csvPath), category: values.category, dbPath,
        compassPath: resolve(here, values.compass ?? process.env.LUOPAN_DB_PATH ?? DEFAULT_COMPASS),
        ...(values.source === undefined ? {} : { source: values.source }),
        ...(values.date === undefined ? {} : { businessDate: values.date }),
      })
    }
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
