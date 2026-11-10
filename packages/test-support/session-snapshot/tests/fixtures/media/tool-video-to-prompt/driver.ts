#!/usr/bin/env node
/**
 * Test driver: boot the tool-video-to-prompt Loader composition, execute one
 * real `video_to_prompt` call against the loopback omni fixture server, and
 * persist the observed model-visible surface to
 * `./video-to-prompt-loader-report.json` for the package spec's inspect step.
 *
 * The fixture rejects any request without a `video_url` content block, so a
 * non-error result also proves the wire protocol this migration depends on.
 */

import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { writeFile } from 'node:fs/promises'
import { boot, resolveConfigPath } from '@deepseek-ai/dsh-app-boot'
import { ToolCallId } from '@deepseek-ai/dsh-llm'

const configPath = process.argv[2]
if (configPath === undefined) throw new Error('tool-video-to-prompt driver requires a config path')

// The composition's apiKeyEnv; set before boot so the tool call succeeds.
process.env.VIDEO_TO_PROMPT_LOADER_KEY = 'sk-loader'

const ctx = await boot('tool-video-to-prompt-loader-smoke', resolveConfigPath(configPath, undefined))
try {
  const schema = ctx.tools.schemas().find(tool => tool.name === 'video_to_prompt')
  if (schema === undefined) throw new Error('video_to_prompt tool not registered by the composition')
  const assembly = await ctx.systemPrompt.assemble()

  const result = await executeToolFixture(ctx, {
    signal: new AbortController().signal,
    callId: ToolCallId('loader-video-to-prompt'),
    name: 'video_to_prompt',
    arguments: { videoUrl: 'https://cdn.example/loader-clip.mp4', focus: '转场' },
  })

  const meta = result.meta as {
    shots?: unknown[]
    summary?: string
    reusablePrompt?: string
    script?: string
    aspect?: string
    groups?: unknown[]
  } | undefined
  const groups = Array.isArray(meta?.groups) ? meta.groups : []
  await writeFile('./video-to-prompt-loader-report.json', JSON.stringify({
    schemaHasFocus: Object.hasOwn(schema.parameters.properties as object, 'focus'),
    schemaHasView: Object.hasOwn(schema.parameters.properties as object, 'view'),
    schemaHasBilingual: Object.hasOwn(schema.parameters.properties as object, 'bilingual'),
    schemaRequired: (schema.parameters as { required?: string[] }).required ?? [],
    toolInAssembly: assembly.tools.some(tool => tool.name === 'video_to_prompt'),
    isError: result.isError,
    concludesTurn: result.concludesTurn === true,
    errorText: result.isError ? result.content.filter(block => block.type === 'text').map(block => (block as { text?: string }).text).join('') : '',
    video: result.isError ? '' : (result.value as { video: string }).video,
    renderedText: result.content.filter(block => block.type === 'text').map(block => (block as { text?: string }).text).join(''),
    shotCount: Array.isArray(meta?.shots) ? meta.shots.length : -1,
    firstShotVisual: Array.isArray(meta?.shots) ? (meta.shots[0] as { visual?: string } | undefined)?.visual ?? '' : '',
    reusablePrompt: meta?.reusablePrompt ?? '',
    script: meta?.script ?? '',
    aspect: meta?.aspect ?? '',
    groupCount: groups.length,
    firstGroupSeconds: (groups[0] as { seconds?: number } | undefined)?.seconds ?? -1,
    firstGroupFrom: (groups[0] as { from?: string } | undefined)?.from ?? '',
    firstGroupTo: (groups[0] as { to?: string } | undefined)?.to ?? '',
    summaryExcludesAppended: !(meta?.summary ?? '').includes('口播文案'),
  }))
} finally {
  await ctx.fiber.dispose()
}
