/**
 * REAL-composition tier (packages/AGENTS.md): boot the examples-owned
 * tool-generate-image Loader fixture as a subprocess through the same app/boot
 * path a deployment uses, execute a real `generate_image` call against the
 * loopback MONO_IMAGE fixture server and a real durable attachment store, and
 * assert the assembled model-visible surface: schema, tool visibility in the
 * assembled prompt, canonical value with committed attachments, and rendered
 * summary.
 */

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

const driver = fileURLToPath(new URL(
  '../../../test-support/session-snapshot/tests/fixtures/media/tool-generate-image/driver.ts',
  import.meta.url,
))
const configPath = fileURLToPath(new URL(
  '../../../test-support/session-snapshot/tests/fixtures/media/tool-generate-image/cordis.yml',
  import.meta.url,
))
const repoTsconfig = fileURLToPath(new URL('../../../../tsconfig.json', import.meta.url))

/** The fixture server's fixed PNG bytes; the committed attachment id is their sha256. */
const FIXTURE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

interface GenerateImageLoaderReport {
  schemaHasVariants: boolean
  schemaPromptRequired: boolean
  toolInAssembly: boolean
  isError: boolean
  errorText: string
  imageCount: number
  firstImage: { attachmentId: string; mediaType: string; width: number; height: number } | null
  failedSlots: Array<{ index: number; error: string }>
  metaIsSmall: boolean
  renderedText: string
}

describe('tool-generate-image through a real Loader composition', () => {
  it('registers the generate_image surface and commits real generated images', async () => {
    let report: GenerateImageLoaderReport | undefined
    const { stderr } = await runLoaderSmoke({
      label: 'tool-generate-image loader smoke',
      tempDirPrefix: 'tool-generate-image-loader-',
      binScript: driver,
      libBinScript: driver,
      configPath,
      tsconfigPath: repoTsconfig,
      inspect: async (cwd) => {
        report = JSON.parse(await readFile(join(cwd, 'generate-image-loader-report.json'), 'utf8')) as GenerateImageLoaderReport
      },
    })
    expect(stderr).not.toContain('UNHANDLED')
    expect(report).toBeDefined()
    expect(report).toMatchObject({
      schemaHasVariants: true,
      schemaPromptRequired: true,
      toolInAssembly: true,
      isError: false,
      errorText: '',
      imageCount: 2,
      failedSlots: [],
      metaIsSmall: true,
    })
    expect(report?.firstImage).toEqual({
      attachmentId: `sha256:${createHash('sha256').update(FIXTURE_PNG).digest('hex')}`,
      mediaType: 'image/png',
      width: 1,
      height: 1,
      bytes: FIXTURE_PNG.byteLength,
    })
    expect(report?.renderedText).toContain('已生成 2/2 张图片')
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})
