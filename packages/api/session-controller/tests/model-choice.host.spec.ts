/** Stable default and conversation-budget filtering for the model catalog. */
import { afterEach, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { LlmAdapter, ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type {
  GenerateOptions, LlmModelInfo, LlmProviderInfo, LlmResolvedModelInfo, StreamChunk,
} from '@deepseek-ai/dsh-llm'
import { ApiSessionAgentController } from '../src/agent.ts'
import { buildModelCatalog } from '../src/catalog.ts'
import {
  fitsConversationBudget, preferStableDefault, DEFAULT_COMPACTION_HEADROOM_TOKENS,
} from '../src/model-choice.ts'
import type { ModelSelection } from '../src/types.ts'

const roots: Context[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map(ctx => ctx.fiber.dispose()))
})

const gemma = 'google/gemma-4-31b-it:free'
const nemotron = 'nvidia/nemotron-3-super-120b-a12b:free'

class ListedAdapter extends LlmAdapter {
  constructor(
    private readonly name: string,
    private readonly models: readonly LlmModelInfo[],
    private readonly metadata: (model: string) => Pick<LlmResolvedModelInfo, 'context' | 'defaultMaxTokens'> = () => ({}),
  ) {
    super()
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: this.name }
  }

  override listModels(): Promise<readonly LlmModelInfo[]> {
    return Promise.resolve(this.models)
  }

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model, ...this.metadata(model) })
  }

  override async *stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
    // Catalog tests never stream.
  }
}

function model(provider: string, id: string, name: string): LlmModelInfo {
  return { provider, id, name }
}

async function registry(configured: ModelSelection): Promise<Context> {
  const ctx = new Context()
  roots.push(ctx)
  await ctx.plugin(LlmRuntime)
  ctx.provide('agentDefaultModel', {
    currentSelection: () => configured,
    saveSelection: () => Promise.resolve(),
  } as never)
  ctx.llm.registerAdapter(['deepseek-official'], new ListedAdapter('DeepSeek', [
    model('deepseek-official', 'deepseek-v4-flash', 'DeepSeek-V4.1-Flash'),
    model('deepseek-official', 'deepseek-v4-pro', 'DeepSeek-V4-Pro'),
  ]))
  ctx.llm.registerAdapter(['openrouter'], new ListedAdapter('openrouter', [
    model('openrouter', gemma, 'Gemma 4 31B (free)'),
    model('openrouter', nemotron, 'Nemotron 3 Super (free)'),
  ], id => id === nemotron
    ? { context: { contextWindow: 262_144 }, defaultMaxTokens: 235_929 }
    : { context: { contextWindow: 131_072 }, defaultMaxTokens: 8_192 }))
  return ctx
}

it('keeps a configured non-free model and its reasoning effort', () => {
  const configured = { provider: 'deepseek-official', model: 'deepseek-v4-pro', reasoningEffort: 'high' }
  expect(preferStableDefault(configured, [
    { id: 'openrouter', models: [{ id: gemma }] },
    { id: 'deepseek-official', models: [{ id: 'deepseek-v4-flash' }, { id: configured.model }] },
  ])).toEqual(configured)
})

it('replaces a free-pool default with the first non-free model in provider order', () => {
  expect(preferStableDefault({ provider: 'openrouter', model: gemma, reasoningEffort: 'max' }, [
    { id: 'openrouter', models: [{ id: gemma }, { id: 'openrouter/paid' }] },
    { id: 'deepseek', models: [{ id: 'deepseek-v4-flash', reasoning: { defaultEffort: 'high' } }] },
    { id: 'deepseek-account', models: [{ id: 'account-flash' }] },
  ])).toEqual({ provider: 'deepseek-account', model: 'account-flash' })
})

it('keeps the configured free-pool model when every listed model is free', () => {
  const configured = { provider: 'openrouter', model: gemma, reasoningEffort: 'max' }
  expect(preferStableDefault(configured, [
    { id: 'openrouter', models: [{ id: gemma }, { id: nemotron }] },
  ])).toEqual(configured)
})

it('drops a model whose window cannot hold reserved completion plus compaction headroom', () => {
  expect(fitsConversationBudget(262_144, 235_929, DEFAULT_COMPACTION_HEADROOM_TOKENS)).toBe(false)
  expect(fitsConversationBudget(131_072, 8_192)).toBe(true)
  expect(fitsConversationBudget(undefined, 8_192)).toBe(true)
  expect(fitsConversationBudget(131_072, undefined)).toBe(true)
})

it('omits a no-budget model and points a free-pool default at a non-free model', async () => {
  const ctx = await registry({ provider: 'openrouter', model: gemma })
  const catalog = await buildModelCatalog(ctx)
  expect(catalog.default).toEqual({ provider: 'deepseek-official', model: 'deepseek-v4-flash' })
  expect(catalog.groups.map(group => group.models.map(item => item.id))).toEqual([
    ['deepseek-v4-flash', 'deepseek-v4-pro'],
    [gemma],
  ])
  const agents = new ApiSessionAgentController(ctx, () => true)
  agents.noteCatalog(catalog)
  expect(agents.effectiveSelection()).toEqual(catalog.default)
  expect(agents.shouldPersistDefault(nemotron)).toBe(false)
  expect(agents.shouldPersistDefault(gemma)).toBe(false)
  expect(agents.shouldPersistDefault('deepseek-v4-flash')).toBe(true)
})

it('copies disclosed input modalities and omits an unknown list', async () => {
  const ctx = new Context()
  roots.push(ctx)
  ctx.provide('agentDefaultModel', {
    currentSelection: () => ({ provider: 'fixture', model: 'text-only' }),
  } as never)
  ctx.provide('llm', {
    listProviders: () => [{ id: 'fixture', name: 'Fixture' }],
    listModels: async () => [
      { id: 'text-only', name: 'Text only', inputModalities: ['text'] },
      { id: 'vision', name: 'Vision', inputModalities: ['text', 'image'] },
      { id: 'unknown', name: 'Unknown' },
    ],
  } as never)
  const catalog = await buildModelCatalog(ctx)
  expect(catalog.groups[0]?.models).toEqual([
    { id: 'text-only', name: 'Text only', inputModalities: ['text'] },
    { id: 'vision', name: 'Vision', inputModalities: ['text', 'image'] },
    { id: 'unknown', name: 'Unknown' },
  ])
})

it('uses the configured model when the catalog cannot resolve exact metadata', async () => {
  const ctx = new Context()
  roots.push(ctx)
  const configured = { provider: 'fixture', model: 'fixture-model', reasoningEffort: ReasoningEffortId('high') }
  ctx.provide('agentDefaultModel', { currentSelection: () => configured } as never)
  ctx.provide('llm', {
    listProviders: () => [{ id: 'fixture', name: 'Fixture' }],
    listModels: async () => [{ id: 'fixture-model', name: 'Fixture' }],
  } as never)
  const catalog = await buildModelCatalog(ctx)
  expect(catalog.default).toEqual(configured)
  expect(catalog.groups).toEqual([{
    id: 'fixture', name: 'Fixture', models: [{ id: 'fixture-model', name: 'Fixture' }],
  }])
})
