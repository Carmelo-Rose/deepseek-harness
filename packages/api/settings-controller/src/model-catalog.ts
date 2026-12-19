/** Host model catalog with tenant authorization and provider metadata. */

import { unwatchFile, watchFile } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import type { LlmModelInfo } from '@deepseek-ai/dsh-llm'
import { conversationSelection, publishedConversationRoute, readConversationChoices } from '@deepseek-ai/dsh-util-values/managed-model-routing'
import { fitsConversationBudget, preferStableDefault } from './model-choice.ts'
import type { ModelCatalog, ModelCatalogModel, ModelCatalogSelection, ModelReasoning } from './types.ts'

/**
 * Notify open selectors when Gateway atomically replaces the permission file.
 * Turn admission reads the file independently of this display refresh.
 * @param ctx - Session controller scope that owns the subscription.
 */
export function watchConversationChoices(ctx: Context): void {
  const file = process.env.DSH_CONVERSATION_SELECTION_FILE
  if (!file) return
  ctx.effect(() => {
    const notify = (): void => {
      for (const provider of ctx.llm.listProviders()) {
        if (provider.id === 'baoluo-qianwen' || provider.id === 'baoluo-qianwen-plan') {
          ctx.emit('llm/models-updated', provider.id)
        }
      }
    }
    watchFile(file, { persistent: false, interval: 1000 }, notify)
    return () => { unwatchFile(file, notify) }
  }, 'model-controller: live conversation choices')
}

/**
 * Build the browser model catalog without requiring a Session.
 * @param ctx - Host context carrying the live LLM registry.
 * @param defaultSelection - deployment default used before a Session selects a model.
 * @returns successful non-empty provider groups and isolated provider failures.
 */
export async function buildModelCatalog(
  ctx: Context,
  defaultSelection: ModelCatalogSelection = ctx.agentDefaultModel.currentSelection(),
): Promise<ModelCatalog> {
  const choices = readConversationChoices()
  if (choices === 'disabled') {
    const published = publishedConversationRoute()
    const fixed = published ? conversationSelection(published) : defaultSelection
    return {
      tenantSelection: 'disabled', default: fixed, routableProviders: [fixed.provider],
      groups: [{ id: fixed.provider, name: fixed.provider, models: [{ id: fixed.model, name: fixed.model }] }],
      failures: [],
    }
  }
  const providers = ctx.llm.listProviders().filter(provider =>
    !choices || choices.models.some(route => conversationSelection(route).provider === provider.id))
  const catalog = await Promise.all(providers.map(async (provider) => {
    try {
      // Managed credentials come from the current published assignment, which
      // can differ from the adapter's startup key used by listModels().
      const models: readonly LlmModelInfo[] = choices
        ? await Promise.all(choices.models.map(conversationSelection)
          .filter(route => route.provider === provider.id)
          .map(route => ctx.llm.resolveModelInfo(route.provider, route.model)))
        : await ctx.llm.listModels(provider.id)
      const entries = await Promise.all(models.map(async (model) => {
        const resolved = await resolveListedModel(ctx, provider.id, model.id)
        let reasoning: ModelReasoning | undefined
        if (resolved?.reasoning !== undefined) {
          const source = resolved.reasoning
          reasoning = {
            efforts: source.efforts.map(effort => ({
              id: effort.id,
              name: effort.name,
              ...(effort.description === undefined ? {} : { description: effort.description }),
            })),
            ...(source.defaultEffort === undefined
              ? {}
              : { defaultEffort: source.defaultEffort }),
          }
        }
        const listed: ModelCatalogModel = {
          id: model.id,
          name: model.name,
          ...(model.description === undefined ? {} : { description: model.description }),
          ...(reasoning === undefined ? {} : { reasoning }),
          ...(model.badge === undefined ? {} : { badge: model.badge }),
        }
        return {
          listed,
          fits: fitsConversationBudget(resolved?.context?.contextWindow, resolved?.defaultMaxTokens),
        }
      }))
      return {
        kind: 'group' as const,
        group: { id: provider.id, name: provider.name, models: entries },
      }
    } catch (error) {
      return {
        kind: 'failure' as const,
        failure: {
          id: provider.id,
          name: provider.name,
          message: error instanceof Error ? error.message : String(error),
        },
      }
    }
  }))
  const loaded = catalog.flatMap(item => item.kind === 'group' ? [item.group] : [])
    .filter(group => group.models.length > 0)
  const anyFits = loaded.some(group => group.models.some(model => model.fits))
  const groups = loaded.map(group => ({
    id: group.id,
    name: group.name,
    models: (anyFits ? group.models.filter(model => model.fits) : group.models).map(model => model.listed),
  })).filter(group => group.models.length > 0)
  return {
    ...(choices ? { tenantSelection: 'enabled' as const } : {}),
    default: choices ? conversationSelection(choices.defaultModel) : preferStableDefault(defaultSelection, groups),
    routableProviders: groups.map(group => group.id),
    groups,
    failures: catalog.flatMap(item => item.kind === 'failure' ? [item.failure] : []),
  }
}

/**
 * Read exact model metadata when the registry can resolve it.
 * A test double that only lists models has no resolver; those rows stay selectable.
 * @param ctx - Host context carrying the live LLM registry.
 * @param providerId - provider route.
 * @param modelId - exact model id.
 * @returns adapter metadata, or undefined when this registry cannot resolve one model.
 */
function resolveListedModel(
  ctx: Context,
  providerId: string,
  modelId: string,
): Promise<Awaited<ReturnType<Context['llm']['resolveModelInfo']>> | undefined> {
  const llm: { resolveModelInfo?: Context['llm']['resolveModelInfo'] } = ctx.llm
  const resolve = llm.resolveModelInfo
  if (resolve === undefined) return Promise.resolve(undefined)
  return resolve.call(ctx.llm, providerId, modelId)
}


declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * The Host rebuilt the model catalog used by selectors.
     * @mode emit
     * @param catalog - current provider groups and effective default.
     */
    'models/catalog-built'(catalog: ModelCatalog): void
  }
}
