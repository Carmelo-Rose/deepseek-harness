/** Register the conversation card for an existing logo-removal batch. */
import type { Context } from '@deepseek-ai/cordis'
import { fetchLogoRemovalStatus } from './logo-status.ts'
import { LogoResultCard } from './LogoResultCard.tsx'
import { logoResultDefinition } from './logo-result-definition.ts'

/**
 * Keep published batches readable in the conversation.
 * The composer does not offer a new batch-logo entry; image generation owns remove-logo.
 * @param ctx - browser plugin context.
 * @returns nothing. The result node is registered for the page lifetime.
 */
export function startLogoRemoval(ctx: Context): void {
  ctx.effect(() => ctx.uiConversation.events.register(logoResultDefinition), 'logo-removal: result node')
  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node', key: 'logo-removal-result', locale: 'productPipeline',
    inject: () => ({
      readStatus: (batchId: string, signal: AbortSignal) => fetchLogoRemovalStatus(globalThis.fetch.bind(globalThis), batchId, signal),
    }),
  }, LogoResultCard))
}
