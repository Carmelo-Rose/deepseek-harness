import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import * as Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import LocalAttachmentStore from '@deepseek-ai/dsh-attachment-local'
import ImageGenerationService from '@deepseek-ai/dsh-image-generation'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionStore from '@deepseek-ai/dsh-session-store'
import LlmRuntime, { LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import WorkspaceRegistry from '@deepseek-ai/dsh-workspace'
import LocalJobRegistry from '@deepseek-ai/dsh-jobs-local'
import * as ToolJobs from '@deepseek-ai/dsh-tool-jobs'
import * as ToolProduct from '@deepseek-ai/dsh-tool-product-pipeline'
import ProductPipeline, { type Config } from '../../src/index.ts'

class ProductTestAdapter extends LlmAdapter {
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    options.signal?.throwIfAborted()
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: '已收到商品任务结果。' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: '已收到商品任务结果。' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

/**
 * Real Loader composition with the same durable storage used by product profiles.
 * @param root - private test storage root.
 * @param overrides - product service configuration.
 * @returns context owned by the caller until disposal.
 */
export async function bootProductStorage(root: string, overrides: Config = {}): Promise<Context> {
  return await boot(root, overrides, false, false)
}

/**
 * REAL Loader composition including durable product jobs, tools and a real owner Agent factory.
 * Only the external text model is scripted; generation services remain their real implementations.
 * @param root - private test storage and Session root.
 * @param overrides - owning product service configuration.
 * @param productTool - include the product_set entry through the Loader.
 * @param maxConcurrentJobsPerOwner - optional registry limit for owner-capacity tests.
 * @returns the running context; the caller owns disposal before removing root.
 */
export async function bootProductJobs(
  root: string, overrides: Config = {}, productTool = true, maxConcurrentJobsPerOwner?: number,
): Promise<Context> {
  return await boot(root, overrides, true, productTool, maxConcurrentJobsPerOwner)
}

async function boot(
  root: string, overrides: Config, jobs: boolean, productTool: boolean, maxConcurrentJobsPerOwner?: number,
): Promise<Context> {
  const ctx = new Context()

  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-storage', Storage], ['@deepseek-ai/dsh-storage-json', StorageJson],
    ['@deepseek-ai/dsh-storage-domain', StorageDomain], ['@deepseek-ai/dsh-attachment-local', LocalAttachmentStore],
    ['@deepseek-ai/dsh-image-generation', ImageGenerationService], ['@deepseek-ai/dsh-session-store', SessionStore],
    ['@deepseek-ai/dsh-product-pipeline', ProductPipeline],
    ['@deepseek-ai/dsh-llm', LlmRuntime], ['@deepseek-ai/dsh-system-prompt', SystemPrompt],
    ['@deepseek-ai/dsh-tools', ToolRuntime], ['@deepseek-ai/dsh-agent', AgentRegistry],
    ['@deepseek-ai/dsh-tool-registry-native', NativeToolRegistry],
    ['@deepseek-ai/dsh-session-data-persisted', PersistedSessionDataService],
    ['@deepseek-ai/dsh-agent-loop', AgentLoop], ['@deepseek-ai/dsh-session-projection', SessionProjections],
    ['@deepseek-ai/dsh-session-persistence-jsonl', JsonlSessionPersistence],
    ['@deepseek-ai/dsh-workspace', WorkspaceRegistry],
    ['@deepseek-ai/dsh-jobs-local', LocalJobRegistry], ['@deepseek-ai/dsh-tool-jobs', ToolJobs],
    ['@deepseek-ai/dsh-tool-product-pipeline', ToolProduct],
  ])
  ctx.loader.builtins.include = class extends Include {
    override import(name: string): unknown {
      if (name.startsWith('cordis:')) return super.import(name)
      const plugin = modules.get(name)
      if (plugin === undefined) throw new Error(`unexpected Loader import ${name}`)
      return plugin
    }
  }
  const config = join(root, 'cordis.yml')
  const productConfig: Config = Object.assign({ sourceRoot: join(root, 'source') }, overrides)
  const maxConcurrentJobsEntry = maxConcurrentJobsPerOwner === undefined
    ? []
    : ['  config:', `    maxConcurrentJobsPerOwner: ${maxConcurrentJobsPerOwner}`]
  await writeFile(config, [
    "- name: '@deepseek-ai/dsh-storage'",
    "- name: '@deepseek-ai/dsh-storage-json'", '  config:', `    root: ${JSON.stringify(join(root, 'storage'))}`,
    "- name: '@deepseek-ai/dsh-storage-domain'", '  config:', '    backend: json',
    "- name: '@deepseek-ai/dsh-attachment-local'", '  config:', `    dshHome: ${JSON.stringify(join(root, 'home'))}`,
    "- name: '@deepseek-ai/dsh-image-generation'", '  config:', "    baseUrl: 'https://image.example'",
    "    apiKeyEnv: 'DSH_TEST_CLOUD_IMAGE_API_KEY'", '    pollIntervalMs: 1',
    "- name: '@deepseek-ai/dsh-session-store'",
    ...(jobs ? [
      "- name: '@deepseek-ai/dsh-session-data-persisted'",
      "- name: '@deepseek-ai/dsh-session-projection'", "- name: '@deepseek-ai/dsh-session-persistence-jsonl'", '  config:',
      `    root: ${JSON.stringify(join(root, 'sessions'))}`, "    compression: 'none'",
      "- name: '@deepseek-ai/dsh-workspace'",
      "- name: '@deepseek-ai/dsh-llm'", "- name: '@deepseek-ai/dsh-system-prompt'", "- name: '@deepseek-ai/dsh-tools'",
      "- name: '@deepseek-ai/dsh-tool-registry-native'",
      "- name: '@deepseek-ai/dsh-agent'", "- name: '@deepseek-ai/dsh-agent-loop'", '  config:', '    agents: []',
      "- name: '@deepseek-ai/dsh-jobs-local'",
      ...maxConcurrentJobsEntry,
      "- name: '@deepseek-ai/dsh-tool-jobs'", '  config:', "    completionDelivery: 'quiet'",
    ] : []),
    "- name: '@deepseek-ai/dsh-product-pipeline'", '  config:',
    ...Object.entries(productConfig).map(([key, value]) => '    ' + key + ': ' + JSON.stringify(value)),
    ...(productTool ? ["- name: '@deepseek-ai/dsh-tool-product-pipeline'"] : []),
    '',
  ].join('\n'))
  try {
    await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
    await ctx.loader.await()
    if (jobs) {
      const llm = ctx.get('llm')
      if (llm === undefined) throw new Error('product fixture LLM service did not mount: ' + ctx.logger.buffer
        .filter(message => message.type === 'error').flatMap(message => message.args.map(argument => String(argument))).join('; '))
      ctx.effect(() => llm.registerAdapter(['product-test'], new ProductTestAdapter()), 'productFixture.externalTextModel')
    }
    return ctx
  } catch (error) {
    await ctx.fiber.dispose()
    throw error
  }
}
