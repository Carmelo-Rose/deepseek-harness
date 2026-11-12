#!/usr/bin/env node
/**
 * Test driver: boot the tool-dewu-bridge Loader composition, execute one real
 * `dewu_image_search` call against a stub bridge.py (python resolved to
 * node), and persist the observed model-visible surface to
 * `./dewu-bridge-loader-report.json` for the package spec's inspect step.
 */

import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { boot, resolveConfigPath } from '@deepseek-ai/dsh-app-boot'
import { ToolCallId } from '@deepseek-ai/dsh-llm'

const configPath = process.argv[2]
if (configPath === undefined) throw new Error('tool-dewu-bridge driver requires a config path')

const bridgeRoot = mkdtempSync(join(tmpdir(), 'dewu-loader-bridge-'))
copyFileSync(fileURLToPath(new URL('./fake-bridge.py', import.meta.url)), join(bridgeRoot, 'bridge.py'))
process.env.DEWU_TEST_BRIDGE_ROOT = bridgeRoot

const ctx = await boot('tool-dewu-bridge-loader-smoke', resolveConfigPath(configPath, undefined))
try {
  const schema = ctx.tools.schemas().find(tool => tool.name === 'dewu_image_search')
  if (schema === undefined) throw new Error('dewu_image_search tool not registered by the composition')
  const assembly = await ctx.systemPrompt.assemble()

  const result = await executeToolFixture(ctx, {
    signal: new AbortController().signal,
    callId: ToolCallId('loader-dewu-image-search'),
    name: 'dewu_image_search',
    arguments: { imagePath: join(bridgeRoot, 'query.jpg') },
  })

  const value = result.isError ? undefined : result.value as {
    runId: string
    top5: Array<{ title: string }>
  }
  await writeFile('./dewu-bridge-loader-report.json', JSON.stringify({
    schemaHasImagePath: Object.hasOwn(schema.parameters.properties as object, 'imagePath'),
    schemaImagePathRequired: ((schema.parameters as { required?: string[] }).required ?? []).includes('imagePath'),
    toolInAssembly: assembly.tools.some(tool => tool.name === 'dewu_image_search'),
    isError: result.isError,
    errorText: result.isError ? result.content.filter(block => block.type === 'text').map(block => (block as { text?: string }).text).join('') : '',
    runId: value?.runId ?? '',
    top5FirstTitle: value?.top5[0]?.title ?? '',
    renderedText: result.content.filter(block => block.type === 'text').map(block => (block as { text?: string }).text).join(''),
  }))
} finally {
  await ctx.fiber.dispose()
  rmSync(bridgeRoot, { recursive: true, force: true })
}
