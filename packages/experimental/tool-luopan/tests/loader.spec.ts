/**
 * REAL-composition tier (packages/AGENTS.md): boot the test-support-owned
 * tool-luopan Loader fixture as a subprocess through the same app/boot path a
 * deployment uses, run real `luopan_events` and `luopan_product` calls against
 * a seeded read-only SQLite database, and assert the assembled model-visible
 * surface: the three tool schemas, their visibility in the assembled prompt,
 * and the rendered board and trend text.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

const driver = fileURLToPath(new URL(
  '../../../test-support/session-snapshot/tests/fixtures/experimental/tool-luopan/driver.ts',
  import.meta.url,
))
const configPath = fileURLToPath(new URL(
  '../../../test-support/session-snapshot/tests/fixtures/experimental/tool-luopan/cordis.yml',
  import.meta.url,
))
const repoTsconfig = fileURLToPath(new URL('../../../../tsconfig.json', import.meta.url))

interface LuopanLoaderReport {
  toolNames: string[]
  schemaHasWithImages: boolean
  schemaRequired: string[]
  toolsInAssembly: string[]
  isError: boolean
  errorText: string
  runId: string
  label: string
  total: number
  imageCount: number
  firstEventTitle: string
  renderedText: string
  trendIsError: boolean
  trendText: string
}

describe('tool-luopan through a real Loader composition', () => {
  it('registers the four board tools and renders a real compass.db result', async () => {
    let report: LuopanLoaderReport | undefined
    const { stderr } = await runLoaderSmoke({
      label: 'tool-luopan loader smoke',
      tempDirPrefix: 'tool-luopan-loader-',
      binScript: driver,
      libBinScript: driver,
      configPath,
      tsconfigPath: repoTsconfig,
      inspect: async (cwd) => {
        report = JSON.parse(await readFile(join(cwd, 'luopan-loader-report.json'), 'utf8')) as LuopanLoaderReport
      },
    })
    expect(stderr).not.toContain('UNHANDLED')
    expect(report).toBeDefined()
    expect(report?.toolNames).toEqual(['luopan_board', 'luopan_events', 'luopan_product', 'luopan_runs'])
    expect(report?.toolsInAssembly).toEqual(['luopan_board', 'luopan_events', 'luopan_product', 'luopan_runs'])
    expect(report).toMatchObject({
      schemaHasWithImages: true,
      isError: false,
      trendIsError: false,
    })
    // Every parameter is optional: the model may call the board tool bare.
    expect(report?.schemaRequired).toEqual([])
    expect(report?.errorText).toBe('')
    expect(report?.runId).toBe('2026-07-08T08:17:41.369639+00:00')
    expect(report?.label).toBe('2026-07-08 16:17')
    expect(report?.total).toBe(2)
    // `attachImages: never` in the fixture keeps the smoke test off the network.
    expect(report?.imageCount).toBe(0)
    expect(report?.firstEventTitle).toBe('冰丝防晒面罩')
    expect(report?.renderedText).toContain('冰丝防晒面罩')
    expect(report?.renderedText).toContain('民族风流苏披肩')
    // The rank invariant reaches the model: 200 -> 10 is a climb of 190.
    expect(report?.renderedText).toContain('190')
    expect(report?.trendText).toContain('冰丝防晒面罩')
    expect(report?.trendText).toContain('2026-07-08 16:17')
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})
