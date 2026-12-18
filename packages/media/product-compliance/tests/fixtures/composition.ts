/** Loader-owned inspection composition with only the external conversational model scripted. */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import * as Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import Attachments from '@deepseek-ai/dsh-attachment-local'
import Sessions from '@deepseek-ai/dsh-session-store'
import Llm, { LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import Agents from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import PersistedSessionData from '@deepseek-ai/dsh-session-data-persisted'
import Projections from '@deepseek-ai/dsh-session-projection'
import SessionTitle from '@deepseek-ai/dsh-session-title'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import Workspace from '@deepseek-ai/dsh-workspace'
import Jobs from '@deepseek-ai/dsh-jobs-local'
import * as ToolJobs from '@deepseek-ai/dsh-tool-jobs'
import * as ComplianceTools from '@deepseek-ai/dsh-tool-product-compliance'
import ProductCompliance, { type Config } from '../../src/index.ts'

class FixtureAdapter extends LlmAdapter {
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    options.signal?.throwIfAborted()
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: '报告已收到' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: '报告已收到' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

/**
 * Boot real storage, sessions, jobs and inspection through a saved Loader composition.
 * @param root - caller-owned private temporary directory.
 * @param config - inspection settings under test.
 * @returns running Context; callers dispose it before deleting their directory.
 */
export async function bootCompliance(
  root: string, config: Partial<Config> = {}, options: { readonly web?: boolean } = {},
): Promise<Context> {
  const ctx = new Context()
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-storage', Storage], ['@deepseek-ai/dsh-storage-json', StorageJson],
    ['@deepseek-ai/dsh-storage-domain', StorageDomain], ['@deepseek-ai/dsh-attachment-local', Attachments],
    ['@deepseek-ai/dsh-session-data-persisted', PersistedSessionData],
    ['@deepseek-ai/dsh-session-store', Sessions], ['@deepseek-ai/dsh-llm', Llm],
    ['@deepseek-ai/dsh-system-prompt', SystemPrompt], ['@deepseek-ai/dsh-tools', Tools],
    ['@deepseek-ai/dsh-tool-registry-native', NativeToolRegistry],
    ['@deepseek-ai/dsh-agent', Agents], ['@deepseek-ai/dsh-agent-loop', AgentLoop],
    ['@deepseek-ai/dsh-session-projection', Projections], ['@deepseek-ai/dsh-session-persistence-jsonl', Jsonl],
    ['@deepseek-ai/dsh-session-title', SessionTitle],
    ['@deepseek-ai/dsh-workspace', Workspace], ['@deepseek-ai/dsh-jobs-local', Jobs],
    ['@deepseek-ai/dsh-tool-jobs', ToolJobs], ['@deepseek-ai/dsh-product-compliance', ProductCompliance],
    ['@deepseek-ai/dsh-tool-product-compliance', ComplianceTools],
  ])
  if (options.web === true) {
    const webServer = await import('@deepseek-ai/dsh-host-webserver')
    modules.set('@deepseek-ai/dsh-host-webserver', webServer.default)
  }
  ctx.loader.builtins.include = class extends Include {
    override import(name: string): unknown {
      if (name.startsWith('cordis:')) return super.import(name)
      const plugin = modules.get(name)
      if (plugin === undefined) throw new Error('Unexpected fixture plugin: ' + name)
      return plugin
    }
  }
  const file = join(root, 'cordis.yml')
  const entries: unknown[] = [
    { name: '@deepseek-ai/dsh-storage' },
    { name: '@deepseek-ai/dsh-storage-json', config: { root: join(root, 'storage') } },
    { name: '@deepseek-ai/dsh-storage-domain', config: { backend: 'json' } },
    { name: '@deepseek-ai/dsh-attachment-local', config: { dshHome: join(root, 'home') } },
    { name: '@deepseek-ai/dsh-session-data-persisted' },
    { name: '@deepseek-ai/dsh-session-store' }, { name: '@deepseek-ai/dsh-session-projection' },
    { name: '@deepseek-ai/dsh-session-persistence-jsonl', config: { root: join(root, 'sessions'), compression: 'none' } },
    { name: '@deepseek-ai/dsh-workspace' }, { name: '@deepseek-ai/dsh-llm' },
    { name: '@deepseek-ai/dsh-system-prompt' }, { name: '@deepseek-ai/dsh-tools' },
    { name: '@deepseek-ai/dsh-tool-registry-native' },
    { name: '@deepseek-ai/dsh-agent' }, { name: '@deepseek-ai/dsh-agent-loop', config: { agents: [] } },
    { name: '@deepseek-ai/dsh-session-title', config: { fallbackMaxWords: 5, fallbackMaxBytes: 96, maxTitleBytes: 120 } },
    { name: '@deepseek-ai/dsh-jobs-local' },
    { name: '@deepseek-ai/dsh-tool-jobs', config: { completionDelivery: 'quiet' } },
    { name: '@deepseek-ai/dsh-product-compliance', config: { visionApiKeyEnv: 'DSH_COMPLIANCE_TEST_KEY', ...config } },
    { name: '@deepseek-ai/dsh-tool-product-compliance' },
  ]
  if (options.web === true) {
    entries.unshift({ name: '@deepseek-ai/dsh-host-webserver', config: { host: '127.0.0.1', port: 0 } })
  }
  await writeFile(file, JSON.stringify(entries))
  try {
    await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(file).href } })
    await ctx.loader.await()
    if (ctx.get('productCompliance') === undefined) throw new Error('Inspection fixture did not mount')
    ctx.effect(() => ctx.llm.registerAdapter(['compliance-test'], new FixtureAdapter()), 'compliance fixture model')
    return ctx
  } catch (error) {
    await ctx.fiber.dispose()
    throw error
  }
}
