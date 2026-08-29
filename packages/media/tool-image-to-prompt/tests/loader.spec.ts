/**
 * REAL-composition tier (packages/AGENTS.md): boot the examples-owned
 * tool-image-to-prompt Loader fixture as a subprocess through the same app/boot
 * path a deployment uses, execute a real `image_to_prompt` call against the
 * loopback vision fixture server, and assert the assembled model-visible
 * surface: schema, tool visibility in the assembled prompt, and rendered result.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

const driver = fileURLToPath(new URL(
  '../../../test-support/session-snapshot/tests/fixtures/media/tool-image-to-prompt/driver.ts',
  import.meta.url,
))
const configPath = fileURLToPath(new URL(
  '../../../test-support/session-snapshot/tests/fixtures/media/tool-image-to-prompt/cordis.yml',
  import.meta.url,
))
const repoTsconfig = fileURLToPath(new URL('../../../../tsconfig.json', import.meta.url))

interface ImageToPromptLoaderReport {
  schemaHasFocus: boolean
  schemaImageUrlRequired: boolean
  toolInAssembly: boolean
  isError: boolean
  errorText: string
  prompt: string
  renderedText: string
}

describe('tool-image-to-prompt through a real Loader composition', () => {
  it('registers the image_to_prompt surface and renders a real reverse-engineered prompt', async () => {
    let report: ImageToPromptLoaderReport | undefined
    const { stderr } = await runLoaderSmoke({
      label: 'tool-image-to-prompt loader smoke',
      tempDirPrefix: 'tool-image-to-prompt-loader-',
      binScript: driver,
      libBinScript: driver,
      configPath,
      tsconfigPath: repoTsconfig,
      inspect: async (cwd) => {
        report = JSON.parse(await readFile(join(cwd, 'image-to-prompt-loader-report.json'), 'utf8')) as ImageToPromptLoaderReport
      },
    })
    expect(stderr).not.toContain('UNHANDLED')
    expect(report).toBeDefined()
    expect(report).toMatchObject({
      schemaHasFocus: true,
      schemaImageUrlRequired: false,
      toolInAssembly: true,
      isError: false,
    })
    expect(report?.errorText).toBe('')
    expect(report?.prompt).toBe('一只坐在窗台上的橘猫，逆光轮廓，电影感柔和光线，浅景深')
    expect(report?.renderedText).toBe('一只坐在窗台上的橘猫，逆光轮廓，电影感柔和光线，浅景深')
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})
