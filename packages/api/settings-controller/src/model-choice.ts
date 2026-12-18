/**
 * Catalog choices for the conversation default and for models that cannot
 * accept a request under the basic compaction budget.
 */

import type { ModelCatalogSelection } from './types.ts'

/**
 * Token reserve used when compaction leaves `headroomTokens` unset.
 * Matches `@deepseek-ai/dsh-compaction-basic`'s default. A deployment that
 * raises that setting can still list a model this check keeps; switch-failure
 * recovery covers that request.
 */
export const DEFAULT_COMPACTION_HEADROOM_TOKENS = 65_536

/** One catalog model considered while choosing a default route. */
export interface ChoiceModel {
  readonly id: string
  readonly reasoning?: { readonly defaultEffort?: string }
}

/** One provider group considered while choosing a default route. */
export interface ChoiceGroup {
  readonly id: string
  readonly models: readonly ChoiceModel[]
}

/**
 * Report whether a model id is an OpenRouter shared free-pool route.
 * @param modelId - provider model id.
 * @returns whether the id uses the shared `:free` pool.
 */
export function isSharedFreePoolModel(modelId: string): boolean {
  return modelId.endsWith(':free')
}

/**
 * Report whether a model can accept a turn after reserved completion and compaction headroom.
 * Missing context metadata stays eligible: a 404 or a provider limit is not known from the catalog.
 * @param contextWindow - advertised context window, when the adapter provided one.
 * @param reservedCompletion - advertised reserved completion, when the adapter provided one.
 * @param headroomTokens - compaction headroom subtracted from the window.
 * @returns whether the model remains selectable.
 */
export function fitsConversationBudget(
  contextWindow: number | undefined,
  reservedCompletion: number | undefined,
  headroomTokens: number = DEFAULT_COMPACTION_HEADROOM_TOKENS,
): boolean {
  if (contextWindow === undefined || reservedCompletion === undefined) return true
  if (!Number.isFinite(contextWindow) || !Number.isFinite(reservedCompletion) || !Number.isFinite(headroomTokens)) {
    return true
  }
  return contextWindow - reservedCompletion - headroomTokens > 0
}

/**
 * Choose the route a Session with no recorded selection should use.
 * A configured non-free model that is still listed stays. A `:free` id, or a
 * configured model the catalog omitted, yields the first non-free model in
 * provider order: `deepseek-account`, then `deepseek-official` or `deepseek`,
 * then catalog order. When every listed model is a free-pool model, the
 * configured route stays.
 * @param configured - deployment default from `agent-default-model`.
 * @param groups - catalog groups after unusable models are removed.
 * @returns the route new Sessions follow until one records a selection.
 */
export function preferStableDefault(
  configured: ModelCatalogSelection,
  groups: readonly ChoiceGroup[],
): ModelCatalogSelection {
  const listed = groups.some(group => group.id === configured.provider
    && group.models.some(model => model.id === configured.model))
  if (listed && !isSharedFreePoolModel(configured.model)) return configured
  const ordered = [...groups].sort((left, right) => providerRank(left.id) - providerRank(right.id))
  for (const group of ordered) {
    const model = group.models.find(item => !isSharedFreePoolModel(item.id))
    if (model !== undefined) return selectionFrom(group.id, model)
  }
  if (listed) return configured
  for (const group of ordered) {
    const model = group.models[0]
    if (model !== undefined) return selectionFrom(group.id, model)
  }
  return configured
}

function providerRank(id: string): number {
  if (id === 'deepseek-account') return 0
  if (id === 'deepseek-official' || id === 'deepseek') return 1
  return 2
}

function selectionFrom(provider: string, model: ChoiceModel): ModelCatalogSelection {
  const effort = model.reasoning?.defaultEffort
  return {
    provider,
    model: model.id,
    ...(effort === undefined ? {} : { reasoningEffort: effort }),
  }
}
