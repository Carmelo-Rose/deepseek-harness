#!/usr/bin/env node
/**
 * Test driver: boot the tool-image-to-prompt Loader composition, execute one
 * real `image_to_prompt` call against the loopback vision fixture server, and
 * persist the observed model-visible surface to
 * `./image-to-prompt-loader-report.json` for the package spec's inspect step.
 */

import { projectToolSchema } from '@deepseek-ai/dsh-tools'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { writeFile } from 'node:fs/promises'
import { boot, resolveConfigPath } from '@deepseek-ai/dsh-app-boot'
import { ToolCallId } from '@deepseek-ai/dsh-llm'

const configPath = process.argv[2]
if (configPath === undefined) throw new Error('tool-image-to-prompt driver requires a config path')

// The composition's apiKeyEnv; set before boot so the tool call succeeds.
process.env.IMAGE_TO_PROMPT_LOADER_KEY = 'sk-loader'

const ctx = await boot('tool-image-to-prompt-loader-smoke', resolveConfigPath(configPath, undefined))
try {
  const schema = ctx.tools.getAll().map(tool => projectToolSchema(tool, true)).find(tool => tool.name === 'image_to_prompt')
  if (schema === undefined) throw new Error('image_to_prompt tool not registered by the composition')
  const assembly = await ctx.systemPrompt.assemble()

  const result = await executeToolFixture(ctx, {
    signal: new AbortController().signal,
    callId: ToolCallId('loader-image-to-prompt'),
    name: 'image_to_prompt',
    arguments: { imageUrl: 'https://img.example/loader-cat.png', focus: '光影' },
  })

  await writeFile('./image-to-prompt-loader-report.json', JSON.stringify({
    schemaHasFocus: Object.hasOwn(schema.parameters.properties as object, 'focus'),
    schemaImageUrlRequired: ((schema.parameters as { required?: string[] }).required ?? []).includes('imageUrl'),
    toolInAssembly: assembly.tools.some(tool => tool.name === 'image_to_prompt'),
    isError: result.isError,
    errorText: result.isError ? result.content.filter(block => block.type === 'text').map(block => (block as { text?: string }).text).join('') : '',
    prompt: result.isError ? '' : (result.value as { prompt: string }).prompt,
    renderedText: result.content.filter(block => block.type === 'text').map(block => (block as { text?: string }).text).join(''),
  }))
} finally {
  await ctx.fiber.dispose()
}
