/**
 * REAL-composition tier (packages/AGENTS.md): boot the fixtures-owned
 * tool-video-to-prompt Loader fixture as a subprocess through the same app/boot
 * path a deployment uses, execute a real `video_to_prompt` call against the
 * loopback omni fixture server, and assert the assembled model-visible
 * surface: schema, tool visibility in the assembled prompt, rendered result,
 * and the parsed shot table carried as presentation meta.
 *
 * The fixture answers 400 unless the request carries a `video_url` content
 * block under the pinned instruction, so a non-error report also proves the
 * transport protocol.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

const driver = fileURLToPath(new URL(
  '../../../test-support/session-snapshot/tests/fixtures/media/tool-video-to-prompt/driver.ts',
  import.meta.url,
))
const configPath = fileURLToPath(new URL(
  '../../../test-support/session-snapshot/tests/fixtures/media/tool-video-to-prompt/cordis.yml',
  import.meta.url,
))
const repoTsconfig = fileURLToPath(new URL('../../../../tsconfig.json', import.meta.url))

interface VideoToPromptLoaderReport {
  schemaHasFocus: boolean
  schemaHasView: boolean
  schemaHasBilingual: boolean
  schemaRequired: string[]
  toolInAssembly: boolean
  isError: boolean
  concludesTurn: boolean
  errorText: string
  video: string
  renderedText: string
  shotCount: number
  firstShotVisual: string
  reusablePrompt: string
  script: string
  aspect: string
  groupCount: number
  firstGroupSeconds: number
  firstGroupFrom: string
  firstGroupTo: string
  summaryExcludesAppended: boolean
}

describe('tool-video-to-prompt through a real Loader composition', () => {
  it('registers the video_to_prompt surface and renders a real shot breakdown with a derived plan', async () => {
    let report: VideoToPromptLoaderReport | undefined
    const { stderr } = await runLoaderSmoke({
      label: 'tool-video-to-prompt loader smoke',
      tempDirPrefix: 'tool-video-to-prompt-loader-',
      binScript: driver,
      libBinScript: driver,
      configPath,
      tsconfigPath: repoTsconfig,
      inspect: async (cwd) => {
        report = JSON.parse(
          await readFile(join(cwd, 'video-to-prompt-loader-report.json'), 'utf8'),
        ) as VideoToPromptLoaderReport
      },
    })
    expect(stderr).not.toContain('UNHANDLED')
    expect(report).toBeDefined()
    expect(report).toMatchObject({
      schemaHasFocus: true,
      schemaHasView: true,
      schemaHasBilingual: true,
      schemaRequired: [],
      toolInAssembly: true,
      isError: false,
      concludesTurn: true,
    })
    expect(report?.errorText).toBe('')
    expect(report?.video).toBe('https://cdn.example/loader-clip.mp4')
    expect(report?.renderedText).toContain('## 逐镜头拉片')
    expect(report?.shotCount).toBe(2)
    expect(report?.firstShotVisual).toBe('女孩转头，暖光打在侧脸')
    expect(report?.reusablePrompt).toBe(
      '一位短发 <人物> 在黄昏街头转头，暖光勾勒侧脸，镜头由特写缓慢推进到中景，暖色调柔和自然光。',
    )
    expect(report?.script).toBe('无口播')
    // The appended sections and the trailing spec block ride the same answer,
    // so the composition pins the whole protocol rather than the table alone.
    expect(report?.aspect).toBe('portrait')
    expect(report?.summaryExcludesAppended).toBe(true)
    // 2.5s + 3.0s fits one generation, rounded up to the whole seconds the
    // generator's duration argument takes.
    expect(report?.groupCount).toBe(1)
    expect(report?.firstGroupFrom).toBe('1')
    expect(report?.firstGroupTo).toBe('2')
    expect(report?.firstGroupSeconds).toBe(6)
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})
