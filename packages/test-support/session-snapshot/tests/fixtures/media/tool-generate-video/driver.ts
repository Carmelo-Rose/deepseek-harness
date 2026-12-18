#!/usr/bin/env node
/** Boot the real Loader composition and report one generated durable video. */

import { projectToolSchema } from '@deepseek-ai/dsh-tools'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { writeFile } from 'node:fs/promises'
import { boot, resolveConfigPath } from '@deepseek-ai/dsh-app-boot'
import { ToolCallId } from '@deepseek-ai/dsh-llm'

const configPath = process.argv[2]
if (configPath === undefined) throw new Error('tool-generate-video driver requires a config path')
process.env.GENERATE_VIDEO_LOADER_KEY = 'sk-loader'

const ctx = await boot('tool-generate-video-loader-smoke', resolveConfigPath(configPath, undefined))
try {
  const schema = ctx.tools.getAll().map(tool => projectToolSchema(tool, true)).find(tool => tool.name === 'generate_video')
  if (schema === undefined) throw new Error('generate_video tool not registered')
  const assembly = await ctx.systemPrompt.assemble()
  const result = await executeToolFixture(ctx, {
    signal: new AbortController().signal,
    callId: ToolCallId('loader-generate-video'),
    name: 'generate_video',
    arguments: { prompt: '一只纸飞机穿过云层', aspectRatio: '9:16', resolution: '768p', duration: 6 },
  })
  await writeFile('./generate-video-loader-report.json', JSON.stringify({
    schemaPromptRequired: ((schema.parameters as { required?: string[] }).required ?? []).includes('prompt'),
    schemaHasResolution: Object.hasOwn(schema.parameters.properties as object, 'resolution'),
    toolInAssembly: assembly.tools.some(tool => tool.name === 'generate_video'),
    isError: result.isError,
    value: result.isError ? null : result.value,
    meta: result.meta ?? null,
    renderedText: result.content.filter(block => block.type === 'text').map(block => block.text).join(''),
  }))
} finally {
  await ctx.fiber.dispose()
}
