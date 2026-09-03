/**
 * REAL-composition tier (packages/AGENTS.md): boot the examples-owned
 * tool-dewu-sourcing Loader fixture as a subprocess through the same app/boot
 * path a deployment uses, execute real `alibaba_catalog` calls against a stub
 * catalog.mjs, and assert the assembled model-visible surface: both tools in
 * the assembled prompt, the required category argument, and the rendered
 * category-list and offer-list results.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

const driver = fileURLToPath(new URL(
  '../../../test-support/session-snapshot/tests/fixtures/experimental/tool-dewu-sourcing/driver.ts',
  import.meta.url,
))
const configPath = fileURLToPath(new URL(
  '../../../test-support/session-snapshot/tests/fixtures/experimental/tool-dewu-sourcing/cordis.yml',
  import.meta.url,
))
const repoTsconfig = fileURLToPath(new URL('../../../../tsconfig.json', import.meta.url))

interface DewuSourcingLoaderReport {
  catalogToolInAssembly: boolean
  runToolInAssembly: boolean
  categoryRequired: boolean
  categoriesIsError: boolean
  categoriesText: string
  offersIsError: boolean
  offersText: string
  offerIds: string[]
}

describe('tool-dewu-sourcing through a real Loader composition', () => {
  it('registers both sourcing tools and renders real catalog results', async () => {
    let report: DewuSourcingLoaderReport | undefined
    const { stderr } = await runLoaderSmoke({
      label: 'tool-dewu-sourcing loader smoke',
      tempDirPrefix: 'tool-dewu-sourcing-loader-',
      binScript: driver,
      libBinScript: driver,
      configPath,
      tsconfigPath: repoTsconfig,
      inspect: async (cwd) => {
        report = JSON.parse(await readFile(join(cwd, 'dewu-sourcing-loader-report.json'), 'utf8')) as DewuSourcingLoaderReport
      },
    })
    expect(stderr).not.toContain('UNHANDLED')
    expect(report).toMatchObject({
      catalogToolInAssembly: true,
      runToolInAssembly: true,
      categoryRequired: true,
      categoriesIsError: false,
      offersIsError: false,
    })
    expect(report?.categoriesText).toContain('帽子/头巾')
    expect(report?.categoriesText).toContain('问他要筛哪个品类')
    expect(report?.offerIds).toEqual(['90001', '90002'])
    expect(report?.offersText).toContain('https://detail.1688.com/offer/90001.html')
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})
