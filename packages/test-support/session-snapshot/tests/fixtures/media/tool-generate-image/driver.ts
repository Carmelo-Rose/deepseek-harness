#!/usr/bin/env node
/**
 * Test driver: boot the tool-generate-image Loader composition, execute one
 * real `generate_image` call (two parallel variants) against the loopback
 * MONO_IMAGE fixture server, and persist the observed model-visible surface
 * to `./generate-image-loader-report.json` for the package spec's inspect
 * step.
 */

import { projectToolSchema } from '@deepseek-ai/dsh-tools'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { writeFile } from 'node:fs/promises'
import { boot, resolveConfigPath } from '@deepseek-ai/dsh-app-boot'
import { ToolCallId } from '@deepseek-ai/dsh-llm'

const configPath = process.argv[2]
if (configPath === undefined) throw new Error('tool-generate-image driver requires a config path')

// The composition's apiKeyEnv; set before boot so the tool call succeeds.
process.env.GENERATE_IMAGE_LOADER_KEY = 'sk-loader'

const ctx = await boot('tool-generate-image-loader-smoke', resolveConfigPath(configPath, undefined))
try {
  const schema = ctx.tools.getAll().map(tool => projectToolSchema(tool, true)).find(tool => tool.name === 'generate_image')
  if (schema === undefined) throw new Error('generate_image tool not registered by the composition')
  const assembly = await ctx.systemPrompt.assemble()

  const result = await executeToolFixture(ctx, {
    signal: new AbortController().signal,
    callId: ToolCallId('loader-generate-image'),
    name: 'generate_image',
    arguments: { prompt: '一只坐在窗台上的橘猫', aspectRatio: '9:16', variants: 2 },
  })

  const value = result.isError
    ? undefined
    : result.value as {
      images: Array<{ attachmentId: string; mediaType: string; width: number; height: number }>
      failedSlots: Array<{ index: number; error: string }>
    }
  await writeFile('./generate-image-loader-report.json', JSON.stringify({
    schemaHasVariants: Object.hasOwn(schema.parameters.properties as object, 'variants'),
    schemaPromptRequired: ((schema.parameters as { required?: string[] }).required ?? []).includes('prompt'),
    toolInAssembly: assembly.tools.some(tool => tool.name === 'generate_image'),
    isError: result.isError,
    errorText: result.isError ? result.content.filter(block => block.type === 'text').map(block => (block as { text?: string }).text).join('') : '',
    imageCount: value?.images.length ?? 0,
    firstImage: value?.images[0] ?? null,
    failedSlots: value?.failedSlots ?? [],
    metaIsSmall: result.isError ? false : JSON.stringify(result.meta).length < 1000,
    renderedText: result.content.filter(block => block.type === 'text').map(block => (block as { text?: string }).text).join(''),
  }))
} finally {
  await ctx.fiber.dispose()
}
