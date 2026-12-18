/** Session model validation against the currently advertised provider catalog. */
import type { Context } from '@deepseek-ai/cordis'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { allowedConversationRoute, readConversationChoices } from '@deepseek-ai/dsh-util-values/managed-model-routing'
import type { ModelSelection } from './types.ts'
export { buildModelCatalog } from '@deepseek-ai/dsh-api-settings-controller'

/**
 * Check a GUI selection against the current available provider catalog.
 * @param ctx - Host LLM registry.
 * @param selection - stored or explicitly requested selection.
 * @returns whether the exact model is currently advertised as available.
 */
export async function modelAvailable(ctx: Context, selection: ModelSelection): Promise<boolean> {
  const choices = readConversationChoices()
  if (choices === 'disabled') return false
  if (!ctx.llm.listProviders().some(provider => provider.id === selection.provider)) return false
  if (choices) return allowedConversationRoute(choices, selection) !== undefined
  try { return await ctx.llm.isModelInCatalog(selection.provider, selection.model) }
  catch (error) {
    throw new RemoteError('session/model-unavailable',
      error instanceof Error ? error.message : String(error),
      { provider: selection.provider, model: selection.model })
  }
}
