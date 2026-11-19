/** Real Loader composition smoke for generate_video and durable MP4 storage. */

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

const driver = fileURLToPath(new URL(
  '../../../test-support/session-snapshot/tests/fixtures/media/tool-generate-video/driver.ts',
  import.meta.url,
))
const configPath = fileURLToPath(new URL(
  '../../../test-support/session-snapshot/tests/fixtures/media/tool-generate-video/cordis.yml',
  import.meta.url,
))
const repoTsconfig = fileURLToPath(new URL('../../../../tsconfig.json', import.meta.url))
const MP4 = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d])

describe('tool-generate-video through a real Loader composition', () => {
  it('registers the tool, polls the vendor, and commits the MP4', async () => {
    let report: Record<string, unknown> | undefined
    const { stderr } = await runLoaderSmoke({
      label: 'tool-generate-video loader smoke',
      tempDirPrefix: 'tool-generate-video-loader-',
      binScript: driver,
      libBinScript: driver,
      configPath,
      tsconfigPath: repoTsconfig,
      inspect: async (cwd) => {
        report = JSON.parse(await readFile(join(cwd, 'generate-video-loader-report.json'), 'utf8')) as Record<string, unknown>
      },
    })
    expect(stderr).not.toContain('UNHANDLED')
    expect(report).toMatchObject({
      schemaPromptRequired: true,
      schemaHasResolution: true,
      toolInAssembly: true,
      isError: false,
      value: {
        model: 'minimax-h3', prompt: '一只纸飞机穿过云层', aspectRatio: '9:16', resolution: '768p', duration: 6,
        video: {
          attachmentId: `sha256:${createHash('sha256').update(MP4).digest('hex')}`,
          name: 'minimax-h3.mp4',
          bytes: MP4.byteLength,
        },
      },
    })
    expect(report?.renderedText).toBe('已生成视频：minimax-h3 · 6 秒 · 768p · 9:16 · minimax-h3.mp4')
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})
