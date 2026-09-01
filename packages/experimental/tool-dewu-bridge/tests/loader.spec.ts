/**
 * REAL-composition tier (packages/AGENTS.md): boot the examples-owned
 * tool-dewu-bridge Loader fixture as a subprocess through the same app/boot
 * path a deployment uses, execute a real `dewu_image_search` call against a
 * stub bridge.py (python resolved to node), and assert the assembled
 * model-visible surface: schema, tool visibility in the assembled prompt, and
 * rendered result.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

const driver = fileURLToPath(new URL(
  '../../../test-support/session-snapshot/tests/fixtures/experimental/tool-dewu-bridge/driver.ts',
  import.meta.url,
))
const configPath = fileURLToPath(new URL(
  '../../../test-support/session-snapshot/tests/fixtures/experimental/tool-dewu-bridge/cordis.yml',
  import.meta.url,
))
const repoTsconfig = fileURLToPath(new URL('../../../../tsconfig.json', import.meta.url))

interface DewuBridgeLoaderReport {
  schemaHasImagePath: boolean
  schemaImagePathRequired: boolean
  toolInAssembly: boolean
  isError: boolean
  errorText: string
  runId: string
  top5FirstTitle: string
  renderedText: string
}

describe('tool-dewu-bridge through a real Loader composition', () => {
  it('registers the dewu_image_search surface and renders a real bridge result', async () => {
    let report: DewuBridgeLoaderReport | undefined
    const { stderr } = await runLoaderSmoke({
      label: 'tool-dewu-bridge loader smoke',
      tempDirPrefix: 'tool-dewu-bridge-loader-',
      binScript: driver,
      libBinScript: driver,
      configPath,
      tsconfigPath: repoTsconfig,
      inspect: async (cwd) => {
        report = JSON.parse(await readFile(join(cwd, 'dewu-bridge-loader-report.json'), 'utf8')) as DewuBridgeLoaderReport
      },
    })
    expect(stderr).not.toContain('UNHANDLED')
    expect(report).toBeDefined()
    expect(report).toMatchObject({
      schemaHasImagePath: true,
      schemaImagePathRequired: false,
      toolInAssembly: true,
      isError: false,
    })
    expect(report?.errorText).toBe('')
    expect(report?.runId).toBe('fake-run-1')
    expect(report?.top5FirstTitle).toBe('波点吊带连衣裙')
    expect(report?.renderedText).toContain('波点吊带连衣裙')
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})
